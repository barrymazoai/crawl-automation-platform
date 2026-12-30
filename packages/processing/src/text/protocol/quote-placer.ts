import type { LabelTextWireSchema } from "@crawl-automation/v3-contracts";
import type { z } from "zod";
import type { evidenceLines, Quote } from "./evidence-lines.js";
import { resolveAnchor, type Anchor, type AnchorContext } from "./resolve-anchor.js";

type Wire = z.infer<typeof LabelTextWireSchema>;
type WireRow = NonNullable<Wire["formula"]>["columns"][number]["rows"][number];

/**
 * Places each quote of the answer in the text. Repeated words are placed by printed order and by what earlier quotes
 * already hold (see AnchorContext): rows in order within a column, a row's amount and DV after its name, ingredient
 * items in list order after their heading.
 */
export class QuotePlacer {
  readonly placed: Quote[] = [];

  constructor(
    private readonly lines: ReturnType<typeof evidenceLines>,
    private readonly text: string,
  ) {}

  place(wire: Wire) {
    const formula = wire.formula && {
      ...(wire.formula.drugFacts ? { drugFacts: this.field(wire.formula.drugFacts) } : {}),
      servingSize: this.optional(wire.formula.servingSize),
      servingsPerContainer: this.optional(wire.formula.servingsPerContainer),
      columns: wire.formula.columns.map((column) => ({
        heading: this.optional(column.heading),
        rows: this.rows(column.rows),
      })),
    };
    const otherIngredients = wire.otherIngredients && this.ingredients(wire.otherIngredients);
    const exclusions = wire.exclusions.map((exclusion) => ({
      ...exclusion,
      quote: this.field(exclusion.quote),
    }));
    return { ...wire, formula, otherIngredients, exclusions };
  }

  private field(anchor: Anchor, context: AnchorContext = {}): Quote {
    const quote = resolveAnchor(
      anchor,
      { lines: this.lines, text: this.text },
      { taken: this.placed, ...context },
    );
    this.placed.push(quote);
    return quote;
  }

  private optional(anchor: Anchor | null, context?: AnchorContext): Quote | null {
    return anchor ? this.field(anchor, context) : null;
  }

  private rows(rows: readonly WireRow[]) {
    let after = 0;
    return rows.map((row) => {
      const enclosed = row.amount ? { enclosed: row.amount.text } : {};
      const rowStart = after;
      const name = this.field(row.name, { after, ...enclosed });
      after = name.end;
      // The row's own amount and DV sit after the previous row, on either side of the name: a Nutrition Facts panel
      // prints "including 0 g Added Sugars" (bloodsugarfriendly.com 2026-10-21), and a name may enclose the amount.
      const own = { after: rowStart, taken: this.placed.filter((quote) => quote !== name) };
      const amount = this.optional(row.amount, own);
      const afterAmount = amount?.end ?? name.start;
      return {
        ...row,
        name,
        amount,
        dailyValue: this.optional(row.dailyValue, { ...own, after: afterAmount }),
        ...(row.purpose ? { purpose: this.optional(row.purpose, own) } : {}),
      };
    });
  }

  private ingredients(other: NonNullable<Wire["otherIngredients"]>) {
    const heading = this.field(other.heading);
    let after = heading.end;
    const items = other.items.map((item) => {
      const quote = this.field(item, { after, listItem: true });
      after = quote.end;
      return quote;
    });
    return { heading, items };
  }
}
