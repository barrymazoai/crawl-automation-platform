import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';
import { openAlexFromKeyFile } from '../src/lib/openalex.mjs';
import { answerProblems, namedIn, paperKeys, paperOf, searchFilters, searchTerms, skipReason } from '../src/paper-rules.mjs';
import { findPapers } from '../src/papers.mjs';

const dictionary = new Set(['relax', 'collagen', 'peak']);
const log = { info() {}, warn() {}, error() {}, child: () => log };
const work = (id, title, abstract, over = {}) => ({
  id: `https://openalex.org/${id}`,
  doi: `https://doi.org/10.1000/${id}`,
  title,
  type: 'article',
  publication_date: '2026-12-01',
  primary_location: { source: { display_name: 'Journal of Tests' } },
  abstract_inverted_index: Object.fromEntries(Object.entries(abstract.split(' ').reduce((m, w, i) => ({ ...m, [w]: [...(m[w] ?? []), i] }), {}))),
  ...over,
});
const ABSTRACT = 'Sixty adults were randomized to KSM-66 600 mg or placebo for eight weeks. Stress fell with KSM-66. It is an ashwagandha extract.';
const own = {
  decision: 'own', why: 'KSM-66 against placebo', design: 'Randomized placebo-controlled trial', blinding: null, placebo_controlled: true, n_randomized: 60, n_completed: null, population: 'adults', daily_dose_text: '600 mg',
  daily_dose_mg: 600, duration_weeks: 8, primary_endpoints: ['stress'], outcome_direction: 'positive', conclusion: 'Stress fell.', funding_source: null, funded_by_supplier: null, registration_ids: null,
  quotes: { human: 'Sixty adults were randomized to KSM-66 600 mg or placebo for eight weeks.', brand: 'Stress fell with KSM-66.', design: null, n: null, dose: null, outcome: null },
};
const paper = paperOf(work('W1', 'KSM-66 and stress', ABSTRACT));

describe('search terms', () => {
  it('leaves out spellings the model added and longer wraps of a distinctive name', () => {
    const row = { id: 'ING001', ingredient: 'BioPerine®', aliases: ['bioperine', '10mg bioperine', 'ine'], aliases_added: [{ alias: 'ine' }] };
    assert.deepEqual(searchTerms(row, dictionary), [{ term: 'bioperine', ambiguous: false }]);
  });
  it('asks for a word of what it is next to a short or plain-English name', () => {
    const terms = searchTerms({ id: 'ING9', ingredient: 'Relax', aliases: [] }, dictionary);
    assert.deepEqual(terms, [{ term: 'relax', ambiguous: true }]);
    const [filter] = searchFilters([{ terms, context: ['magnolia'] }], { since: '2026-07-01' });
    assert.match(filter, /\("relax" AND \(magnolia\)\)/);
    assert.match(filter, /from_publication_date:2026-07-01$/);
    assert.deepEqual(namedIn({ title: 'Relax and rest', abstract: '' }, [{ terms, context: ['magnolia'] }]), []);
  });
  it('finds a name with ® or a space, not inside another word', () => {
    const i = [{ terms: [{ term: 'ksm-66', ambiguous: false }], context: [] }];
    assert.equal(namedIn({ title: 'KSM 66® trial', abstract: '' }, i).length, 1);
    assert.equal(namedIn({ title: 'XKSM-665', abstract: '' }, i).length, 0);
  });
});

describe('papers that are not read', () => {
  it('skips animals, reviews, theses and retracted papers', () => {
    const p = (title, abstract, over) => skipReason(paperOf(work('W2', title, abstract, over)));
    assert.equal(p('KSM-66', 'KSM-66 in adults'), null);
    assert.equal(p('KSM-66', 'KSM-66 in healthy rats'), 'animal or in vitro');
    assert.equal(p('KSM-66: a systematic review', 'adults'), 'review');
    assert.equal(p('KSM-66', 'adults', { type: 'dissertation' }), 'type dissertation');
    assert.equal(p('KSM-66', 'adults', { is_retracted: true }), 'retracted');
  });
  it('keeps the letters of every script in the title key', () => {
    assert.notDeepEqual(paperKeys({ title: '酵素処理の試験' }), paperKeys({ title: '乳酸菌の試験' }));
  });
});

describe('answers', () => {
  const problems = (over) => answerProblems({ ...own, ...over }, paper);
  it('passes a clean answer', () => assert.deepEqual(problems({}), []));
  it('refuses a quote that is not in the text', () => assert.match(problems({ quotes: { ...own.quotes, brand: 'KSM-66 was given.' } })[0], /not in the text/));
  it('refuses designs Supply Smart would count as randomized', () => {
    for (const design of ['Two-arm trial (not randomized)', 'Trial, randomization not stated']) assert.match(problems({ design, n_randomized: null })[0], /design says random/);
  });
  it('refuses a dose text the lowest number would be read from', () => assert.match(problems({ daily_dose_mg: null, daily_dose_text: '1 capsule of 300 mg' })[0], /several numbers/));
});

