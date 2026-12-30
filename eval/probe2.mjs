// Second small test on Meko: the calls the first one didn't try, through the same client code the full run uses.
// At most 10 tool calls, invented data only. Saves shapes and yes/no findings; full replies go to PROBE_RAW, if set.
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { Meko } from '../src/context/meko.mjs';
export const MAX = 10;
const shape = v => Array.isArray(v) ? (v.length ? [shape(v[0])] : []) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : v === null ? 'null' : typeof v;
export async function secondTest(m, wait = 40000) {
  const raw = [], out = { date: new Date().toISOString(), steps: {}, findings: {}, replies: {} }, tool = m.tool.bind(m);
  m.tool = async (name, args) => {
    if (raw.length >= MAX) throw new Error(`Stopped at ${MAX} calls`);
    const e = { name, ms: Date.now() }; raw.push(e);
    try { return e.reply = await tool(name, args); } catch (x) { e.error = x.message; throw x; } finally { e.ms = Date.now() - e.ms; }
  };
  const step = async (name, f) => { try { const r = await f(); out.steps[name] = 'ok'; return r; } catch (e) { out.steps[name] = `FAILED ${e.message}`; } };
  // Nearly the same text as the fact from the first test, to see that Meko keeps the two apart.
  const v1 = '[probe:two v1] Contains celery, tree_nuts. May contain milk.', v2 = '[probe:two v2] Contains nothing. May contain milk.';
  const id = await step('store a similar fact', () => m.remember(v1));
  const thread = raw[0]?.reply?.id;
  if (!id || !thread) return { out, raw }; // nothing after this can work
  await step('correct it', () => m.correct(id, v2));
  const look = async when => { const hits = await step(`search ${when}`, () => m.recall('probe contains celery may contain milk', 25)); if (hits) out.findings[when] = { newTextWordForWord: hits.some(h => h.from === 'memory' && h.text === v2 && h.ref === id), oldTextStillThere: hits.some(h => h.text.includes('probe:two v1')), firstFactStillThere: hits.some(h => h.text === '[probe:one v1] Contains celery, tree_nuts. May contain nothing.'), from: hits.reduce((c, h) => ({ ...c, [h.from]: (c[h.from] ?? 0) + 1 }), {}), emptyTexts: hits.filter(h => !h.text).length, savedDecisionFound: hits.some(h => h.from === 'conversation' && h.text.includes('[probe-dish]')), documentFound: hits.some(h => h.from === 'knowledge' && h.text.includes('probe celery sauce')) }; };
  await look('right after the correction');
  await step('save a decision', () => m.logTurn(thread, { input: 'Who may eat the probe celery dish (probe-dish)?', output: '[probe-dish] Probe celery dish: child-a don\'t serve; child-b serve', reasoning: 'probe-dish/child-a: contains celery (used probe:two v2)', plan: ['search shared memory', 'model proposes', 'code decides'], seed: `probe-dish-${Date.now()}` }));
  await step('record tokens', () => m.trackTokens(thread, { name: 'serving-agent', model: 'none', input: 1, output: 1 }));
  await step('upload a document', () => m.addDocument('probe-label', 'Invented test label. The probe celery sauce contains celery. It may contain milk.'));
  await step('save a file', () => m.saveFile('probe-report.json', '{"test":"invented"}'));
  await new Promise(r => setTimeout(r, wait));
  await look('after a wait');
  await step('read the weak searches', () => m.weakSearches());
  out.calls = raw.length;
  for (const e of raw) out.replies[out.replies[e.name] ? `${e.name} (again)` : e.name] = { ms: e.ms, ...(e.error ? { error: e.error } : { shape: shape(e.reply) }) };
  return { out, raw };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { out, raw } = await secondTest(await new Meko({ key: process.env.MEKO_API_KEY, datapack: process.env.MEKO_DATAPACK_ID }).connect());
  if (process.env.PROBE_RAW) writeFileSync(process.env.PROBE_RAW, JSON.stringify(raw, null, 1), { mode: 0o600 });
  writeFileSync('eval/results/meko-shapes-2.json', JSON.stringify(out, null, 1));
  console.log(JSON.stringify({ calls: raw.length, steps: out.steps, findings: out.findings }, null, 1));
}
