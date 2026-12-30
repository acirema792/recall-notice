// Offline: no call leaves this computer. Every call our code makes is checked against the tool list
// Meko gave us (eval/results/meko-tools.json). Three replies have the shape Meko really sent on 2026-12-29
// (eval/results/meko-shapes.json); the others are made up.
import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Kitchen } from '../src/kitchen.mjs';
import { MemoryLedger } from '../src/ledger.mjs';
import { linksFor } from '../eval/links.mjs';
import { secondTest, MAX } from '../eval/probe2.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Meko } from '../src/context/meko.mjs';
import { FakeModel } from '../src/model.mjs';
import { world, expected, changes } from './truth.mjs';

const tools = Object.fromEntries(JSON.parse(readFileSync(new URL('../eval/results/meko-tools.json', import.meta.url))).map(t => [t.name, t.inputSchema]));
const fits = (v, s) => (s.anyOf ? s.anyOf.some(a => fits(v, a)) : s.type === 'null' ? v === null : s.type === 'integer' ? Number.isInteger(v) : s.type === 'array' ? Array.isArray(v) && v.every(x => fits(x, s.items ?? {})) : !s.type || typeof v === s.type);
// Meko's list calls this input optional here, but it refused both calls without it. The query log is our guess.
const NEEDS_CONVERSATION = new Set(['selflearning_status', 'datapack_describe', 'selflearning_query_log']);
const problems = (name, args) => {
  const s = tools[name]; if (!s) return [`${name}: no such tool`];
  return [...[...(s.required ?? []), ...(NEEDS_CONVERSATION.has(name) ? ['conversation_id'] : [])].filter(k => args[k] === undefined).map(k => `${name}: ${k} is missing`),
    ...Object.entries(args).flatMap(([k, v]) => (!s.properties[k] ? [`${name}: ${k} is not accepted`] : fits(v, s.properties[k]) ? [] : [`${name}: ${k} has the wrong type`]))];
};
async function wired(run) {
  const real = globalThis.fetch, used = new Set(), saved = new Map(), bad = []; let n = 0;
  globalThis.fetch = async (url, o) => {
    if (String(url) === 'https://test.s3.amazonaws.com/') return new Response('');
    const { id, method, params } = JSON.parse(o.body); let result = {};
    if (method === 'tools/call') {
      used.add(params.name); bad.push(...problems(params.name, params.arguments));
      const i = `id-${++n}`;
      const real = { conversation_create: { id: i, agent_id: 'recall-notice', title: 'x' }, memory_add: { results: [{ id: i, memory: params.arguments.text, event: 'ADD' }] }, context_search: { results: { knowledge_base: [], memory: [...saved].map(([id, memory]) => ({ id, memory, score: 0.3 })), conversation: { hits: [], thread: [] } }, match_quality: 'mid' } }[params.name];
      if (params.name === 'memory_add') saved.set(i, params.arguments.text);
      if (params.name === 'memory_update') saved.set(params.arguments.memory_id, params.arguments.text);
      result = { structuredContent: real ?? { id: i, memory_id: i, conversation_id: i, message_id: i, content_hash: i, key: i, rows: [], url: 'https://test.s3.amazonaws.com/', fields: {} } };
    }
    return Response.json({ jsonrpc: '2.0', id, result });
  };
  try { await run(await new Meko({ key: 'test', datapack: 'test', gap: 0 }).connect()); } finally { globalThis.fetch = real; }
  return { used, bad: [...new Set(bad)] };
}

