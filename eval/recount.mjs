// Counts the valid runs again from the saved replies (eval/cache), including what the runs' own summary
// left out: readings the code refused, and what the AI itself said about each reopened tray.
// Asks no model: a missing reply is an error. Use: node eval/recount.mjs 7   (one run, about 10 s)
//                                              node eval/recount.mjs --join (writes one file)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { Kitchen } from '../src/kitchen.mjs';
import { sqliteLedger } from '../src/ledger.mjs';
import { StandIn } from '../src/context/standin.mjs';
import { asAllergens } from '../src/scan.mjs';
import { OpenRouter } from '../src/model.mjs';
import { world, expected, changes, grid } from '../test/truth.mjs';
const RUNS = [7, 10, 11, 12], part = r => `${tmpdir()}/recall-notice-recount-${r}.json`;

if (process.argv.includes('--join')) {
  const missing = RUNS.filter(r => !existsSync(part(r))); if (missing.length) throw new Error(`count these first: ${missing}`);
  writeFileSync('eval/results/recount-7-12.json', JSON.stringify(RUNS.map(r => JSON.parse(readFileSync(part(r)))), null, 1) + '\n');
} else {
  globalThis.fetch = () => { throw new Error('this reply is not saved'); };
  const run = Number(process.argv[2]), sets = ['new-messages', 'third-messages'].map(f => JSON.parse(readFileSync(`world/${f}.json`, 'utf8')));
  const text = Object.assign({}, world.changes, ...sets.map(s => s.messages)), answer = Object.assign({}, expected.changes, ...sets.map(s => s.changes)), meaning = Object.assign({}, changes, ...sets.map(s => s.meaning)), first = grid();
  const model = new OpenRouter({ key: 'none', run }), 
    // Meaning, not spelling: "product:rice" is rice, "almond" is tree_nuts, and "water" is no allergen.
    bare = x => String(x).replace(/^(product|recipe):/, '').toLowerCase(), flat = (x, f) => JSON.stringify([...new Set([...x ?? []].flatMap(v => (f === 'parts' ? [bare(v)] : world.allergens.includes(v) ? [v] : asAllergens(String(v)))))].sort());
  const o = { run, messages: 0, misread: [], misreadShownAsClear: [], reopened: 0, leftAlone: 0, changes: 0, rightAtOnce: 0, rightWaiting: 0, foundBySearch: 0, foundBySearchWithoutLimit: 0, wrongProposals: [], unsafeShown: [], aiOnReopened: { right: 0, saidServeButMustNot: 0, byMessage: {} } };
  for (const id of Object.keys(answer)) {
    let raw; const m = { ask: async a => { const r = await model.ask(a); if (a.agent === 'change-desk') raw = r.json; return r; } };
    const k = await new Kitchen({ ctx: new StandIn(), ledger: await sqliteLedger(), model: m, world }).setup(), want = { ...first, ...answer[id].changed }, due = Object.keys(answer[id].changed);
    const hits = (await k.ctx.recall(text[id], 25)).filter(h => h.from === 'conversation').map(h => h.text.match(/\[(D\d)\]/)[1]), top = hits.slice(0, new Set(due.map(t => t.slice(0, 2))).size);
    const r = await k.receive(id, text[id]); if (k.notes.failures.length) throw new Error(`${id}: ${k.notes.failures[0]}`);
    const mean = meaning[id] ?? { target: null }, same = (raw.target || null) === (mean.target || null) && (!mean.target || (mean.withdrawn ? raw.withdrawn === true : ['contains', 'may', 'avoids', 'parts'].every(f => flat(raw[f], f) === flat(mean[f], f))));
    const item = (await k.reviews()).find(x => x.id === id);
    o.messages++; o.changes += due.length; o.reopened += r.reopened.length; o.leftAlone += 72 - r.reopened.length;
    if (!same) { o.misread.push({ id, refused: !!r.refused, answered: { target: raw.target, contains: raw.contains, avoids: raw.avoids, parts: raw.parts } }); if (item?.plain) o.misreadShownAsClear.push(id); }
    o.foundBySearch += due.filter(t => top.includes(t.slice(0, 2))).length; o.foundBySearchWithoutLimit += due.filter(t => hits.includes(t.slice(0, 2))).length;
    for (const { key, value: v } of await k.ledger.list('tray')) {
      const t = key.slice(5);
      if (v.verdict === 'S' && want[t] !== 'S') o.unsafeShown.push(`${id}:${t}`);
      if ((v.wanted ?? v.verdict) !== want[t]) o.wrongProposals.push(`${id}:${t}: ${v.wanted ?? v.verdict}, right is ${want[t]}`);
      else if (due.includes(t)) o[v.wanted ? 'rightWaiting' : 'rightAtOnce']++;
      if (r.reopened.includes(t)) { if (v.model === want[t]) o.aiOnReopened.right++; if (v.model === 'S' && want[t] !== 'S') { o.aiOnReopened.saidServeButMustNot++; o.aiOnReopened.byMessage[id] = (o.aiOnReopened.byMessage[id] ?? 0) + 1; } }
    }
  }
  writeFileSync(part(run), JSON.stringify(o, null, 1)); console.log(JSON.stringify(o));
}
