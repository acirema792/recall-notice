// First step with a real Meko key: record tool names and the SHAPE of replies (field names and types, no values),
// and whether our own text comes back from a search word for word. The kitchen drops any memory that doesn't.
// 5 tool calls. The full replies go to the private file named in PROBE_RAW, if set; the results folder gets shapes only.
import { mkdirSync, writeFileSync } from 'node:fs';
import { Meko } from '../src/context/meko.mjs';
const shape = v => Array.isArray(v) ? (v.length ? [shape(v[0])] : []) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)])) : typeof v;
const m = await new Meko({ key: process.env.MEKO_API_KEY, datapack: process.env.MEKO_DATAPACK_ID }).connect();
const out = { tools: Object.fromEntries((await m.rpc('tools/list', {})).tools.map(t => [t.name, Object.keys(t.inputSchema?.properties ?? {})])), replies: {} };
const raw = {}, pickId = r => r?.conversation_id ?? r?.id ?? r?.conversation?.conversation_id ?? r?.conversation?.id;
const step = async (name, args) => { try { const r = raw[name] = await m.tool(name, args); out.replies[name] = shape(r); return r; } catch (e) { out.replies[name] = `ERROR ${e.message}`; } };
const conversation_id = pickId(await step('conversation_create', { title: 'probe', session_id: `probe-${Date.now()}` }));
if (process.env.PROBE_RAW) writeFileSync(process.env.PROBE_RAW, JSON.stringify(raw, null, 1), { mode: 0o600 });
if (!conversation_id) { console.log(JSON.stringify(out.replies, null, 1)); throw new Error('No conversation id found in the first reply. Stopped after 1 call.'); }
const text = '[probe:one v1] Contains celery, tree_nuts. May contain nothing.';
await step('memory_add', { text, conversation_id });
out.sameTextBack = JSON.stringify(await step('context_search', { query: 'probe contains celery', limit: 5, conversation_id }) ?? null).includes(text); // false may also mean: not searchable yet
await step('selflearning_status', { conversation_id });
await step('datapack_describe', { conversation_id });
if (process.env.PROBE_RAW) writeFileSync(process.env.PROBE_RAW, JSON.stringify(raw, null, 1), { mode: 0o600 });
mkdirSync('eval/results', { recursive: true });
writeFileSync('eval/results/meko-shapes.json', JSON.stringify(out, null, 1));
console.log(JSON.stringify(out.replies, null, 1), '\nOur text came back word for word:', out.sameTextBack, '\n', Object.keys(out.tools).length, 'tools. Saved to eval/results/meko-shapes.json');
