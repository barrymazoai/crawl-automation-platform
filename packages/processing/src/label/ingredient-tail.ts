/** Offsets are relative to the original ingredient item, so each decoder can retain its own citation. */
export interface IngredientPart {
  text: string;
  start: number;
  end: number;
}

export interface IngredientTail {
  ingredient: IngredientPart | null;
  allergen: IngredientPart | null;
  noise: IngredientPart | null;
}

// KAN-301 (2026-11-28): "may contain" as EU labels print it too — Italian "Può contenere tracce di" (Enervit), French
// "Peut contenir", German "Kann Spuren von … enthalten", Spanish "Puede contener".
const MAY_CONTAIN = String.raw`may\s+contain|pu[oò]\s+contenere|peut\s+contenir|kann\s+spuren|puede\s+contener`;
const DECLARATION = new RegExp(
  String.raw`(?:^|[.;]\s*|\s+\*+\s*|\s+)(?:contains\s*:|(?:${MAY_CONTAIN})\b|manufactured\s+(?:in|on)\b|processed\s+(?:in|on)\b|shared\s+equipment)`,
  "giu",
);
const KEYWORD = new RegExp(String.raw`contains|${MAY_CONTAIN}|manufactured|processed|shared`, "iu");
const FRENCH_LABEL = /\bingr[eé]dients?\s*:/gi;

function part(text: string, start: number, end: number): IngredientPart | null {
  while (start < end && /\s/u.test(text.charAt(start))) {
    start++;
  }
  while (end > start && /\s/u.test(text.charAt(end - 1))) {
    end--;
  }
  return start < end ? { text: text.slice(start, end), start, end } : null;
}

function outsideBrackets(text: string, index: number): boolean {
  let depth = 0;
  for (let at = 0; at < index; at++) {
    if (text[at] === "(" || text[at] === "[") {
      depth++;
    }
    if (text[at] === ")" || text[at] === "]") {
      depth--;
    }
  }
  return depth === 0;
}

function firstFrenchLabel(text: string): number | null {
  for (const match of text.matchAll(FRENCH_LABEL)) {
    if (outsideBrackets(text, match.index)) {
      return match.index;
    }
  }
  return null;
}

function firstDeclaration(text: string): number | null {
  for (const match of text.matchAll(DECLARATION)) {
    const keyword = match[0].search(KEYWORD);
    const start = match.index + keyword;
    if (outsideBrackets(text, start)) {
      return start;
    }
  }
  return null;
}

/** Split a trailing declaration and a repeated French label section only at top level. */
export function splitIngredientTail(text: string): IngredientTail {
  const french = firstFrenchLabel(text);
  const englishEnd = french ?? text.length;
  const declaration = firstDeclaration(text.slice(0, englishEnd));
  return {
    ingredient: part(text, 0, declaration ?? englishEnd),
    allergen: declaration === null ? null : part(text, declaration, englishEnd),
    noise: french === null ? null : part(text, french, text.length),
  };
}
