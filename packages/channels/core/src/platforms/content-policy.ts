/** Shared by retained-page readers and the bounded browser preparation. */
export const PRODUCT_CONTENT = {
  root:
    'product-info, [id^="MainProduct-"], .product.type-product, [itemscope][itemtype$="/Product"], ' +
    'main .product:has(.product__media-list):has(form[action*="/cart/add"])',
  /**
   * Only when no root above exists, tried in order. Never part of `root`, so other pages' sections are not foreign
   * roots.
   * - Kate Farms' Vue theme renders the product as a plain section with its title and tabbed details (Nutrition
   *   Info), 2026-10-22.
   * - Shopify's Horizon theme renders the product as `.product-information` holding its `media-gallery` and cart
   *   form. Its gallery slides include theme images that are not product media in the store's product JSON, such as
   *   bodi.com's Supplement Facts slide; without a root, the 60-odd BODi products kept only their pack shots and ended
   *   as TEXT.LABEL_CORE_MISSING (KAN-259, 2026-11-30).
   */
  fallbackRoots: [
    'main .shopify-section:has(h1):has([role="tabpanel"])',
    'main .product-information:has(media-gallery):has(form[action*="/cart/add"])',
  ],
  main: 'main, #MainContent, #main-content, .site-main, [role="main"]',
  section: 'section, article, details, .shopify-section, [role="region"]',
  heading: 'h1, h2, h3, h4, h5, h6, summary, [role="heading"], button[aria-controls]',
  identity: "[data-product-id], [data-product_id], [data-product-handle], [data-product_handle]",
  excluded:
    'nav, aside, [role="banner"], [role="contentinfo"], dialog, [role="dialog"], ' +
    "product-recommendations, cart-drawer, .related, .upsells, .cross-sells, " +
    '.product-card, .card-wrapper, [data-product-card], [itemtype$="/Review"]',
};

export interface ContentIdentity {
  url: string;
  ids: string[];
  handle: string;
  root: Element | null;
}

export function contentIdentity(root: Element | null, own: { url: string; productId?: string }) {
  const form = root?.querySelector("form[data-product_id], form[data-product-id]");
  const cart = root?.querySelector('[name="add-to-cart"]');
  const cartId = cart && allowedContent(cart) ? cart.getAttribute("value") : null;
  const ids = [own.productId, cartId, ...[root, form].flatMap(productIds)].filter(
    (value): value is string => Boolean(value),
  );
  return {
    url: own.url,
    ids: [...new Set(ids)],
    handle: new URL(own.url).pathname.replace(/\/$/, "").split("/").at(-1) ?? "",
    root,
  };
}

/**
 * A product's own ids: its data attributes, and WooCommerce's `type-product post-<id>` class. Product cards inside the
 * product (Herb To Body's Flatsome "Must Have Items" sliders: 80 of the page's 90 images, 2026-12-04) carry other
 * post ids, so they are foreign content like any other product's.
 */
function productIds(node: Element | null | undefined): string[] {
  const post = node?.matches(".type-product")
    ? /(?:^|\s)post-(\d+)(?:\s|$)/.exec(node.getAttribute("class") ?? "")?.[1]
    : undefined;
  return [
    ...["data-product-id", "data-product_id"].map((name) => node?.getAttribute(name)),
    post,
  ].filter((value): value is string => Boolean(value));
}

/** A configured selector is exact; otherwise the shared root, then the narrow fallback. */
export function productRootOf(document: Document, productSelector?: string): Element | null {
  if (productSelector) {
    return document.querySelector(productSelector);
  }
  const root = document.querySelector(PRODUCT_CONTENT.root);
  if (root) {
    return root;
  }
  for (const selector of PRODUCT_CONTENT.fallbackRoots) {
    const fallback = document.querySelector(selector);
    if (fallback) {
      return fallback;
    }
  }
  return null;
}

export function contentHeading(node: Element): boolean {
  return /^(?:(?:supplement|nutrition)\s+facts|nutrition\s+info(?:rmation)?|nutritional\s+information|(?:other\s+)?ingredients|(?:product\s+)?label)(?:\s|:|$)/i.test(
    (node.textContent ?? "").trim(),
  );
}

export function excludedContent(node: Element): boolean {
  const marker = [
    node.id,
    ...["class", "aria-label", "data-widget", "data-section-type"].map((name) =>
      node.getAttribute(name),
    ),
  ].join(" ");
  const excluded =
    /recommend|related[-_ ]?products|upsell|cross[-_ ]?sell|recently[-_ ]?viewed|cart[-_ ]?drawer|reviews?|testimonials?|blog|newsletter|featured[-_ ]?collection|(?:site|shopify-section|shopify-section-group)[-_ ].*(?:header|footer)/i;
  const heading = node.matches(PRODUCT_CONTENT.section)
    ? (node.querySelector(PRODUCT_CONTENT.heading)?.textContent ?? "")
    : "";
  return (
    node.matches(PRODUCT_CONTENT.excluded) ||
    excluded.test(marker) ||
    /^(?:you (?:may|might) also like|(?:related|recommended|other) products|customers also|reviews|from the blog)/i.test(
      heading.trim(),
    ) ||
    (node.matches("header, footer") &&
      !node.closest(`${PRODUCT_CONTENT.section}, ${PRODUCT_CONTENT.root}`))
  );
}

export function foreignContent(node: Element, identity: ContentIdentity): boolean {
  if (
    node.matches(PRODUCT_CONTENT.root) &&
    !identity.root?.contains(node) &&
    !node.contains(identity.root)
  ) {
    return true;
  }
  const handles = ["data-product-handle", "data-product_handle"]
    .map((name) => node.getAttribute(name))
    .filter(Boolean);
  return (
    productIds(node).some((value) => !identity.ids.includes(value)) ||
    handles.some((value) => value !== identity.handle)
  );
}

export function allowedContent(node: Element, identity?: ContentIdentity): boolean {
  for (let parent: Element | null = node; parent; parent = parent.parentElement) {
    if (excludedContent(parent) || (identity && foreignContent(parent, identity))) {
      return false;
    }
  }
  return true;
}

export function foreignProductLink(node: Element, identity: ContentIdentity): boolean {
  return [...node.querySelectorAll("a[href]")].some((link) => {
    const raw = link.getAttribute("href") ?? "";
    if (!URL.canParse(raw, identity.url)) {
      return true;
    }
    const target = new URL(raw, identity.url);
    const own = new URL(identity.url);
    return (
      /\/products?\//.test(target.pathname) &&
      (target.origin !== own.origin ||
        target.pathname.replace(/\/$/, "").split("/").at(-1) !== identity.handle)
    );
  });
}

/** Function sources are shipped with constants, never copied into a second browser implementation. */
export function contentPolicyScript(): string {
  return [
    `const PRODUCT_CONTENT = ${JSON.stringify(PRODUCT_CONTENT)};`,
    productRootOf.toString(),
    productIds.toString(),
    contentIdentity.toString(),
    contentHeading.toString(),
    excludedContent.toString(),
    foreignContent.toString(),
    allowedContent.toString(),
    foreignProductLink.toString(),
  ].join("\n");
}
