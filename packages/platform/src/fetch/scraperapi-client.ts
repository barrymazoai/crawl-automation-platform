import { Agent, request, type Dispatcher } from "undici";
import { isAppError, type AppError } from "../errors/app-error.js";
import { scraperApiErrors } from "./scraperapi-errors.js";
import { allowedHop, isRedirect, redirectError } from "./scraperapi-redirects.js";
import {
  ScraperApiAccessSchema,
  ScraperApiOptionsSchema,
  allowedTarget,
  parseSettings,
  type ScraperApiAccess,
  type ScraperApiOptions,
} from "./scraperapi-settings.js";

const PROVIDER_URL = "https://api.scraperapi.com/";
/**
 * The longest a whole fetch may take; a channel's own page policy may be shorter. 70 s until 2026-12-30: ScraperAPI
 * then answered Amazon pages later than that, and each one became a Review with its outcome unknown (KAN-341).
 */
const TIMEOUT_MS = 120_000;
/** Same-site redirects followed (e.g. Amazon's /dp/<asin> to its slugged address); each one is a paid request. */
const MAX_HOPS = 2;
/** Statuses that are the page's own answer; anything else is a provider failure. */
const PAGE_STATUSES = new Set([200, 404, 410]);

type Answer = Dispatcher.ResponseData;

export interface ScraperApiRequest {
  /** The page address; it must be on one of the allowed sites. */
  target: string;
  /**
   * The sites this request may reach, verified by the caller's own site policy (owner 2026-12-03, KAN-311: a DTC
   * site's stored policy). Replaces the configured list for this request only; absent keeps the configured list.
   */
  origins?: readonly string[];
  options: Partial<ScraperApiOptions>;
  maxBytes: number;
  /** The caller's own error for a page larger than `maxBytes`. */
  tooLarge: () => AppError;
}

export interface ScraperApiPage {
  status: number;
  /** The address the page was finally fetched from (after allowed same-site redirects). */
  url: string;
  contentType: string | null;
  contentEncoding: string | null;
  bytes: Buffer;
  /** Credits ScraperAPI reported for the last request; null when it did not say. */
  creditCost: number | null;
}

const header = (answer: Answer, name: string): string | null => {
  const value = answer.headers[name];
  return Array.isArray(value) ? value.join(",") : (value ?? null);
};

/**
 * ScraperAPI, called through undici: one submission per page (plus at most two same-site redirects), no
 * response cookies or credentials forwarded. Fixed configured headers apply only to the initial target.
 * The key is only in the provider address. The provider may retry on its side; this
 * client never does, never rotates a session and never upgrades the options it was given.
 */
export class ScraperApiClient {
  readonly provider = "scraperapi-sync/1";
  readonly #access: ScraperApiAccess;
  readonly #dispatcher: Dispatcher;

  constructor(access: unknown, transport: { dispatcher?: Dispatcher } = {}) {
    this.#access = parseSettings(ScraperApiAccessSchema, access);
    this.#dispatcher = transport.dispatcher ?? new Agent();
  }

  get(page: ScraperApiRequest, outer: AbortSignal): Promise<ScraperApiPage> {
    return this.fetch(page, outer, MAX_HOPS);
  }

  /** One provider submission; a redirect ScraperAPI did not follow itself is refused without another request. */
  getOnce(page: ScraperApiRequest, outer: AbortSignal): Promise<ScraperApiPage> {
    return this.fetch(page, outer, 0);
  }

  private async fetch(page: ScraperApiRequest, outer: AbortSignal, maxHops: number) {
    const options = parseSettings(ScraperApiOptionsSchema, page.options);
    const origins = page.origins ?? this.#access.allowedOrigins;
    let target = allowedTarget(page.target, origins);
    outer.throwIfAborted();
    const signal = AbortSignal.any([outer, AbortSignal.timeout(TIMEOUT_MS)]);
    try {
      let answer = await this.send(target, options, signal);
      for (let hop = 0; hop < maxHops && isRedirect(answer.statusCode); hop++) {
        const next = allowedHop(header(answer, "location"), target, origins);
        if (!next) {
          break;
        }
        await answer.body.dump();
        target = next;
        const { headers: _headers, ...hopOptions } = options;
        answer = await this.send(target, hopOptions, signal);
      }
      return await this.accept(answer, {
        target,
        page,
        origins,
        privateHeaders: !!options.headers,
      });
    } catch (error) {
      // No cause: the request URL carries the API key. Keep only the error's name and code.
      throw isAppError(error)
        ? error
        : scraperApiErrors.create("SCRAPERAPI.EXECUTION_UNKNOWN", {
            details: options.headers ? {} : safeReason(error),
          });
    }
  }

