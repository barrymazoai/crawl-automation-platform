// node src/review-papers.mjs --data-dir <dir>                                  the papers waiting for a person
// node src/review-papers.mjs --data-dir <dir> --accept <id,id> [--reject <id,id>] --out <file.json>
//
// An accepted paper goes to <file.json>, which Supply Smart's packages/product-db/scripts/add-reviewed-studies.ts
// loads (dry run first, then --apply). A rejected one is never shown again. An "unsure" one cannot be accepted
// as it stands: its record would be counted wrongly, so read the paper and add it by hand, or reject it.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { reviewedStudy } from './paper-rules.mjs';
import { readJsonl, statePath, writeJson, writeJsonl } from './lib/state.mjs';

const { values: args } = parseArgs({
  options: {
    'data-dir': { type: 'string', default: process.env.INGREDIENT_INTEL_DATA_DIR },
    accept: { type: 'string', default: '' },
    reject: { type: 'string', default: '' },
    out: { type: 'string' },
  },
});
if (!args['data-dir']) throw new Error('--data-dir (or INGREDIENT_INTEL_DATA_DIR) is required');
const file = statePath(resolve(args['data-dir']), 'papers-review.jsonl');
const rows = await readJsonl(file);
const waiting = new Map(rows.filter((r) => r.status === 'waiting').map((r) => [r.id, r]));
const ids = (value) => value.split(',').map((v) => v.trim()).filter(Boolean);
const accept = ids(args.accept);
const reject = ids(args.reject);

if (!accept.length && !reject.length) {
  for (const r of waiting.values()) {
    console.log(`\n${r.id}  ${r.ingredient}  [${r.decision}]  ${r.paper.pub_date}  ${r.paper.journal ?? '-'}\n  ${r.paper.title}\n  ${r.paper.url}`);
    if (r.decision === 'own') console.log(`  ${r.answer.design}; n ${r.answer.n_randomized ?? r.answer.n_completed ?? '-'}; ${r.answer.daily_dose_text ?? 'dose -'}; ${r.answer.outcome_direction ?? '-'}\n  ${r.answer.conclusion}\n  "${r.answer.quotes.brand}"`);
    else console.log(`  ${r.problems.join('; ') || r.answer.why}`);
  }
  console.log(`\n${waiting.size} waiting`);
} else {
  const unknown = [...accept, ...reject].filter((id) => !waiting.has(id));
  if (unknown.length) throw new Error(`not waiting: ${unknown.join(', ')}`);
  const both = accept.filter((id) => reject.includes(id));
  if (both.length) throw new Error(`accepted and rejected: ${both.join(', ')}`);
  const unsure = accept.filter((id) => waiting.get(id).decision !== 'own');
  if (unsure.length) throw new Error(`unsure, cannot be accepted as they stand: ${unsure.join(', ')}`);
  if (accept.length && !args.out) throw new Error('--out <file.json> is required with --accept');
  if (accept.length)
    await writeJson(
      resolve(args.out),
      accept.map((id) => {
        const r = waiting.get(id);
        return reviewedStudy({ externalKey: r.external_key, paper: r.paper, answer: r.answer, runId: r.run_id, decidedBy: r.decided_by });
      }),
    );
  const at = new Date().toISOString();
  for (const id of accept) Object.assign(waiting.get(id), { status: 'accepted', reviewed_at: at });
  for (const id of reject) Object.assign(waiting.get(id), { status: 'rejected', reviewed_at: at });
  await writeJsonl(file, rows);
  console.log(`accepted ${accept.length}${accept.length ? ` → ${resolve(args.out)}` : ''}, rejected ${reject.length}, still waiting ${waiting.size - accept.length - reject.length}`);
}
