// OpenAlex title + abstract search (free key, sent as a header, never logged). One request at a time.
// A 429 of the pace limit says how long to wait; a spent daily budget or any other refusal is an error, so the
// step fails loudly: in October 2026 the searches of 960 branded ingredients failed and nobody noticed.
import { readFile } from 'node:fs/promises';
import pRetry, { AbortError } from 'p-retry';
import pThrottle from 'p-throttle';

const FIELDS = 'id,doi,title,publication_year,publication_date,type,ids,primary_location,best_oa_location,abstract_inverted_index,is_retracted';

export async function openAlexFromKeyFile(file, { log, timeoutMs = 60_000, retries = 6, fetchImpl = fetch, minTimeout = 10_000 }) {
  const apiKey = (await readFile(file, 'utf8')).trim();
  if (!apiKey) throw new Error(`${file} is empty`);
  const paced = pThrottle({ limit: 1, interval: 1300 })((run) => run());
  const stats = { requests: 0, budgetLeftUsd: null };

  /** One page of works: { meta: { count }, results } */
  async function works(filter, page) {
    const url = `https://api.openalex.org/works?${new URLSearchParams({ filter, per_page: '100', page: String(page), select: FIELDS })}`;
    return pRetry(
      async () => {
        stats.requests += 1;
        const response = await paced(() => fetchImpl(url, { headers: { authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(timeoutMs) }));
        const left = Number(response.headers.get('x-ratelimit-remaining-usd') ?? Number.NaN);
        if (!Number.isNaN(left)) stats.budgetLeftUsd = left;
        const body = await response.json().catch(() => null);
        if (response.ok && Array.isArray(body?.results)) return body;
        const error = new Error(`OpenAlex HTTP ${response.status} ${body?.error ?? ''} ${body?.message ?? ''}`.trim().slice(0, 300));
        if (response.ok || response.status >= 500) throw error;
        // Out of budget: waiting seconds does not help.
        if (response.status === 429 && !(stats.budgetLeftUsd !== null && stats.budgetLeftUsd <= 0)) throw error;
        throw new AbortError(error);
      },
      { retries, minTimeout, factor: 1.5, onFailedAttempt: ({ error, attemptNumber }) => log.warn({ attemptNumber, err: error.message }, 'OpenAlex call failed') },
    );
  }

  /** Every work the filter finds; { works, total, truncated } with at most maxPages pages. */
  async function all(filter, maxPages) {
    const first = await works(filter, 1);
    const found = [...first.results];
    const pages = Math.ceil(first.meta.count / 100);
    for (let p = 2; p <= Math.min(pages, maxPages); p += 1) found.push(...(await works(filter, p)).results);
    return { works: found, total: first.meta.count, truncated: pages > maxPages };
  }
  return { all, stats };
}