  private send(target: URL, options: ScraperApiOptions, signal: AbortSignal): Promise<Answer> {
    const headers = { accept: "text/html", "accept-encoding": "identity", ...options.headers };
    const url = providerUrl(this.#access.apiKey, target, options);
    return request(url, { dispatcher: this.#dispatcher, method: "GET", headers, signal });
  }

  /** Refuses provider failures and unverified redirects; otherwise reads the page within its size limit. */
  private async accept(
    answer: Answer,
    fetched: {
      target: URL;
      page: ScraperApiRequest;
      origins: readonly string[];
      privateHeaders: boolean;
    },
  ) {
    const { target, page } = fetched;
    const refusal = refusalOf(answer, target, fetched.privateHeaders);
    if (refusal) {
      await answer.body.dump();
      throw refusal;
    }
    const landed = providerLanding(answer, fetched);
    if (!isUrl(landed)) {
      await answer.body.dump();
      throw landed;
    }
    return {
      status: answer.statusCode,
      url: landed.href,
      contentType: header(answer, "content-type"),
      contentEncoding: header(answer, "content-encoding"),
      bytes: await readWithin(answer, page),
      creditCost: creditCostOf(header(answer, "sa-credit-cost")),
    };
  }
}

/** The provider address: its settings first, the page address last so its query is never read as a setting. */
function providerUrl(apiKey: string, target: URL, options: ScraperApiOptions): URL {
  const url = new URL(PROVIDER_URL);
  url.searchParams.set("api_key", apiKey);
  url.searchParams.set("country_code", options.countryCode);
  // No follow_redirect=false: with it, a redirected page comes back as 200 with an EMPTY body and is still
  // charged (Costco and Amazon, 2026-10-01). ScraperAPI follows the redirect and names the address in
  // sa-final-url; providerLanding refuses another site or a challenge, and the channel decides the rest.
  if (options.sessionNumber !== null) {
    url.searchParams.set("session_number", String(options.sessionNumber));
  }
  if (options.render) {
    url.searchParams.set("render", "true");
  }
  if (options.ultraPremium) {
    url.searchParams.set("ultra_premium", "true");
  } else if (options.premium) {
    url.searchParams.set("premium", "true");
  }
  if (options.headers && Object.keys(options.headers).length > 0) {
    url.searchParams.set("keep_headers", "true");
  }
  url.searchParams.set("url", target.href);
  return url;
}

function refusalOf(answer: Answer, target: URL, privateHeaders: boolean): AppError | null {
  const status = answer.statusCode;
  if (status === 401) {
    return scraperApiErrors.create("SCRAPERAPI.AUTH");
  }
  if (status === 429) {
    return scraperApiErrors.create("SCRAPERAPI.THROTTLED");
  }
  if (isRedirect(status)) {
    const facts = { status, target: target.href, location: header(answer, "location") };
    return redirectError(facts, privateHeaders);
  }
  if (!PAGE_STATUSES.has(status)) {
    return scraperApiErrors.create("SCRAPERAPI.PROVIDER_FAILURE", { details: { status } });
  }
  return null;
}

const isUrl = (value: URL | AppError): value is URL => value instanceof URL;

/**
 * Where the page finally came from when ScraperAPI followed a redirect itself (`sa-final-url`; seen on Costco
 * 2026-10-01). A same-site address is reported so the channel decides whether it
 * is the requested product; another site or a challenge is refused.
 */
function providerLanding(
  answer: Answer,
  fetched: { target: URL; origins: readonly string[]; privateHeaders: boolean },
): URL | AppError {
  const { target, origins } = fetched;
  const finalUrl = header(answer, "sa-final-url");
  if (!finalUrl || new URL(finalUrl, target).href === target.href) {
    return target;
  }
  const facts = { status: answer.statusCode, target: target.href, finalUrl };
  return allowedHop(finalUrl, target, origins) ?? redirectError(facts, fetched.privateHeaders);
}

async function readWithin(answer: Answer, page: ScraperApiRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of answer.body as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > page.maxBytes) {
      answer.body.destroy();
      throw page.tooLarge();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function creditCostOf(raw: string | null): number | null {
  const cost = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(cost) && cost >= 0 ? cost : null;
}

/** The failure's name and code only; never the message, cause or request, which can contain the API key. */
function safeReason(error: unknown): Record<string, string> {
  const name = error instanceof Error ? error.name : typeof error;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? { name, code } : { name };
}
