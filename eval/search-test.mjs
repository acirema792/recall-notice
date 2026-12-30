// Which question finds a dish's own fact on Meko? Searches only, at most 15 requests, over the facts run 13 left there.
// Written before the first search. Pass rule: a way of asking passes only if it returns the dish's current fact, saying
// what the ledger says, for every dish it was tried on. "old" is the question run 13 used.
//   MEKO_THREAD=<an existing thread> node --env-file=.env eval/search-test.mjs   ->  eval/results/meko-search-test.json
import { DatabaseSync } from 'node:sqlite';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Meko } from '../src/context/meko.mjs';
export const MAX = 15, OUT = 'eval/results/meko-search-test.json';
export const WAYS = {
  old: { limit: 25, dishes: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'], ask: d => `mix ${d} contains may contain` },
  name: { limit: 25, dishes: ['D1', 'D2', 'D3', 'D4', 'D5', 'D6'], ask: (d, name) => `What does ${name} (${d}) contain, and what may it contain?` },
  more: { limit: 100, dishes: ['D3', 'D4', 'D6'], ask: d => `mix ${d} contains may contain` }, // the old question, with room for every fact
};
const words = s => s.split(', ').filter(x => x !== 'nothing').sort().join();
export function judge(hits, key, node) {
  const memory = hits.filter(h => h.from === 'memory'), v = node.value.safe ?? node.value, at = memory.findIndex(h => h.text.startsWith(`[${key} v${node.version}] `)), text = memory[at]?.text;
  return { found: at >= 0 && words(text.match(/Contains ([^.]*)\./)?.[1] ?? '?') === [...v.contains].sort().join() && words(text.match(/May contain ([^.]*)\./)?.[1] ?? '?') === v.may.filter(a => !v.contains.includes(a)).sort().join(),
    place: at < 0 ? null : at + 1, facts: memory.length, oldVersion: memory.some(h => h.text.startsWith(`[${key} v`) && !h.text.startsWith(`[${key} v${node.version}] `)) };
}
export async function searchTest(m, nodes, names, save = () => {}) {
  const out = { date: new Date().toISOString(), stopped: null, searches: [] };
  try {
    for (const [way, w] of Object.entries(WAYS)) for (const d of w.dishes) {
      const query = w.ask(d, names[d]), hits = await m.recall(query, w.limit);
      out.searches.push({ way, dish: d, query, limit: w.limit, ...judge(hits, `mix:${d}`, nodes[`mix:${d}`]), hits: hits.map(h => ({ from: h.from, score: h.score, text: h.text.slice(0, 200) })) }); save(out);
    }
  } catch (e) { out.stopped = e.message; }
  out.summary = Object.fromEntries(Object.entries(WAYS).map(([way, w]) => { const s = out.searches.filter(x => x.way === way), n = s.filter(x => x.found).length; return [way, { found: n, of: w.dishes.length, asked: s.length, pass: n === w.dishes.length, places: s.map(x => `${x.dish} ${x.place ?? '-'}/${x.facts}`).join(', ') }]; }));
  out.retries = m.retries ?? []; save(out); return out;
}
export const ledgerNow = file => { const o = {}; for (const n of new DatabaseSync(file, { readOnly: true }).prepare('SELECT key, version, value FROM node ORDER BY version').all()) o[n.key] = { version: n.version, value: JSON.parse(n.value) }; return o; };
// Nothing but searches may leave this script, and never more than MAX of them, tries again included.
export function guard(real) {
  let sent = 0;
  return async (url, o) => {
    const b = JSON.parse(o.body); if (!['initialize', 'notifications/initialized'].includes(b.method)) { if (b.method !== 'tools/call' || b.params.name !== 'context_search') throw new Error(`refused: ${b.params?.name ?? b.method}`); if (++sent > MAX) throw new Error(`refused: more than ${MAX} searches`); }
    return real(url, o);
  };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (existsSync(OUT)) throw new Error(`${OUT} exists: a second test needs its own file`);
  const thread = process.env.MEKO_THREAD; if (!thread) throw new Error('MEKO_THREAD is empty: a new thread would store something');
  const world = JSON.parse(readFileSync('world/docs.json')), names = Object.fromEntries(Object.entries(world.recipes).map(([k, r]) => [k, r.name]));
  globalThis.fetch = guard(globalThis.fetch);
  const m = new Meko({ key: process.env.MEKO_API_KEY, datapack: process.env.MEKO_DATAPACK_ID, caps: { searches: MAX } }); m.openThread = async () => thread;
  const out = await searchTest(await m.connect(), ledgerNow('eval/cache/meko-links.sqlite'), names, o => writeFileSync(OUT, JSON.stringify(o, null, 1)));
  console.log(JSON.stringify({ stopped: out.stopped, retries: out.retries, ...out.summary }, null, 1));
}
