// Counts the two full Meko runs (13 and 14) again, side by side, from their links files, run files and the
// hand-written answers. Offline, asks nothing. node eval/recount14.mjs  ->  eval/results/recount-14.json
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { expected, grid } from '../test/truth.mjs';
const order = ['K06', 'K07', 'K12', 'K01', 'K11', 'K08', 'K03', 'K05'], changesOf = id => expected.changes[id].changed;
const n = (list, f) => list.filter(f).length, total = t => t.input + t.output, start = grid(), end = Object.assign({ ...start }, ...order.map(changesOf));
const changed = order.flatMap(id => Object.keys(changesOf(id)));

function count(file, links) {
  const run = JSON.parse(readFileSync(file)).runs[0];
  const rows = new DatabaseSync(links, { readOnly: true }).prepare("SELECT key, version, value FROM node WHERE kind = 'tray'").all().map(x => ({ tray: x.key.slice(5), version: x.version, ...JSON.parse(x.value) }));
  const first = rows.filter(r => r.version === 1), again = rows.filter(r => r.version > 1), last = rows.filter(r => !rows.some(x => x.tray === r.tray && x.version > r.version)), now = Object.fromEntries(last.map(r => [r.tray, r]));
  // The simple search, counted again from the saved replies: it picks as many dishes as really change, in the order Meko returned them.
  const facts = saved => saved ? run.detail.reduce((s, c) => { const want = Object.keys(changesOf(c.id)), size = new Set(want.map(t => t.slice(0, 2))).size, pick = new Set(); for (const h of c.searchHits) { const d = h.from === 'memory' && h.text.match(/^\[(?:recipe|mix):(D\d) /)?.[1]; if (d && pick.size < size) pick.add(d); } return s + n(want, t => pick.has(t.slice(0, 2))); }, 0) : null;
  const saved = run.detail.every(c => c.searchHits); let search = null;
  if (saved) { search = 0; for (const c of run.detail) { const want = Object.keys(changesOf(c.id)), dishes = new Set(want.map(t => t.slice(0, 2))), pick = new Set(); for (const h of c.searchHits) { const d = h.from === 'conversation' && h.text.match(/[[(](D\d)[\])]/)?.[1]; if (d && pick.size < dishes.size) pick.add(d); } search += n(want, t => pick.has(t.slice(0, 2))); } }
  return { rows, run: run.run, valid: run.valid, trays: first.length, firstPlan: { rule: n(first, r => r.verdict === start[r.tray]), aiAlone: n(first, r => r.model === start[r.tray]) },
    changes: changed.length, right: n(changed, t => (now[t].wanted ?? now[t].verdict) === end[t]), waiting: n(changed, t => now[t].wanted), reopened: again.length, unsafeAtEnd: n(last, r => r.verdict === 'S' && end[r.tray] !== 'S'),
    // Two ways to score the AI alone on reopened trays. "right": against the final answer. "sameAsShown": against what the
    // product shows meanwhile. They differ on the trays that wait for a person, where the AI too was given the old fact.
    aiOnReopened: { right: n(again, r => r.model === end[r.tray]), final: n(again, r => !r.wanted), rightOfFinal: n(again, r => !r.wanted && r.model === end[r.tray]), sameAsShown: n(again, r => r.model === r.verdict), saidServeButMustNot: again.filter(r => r.model === 'S' && end[r.tray] !== 'S').map(r => r.tray).sort() },
    simpleSearch: { inRunFile: run.afterChanges.foundBySearch, countedAgain: search, orStoredFacts: run.afterChanges.foundInFacts, orStoredFactsCountedAgain: facts(saved) },
    fromTheRunFileOnly: { documentsRight: run.firstPlan.documents.right, factsNotFound: run.memory.notFound, tokens: run.afterChanges.tokens, firstPlanTokens: total(run.firstPlan.shared), documentsTokens: total(run.firstPlan.documents), replanTokens: run.afterChanges.redoAllFromDocumentsTokens, searches: run.memoryCalls.searches, retries: run.retries.length },
    timesWithFirstPlan: Math.round(10 * 9 * total(run.firstPlan.documents) / (total(run.firstPlan.shared) + run.afterChanges.tokens)) / 10 };
}
const out = [count('eval/results/meko-2026-12-29T1518.json', 'eval/cache/meko-links.sqlite'), count('eval/results/meko-2026-12-30T0020.json', 'eval/cache/meko-links-14.sqlite')];
// Question by question (a dish at one version is one question to the AI): where did its answers differ between the runs?
const [a, b] = out.map(o => { const q = {}; for (const r of o.rows) (q[`${r.tray.slice(0, 2)} v${r.version}`] ??= {})[r.tray] = r; delete o.rows; return q; }), rightNow = r => r.model === r.verdict;
const differ = Object.keys(a).filter(q => Object.keys(a[q]).some(t => a[q][t].model !== b[q][t].model)).sort(), trays = qs => qs.flatMap(q => Object.keys(a[q]).map(t => [a[q][t], b[q][t]])), kept = Object.keys(a).filter(q => !differ.includes(q));
out.push({ questions: Object.keys(a).length, answersDiffer: { questions: differ, trays: trays(differ).length, sameAsRule: [n(trays(differ), ([x]) => rightNow(x)), n(trays(differ), ([, y]) => rightNow(y))] }, answersTheSame: { questions: kept.length, trays: trays(kept).length, sameAsRule: n(trays(kept), ([x]) => rightNow(x)) } });
writeFileSync('eval/results/recount-14.json', JSON.stringify(out, null, 1)); for (const o of out) console.log(JSON.stringify(o));
