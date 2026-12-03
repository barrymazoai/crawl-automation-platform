/** The first non-empty value of an Open Graph or `product:` meta tag (by `property` or `name`). */
export function meta(document: Document, name: string): string | null {
  for (const node of document.querySelectorAll(`meta[property="${name}"], meta[name="${name}"]`)) {
    const value = node.getAttribute("content")?.trim();
    if (value) {
      return value;
    }
  }
  return null;
}
