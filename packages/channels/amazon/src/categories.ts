import { textOf, type AmazonDocument } from "./dom.js";

/** The page's own breadcrumb, top-level department first; empty when it prints none. */
export function amazonCategories(document: AmazonDocument): string[] {
  return [...document.querySelectorAll("#wayfinding-breadcrumbs_feature_div a")]
    .map((link) => textOf(link))
    .filter(Boolean)
    .slice(0, 20);
}

/** The top-level department as commerce evidence keeps it ("Pet Supplies"); no field when the page names none. */
export function amazonDepartment(document: AmazonDocument): { department?: string } {
  const [department] = amazonCategories(document);
  return department ? { department: department.slice(0, 200) } : {};
}
