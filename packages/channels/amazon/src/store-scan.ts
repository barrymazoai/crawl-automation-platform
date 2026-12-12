import type { BrowserScanRequest } from "@crawl-automation/channels-core";
import { brandScanErrors, type ListedProduct } from "@crawl-automation/channels-core";
import type { RetainedPublication } from "@crawl-automation/platform";
import { isAmazonChallenge } from "./access-challenge.js";
import { amazonErrors } from "./errors.js";
import {
  amazonStoreAddress,
  amazonStoreNavigation,
  amazonStoreSourceUrl,
} from "./store-address.js";
import { AmazonStoreArchive } from "./store-archive.js";
import {
  amazonStoreBrandScan,
  parseAmazonStoreListing,
  type AmazonStoreListing,
} from "./store-listing.js";
import { STORE_SCROLL_POLICY, type StoreDraw } from "./store-scroll.js";

export interface AmazonStoreScanDeps {
  pages: { read(url: string, signal: AbortSignal): Promise<StoreDraw> };
  publication: RetainedPublication;
}

export interface AmazonStoreProof {
  url: string;
  scroll: StoreDraw["proof"];
}

function newProducts(products: ListedProduct[], seen: Set<string>): ListedProduct[] {
  return products.filter((product) => {
    if (seen.has(product.listingId)) {
      return false;
    }
    seen.add(product.listingId);
    return true;
  });
}

/** Amazon's "Continue shopping" interstitial or captcha, reached by redirect or answered in place. */
function isVerification(draw: StoreDraw): boolean {
  return draw.snapshots.some(({ url, html }) => {
    const path = URL.parse(url)?.pathname ?? "";
    return (
      path.startsWith("/checkpoint/") ||
      path.startsWith("/errors/validateCaptcha") ||
      isAmazonChallenge(html)
    );
  });
}

function listingOf(draw: StoreDraw, url: string): AmazonStoreListing {
  const products = new Map<string, ListedProduct>();
  const navigation = new Set<string>();
  for (const snapshot of draw.snapshots) {
    if (amazonStoreSourceUrl(snapshot.url) !== url) {
      throw amazonErrors.create("AMAZON.STORE_REDIRECT");
    }
    if (snapshot.status !== null && snapshot.status !== 200) {
      throw brandScanErrors.create("BRAND_SCAN.HTTP_STATUS", {
        details: { status: snapshot.status },
      });
    }
    const listing = parseAmazonStoreListing(snapshot.html, url);
    listing.products.forEach((product) => products.set(product.listingId, product));
    listing.navigation.forEach((link) => navigation.add(link));
  }
  const proof = draw.proof;
  const complete =
    proof.ended === "stable" &&
    proof.noMore &&
    proof.bottom &&
    proof.stableRounds >= STORE_SCROLL_POLICY.stableRounds;
  return {
    sourceUrl: url,
    products: [...products.values()],
    cards: products.size,
    nextPage: null,
    statedTotal: null,
    navigation: [...navigation],
    capped: !complete,
  };
}

interface StoreWalk {
  sourceUrl: string;
  pending: Set<string>;
  pages: AmazonStoreListing[];
  archiveKeys: string[];
  proofs: AmazonStoreProof[];
  seen: Set<string>;
  /** Sub-pages that answered human verification twice. */
  blocked: string[];
}

function walked({ sourceUrl, pending, pages, archiveKeys, proofs, seen, blocked }: StoreWalk) {
  if (!seen.size) {
    if (blocked.length) {
      throw brandScanErrors.create("BRAND_SCAN.ACCESS_CHALLENGE", {
        details: { blocked, archiveKeys },
      });
    }
    // A Store page lists products; reading none is a question for a person, never a quiet "not sold here"
    // (2026-11-14: 48 one-page Stores show theirs only outside the product grid).
    throw amazonErrors.create("AMAZON.STORE_EMPTY");
  }
  return {
    sourceUrl,
    pages,
    archiveKeys,
    proofs,
    soldHere: seen.size > 0,
    // A sub-page still behind verification leaves the scan partial, never a sign its products are gone.
    complete:
      !blocked.length && pages.length === pending.size && pages.every((page) => !page.capped),
    ...(blocked.length ? { code: "BRAND_SCAN.ACCESS_CHALLENGE", blocked } : {}),
  };
}

/** Walk the Store's own navigation. A page/scroll limit always yields a partial scan. */
export class AmazonStoreBrandScan {
  readonly sourceUrl = amazonStoreSourceUrl;
  readonly capture = "browser" as const;
  constructor(private readonly deps: AmazonStoreScanDeps) {}

  async scan(request: BrowserScanRequest, signal: AbortSignal) {
    const source = amazonStoreAddress(request.sourceUrl);
    const walk: StoreWalk = {
      sourceUrl: source.url,
      pending: new Set([source.url]),
      pages: [],
      archiveKeys: [],
      proofs: [],
      seen: new Set<string>(),
      blocked: [],
    };
    for (const url of walk.pending) {
      signal.throwIfAborted();
      await request.checkpoint?.();
      if (walk.pages.length >= amazonStoreBrandScan.maxPages) {
        break;
      }
      const { draw, keys } = await this.draw(request, url, signal);
      walk.archiveKeys.push(...keys);
      if (!draw) {
        if (url === source.url) {
          // Without the Store's first page there is no navigation to walk: a question for a person.
          throw brandScanErrors.create("BRAND_SCAN.ACCESS_CHALLENGE", {
            details: { url, archiveKeys: keys },
          });
        }
        walk.blocked.push(url);
        continue;
      }
      const listing = listingOf(draw, url);
      const next = listing.navigation.map((link) => amazonStoreNavigation(link, source.storeKey));
      next.filter((page): page is string => !!page).forEach((page) => walk.pending.add(page));
      walk.pages.push({ ...listing, products: newProducts(listing.products, walk.seen) });
      walk.proofs.push({ url, scroll: draw.proof });
    }
    return walked(walk);
  }

  /**
   * One page, archived before it is read. Amazon answers a page of a long Store walk with human verification now
   * and then (2026-12-12: 1 of 5 Nature's Bounty pages; the same page passed on the next scan), so a verification
   * answer is read once more and never a third time (owner rule of 2026-10-24). The verification archive is kept as
   * evidence and never used as the page. Nothing here clicks the verification page.
   */
  private async draw(request: BrowserScanRequest, url: string, signal: AbortSignal) {
    const keys: string[] = [];
    for (const again of [false, true]) {
      if (again) {
        await request.checkpoint?.();
      }
      const archive = new AmazonStoreArchive(this.deps.publication, {
        scanId: request.scanId,
        url,
        again,
      });
      const draw =
        (await archive.inspect(signal)) ??
        (await archive.save(await this.deps.pages.read(url, signal), signal));
      keys.push(archive.key);
      if (!isVerification(draw)) {
        return { draw, keys };
      }
    }
    return { draw: null, keys };
  }
}
