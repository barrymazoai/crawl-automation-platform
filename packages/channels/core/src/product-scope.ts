import type { PetDepartment } from "./adapter.js";

/**
 * Owner 2026-10-08: a product the store itself files outside supplements (baby care, beauty, home, equipment) and whose
 * label step would go to Review finishes as "not a supplement" instead. The store's own breadcrumb is the evidence;
 * titles are never guessed from.
 */
const MAX_CRUMBS = 20;

const BREADCRUMB_TYPE = /^(?:https?:\/\/schema\.org\/)?BreadcrumbList\/?$/i;

function breadcrumbList(type: unknown): boolean {
  return (Array.isArray(type) ? type : [type]).some(
    (name) => typeof name === "string" && BREADCRUMB_TYPE.test(name),
  );
}

/** The names of a schema.org BreadcrumbList in parsed JSON-LD values, in position order. */
export function breadcrumbNames(values: unknown[]): string[] {
  const lists: Record<string, unknown>[] = [];
  const visit = (value: unknown, depth: number): void => {
    if (depth > 6 || lists.length) {
      return;
    }
    if (Array.isArray(value)) {
      value.forEach((member) => visit(member, depth + 1));
      return;
    }
    if (!value || typeof value !== "object") {
      return;
    }
    const record = value as Record<string, unknown>;
    if (breadcrumbList(record["@type"])) {
      lists.push(record);
      return;
    }
    visit(record["@graph"], depth + 1);
  };
  values.forEach((value) => visit(value, 0));
  const items = lists[0]?.itemListElement;
  if (!Array.isArray(items)) {
    return [];
  }
  return items
    .map(
      (item: unknown) => item as { position?: unknown; name?: unknown; item?: { name?: unknown } },
    )
    .map((item, index) => ({
      position: typeof item.position === "number" ? item.position : index,
      name: crumb(item.name ?? item.item?.name),
    }))
    .filter((item): item is { position: number; name: string } => item.name !== null)
    .sort((left, right) => left.position - right.position)
    .map((item) => item.name)
    .slice(0, MAX_CRUMBS);
}

function crumb(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value.replace(/\s+/gu, " ").trim().slice(0, 200)
    : null;
}

/** The breadcrumb, when one of its names is a category the channel files outside supplements; otherwise null. */
export function nonSupplementPath(
  categories: readonly string[] | undefined,
  outside: readonly string[] | undefined,
): string[] | null {
  if (!categories?.length || !outside?.length) {
    return null;
  }
  const names = new Set(outside.map((name) => name.toLowerCase()));
  return categories.some((name) => {
    // Shopify product types can append subtypes as "Top level > Detail > Detail". Keep the original
    // category in the evidence path while comparing its top level to the same exact-name registry.
    const topLevel = name.includes(" > ") ? (name.split(" > ", 1)[0] ?? "").trim() : name;
    return names.has(topLevel.toLowerCase());
  })
    ? [...categories]
    : null;
}

/** Whether the store files the product in its pet department (its top-level category). */
export function inPetDepartment(
  categories: readonly string[] | undefined,
  department: PetDepartment | undefined,
): department is PetDepartment {
  return !!department && categories?.[0]?.toLowerCase() === department.name.toLowerCase();
}

/** The breadcrumb, when the department never reads the label of a product filed there; otherwise null. */
export function labelNeverReadPath(
  categories: readonly string[] | undefined,
  { labelNeverRead }: PetDepartment,
): string[] | null {
  return nonSupplementPath(categories, labelNeverRead.except)
    ? null
    : nonSupplementPath(categories, labelNeverRead.categories);
}

/** The breadcrumb from the page's JSON-LD script texts; a block that does not parse is skipped. */
export function jsonLdBreadcrumbs(scripts: string[]): string[] {
  const values = scripts.flatMap((text) => {
    try {
      return [JSON.parse(text) as unknown];
    } catch {
      return [];
    }
  });
  return breadcrumbNames(values);
}

/** Read the store's own schema.org breadcrumb from a product page (JSON-LD or microdata). */
export function pageBreadcrumbs(document: Document): string[] {
  const scripts = [...document.querySelectorAll('script[type="application/ld+json"]')].map(
    (script) => script.textContent ?? "",
  );
  const jsonLd = jsonLdBreadcrumbs(scripts);
  if (jsonLd.length) {
    return jsonLd;
  }
  const list = [...document.querySelectorAll("[itemscope][itemtype]")].find((node) =>
    breadcrumbList(node.getAttribute("itemtype")),
  );
  if (!list) {
    return [];
  }
  return [...list.querySelectorAll('[itemprop="itemListElement"][itemscope]')]
    .filter((node) => node.closest('[itemtype$="BreadcrumbList"]') === list)
    .map((node, index) => {
      const name = [...node.querySelectorAll('[itemprop="name"]')].find(
        (candidate) => candidate.closest('[itemprop="itemListElement"]') === node,
      );
      const position = node.querySelector('[itemprop="position"]')?.getAttribute("content");
      return {
        name: crumb(name?.getAttribute("content") ?? name?.textContent),
        position: position && /^\d+$/.test(position) ? Number(position) : index + 1,
      };
    })
    .filter((item): item is { name: string; position: number } => item.name !== null)
    .sort((left, right) => left.position - right.position)
    .map((item) => item.name)
    .slice(0, MAX_CRUMBS);
}
