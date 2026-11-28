/**
 * KAN-301: the words a storefront's pages print around the values the reader takes. amazon.fr answers only in French
 * (2026-11-27, docs/plans/KAN-301-fr-it-research.md §2); every other storefront is read in English and shares
 * ENGLISH, the patterns the readers used before storefronts had their own words.
 */
export interface AmazonWords {
  /** The byline's store link ("Visit the NOW Store"); group 1 is the brand. */
  storeByline: RegExp;
  /** The byline's brand label ("Brand: NOW"), removed from the brand. */
  brandByline: RegExp;
  /** The star rating ("4.5 out of 5 stars"); group 1, read with a decimal point. */
  rating: RegExp;
  /** The review count's printed number ("1,985"), separators dropped. */
  reviewCount: RegExp;
  /** Availability wording of a product that cannot be bought now. */
  unavailable: RegExp;
  /** The buy box of a product sold only through other offers. */
  buyingOptions: RegExp;
  /** The buy box of a product whose price shows only in the cart. */
  cartRequired: RegExp;
  /** The sales badge, its named groups `count`, `unit` (K or M), `plus` and `period`. */
  salesBadge: RegExp;
  /** The badge's `period` word for a month. */
  salesMonth: RegExp;
  /** The product-detail label of the Best Sellers Rank row. */
  rankLabel: string;
  /** The rank row's root entry, its named groups `rank` and `category`. */
  rankRoot: RegExp;
  /** A search card's sponsored mark when printed as text. */
  sponsored: RegExp;
  /** The search info bar's position range ("1-24 of 62 results"), groups 1 and 2. */
  resultRange: RegExp;
  /** The search info bar's stated total, group 1. */
  resultTotal: RegExp;
  /** The words of Amazon's human-verification page, when its markup does not say so. */
  challenge: RegExp;
  /** A printed count or amount as a number: thousands separators dropped, a decimal comma read as a point. */
  number: (printed: string) => number;
}

export const ENGLISH: AmazonWords = {
  storeByline: /^Visit the (.+) Store$/i,
  brandByline: /^Brand\s*:\s*/i,
  rating: /([0-5](?:\.\d+)?)\s+out of 5 stars/i,
  reviewCount: /[\d,]+/,
  unavailable: /unavailable|out of stock/i,
  buyingOptions: /See All Buying Options/i,
  cartRequired: /To see product details, add this item to your cart|See price in cart/i,
  salesBadge:
    /^(?<count>\d+(?:,\d{3})*(?:\.\d+)?)(?<unit>[KM])?(?<plus>\+)? bought in (?:the )?past (?<period>month|week)$/i,
  salesMonth: /^month$/i,
  rankLabel: "Best Sellers Rank",
  /**
   * The root entry carries Amazon's "(See Top 100 in <category>)" link; subcategory entries do not. amazon.co.uk prints
   * the rank without "#" ("7 in Health & Personal Care (See Top 100 in Health & Personal Care)", 2026-11-10).
   */
  rankRoot:
    /#?(?<rank>\d{1,3}(?:,\d{3})*|\d+) in (?<category>[^(#]+?) \(See Top 100 in \k<category>\)/u,
  sponsored: /\bSponsored\b/i,
  resultRange: /([\d,]+)\s*[-–]\s*([\d,]+)\s+of\b/i,
  resultTotal: /of\s+(?:over\s+)?([\d,]+)\s+results\b/i,
  challenge: /Continue shopping|Enter the characters you see below/i,
  number: (printed) => Number(printed.replaceAll(",", "")),
};

const FRENCH_DIGITS = String.raw`\d{1,3}(?:[\s\u00a0\u202f]\d{3})+|\d+`;

// Real amazon.fr pages, 2026-11-27: "Visiter la boutique NOVOMA" / "Marque : Nutergia", "4,6 sur 5 étoiles",
// "6 259 Commentaires", "En stock" / "Il ne reste plus que 3 exemplaire(s) en stock.", "Plus de 7 k achetés au cours du
// mois dernier", "Classement des meilleures ventes d'Amazon" with "8 en Hygiène et Santé (Voir les 100 premiers en
// Hygiène et Santé)" and "1 661 en …" (a space between thousands), search pages "1-24 sur 53 résultats pour …".
export const FRENCH: AmazonWords = {
  storeByline: /^Visiter la boutique (.+)$/i,
  brandByline: /^Marque\s*:\s*/i,
  // The title prints a no-break space before "étoiles" ("4,6 sur 5\u00a0étoiles").
  rating: /([0-5](?:,\d+)?)\s+sur\s+5\s+étoiles/i,
  reviewCount: new RegExp(FRENCH_DIGITS, "u"),
  unavailable: /indisponible|rupture de stock/i,
  buyingOptions: /Voir toutes les options d['’]achat/i,
  cartRequired: /Voir le prix dans le panier/i,
  salesBadge: new RegExp(
    String.raw`^(?<plus>Plus de )?(?<count>(?:${FRENCH_DIGITS})(?:,\d+)?)\s*(?<unit>[kKM])?\s+achetés au cours (?:du|de la) (?<period>mois|semaine) derni(?:er|ère)$`,
    "iu",
  ),
  salesMonth: /^mois$/i,
  rankLabel: "Classement des meilleures ventes d'Amazon",
  rankRoot: new RegExp(
    String.raw`(?<rank>${FRENCH_DIGITS}) en (?<category>[^(#]+?) \(Voir les 100 premiers en \k<category>\)`,
    "u",
  ),
  sponsored: /\bSponsoris[ée](?![a-zà-ÿ])/i,
  resultRange: new RegExp(String.raw`(${FRENCH_DIGITS})\s*[-–]\s*(${FRENCH_DIGITS})\s+sur\b`, "iu"),
  resultTotal: new RegExp(String.raw`sur\s+(?:plus de\s+)?(${FRENCH_DIGITS})\s+résultats`, "iu"),
  challenge: /Continuer les achats|Saisissez les caractères/i,
  number: (printed) => Number(printed.replace(/[\s\u00a0\u202f]/gu, "").replace(",", ".")),
};