describe('the step', () => {
  async function setup() {
    const dataDir = await mkdtemp(join(tmpdir(), 'papers-'));
    await mkdir(join(dataDir, 'state'));
    await mkdir(join(dataDir, 'run'));
    await writeFile(join(dataDir, 'state', 'registry.json'), JSON.stringify({ ingredients: [{ id: 'ING002', ingredient: 'KSM-66', generic_name: 'ashwagandha', supplier_guess: 'Ixoreal', aliases: [], duplicate_of: null }] }));
    const found = [work('W1', 'KSM-66 and stress', ABSTRACT), work('W2', 'KSM-66 stored already', ABSTRACT), work('W3', 'KSM-66 with invented quote', ABSTRACT)];
    const problems = [];
    const asked = [];
    const options = {
      dataDir, runDir: join(dataDir, 'run'), runId: 'r1', model: 'm', effort: 'e', maxCalls: 5, now: '2026-12-29T00:00:00Z', log, dictionary,
      problem: (t) => problems.push(t),
      openAlex: { all: async () => ({ works: found, total: found.length, truncated: false }) },
      supplySmart: { brandedIngredients: async () => [{ id: 'uuid', externalKey: 'ING002' }], studies: async () => [{ paper: { pmid: null, doi: '10.1000/w2', title: 'other' } }] },
      ask: async ({ prompt }) => {
        asked.push(prompt);
        const titles = [...prompt.matchAll(/^TITLE: (.+)$/gm)].map((m) => m[1]);
        return { model: 'm', effort: 'e', tokens: 10, answer: { results: titles.map((t, n) => ({ k: n + 1, ...own, ...(t.includes('invented') ? { quotes: { ...own.quotes, brand: 'made up' } } : {}) })) } };
      },
    };
    return { dataDir, options, problems, asked };
  }

  it('reads only new papers, once, and leaves them for a person', async () => {
    const { options, asked, problems } = await setup();
    const first = await findPapers(options);
    assert.deepEqual([first.to_read, first.skipped.stored, first.waiting], [2, 1, 2]);
    assert.deepEqual(first.decided, { own: 1, unsure: 1 });
    const second = await findPapers(options);
    assert.equal(second.to_read, 0);
    assert.equal(second.waiting, 2);
    assert.equal(asked.length, 1);
    assert.deepEqual(problems, []);
  });

  it('leaves out an ingredient whose name brings too many papers, and says so', async () => {
    const { options, asked } = await setup();
    const many = Array.from({ length: 41 }, (_, i) => work(`M${i}`, `KSM-66 paper ${i}`, ABSTRACT));
    const sum = await findPapers({ ...options, openAlex: { all: async () => ({ works: many, total: 41, truncated: false }) } });
    assert.deepEqual([sum.to_read, asked.length], [0, 0]);
    assert.deepEqual(sum.too_common, [{ id: 'ING002', name: 'KSM-66', papers: 41 }]);
  });

  it('reports a failed model call and reads those papers in the next run', async () => {
    const { options, problems } = await setup();
    const failed = await findPapers({ ...options, ask: async () => { throw new Error('down'); } });
    assert.equal(failed.model.left_for_next_run, 2);
    assert.equal(problems.length, 1);
    assert.equal((await findPapers(options)).waiting, 2);
  });

  it('accepts an own paper into a file, refuses an unsure one', async () => {
    const { dataDir, options } = await setup();
    await findPapers(options);
    const run = (...a) => promisify(execFile)('node', [fileURLToPath(new URL('../src/review-papers.mjs', import.meta.url)), '--data-dir', dataDir, ...a]);
    await assert.rejects(run('--accept', 'ING002|W3', '--out', join(dataDir, 'x.json')), /unsure/);
    const out = join(dataDir, 'accepted.json');
    await run('--accept', 'ING002|W1', '--reject', 'ING002|W3', '--out', out);
    const [row] = JSON.parse(await readFile(out, 'utf8'));
    assert.equal(row.externalKey, 'ING002');
    assert.equal(row.study.n_randomized, 60);
    assert.match((await run()).stdout, /0 waiting/);
  });
});

describe('OpenAlex client', () => {
  it('waits out the pace limit, stops on a refusal', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openalex-'));
    await writeFile(join(dir, 'key'), 'k\n');
    const answers = [[429, {}], [200, { meta: { count: 1 }, results: [{ id: 'W1' }] }], [403, { error: 'no' }]];
    const fetchImpl = async () => { const [status, body] = answers.shift(); return new Response(JSON.stringify(body), { status }); };
    const client = await openAlexFromKeyFile(join(dir, 'key'), { log, fetchImpl, minTimeout: 1 });
    assert.equal((await client.all('x', 5)).works.length, 1);
    await assert.rejects(client.all('x', 5), /HTTP 403/);
  });
});
