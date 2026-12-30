// Scores the documents-only method again from the saved replies of real runs (eval/cache), whatever form
// a reply has. Asks no model: a missing reply is an error. The runs' own files stay as they were written.
import { writeFileSync } from 'node:fs';
import { OpenRouter } from '../src/model.mjs';
import { serveFromDocuments } from '../src/agents.mjs';
import { world, expected, grid } from '../test/truth.mjs';

// {"trays":[{child,verdict}]}, {"children":[...]}, {"ana":"S"} and {"ana":{verdict}} are all answers.
export const answers = (j, out = {}) => {
  if (Array.isArray(j)) for (const x of j) answers(x, out);
  else if (j && typeof j === 'object') {
    if (typeof j.child === 'string' && typeof j.verdict === 'string') out[j.child.toLowerCase()] = j.verdict;
    else for (const [k, v] of Object.entries(j)) { if (k.toLowerCase() in expected.avoids) out[k.toLowerCase()] = v?.verdict ?? v; else answers(v, out); }
  }
  return out;
};

if (process.argv[1]?.endsWith('documents.mjs')) {
  globalThis.fetch = () => { throw new Error('this reply is not saved'); };
  const want = grid(), t = Object.keys(want), rows = [];
  const base = [...Object.entries(world.labels), ...Object.entries(world.recipes).map(([k, r]) => [k, r.text]), ...Object.entries(world.notes)].map(([id, text]) => ({ id, text }));
  for (let run = 4; run <= 12; run++) {
    const model = new OpenRouter({ key: 'none', run }), told = run >= 7, docs = told ? [...base, { id: 'flatbread', text: 'No label on file for code flatbread.' }] : base, got = {};
    let tokens = 0;
    for (const [d, r] of Object.entries(world.recipes)) if (/^D\d/.test(d)) { const a = await serveFromDocuments(model, r.name, r.text, expected.children, docs); tokens += a.usage.input + a.usage.output; for (const [c, v] of Object.entries(answers(a.json))) got[`${d}/${c}`] = v; }
    rows.push({ run, toldFlatbreadHasNoLabel: told, right: t.filter(x => got[x] === want[x]).length, of: t.length, unsafe: t.filter(x => got[x] === 'S' && want[x] !== 'S'), otherWrong: t.filter(x => got[x] !== want[x] && !(got[x] === 'S' && want[x] !== 'S')), tokens });
  }
  writeFileSync('eval/results/documents-from-saved-replies.json', JSON.stringify(rows, null, 1) + '\n');
  for (const r of rows) console.log(r.run, r.right, 'unsafe', r.unsafe.join(' ') || 0, 'other', r.otherWrong.join(' ') || 0, r.tokens);
}
