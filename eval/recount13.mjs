// Counts the one full Meko run (13) again from its links file and the hand-written answers. Offline, asks nothing.
// node eval/recount13.mjs  ->  eval/results/recount-13.json
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync } from 'node:fs';
import { expected, grid } from '../test/truth.mjs';
const run = JSON.parse(readFileSync('eval/results/meko-2026-12-29T1518.json')).runs[0], order = ['K06', 'K07', 'K12', 'K01', 'K11', 'K08', 'K03', 'K05'];
const rows = new DatabaseSync('eval/cache/meko-links.sqlite', { readOnly: true }).prepare("SELECT key, version, value FROM node WHERE kind = 'tray'").all().map(n => ({ tray: n.key.slice(5), version: n.version, ...JSON.parse(n.value) }));
const start = grid(), end = Object.assign({ ...start }, ...order.map(id => expected.changes[id].changed)), last = rows.filter(r => !rows.some(x => x.tray === r.tray && x.version > r.version));
const first = rows.filter(r => r.version === 1), again = rows.filter(r => r.version > 1), n = (list, f) => list.filter(f).length, changed = order.flatMap(id => Object.keys(expected.changes[id].changed)), now = Object.fromEntries(last.map(r => [r.tray, r])), total = t => t.input + t.output;
const old = ['0354', '0432'].flatMap(t => JSON.parse(readFileSync(`eval/results/standin-2026-12-29T${t}.json`)).runs).filter(r => r.valid).map(r => { const c = r.detail.filter(c => order.includes(c.id)), s = f => c.reduce((a, x) => a + x[f], 0); return { run: r.run, right: s('found'), search: s('foundBySearch'), tokens: s('tokens'), aiFirstPlan: r.firstPlan.shared.right }; });
const out = { run: 13, messages: order.length, trays: first.length, firstPlan: { rule: n(first, r => r.verdict === start[r.tray]), aiAlone: n(first, r => r.model === start[r.tray]), documents: run.firstPlan.documents.right },
  changes: changed.length, right: n(changed, t => (now[t].wanted ?? now[t].verdict) === end[t]), waiting: n(changed, t => now[t].wanted), reopened: again.length, unsafeAtEnd: n(last, r => r.verdict === 'S' && end[r.tray] !== 'S'),
  aiOnReopened: { right: n(again, r => r.model === end[r.tray]), saidServeButMustNot: n(again, r => r.model === 'S' && end[r.tray] !== 'S') },
  fromTheRunFileOnly: { search: run.afterChanges.foundBySearch, factsNotFound: run.memory.notFound, tokens: run.afterChanges.tokens, firstPlanTokens: total(run.firstPlan.shared), replanTokens: run.afterChanges.redoAllFromDocumentsTokens },
  timesWithFirstPlan: Math.round(10 * 9 * total(run.firstPlan.documents) / (total(run.firstPlan.shared) + run.afterChanges.tokens)) / 10, sameMessagesOnStandIn: old };
writeFileSync('eval/results/recount-13.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify(out));
