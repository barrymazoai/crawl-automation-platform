import { isAppError } from "@crawl-automation/platform";
import { ArtifactRefSchema, type FileAcquireInput } from "@crawl-automation/v3-contracts";
import { abortable } from "./abortable.js";
import { readFileBody } from "./file-body.js";
import {
  describeNetworkFailure,
  responseDiagnostics,
  type NetworkPhase,
} from "./file-diagnostics.js";
import { fileErrors } from "./file-errors.js";
import { inspectMedia, storableImage } from "./file-media.js";
import { permittedUrl, transportAddress } from "./file-network.js";
import { acquiredImageId, fileHash, FILE_POLICY } from "./file-policy.js";
import type { DnsResolver, Response, SourceLease } from "./file-ports.js";
import { assertFileSession, safeHeaders } from "./file-session.js";

interface Download {
  input: FileAcquireInput;
  lease: SourceLease;
  dns: DnsResolver;
}
const redirectStatuses = new Set([301, 302, 303, 307, 308]);

function redirectedUrl(response: Response, url: URL, redirects: number): string {
  if (redirects >= FILE_POLICY.maxRedirects || !response.headers.location) {
    throw fileErrors.create("SOURCE.REDIRECT_LIMIT");
  }
  try {
    return new URL(response.headers.location, url).href;
  } catch (cause) {
    throw fileErrors.create("SOURCE.ORIGIN_BLOCKED", { cause });
  }
}

async function responseOf(pending: Promise<Response>, signal: AbortSignal): Promise<Response> {
  const guarded = pending
    .catch((cause: unknown) => {
      if (isAppError(cause)) {
        throw cause;
      }
      throw fileErrors.create("SOURCE.NETWORK_UNAVAILABLE", { cause });
    })
    .then((response) => {
      if (signal.aborted) {
        response.close();
        signal.throwIfAborted();
      }
      return response;
    });
  return abortable(guarded, signal);
}

function inspectDownloadedMedia(
  bytes: Buffer,
  diagnostics: ReturnType<typeof responseDiagnostics>,
) {
  try {
    return inspectMedia(bytes, diagnostics.contentType ?? undefined, FILE_POLICY.maxPixels);
  } catch (error) {
    if (fileErrors.is(error, "ARTIFACT.MEDIA_TYPE")) {
      Object.assign(error.details, diagnostics, { byteSize: bytes.length });
    }
    throw error;
  }
}

function acquired(
  input: FileAcquireInput,
  diagnostics: ReturnType<typeof responseDiagnostics>,
  downloaded: Buffer,
) {
  // A BMP is stored as the PNG of its pixels (KAN-311); the PNG encoding is deterministic, so a known file's hash
  // is either the original's or the stored PNG's.
  const stored = storableImage(downloaded, FILE_POLICY.maxPixels);
  const bytes = stored.bytes;
  const digest = fileHash(bytes);
  if (
    input.expectedSha256 !== null &&
    input.expectedSha256 !== digest &&
    input.expectedSha256 !== fileHash(downloaded)
  ) {
    throw fileErrors.create("ARTIFACT.INTEGRITY");
  }
  const media = inspectDownloadedMedia(
    bytes,
    stored.convertedFrom ? { ...diagnostics, contentType: null } : diagnostics,
  );
  const file = ArtifactRefSchema.parse({
    schemaVersion: 1,
    artifactId: acquiredImageId(input.operationId),
    observationId: input.observationId,
    sourceId: input.sourceId,
    listingId: input.listingId,
    variantId: input.variantId,
    kind: media.mediaType === "application/pdf" ? "source-pdf" : "source-image",
    mediaType: media.mediaType,
    sha256: digest,
    byteSize: bytes.length,
    objectKey: `v3/${input.observationId}/${input.operationId}/source`,
    producer: {
      operationId: input.operationId,
      module: input.module,
      implementationVersion: input.implementationVersion,
    },
  });
  return { input, file, bytes, dimensions: media.dimensions };
}

function activeSession(request: Download) {
  const transport = request.lease.transport;
  return () => {
    assertFileSession(request.lease, request.input);
    if (request.lease.transport !== transport) {
      throw fileErrors.create("SOURCE.SESSION_MISMATCH");
    }
  };
}

function sourceHeaders(lease: SourceLease, url: URL, initial: URL) {
  if (url.origin !== initial.origin) {
    return {};
  }
  return safeHeaders(
    lease.headersForUrl ? lease.headersForUrl(url.href) : lease.headersFor(url.origin),
  );
}

/** Where the current request stands, so a network failure can name its phase. */
interface DownloadState {
  url: URL;
  phase: NetworkPhase;
  family: 4 | 6 | null;
}

/** One GET of the current URL: resolve (when pinned), then ask the transport. */
async function requestOnce(
  request: Download,
  step: { at: DownloadState; initial: URL; active: () => void },
  signal: AbortSignal,
) {
  const { lease, dns } = request;
  const { at, initial, active } = step;
  const transport = lease.transport;
  Object.assign(at, { phase: "dns", family: null });
  const address = await abortable(
    transportAddress({ url: at.url, transport, dns }, signal),
    signal,
  );
  Object.assign(at, { phase: "request", family: address?.family ?? null });
  active();
  const headers = sourceHeaders(lease, at.url, initial);
  return responseOf(transport.get(at.url, address, headers, signal), signal);
}

async function followRedirects(request: Download, at: DownloadState, signal: AbortSignal) {
  const { lease, input } = request;
  const origins = [...lease.allowedOrigins];
  const initial = at.url;
  const active = activeSession(request);
  for (let redirects = 0; ; redirects++) {
    active();
    signal.throwIfAborted();
    const response = await requestOnce(request, { at, initial, active }, signal);
    at.phase = "body";
    try {
      active();
      signal.throwIfAborted();
      if (redirectStatuses.has(response.status)) {
        at.url = permittedUrl(redirectedUrl(response, at.url, redirects), origins);
        continue;
      }
      const diagnostics = responseDiagnostics(response, { initial, url: at.url, redirects });
      if (response.status !== 200) {
        throw fileErrors.create("SOURCE.HTTP_STATUS", { details: diagnostics });
      }
      const result = acquired(input, diagnostics, await readFileBody(response, signal, active));
      active();
      signal.throwIfAborted();
      return {
        ...result,
        redirects,
        artifactDurable: false as const,
        resultRegistered: false as const,
      };
    } finally {
      response.close();
    }
  }
}

export async function downloadFile(request: Download, signal: AbortSignal) {
  assertFileSession(request.lease, request.input);
  const at: DownloadState = {
    url: permittedUrl(request.lease.url, [...request.lease.allowedOrigins]),
    phase: "dns",
    family: null,
  };
  const startedAt = Date.now();
  try {
    return await followRedirects(request, at, signal);
  } catch (error) {
    // The phase it stood in names where the network failed (dns, request or body); other errors pass unchanged.
    throw describeNetworkFailure(error, { ...at, startedAt });
  }
}
