import { z } from "zod";
import { textAnswer } from "../brand-research/text-runner.js";
import type { BrandTextDeps } from "../brand-research/settings.js";
import { brandResearchErrors } from "../brand-research/errors.js";

const LANGUAGE_NAMES = { de: "German", es: "Spanish", fr: "French", it: "Italian" } as const;
export type LabelLanguage = keyof typeof LANGUAGE_NAMES;

const AnswerSchema = z.strictObject({
  translations: z
    .array(
      z.strictObject({
        index: z.number().int().nonnegative(),
        english: z.string().trim().min(1).max(20000),
      }),
    )
    .max(200),
});

/** The usual English names a label's words take, per language (the German lines are those amazon.de was sent with). */
const EXAMPLES: Record<LabelLanguage, readonly string[]> = {
  de: [
    "- Use the usual English name of an ingredient (Zink: Zinc; Füllstoff: Filler; Überzugsmittel: Coating agent;",
    "  Trennmittel: Anti-caking agent; davon: of which; Tagesdosis: Daily dose; Kapseln: capsules; Zutaten: Ingredients).",
  ],
  // KAN-243 (amazon.es, 2026-11-13): words of Doctor's Best's and Nordic Naturals' Spanish sticker sections. A Spanish
  // listing's copy can be another section of the same multilingual sticker: Doctor's Best B09BVM4YKB's gallery prints
  // the German section large and the Spanish one small, and was copied in German.
  es: [
    "- Use the usual English name of an ingredient (Magnesio: Magnesium; agente de carga: Bulking agent; Estabilizador:",
    "  Stabiliser; Antiaglomerante: Anti-caking agent; Emulsionante: Emulsifier; Agente de recubrimiento: Coating agent;",
    "  de los cuales: of which; Dosis diaria: Daily dose; comprimidos: tablets; cápsulas: capsules; Ingredientes: Ingredients).",
    "- A text may be in German, French or Italian instead (a multilingual sticker prints every language): translate it",
    "  into English the same way (davon: of which; Zutaten: Ingredients; Füllstoff: Filler; Überzugsmittel: Coating agent).",
  ],
  // KAN-301 (amazon.fr, 2026-11-27): words of Novoma's, Alvityl's and Granions' French labels.
  fr: [
    "- Use the usual English name of an ingredient (Magnésium: Magnesium; gélule végétale: vegetable capsule; agent",
    "  d'enrobage: Coating agent; antiagglomérant: Anti-caking agent; édulcorant: Sweetener; épaississant: Thickener;",
    "  gélifiant: Gelling agent; dont: of which; Dose journalière: Daily dose; comprimés: tablets; gélules: capsules;",
    "  Ingrédients: Ingredients; UFC: CFU).",
    "- A text may be in German, Spanish or Italian instead (a multilingual sticker prints every language): translate it",
    "  into English the same way.",
  ],
  // KAN-301 (amazon.it, 2026-11-27): words of Lactoflorene's, Equilibra's and LongLife's Italian labels.
  it: [
    "- Use the usual English name of an ingredient (Magnesio: Magnesium; capsula vegetale: vegetable capsule; agente di",
    "  rivestimento: Coating agent; antiagglomerante: Anti-caking agent; edulcorante: Sweetener; addensante: Thickener;",
    "  di cui: of which; dose giornaliera: Daily dose; compresse: tablets; capsule: capsules; Ingredienti: Ingredients;",
    "  fermenti lattici: lactic ferments; radice: root; estratto secco: dry extract; titolato: standardised; UFC: CFU).",
    "- A text may be in German, Spanish or French instead (a multilingual sticker prints every language): translate it",
    "  into English the same way.",
  ],
};

/** The prompt for one turn: each printed text numbered, translated one for one. */
export function labelTranslationPrompt(language: LabelLanguage, texts: readonly string[]): string {
  const name = LANGUAGE_NAMES[language];
  return [
    `Translate each ${name} text printed on a dietary supplement label into English, as an English-language supplement`,
    "label would print it. Give exactly one translation per numbered text, with its index.",
    "",
    "Rules:",
    "- Translate faithfully: never add, drop, reorder or explain anything, and never correct the label.",
    "- Keep every number, unit, percentage, symbol (®, ™, *, †, %) and punctuation as printed.",
    "- Keep brand and trademark names (e.g. PepZin GI®, Quatrefolic®) and Latin botanical names unchanged.",
    ...EXAMPLES[language],
    "- A text already in English is returned unchanged.",
    "",
    "Texts:",
    JSON.stringify(texts.map((text, index) => ({ index, text }))),
  ].join("\n");
}

/**
 * KAN-243 (owner 2026-11-11, Germany plan option A): printed label texts translated into English for Supply Smart, one
 * tool-free turn of the label model. The answer must translate every text exactly once.
 */
export function labelTranslator(deps: BrandTextDeps) {
  const model = `${deps.text.settings.model}/${deps.text.settings.reasoningEffort}`;
  return {
    async translate(input: { language: string; texts: readonly string[] }, signal: AbortSignal) {
      const language = z.enum(["de", "es", "fr", "it"]).parse(input.language);
      const answer = await textAnswer(
        deps,
        {
          task: "label-translation",
          prompt: labelTranslationPrompt(language, input.texts),
          schema: AnswerSchema,
        },
        signal,
      );
      return { translations: checkedTranslations(input.texts, answer), model };
    },
  };
}

/** Every text once, by its index; any other answer is refused, never partly used. */
export function checkedTranslations(
  texts: readonly string[],
  answer: z.infer<typeof AnswerSchema>,
): { text: string; english: string }[] {
  const byIndex = new Map(answer.translations.map((item) => [item.index, item.english]));
  if (byIndex.size !== answer.translations.length || byIndex.size !== texts.length) {
    throw brandResearchErrors.create("BRAND_RESEARCH.ANSWER_INVALID", {
      details: { task: "label-translation", reason: "not_one_per_text" },
    });
  }
  return texts.map((text, index) => {
    const english = byIndex.get(index);
    if (english === undefined) {
      throw brandResearchErrors.create("BRAND_RESEARCH.ANSWER_INVALID", {
        details: { task: "label-translation", reason: "index_missing" },
      });
    }
    return { text, english };
  });
}
