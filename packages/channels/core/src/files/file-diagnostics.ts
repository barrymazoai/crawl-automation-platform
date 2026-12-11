import { isAppError } from "@crawl-automation/platform";
import { z } from "zod";
import type { Response } from "./file-ports.js";

function diagnosticUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return `${url.origin}${url.pathname}`.slice(0, 2048);
  } catch {
    return null;
  }
}

// Only these small response facts may leave acquisition; never copy arbitrary error details.
const diagnosticsSchema = z.object({
  httpStatus: z.number().int().min(100).max(599).optional(),
  sourceUrl: z.string().transform(diagnosticUrl).nullable().optional(),
  finalUrl: z.string().transform(diagnosticUrl).nullable().optional(),
  redirects: z.number().int().nonnegative().optional(),
  contentType: z
    .string()
    .transform((value) => value.slice(0, 256))
    .nullable()
    .optional(),
  sniffedMediaType: z
    .enum([
      "image/png",
      "image/jpeg",
      "image/webp",
      "application/pdf",
      "image/gif",
      "image/avif",
      "text/html",
    ])
    .nullable()
    .default(null),
  byteSize: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable().optional(),
});

/** Where a download stood when the network failed (KAN-301 2026-12-11: the cause was invisible in Reviews). */
export type NetworkPhase = "session" | "dns" | "request" | "body" | "timeout" | "aborted";

// A Node/undici system error code or syscall name only; never an error message, stack or address.
const SYSTEM_CODE = /^(?:E[A-Z0-9_]{2,40}|ERR_[A-Z0-9_]{2,80}|UND_ERR_[A-Z0-9_]{2,40})$/;
const SYSCALL = /^[a-z_]{2,32}$/;

const networkDiagnosticsSchema = z.object({
  networkPhase: z.enum(["session", "dns", "request", "body", "timeout", "aborted"]),
  networkCode: z.string().regex(SYSTEM_CODE).nullable(),
  networkSyscall: z.string().regex(SYSCALL).nullable(),
  addressFamily: z.union([z.literal(4), z.literal(6)]).nullable(),
  sourceUrl: z.string().transform(diagnosticUrl).nullable(),
  elapsedMs: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

/** The first system error code (and its syscall) along a cause chain. */
function systemFacts(cause: unknown) {
  let current = cause;
  for (let depth = 0; depth < 6 && current && typeof current === "object"; depth++) {
    const fields = current as {
      code?: unknown;
      syscall?: unknown;
      cause?: unknown;
      errors?: unknown;
    };
    if (typeof fields.code === "string" && SYSTEM_CODE.test(fields.code)) {
      const syscall = typeof fields.syscall === "string" && SYSCALL.test(fields.syscall);
      return { networkCode: fields.code, networkSyscall: syscall ? fields.syscall : null };
    }
    current = fields.cause ?? (Array.isArray(fields.errors) ? fields.errors[0] : undefined);
  }
  return { networkCode: null, networkSyscall: null };
}

/**
 * Adds the bounded network facts to a SOURCE.NETWORK_UNAVAILABLE error, once (the innermost caller knows the most).
 * The acquisition timeout marks its own error, so a timeout keeps that phase wherever it surfaces.
 */
export function describeNetworkFailure(
  error: unknown,
  context: { phase: NetworkPhase; startedAt: number; url?: URL; family?: 4 | 6 | null },
): unknown {
  if (!isAppError(error) || error.code !== "SOURCE.NETWORK_UNAVAILABLE") {
    return error;
  }
  if (typeof error.details.networkPhase === "string") {
    return error;
  }
  Object.assign(error.details, {
    networkPhase: error.details.networkTimeout === true ? "timeout" : context.phase,
    ...systemFacts(error.cause),
    addressFamily: context.family ?? null,
    sourceUrl: context.url ? diagnosticUrl(context.url.href) : null,
    elapsedMs: Math.max(0, Math.round(Date.now() - context.startedAt)),
  });
  return error;
}

export function fileDiagnostics(error: unknown) {
  if (isAppError(error) && error.code === "SOURCE.NETWORK_UNAVAILABLE") {
    const network = networkDiagnosticsSchema.safeParse(error.details);
    return network.success ? network.data : {};
  }
  if (!isAppError(error) || !["SOURCE.HTTP_STATUS", "ARTIFACT.MEDIA_TYPE"].includes(error.code)) {
    return {};
  }
  const parsed = diagnosticsSchema.safeParse(error.details);
  return parsed.success ? parsed.data : {};
}

export function responseDiagnostics(
  response: Response,
  context: { initial: URL; url: URL; redirects: number },
) {
  const length = response.headers["content-length"];
  const byteSize = length !== undefined && /^\d+$/.test(length) ? Number(length) : null;
  return {
    httpStatus: response.status,
    sourceUrl: diagnosticUrl(context.initial.href),
    finalUrl: diagnosticUrl(context.url.href),
    redirects: context.redirects,
    contentType: response.headers["content-type"] ?? null,
    byteSize: Number.isSafeInteger(byteSize) ? byteSize : null,
  };
}
