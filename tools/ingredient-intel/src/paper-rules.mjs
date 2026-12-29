// The fixed rules of the "papers" step, all pure: what to search OpenAlex for, which branded ingredient a paper
// names, which papers cannot be a new human study, and whether a model answer may be shown to a person.
// They are those of the one-off backfill of 2026-12-29 (KAN-341: 960 ingredients, 553 studies added).
import { key } from './rules.mjs';

const STOP = new Set('extract root leaf fruit seed powder acid oil from with and the of or natural water soluble standardized blend complex form source'.split(' '));
const HUMAN_QUERY = '(trial OR randomized OR randomised OR placebo OR volunteers OR participants OR subjects OR patients OR women OR men OR adults OR children OR athletes OR clinical)';
const words = (text) => (text ?? '').normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? [];
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clean = (text) => text.replace(/[®™"\\,|]|\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();

// Names that mean something else in almost every paper: never searched on their own (external key → aliases).
const NOT_A_NAME = {
  ING206: ['collective'], ING379: ['inside'], ING327: ['krill', 'quill'], ING973: ['phase 2'], ING1138: ['tt'], ING069: ['ribose'], ING211: ['somato'], ING169: ['peak'],
  ING370: ["4'liver", '4 liver', 'liver'], ING1228: ['cla'], ING042: ['s7'], ING387: ['mediator'], ING1281: ['sibelius'], ING569: ['real'], ING203: ['is2', 'is-2'], ING1182: ['lm'], ING138: ['superba'],
  ING667: ['phase 2'], ING1030: ['cm'], ING017: ['q10', 'coq10', 'ubiquinol'], ING078: ['hmb'], ING391: ['roc'],
};
// Acronyms whose generic name has only everyday words: the words that must be there instead.
const CONTEXT = { ING297: ['milk basic'], ING1277: ['eggshell'], ING1303: ['genistein'], ING696: ['chlorogenic', 'coffee'] };

/** Words of what the ingredient is, for names that are not distinctive by themselves. */
export const contextWords = (generic, externalKey) =>
  CONTEXT[externalKey] ?? [...new Set((clean(generic ?? '').match(/[A-Za-z]{4,}/g) ?? []).map((w) => w.toLowerCase()).filter((w) => !STOP.has(w)))].slice(0, 3);

/**
 * The search terms of one branded ingredient: its name and aliases, without the spellings the model added (label
 * OCR errors) and those that only wrap a shorter term. ambiguous = a short code or plain English words, which
 * counts only next to a word of what the ingredient is.
 */
export function searchTerms(row, dictionary) {
  const added = new Set([...(row.aliases_added ?? []), ...(row.aliases_manual ?? [])].map((a) => a.alias));
  const banned = new Set((NOT_A_NAME[row.id] ?? []).map(key));
  const out = new Map();
  for (const name of [row.ingredient, ...(row.aliases ?? []).filter((a) => !added.has(a))])
    for (const part of clean(name).split(/\s+\/\s+|;/)) {
      const term = part.replace(/^[\s-]+|[\s-]+$/g, '').toLowerCase();
      if (term.length < 2 || !key(term) || banned.has(key(term)) || out.has(term)) continue;
      const letters = term.match(/[a-z]+/g) ?? [];
      out.set(term, key(term).length <= 5 || (!/\d/.test(term) && letters.every((w) => dictionary.has(w))));
    }
  const terms = [...out].map(([term, ambiguous]) => ({ term, ambiguous }));
  return terms.filter((t) => !terms.some((o) => o !== t && !o.ambiguous && ` ${t.term} `.includes(` ${o.term} `)));
}

/** OpenAlex clauses packed into filters short enough for a URL. */
export function searchFilters(ingredients, { since, maxLength = 4000 }) {
  const groups = [];
  let group = [];
  let length = 0;
  for (const { terms, context } of ingredients)
    for (const { term, ambiguous } of terms) {
      if (ambiguous && !context.length) continue;
      const clause = ambiguous ? `("${term}" AND (${context.map((c) => (c.includes(' ') ? `"${c}"` : c)).join(' OR ')}))` : `"${term}"`;
      const size = encodeURIComponent(clause).length + 8;
      if (group.length && length + size > maxLength) {
        groups.push(group);
        group = [];
        length = 0;
      }
      group.push(clause);
      length += size;
    }
  if (group.length) groups.push(group);
  return groups.map((g) => `title_and_abstract.search.exact:(${g.join(' OR ')}) AND ${HUMAN_QUERY},from_publication_date:${since}`);
}

/** OpenAlex keeps abstracts as word → positions. */
export function abstractOf(work) {
  const at = [];
  for (const [word, positions] of Object.entries(work.abstract_inverted_index ?? {})) for (const p of positions) at.push([p, word]);
  return at.sort((a, b) => a[0] - b[0]).map(([, w]) => w).join(' ').replace(/\s+/g, ' ').trim();
}

const pathId = (url) => url?.split('/').pop() ?? null;
export function paperOf(work) {
  const pmcid = pathId(work.ids?.pmcid);
  return {
    openalex: work.id,
    pmid: pathId(work.ids?.pmid),
    pmcid: pmcid ? `PMC${pmcid.replace(/^PMC/i, '')}` : null,
    doi: work.doi?.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').toLowerCase() ?? null,
    title: (work.title ?? '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(),
    journal: work.primary_location?.source?.display_name ?? null,
    pub_date: work.publication_date ?? null,
    type: work.type,
    retracted: work.is_retracted === true,
    abstract: abstractOf(work),
    url: work.doi ?? work.id,
  };
}

/** Which ingredients a paper names in its title or abstract. */
export function namedIn(paper, ingredients) {
  const text = `${paper.title}. ${paper.abstract}`;
  const flat = key(text);
  const lower = text.toLowerCase();
  return ingredients.filter(({ terms, context }) =>
    terms.some(({ term, ambiguous }) => {
      if (!flat.includes(key(term))) return false;
      const spelled = new RegExp(`(?<![\\p{L}\\p{N}])${words(term).map(escape).join('[\\s\\-®™*]*')}(?![\\p{L}\\p{N}])`, 'iu');
      return spelled.test(text) && (!ambiguous || context.some((c) => lower.includes(c)));
    }),
  );
}

const TYPES = new Set(['article', 'conference-abstract', 'conference-paper', 'preprint', 'report', 'letter', 'other']);
const HUMAN = /\b(patients?|volunteers?|participants?|subjects|men|women|adults|children|infants?|athletes?|humans?|clinical (trial|study|evaluation|efficacy)|males|females|healthy|elderly|students|players|cross-?over|double.blind|placebo|randomi[sz]ed)\b/i;
const ANIMAL = /\b(rats?|mice|mouse|murine|broilers?|pigs?|piglets?|dogs?|canine|cats?|horses?|equine|calves|cows?|cattle|sheep|lambs?|goats?|hens?|chickens?|poultry|fish|trout|shrimp|rabbits?|zebrafish|in vitro|cell lines?|ex vivo)\b/i;
const PEOPLE = /\b(patients?|volunteers?|participants?|men|women|healthy (subjects|adults|males|females|human)|children|infants|athletes|human (subjects|study|trial))\b/i;
const REVIEW = /\b(systematic review|meta-?analysis|narrative review|a review|review of|protocol for)\b/i;

/** Why a paper cannot be a new human study, or null when it has to be read. */
export function skipReason(paper) {
  const text = `${paper.title}. ${paper.abstract}`;
  if (paper.retracted) return 'retracted';
  if (!TYPES.has(paper.type)) return `type ${paper.type}`;
  if (REVIEW.test(paper.title)) return 'review';
  if (paper.abstract && !HUMAN.test(text)) return 'no human sign';
  if (ANIMAL.test(text) && !PEOPLE.test(text)) return 'animal or in vitro';
  return null;
}

/** The names a paper goes by; two papers are the same when they share one. Titles keep every script's letters. */
export const paperKeys = (p) =>
  [p.pmid && `pmid:${p.pmid}`, p.doi && `doi:${p.doi.toLowerCase()}`, p.title && `title:${words(p.title.replace(/<[^>]+>/g, '')).join(' ').toLowerCase()}`].filter(Boolean);

const DOSE_NUMBER = /\d+(?:\.\d+)?/g;

/**
 * Problems of one model answer against the text it read. An "own" study with any of them goes to a person as
 * unsure: Supply Smart would otherwise count it wrongly.
 */
export function answerProblems(answer, paper) {
  if (answer.decision !== 'own') return [];
  const text = `${paper.title}\n${paper.abstract}`;
  const out = [];
  for (const field of ['human', 'brand']) if (!answer.quotes[field]) out.push(`no quote for ${field}`);
  for (const [field, quote] of Object.entries(answer.quotes)) if (quote && !text.includes(quote)) out.push(`quote for ${field} is not in the text`);
  if (!answer.design) out.push('no design');
  // Supply Smart counts every design that says "random" as a randomized trial, "not randomized" included.
  if (/random/i.test(answer.design ?? '') && (/\bnot\b[^,;]*random|random\w*\s+(not|un)|\bun-?random/i.test(answer.design) || !/random/i.test(text))) out.push('the design says random, the text does not');
  if (answer.n_randomized && !/random/i.test(answer.design ?? '')) out.push('n_randomized without a randomized design');
  // Without daily_dose_mg it takes the lowest number of a text that says mg as the dose.
  if (answer.daily_dose_mg === null && /mg/i.test(answer.daily_dose_text ?? '') && (answer.daily_dose_text.match(DOSE_NUMBER) ?? []).length > 1) out.push('several numbers in the dose text');
  if (!paper.journal) out.push('no journal');
  return out;
}

/** The record Supply Smart's add-reviewed-studies.ts loads (packages/product-db/src/reviewed-studies.ts). */
export function reviewedStudy({ externalKey, paper, answer, runId, decidedBy }) {
  const evidence = {};
  const fields = { human: 'is_human_clinical', brand: 'studies_branded_ingredient', design: 'design', n: answer.n_randomized ? 'n_randomized' : 'n_completed', dose: 'daily_dose_text', outcome: 'conclusion' };
  for (const [from, to] of Object.entries(fields)) if (answer.quotes[from]) evidence[to] = { quote: answer.quotes[from], where: 'abstract', section: null, source_url: paper.url };
  return {
    externalKey,
    citationTexts: [],
    paper: { pmid: paper.pmid, pmcid: paper.pmcid, doi: paper.doi, title: paper.title, journal: paper.journal, pub_date: paper.pub_date },
    study: {
      is_human_clinical: true,
      studies_branded_ingredient: true,
      design: answer.design,
      blinding: answer.blinding,
      placebo_controlled: answer.placebo_controlled,
      n_randomized: answer.n_randomized,
      n_completed: answer.n_completed,
      population: answer.population,
      daily_dose_text: answer.daily_dose_text,
      daily_dose_mg: answer.daily_dose_mg,
      duration_weeks: answer.duration_weeks,
      primary_endpoints: answer.primary_endpoints?.length ? answer.primary_endpoints : null,
      outcome_direction: answer.outcome_direction,
      conclusion: answer.conclusion,
      funding_source: answer.funding_source,
      funded_by_supplier: answer.funded_by_supplier,
      registration_ids: answer.registration_ids?.length ? answer.registration_ids : null,
    },
    brand_role: { role: 'sole_active', isolates_brand: true, other_actives: [], note: answer.why },
    evidence,
    review_note: `OpenAlex paper search ${runId}; read: title and abstract by ${decidedBy}; ${paper.openalex}`,
  };
}