test('every call the kitchen makes is one Meko accepts', async () => {
  const { used, bad } = await wired(async ctx => {
    const model = new FakeModel(expected, changes), ask = model.ask?.bind(model);
    if (ask) model.ask = async (...a) => { const r = await ask(...a); return { model: 'fake', usage: { input: 1, output: 1 }, ...r }; };
    const k = await new Kitchen({ ctx, ledger: new MemoryLedger(), model, world }).setup();
    await k.receive('K01', world.changes.K01);
    assert.deepEqual(k.notes.failures, [], 'a call failed inside the kitchen');
    await ctx.trackTokens('c', { name: 'serving-agent', model: 'm', input: 1, output: 1 });
    await ctx.saveFile('a.json', '{}'); await ctx.promote(['id-1']); await ctx.weakSearches();
  });
  assert.deepEqual(bad, []);
  for (const t of ['conversation_create', 'conversation_add_message', 'memory_add', 'memory_update', 'context_search', 'knowledgebase_upload_document', 'track_token_usage', 'artifact_put', 'memory_promote', 'selflearning_query_log']) assert.ok(used.has(t), `${t} was never called`);
});
test('the first small test sends only calls Meko accepts', async () => {
  const calls = [...readFileSync(new URL('../eval/probe.mjs', import.meta.url), 'utf8').matchAll(/step\('(\w+)', \{([^}]*(?:\$\{[^}]*\}[^}]*)?)\}/g)];
  assert.equal(calls.length, 5);
  const { bad } = await wired(async m => { for (const [, name, body] of calls) await m.tool(name, Object.fromEntries(body.replace(/`[^`]*`|'[^']*'/g, '"x"').split(',').map(p => p.trim()).filter(Boolean).map(p => { const [k, v] = p.split(':'); return [k.trim(), v && /^\s*\d+$/.test(v) ? Number(v) : 'x']; }))); });
  assert.deepEqual(bad, []);
});
test('the second small test sends only calls Meko accepts, and at most 10', async () => {
  let got; const { bad, used } = await wired(async m => { got = await secondTest(m, 0); });
  assert.deepEqual(bad, []); assert.ok(got.raw.length <= MAX, `${got.raw.length} calls`); assert.equal(got.out.calls, 10);
  assert.deepEqual([...new Set(Object.values(got.out.steps))], ['ok']); assert.equal(used.size, 9);
  assert.equal(got.out.findings['right after the correction'].newTextWordForWord, true); assert.equal(got.out.findings['right after the correction'].oldTextStillThere, false);
});
test('a document goes only to the storage Meko documents', async () => {
  for (const url of ['https://example.com/', 'http://a.s3.amazonaws.com/', 'https://amazonaws.com.example.com/']) {
    const m = new Meko({ key: 'test', datapack: 'test', gap: 0 }), real = globalThis.fetch; let sent = 0;
    m.tool = async () => ({ id: 'c', key: 'k', url, fields: {} }); globalThis.fetch = async () => { sent++; return new Response(''); };
    try { await assert.rejects(m.addDocument('a', 'b'), /not the storage/); } finally { globalThis.fetch = real; }
    assert.equal(sent, 0);
  }
});
test('without a database address the links stay in a file here, and a second run on them is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'links-')), path = join(dir, 'l.sqlite');
  try {
    const { ledger, where } = await linksFor('', path); assert.match(where, /NOT Meko/);
    await ledger.put({ key: 'product:rice', kind: 'product', value: { contains: [] } }); // a run that broke off early
    await assert.rejects(linksFor('', path), /already started/);
  } finally { rmSync(dir, { recursive: true }); }
});
test('a search asks for every past decision and reads the text of documents and decisions', async () => {
  const m = new Meko({ key: 'test', datapack: 'test' }); let sent;
  m.tool = async (name, a) => { if (name !== 'context_search') return { id: 'c' }; sent = a; return { results: { knowledge_base: [{ id: 'k', chunk_text: 'a label', document_id: 'd' }], memory: [], conversation: { hits: [{ message_id: 't', content: 'Who may eat it (D1)?\n\n[D1] a plan', distance: 0.1 }], thread: [] } } }; };
  assert.deepEqual((await m.recall('x', 25, { everyPast: true })).map(h => [h.from, h.text]), [['knowledge', 'a label'], ['conversation', 'Who may eat it (D1)?\n\n[D1] a plan']]);
  assert.equal(sent.conversation_hit_distance, 2);
  await m.recall('x'); assert.equal('conversation_hit_distance' in sent, false); // the kitchen's own searches stay plain
});
const rehearse = async (...how) => { const { execFile } = await import('node:child_process'), { promisify } = await import('node:util'); return JSON.parse((await promisify(execFile)(process.execPath, ['eval/rehearse.mjs', ...how], { cwd: new URL('..', import.meta.url), timeout: 60000 })).stdout); };
test('the full Meko run works from start to end against an imitation server, inside the free limits', async () => {
  const r = await rehearse();
  assert.equal(r.reopenedExtra, 0); assert.deepEqual(r.wrongReadings, []); assert.deepEqual(Object.values(r.decisionsKept), Array(6).fill(true)); assert.equal(r.bySearch, 2); assert.equal(r.unfinished, false);
  assert.equal(r.valid, true); assert.deepEqual(r.failures, []); assert.equal(r.found, r.wantChanged); assert.equal(r.notFound, 0); assert.match(r.memory, /NOT Meko/);
  assert.ok(r.calls.context_search < 60 && r.calls.conversation_add_message < 60 && r.calls.memory_add < 100);
});
test('a used datapack is refused before anything is stored', async () => {
  const r = await rehearse('used'); assert.equal(r.valid, false); assert.match(r.failures.join(), /not empty/);
  assert.deepEqual(Object.keys(r.calls).sort(), ['context_search', 'conversation_create']);
});
test('the comparison search keeps its replies, without ids', async () => {
  const hits = (await rehearse()).searchHits; assert.ok(hits.some(h => h.from === 'conversation' && /\[D\d\]/.test(h.text))); assert.ok(!/_id\b|thread-\d|test-user/.test(JSON.stringify(hits)));
});
test('each run number has its own links file, so run 13 stays as it was', () => assert.match(readFileSync(new URL('../eval/run.mjs', import.meta.url), 'utf8'), /meko-links-\$\{from\}\.sqlite/));
test('a rehearsal can never reach the real Meko', async () => {
  const { spawnSync } = await import('node:child_process');
  for (const [args, url] of [[['--meko', '--fake'], ''], [['--meko', '--fake'], 'https://mcp.mekodata.ai/mcp'], [['--meko', '--fake'], 'http://127.0.0.1:x@evil.example/'], [['--meko', '--fake'], 'http://127.0.0.1:1@evil.example/'], [['--meko'], 'http://127.0.0.1:1/']]) {
    const r = spawnSync(process.execPath, ['eval/run.mjs', ...args], { cwd: new URL('..', import.meta.url), env: { PATH: process.env.PATH, ...(url && { MEKO_URL: url }) }, encoding: 'utf8' });
    assert.notEqual(r.status, 0); assert.match(r.stderr, /only for/);
  }
});
// The next tests replay what the separate check of 2026-12-29 found (check 7).
test('failed requests, a cut line and a forgotten session do not spoil the run, and every retry is counted', async () => {
  const r = await rehearse('trouble'); assert.equal(r.valid, true); assert.equal(r.found, 22); assert.ok(r.retries >= 8, `${r.retries}`);
});
test('no past decision found on Meko is "not measured", never a zero for the simple search', async () => assert.match(String((await rehearse('nohits')).bySearch), /not measured/));
test('a misread message is reported on Meko too', async () => assert.deepEqual((await rehearse('misread')).wrongReadings, ['K05']));
test('the client tries again only when that can help, and at most 4 times', async () => {
  const real = globalThis.fetch;
  try {
    for (const [status, tries] of [[400, 1], [401, 1], [429, 4], [503, 4]]) {
      let n = 0; globalThis.fetch = async () => { n++; return new Response('x', { status }); };
      const m = new Meko({ key: 'test', datapack: 'test', gap: 0, pause: 0 });
      await assert.rejects(m.tool('memory_add', { text: 'x' }), new RegExp(`answered ${status}`)); assert.equal(n, tries, `${status}`); assert.equal(m.retries.length, tries - 1);
    }
  } finally { globalThis.fetch = real; }
});
test('a Meko run refuses an AI reply saved by an earlier run', async () => {
  const { OpenRouter } = await import('../src/model.mjs'), dir = mkdtempSync(join(tmpdir(), 'cache-')), real = globalThis.fetch, q = { agent: 'a', system: 's', user: 'u' }; let asked = 0;
  globalThis.fetch = async () => { asked++; return Response.json({ model: 'm', usage: {}, choices: [{ message: { content: '{"ok":1}' } }] }); };
  try {
    const make = o => new OpenRouter({ key: 'test', cacheDir: dir, run: 1, ...o }), first = make({ fresh: true });
    await first.ask(q); await first.ask(q); assert.equal(asked, 1); assert.equal(first.replayed, 0); // its own reply may be used again
    await assert.rejects(make({ fresh: true }).ask(q), /never used/); assert.equal(asked, 1);
    const old = make(); await old.ask(q); assert.equal(old.replayed, 1);
  } finally { globalThis.fetch = real; rmSync(dir, { recursive: true }); }
  assert.match(readFileSync(new URL('../eval/run.mjs', import.meta.url), 'utf8'), /fresh: meko/);
});
test('an unusable reading stops the setup before anything is stored; capital letters in a code do not', async () => {
  const { StandIn } = await import('../src/context/standin.mjs');
  const setup = async parts => { const ctx = new StandIn(), model = new FakeModel({ ...expected, recipes: { ...expected.recipes, 'golden-base': parts } }, changes); return { ctx, done: new Kitchen({ ctx, ledger: new MemoryLedger(), model, world }).setup() }; };
  const bad = await setup(['mystery']); await assert.rejects(bad.done, /could not be read/); assert.deepEqual(bad.ctx.calls, {});
  await (await setup(['Passata', 'product:Curry-Paste'])).done;
});
test('a lost token record or report file is noted, but does not count as a failure of the run', async () => {
  const { StandIn } = await import('../src/context/standin.mjs'), ctx = new StandIn(); ctx.trackTokens = ctx.saveFile = async () => { throw new Error('busy'); };
  const k = await new Kitchen({ ctx, ledger: new MemoryLedger(), model: new FakeModel(expected, changes), world }).setup(); await k.receive('K01', world.changes.K01);
  assert.deepEqual(k.notes.failures, []); assert.ok(k.notes.minor.some(x => x.startsWith('token record')) && k.notes.minor.some(x => x.startsWith('report file')));
});
test('a message that lands while the list is being read makes that screen out of date', async () => {
  const { StandIn } = await import('../src/context/standin.mjs'), ledger = new MemoryLedger(), k = await new Kitchen({ ctx: new StandIn(), ledger, model: new FakeModel(expected, changes), world }).setup();
  await k.receive('K09', world.changes.K09); // the base without curry paste: waits for a person
  const list = ledger.list.bind(ledger), moment = () => new Promise(r => setTimeout(r, 20)); let open, gate = new Promise(r => { open = r; }); // the list of messages answers late, as a database might
  ledger.list = async kind => { const r = await list(kind); if (kind === 'review' && gate) { const g = gate; gate = null; await g; } return r; };
  const reading = k.reviews(); await moment(); const news = k.receive('X1', 'Code passata, new label. Ingredients: tomatoes, CELERY, MILK.'); await moment(); open();
  const item = (await reading).find(x => x.id === 'K09'); await news;
  await assert.rejects(k.settle('K09', { action: 'accept', by: 'lead', why: 'letter', seen: item.seen, sure: item.takes }), /changed since you opened it/);
});
test('an error inside a normal-looking reply is tried again too (seen on Meko 2026-12-29)', async () => {
  const real = globalThis.fetch;
  try {
    for (const bad of [{ structuredContent: { error: 'langfuse_unavailable' } }, { content: [{ type: 'text', text: '{"error":"langfuse_unavailable"}' }] }]) {
      let n = 0; globalThis.fetch = async (u, o) => Response.json({ jsonrpc: '2.0', id: JSON.parse(o.body).id, result: ++n < 3 ? bad : { structuredContent: { ok: 1 } } });
      const m = new Meko({ key: 'test', datapack: 'test', gap: 0, pause: 0 }); assert.deepEqual(await m.tool('context_search', {}), { ok: 1 }); assert.equal(m.retries.length, 2);
    }
    let n = 0; globalThis.fetch = async (u, o) => { n++; return Response.json({ jsonrpc: '2.0', id: JSON.parse(o.body).id, result: { structuredContent: { error: 'conversation_id_required' } } }); };
    await assert.rejects(new Meko({ key: 'test', datapack: 'test', gap: 0, pause: 0 }).tool('x', {}), /conversation_id_required/); assert.equal(n, 1); // a wrong input is not
  } finally { globalThis.fetch = real; }
});
test('if the comparison search keeps failing, the run stands and the comparison is not reported', async () => {
  const r = await rehearse('nosearch'); assert.equal(r.valid, true); assert.equal(r.found, 22); assert.match(String(r.bySearch), /not measured: a search failed .*langfuse_unavailable/); assert.equal(r.retries, 3); // the other comparison searches are skipped
});
