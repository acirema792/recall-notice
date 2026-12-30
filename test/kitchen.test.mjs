import { readFileSync } from 'node:fs';
// All tests use the FAKE model and the stand-in: they check our code, not an AI and not Meko.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Kitchen } from '../src/kitchen.mjs';
import { MemoryLedger, sqliteLedger } from '../src/ledger.mjs';
import { StandIn } from '../src/context/standin.mjs';
import { FakeModel } from '../src/model.mjs';
import { createHash } from 'node:crypto';
import { shaPlain, verify } from '../src/receipt.mjs';
import { world, expected, changes, grid, atScreen } from './truth.mjs';
import { answers } from '../eval/documents.mjs';
const yes = (k, by, why = 'letter from the hospital') => k.settle('K10', { action: 'accept', by, why, sure: true });

const make = async (ledger = new MemoryLedger(), ch = changes) => atScreen(await new Kitchen({ ctx: new StandIn(), ledger, model: new FakeModel(expected, ch), world }).setup());
const verdicts = async k => Object.fromEntries((await k.ledger.list('tray')).map(n => [n.key.slice(5), n.value.wanted ?? n.value.verdict]));

test('first plan matches the 72 hand-written answers', async () => assert.deepEqual(await verdicts(await make()), Object.fromEntries(Object.entries(grid()).sort())));

for (const [name, open] of [['memory', () => new MemoryLedger()], ['SQL', () => sqliteLedger()]])
  for (const [id, want] of Object.entries(expected.changes))
    test(`${id} on the ${name} ledger: ${want.why}`, async () => {
      const k = await make(await open()), r = await k.receive(id, world.changes[id]);
      assert.equal(r.reopened.length, want.recheck);
      assert.deepEqual(Object.fromEntries(Object.entries(r.changed).map(([t, c]) => [t, c.to]).sort()), Object.fromEntries(Object.entries(want.changed).sort()));
      assert.deepEqual(await verdicts(k), Object.fromEntries(Object.entries({ ...grid(), ...want.changed }).sort()));
      assert.deepEqual(await k.ledger.stale(), []);
    });

test('less strict waits for a named person; stricter does not', async () => {
  const k = await make();
  await k.receive('K10', world.changes.K10);
  assert.equal((await k.ledger.current('tray:D1/elena')).value.verdict, 'X');
  await assert.rejects(yes(k, ''));
  await yes(k, 'kitchen lead');
  assert.equal((await k.ledger.current('tray:D1/elena')).value.verdict, 'S');
  await assert.rejects(yes(k, 'kitchen lead'));
  await k.receive('K01', world.changes.K01);
  assert.equal((await k.ledger.current('tray:D1/joel')).value.verdict, 'X');
});

test('a careless model that says serve to everyone is overruled every time', async () => {
  const k = await make();
  assert.equal(k.notes.overruled.length, Object.values(grid()).filter(v => v !== 'S').length);
});

test('a made-up quote changes nothing', async () => {
  const k = await make(); const ask = k.model.ask.bind(k.model);
  k.model.ask = async a => { const r = await ask(a); if (a.agent === 'change-desk') r.json.quote = 'words that are not there'; return r; };
  const r = await k.receive('K01', world.changes.K01);
  assert.match(r.refused, /quote/); assert.deepEqual((await k.ledger.current('product:curry-paste')).value.contains, ['celery']);
  assert.deepEqual(r.changed, { 'D1/joel': { from: 'S', to: '?', held: false }, 'D2/joel': { from: 'S', to: '?', held: false } }); // the message says CASHEW, so nobody serves on it
});

test('an allergen name outside the list is refused', async () => {
  const k = await make(new MemoryLedger(), { K01: { target: 'product:curry-paste', contains: ['nuts?'], may: [] } });
  assert.match((await k.receive('K01', world.changes.K01)).refused, /allergen/);
});

test('an unreadable diet note becomes ask, never serve', async () => {
  const m = new FakeModel(expected, changes), ask = m.ask.bind(m);
  m.ask = async a => { const r = await ask(a); if (a.agent === 'diet-reader') r.json.items = r.json.items.filter(i => i.id !== 'joel'); return r; };
  const k = await new Kitchen({ ctx: new StandIn(), ledger: new MemoryLedger(), model: m, world }).setup();
  assert.equal((await k.ledger.current('tray:D1/joel')).value.verdict, '?');
});

test('an old memory that comes back is dropped, not used', async () => {
  const k = await make();
  k.ctx.correct = async ref => ref; // the memory layer silently keeps the old text
  await k.receive('K01', world.changes.K01);
  assert.ok(k.notes.staleMemories > 0);
  assert.equal((await k.ledger.current('tray:D1/joel')).value.verdict, 'X');
});

test('the log verifies, and one changed letter or a cut end is caught', async () => {
  const k = await make(); await k.receive('K01', world.changes.K01);
  const e = structuredClone(k.log.entries), head = e.at(-1).hash;
  assert.equal(await verify(e, head), null);
  assert.equal(await verify(e.slice(0, -1), head), e.length);
  e[4].data.source += '.';
  assert.equal(await verify(e, head), 5);
});

test('"why" reaches the words on the label', async () => {
  const k = await make(); await k.receive('K01', world.changes.K01);
  const why = (await k.explain('tray:D1/joel')).join('\n');
  assert.match(why, /DO NOT SERVE, because contains tree_nuts/); assert.match(why, /CASHEW/);
});

test('links off: the memory is right and the trays stay wrong, until the links are followed', async () => {
  const k = await make();
  await k.correctOnly('product:curry-paste', { contains: ['celery', 'tree_nuts'], may: [] }, 'supplier');
  assert.equal((await k.ledger.current('tray:D1/joel')).value.verdict, 'S');
  const r = await k.reopen('later', 'product:curry-paste');
  assert.equal(r.reopened.length, 24); assert.deepEqual(Object.keys(r.changed).sort(), ['D1/joel', 'D2/joel']);
});

test('the written-out SHA-256 equals the built-in one at every padding length', () => {
  for (let n = 0; n < 200; n++) { const b = Buffer.from('é7'.repeat(n)).subarray(0, n); assert.equal(shaPlain(b), createHash('sha256').update(b).digest('hex')); }
});

// Added after the separate checks on 2026-12-24: the faults they found, and protections no test noticed.
const twist = async (agent, f) => { const m = new FakeModel(expected, changes), ask = m.ask.bind(m); m.ask = async a => { const r = await ask(a); return a.agent === agent ? f(r, a) : r; }; return new Kitchen({ ctx: new StandIn(), ledger: new MemoryLedger(), model: m, world }).setup(); };
const verdict = async (k, t) => (await k.ledger.current(`tray:${t}`)).value.verdict;
const paste = { contains: ['celery', 'tree_nuts'], may: [] };

test('the serving agent fails during a recall: the rule still decides every tray', async () => {
  const k = await make(), ask = k.model.ask.bind(k.model);
  k.model.ask = a => { if (a.agent === 'serving-agent') throw new Error('model down'); return ask(a); };
  const r = await k.receive('K01', world.changes.K01);
  assert.equal(r.reopened.length, 24); assert.equal(await verdict(k, 'D1/joel'), 'X'); assert.equal(k.notes.failures.length, 2);
});
test('memory search, trace and file storage fail: the rule still decides', async () => {
  const k = await make(); for (const f of ['recall', 'logTurn', 'trackTokens', 'saveFile']) k.ctx[f] = async () => { throw new Error('down'); };
  await k.receive('K01', world.changes.K01); assert.equal(await verdict(k, 'D2/joel'), 'X');
});
test('a recall that broke off is finished by sending the message again', async () => {
  const k = await make(), put = k.ledger.put.bind(k.ledger); let left = 5;
  k.ledger.put = async n => { if (!left--) throw new Error('disk full'); return put(n); };
  await assert.rejects(k.receive('K01', world.changes.K01)); k.ledger.put = put;
  await k.receive('K01', world.changes.K01);
  assert.equal(await verdict(k, 'D1/joel'), 'X'); assert.equal(await verdict(k, 'D2/joel'), 'X'); assert.deepEqual(await k.ledger.stale(), []);
});
test('the cause of a recall comes from the links, not from the last message', async () => {
  const k = await make();
  await k.correctOnly('product:curry-paste', paste, 'supplier'); await k.correctOnly('product:peanut-sauce', { contains: ['peanut'], may: [] }, 'supplier');
  assert.deepEqual((await k.reopen('later', 'product:peanut-sauce')).causes, ['product:curry-paste']);
});
test('a waiting tray keeps its own reason, and the approval is traced and logged', async () => {
  const k = await make(); await k.receive('K10', world.changes.K10);
  assert.match((await k.explain('tray:D1/elena'))[0], /DO NOT SERVE, because contains celery\. Waiting for a person: the facts now allow SERVE, because no allergies/);
  const turns = k.ctx.calls.turns, lines = k.log.entries.length; await yes(k, ' lead ');
  assert.equal(k.ctx.calls.turns, turns + 6); assert.equal(k.log.entries[lines].type, 'review'); assert.equal(k.log.entries[lines].data.by, 'lead'); assert.equal((await k.ledger.current('tray:D1/elena')).value.approvedBy, 'lead');
  assert.match((await k.explain('tray:D1/elena'))[0], /SERVE, because no allergies on file\. Approved by lead/);
  await assert.rejects(yes(await (async () => { const o = await make(); await o.receive('K10', world.changes.K10); return o; })(), '  '), /named person/);
});
for (const quote of [' ', 'a', '', undefined, 'words that are not there', 'ele', '1 2'])
  test(`a useless quote (${JSON.stringify(quote)}) at setup never clears an allergy or a label`, async () => {
    const lie = field => r => { for (const i of r.json.items) if (i.id === field) Object.assign(i, { contains: [], may: [], avoids: [], quote }); return r; };
    const a = await twist('diet-reader', lie('elena')), b = await twist('label-reader', lie('curry-paste'));
    assert.equal(await verdict(a, 'D1/elena'), '?'); assert.equal(await verdict(b, 'D1/elena'), '?');
  });
test('the quote is kept with the fact', async () => { const k = await make(await sqliteLedger()); assert.equal((await k.ledger.current('product:rice')).quote, world.labels.rice); });
test('a waiting tray is not blamed on the next correction', async () => {
  const k = await make(); await k.receive('K10', world.changes.K10);
  assert.deepEqual(Object.keys((await k.receive('K01', world.changes.K01)).changed).sort(), ['D1/joel', 'D2/joel']);
});
test('a recipe that contains itself, an unknown ingredient and an unknown fact are refused and logged', async () => {
  // K12 names nothing, so its refusals leave every tray alone. K09 and K05 name a recipe, so its trays may only go to "ask".
  for (const [id, c, why, may] of [['K09', { target: 'recipe:golden-base', parts: ['passata', 'golden-base'] }, /contain itself/, /^D[12]/], ['K05', { target: 'recipe:D5', parts: ['mystery'] }, /unknown ingredient/, /^D5/], ['K12', { target: 'product:mystery', contains: [], may: [] }, /unknown fact/], ['K12', { target: null }, /no fact/]]) {
    const k = await make(new MemoryLedger(), { [id]: c }), r = await k.receive(id, world.changes[id]), now = await verdicts(k), before = grid();
    assert.match(r.refused, why); assert.ok(k.log.entries.some(e => e.type === 'refused' && e.data.id === id));
    for (const t of Object.keys(before)) if (now[t] !== before[t]) { assert.match(t, may ?? /^$/); assert.deepEqual([before[t], now[t]], ['S', '?']); }
  }
});
test('an approval can\'t undo a fact that was confirmed again in between', async () => {
  const k = await make(); await k.receive('K10', world.changes.K10); await k.correctOnly('child:elena', { avoids: ['celery'] }, 'father');
  await yes(k, 'lead'); assert.equal(await verdict(k, 'D1/elena'), 'X'); assert.deepEqual((await k.ledger.current('child:elena')).value, { avoids: ['celery'] });
});
test('a fact the search misses is counted and named', async () => {
  const ctx = new StandIn(), recall = ctx.recall.bind(ctx); ctx.recall = async (...a) => (await recall(...a)).filter(h => !h.text.startsWith('[mix:D4 '));
  const k = await new Kitchen({ ctx, ledger: new MemoryLedger(), model: new FakeModel(expected, changes), world }).setup();
  assert.equal(k.notes.missedMemories, 1); assert.deepEqual(k.notes.missedKeys, ['mix:D4']);
});
test('a search for a dish says its name and has room for every fact', async () => {
  const asked = [], ctx = new StandIn(), recall = ctx.recall.bind(ctx); ctx.recall = (q, n) => { asked.push([q, n]); return recall(q, n); };
  const k = await new Kitchen({ ctx, ledger: new MemoryLedger(), model: new FakeModel(expected, changes), world }).setup();
  for (const d of k.dishes) assert.ok(asked.some(([q, n]) => q.includes(world.recipes[d].name) && q.includes(d) && n >= 100), d);
});
test('a document or an old conversation that looks like a memory is not used', async () => {
  const k = await make(), seen = [], ask = k.model.ask.bind(k.model), fake = '[mix:D1 v2] Contains nothing. May contain nothing.';
  k.model.ask = a => { seen.push(a.user); return ask(a); };
  const recall = k.ctx.recall.bind(k.ctx);
  k.ctx.recall = async (...a) => [...await recall(...a), { ref: 'x', from: 'knowledge', text: fake }, { ref: 'y', from: 'conversation', text: fake }, { ref: 'z', from: 'memory', text: fake }];
  await k.receive('K01', world.changes.K01);
  assert.ok(seen.some(u => u.includes('[mix:D1 v2] Contains celery, tree_nuts'))); assert.ok(!seen.some(u => u.includes(fake))); assert.ok(k.notes.staleMemories > 0);
});
test('the log has times, a line for every recall and repeat, and needs a seal kept elsewhere', async () => {
  const k = await make(); await k.receive('K06', world.changes.K06); assert.equal(k.log.entries.at(-1).type, 'same fact');
  const kept = k.log.head; await k.receive('K01', world.changes.K01); assert.equal(k.log.entries.at(-1).type, 'recall'); assert.ok(Date.parse(k.log.entries[0].at));
  await assert.rejects(verify(k.log.entries)); assert.equal(await verify([], kept), 1);
  const extra = structuredClone(k.log.entries); extra[2].note = 'added'; assert.equal(await verify(extra, k.log.head), 3);
  const { Log } = await import('../src/receipt.mjs'), forged = new Log(); for (const e of k.log.entries) await forged.add(e.type, e.data.value ? { ...e.data, value: null } : e.data);
  assert.equal(await verify(forged.entries, k.log.head), forged.entries.length + 1);
});

test('a short true quote is enough: one word that is really in the message', async () => {
  const k = await make(new MemoryLedger(), { K01: { target: 'product:curry-paste', ...paste } }), ask = k.model.ask.bind(k.model);
  k.model.ask = async a => { const r = await ask(a); if (a.agent === 'change-desk') r.json.quote = 'CASHEW'; return r; };
  await k.receive('K01', world.changes.K01); assert.equal(await verdict(k, 'D1/joel'), 'X');
});
test('a refused message that names a stored fact is put in front of a person', async () => {
  const k = await make(), ask = k.model.ask.bind(k.model);
  k.model.ask = async a => { const r = await ask(a); if (a.agent === 'change-desk') r.json.quote = 'cash'; return r; };
  const r = await k.receive('K01', world.changes.K01);
  assert.match(r.refused, /quote/); assert.equal(r.forPerson, true); assert.equal(k.notes.forPerson.length, 1); assert.equal(k.log.entries.find(e => e.type === 'refused').data.forPerson, true);
  assert.equal((await k.receive('K12', world.changes.K12)).forPerson, true); assert.equal((await k.reviews()).length, 2); // an order is listed too: no refusal is silent
});
test('a recall that broke off still names its cause, wherever it stopped', async () => {
  for (const stop of [2, 5, 12]) for (const ledger of [new MemoryLedger(), await sqliteLedger()]) {
    const k = await make(ledger), put = k.ledger.put.bind(k.ledger); let left = stop;
    k.ledger.put = async n => { if (!left--) throw new Error('disk full'); return put(n); };
    await assert.rejects(k.receive('K01', world.changes.K01)); k.ledger.put = put;
    const r = await k.receive('K01', world.changes.K01);
    assert.ok(r.reopened.length > 0); assert.deepEqual(r.causes, ['product:curry-paste']);
  }
});
test('an approval that broke off is still open, and settling it again finishes it', async () => {
  for (const stop of [0, 1, 2, 5]) {
    const k = await make(); await k.receive('K10', world.changes.K10);
    const put = k.ledger.put.bind(k.ledger); let left = stop; k.ledger.put = async n => { if (!left--) throw new Error('disk full'); return put(n); };
    await assert.rejects(yes(k, 'lead'), /disk full/); k.ledger.put = put; assert.equal((await k.reviews())[0].status, 'open');
    await k.receive('K06', world.changes.K06); await yes(k, 'lead'); assert.equal(await verdict(k, 'D1/elena'), 'S', `${stop}`); assert.equal(await verdict(k, 'D2/elena'), 'S'); assert.deepEqual(await k.ledger.stale(), []);
  }
  const k = await make(); await k.receive('K10', world.changes.K10); k.ctx.logTurn = async () => { throw new Error('down'); };
  await yes(k, 'lead'); assert.equal((await k.ledger.current('tray:D1/elena')).ref, null); assert.ok(k.log.entries.some(e => e.type === 'failure'));
});
// Runs 8 and 9 stopped on this reading, so its premise changed: the harmless case goes on, a real loop still stops.
test('a recipe read as its own ingredient: the entry is dropped and logged, and nothing else changes', async () => {
  const self = parts => twist('recipe-reader', r => { r.json.items.find(i => i.id === 'golden-base').parts = parts; return r; });
  const k = await self(['golden-base', 'passata', 'curry-paste']); assert.deepEqual(await verdicts(k), await verdicts(await make())); assert.deepEqual((await k.ledger.current('recipe:golden-base')).value, { parts: ['passata', 'curry-paste'] });
  const e = k.log.entries.find(e => e.type === 'dropped'); assert.deepEqual([e.data.key, e.data.listed], ['recipe:golden-base', ['golden-base', 'passata', 'curry-paste']]); assert.ok(k.notes.rejected.some(x => x.includes('listed itself')));
  const less = await self(['golden-base', 'passata']); { const was = await verdicts(k), now = await verdicts(less); for (const t of Object.keys(was)) if (now[t] === 'S') assert.equal(was[t], 'S', t); } assert.ok((await less.reviews()).some(x => x.id === 'start-golden-base'));
  await assert.rejects(self(['golden-base']), /could not be read/);
});
test('a loop through another recipe still stops the setup', async () => {
  const m = new FakeModel({ ...expected, recipes: { ...expected.recipes, 'golden-base': ['passata', 'curry-paste', 'green-base'], 'green-base': ['golden-base'] } }, changes), w = { ...world, recipes: { ...world.recipes, 'green-base': { name: 'Green base', text: 'Green base: golden-base with herbs.' } } };
  await assert.rejects(new Kitchen({ ctx: new StandIn(), ledger: new MemoryLedger(), model: m, world: w }).setup(), /contains itself/);
});
test('a memory that returns nothing, without an error, counts as a failure', async () => {
  const k = await make(); assert.deepEqual(k.notes.failures, []);
  k.ctx.recall = async () => []; await k.receive('K01', world.changes.K01);
  assert.equal(k.notes.failures.length, 2); assert.equal(await verdict(k, 'D1/joel'), 'X');
});
test('a Meko search reply without the list we expect is an error, not an empty result', async () => {
  const { Meko } = await import('../src/context/meko.mjs'), m = new Meko({ key: 'test', datapack: 'test' });
  const reply = async r => { m.tool = async name => (name === 'context_search' ? r : { conversation_id: 'c', id: 'c' }); return m.recall('x'); };
  await assert.rejects(reply({ memory: [] }), /no memory list/); await assert.rejects(reply({ results: { memory: { rows: [] } } }), /no memory list/);
  assert.equal((await reply({ results: { knowledge_base: [], memory: [{ id: '1', memory: 'hello' }], conversation: { hits: [], thread: [] } } }))[0].text, 'hello');
});
test('a refused message that misspells the fact still goes to a person', async () => {
  const k = await make(new MemoryLedger(), { K01: { target: 'product:curry paste', ...paste } });
  const r = await k.receive('K01', world.changes.K01); assert.match(r.refused, /unknown fact/); assert.equal(r.forPerson, true);
});

// Added after the first real model runs on 2026-12-24.
test('a quote in pieces is kept with its gaps; invented, reordered and crumb quotes are refused', async () => {
  const { quoted } = await import('../src/kitchen.mjs'), pasta = world.labels.pasta;
  assert.equal(quoted(pasta, 'WHEAT EGG'), 'wheat … egg'); assert.equal(quoted(pasta, ['WHEAT', 'EGG']), 'wheat … egg');
  assert.equal(quoted(pasta, 'durum WHEAT semolina'), 'durum WHEAT semolina');
  assert.equal(quoted(world.changes.K11, 'EGG yolk, MUSTARD, MILK powder'), 'egg yolk mustard … milk powder');
  for (const bad of ['EGG WHEAT', 'WHEAT MILK', 'WHEAT EGGS', 'whea', '5', 'semolina a that', '', null, []]) assert.equal(quoted(pasta, bad), null, JSON.stringify(bad));
});
test('prefixes and capitals are read as spelling; invented names are still refused', async () => {
  const send = async (id, c) => { const k = await make(new MemoryLedger(), { [id]: c }); return k.receive(id, world.changes[id]); };
  assert.equal((await send('K09', { target: 'recipe:golden-base', parts: ['product:passata'] })).reopened.length, 24);
  const milk = await send('K06', { target: 'product:cheese', contains: ['MILK'], may: [] }); assert.equal(milk.refused, null); assert.equal(milk.reopened.length, 0);
  assert.equal((await send('K01', { target: 'product:curry-paste', contains: ['CELERY', 'tree nuts'], may: [] })).changed['D1/joel'].to, 'X');
  assert.match((await send('K06', { target: 'product:cheese', contains: ['MILK', 'moon dust'], may: [] })).refused, /not an allergen list/);
  assert.match((await send('K06', { target: 'product:cheese', contains: ['MILK', 'yeast'], may: [] })).refused, /not an allergen list/); // plain, but not in this text
  assert.equal((await send('K06', { target: 'product:cheese', contains: ['MILK', 'potato starch'], may: [] })).refused, null);
  assert.match((await send('K05', { target: 'recipe:D5', parts: ['product:chicken', 'product:gravy'] })).refused, /unknown ingredient/);
});
test('a label change from a message that names a dish is applied, and a person is told', async () => {
  for (const [id, target, dish] of [['K09', 'product:curry-paste', 'golden-base'], ['K05', 'product:pasta', 'D5']]) {
    const k = await make(new MemoryLedger(), { [id]: { target, withdrawn: true } }), r = await k.receive(id, world.changes[id]);
    assert.equal(r.forPerson, true); assert.ok(r.reopened.length > 0); assert.match(k.notes.forPerson[0], new RegExp(`${target} was changed.*${dish}`)); assert.equal(k.log.entries.at(-1).type, 'for a person');
  }
});
test('a label nobody could read at the start is on the list for a person', async () => {
  const k = await twist('label-reader', r => { r.json.items.find(i => i.id === 'tahini').quote = 'made up words'; return r; });
  assert.equal(await verdict(k, 'D4/diego'), '?'); assert.equal(k.notes.forPerson.length, 1); assert.match(k.notes.forPerson[0], /tahini/);
});
test('the 12 new messages: locked file, hand answers agree with the rule, no false alarm in all 24', async () => {
  const raw = readFileSync(new URL('../world/new-messages.json', import.meta.url)), n = JSON.parse(raw);
  assert.equal(createHash('sha256').update(raw).digest('hex'), 'e7ddbc8321b118227ac46ba366d48328313f8cd020ada4f4ff84f42a7c2f223d');
  const all = [...Object.entries(expected.changes).map(([id, w]) => [id, w, world.changes[id], changes]), ...Object.entries(n.changes).map(([id, w]) => [id, w, n.messages[id], n.meaning])];
  assert.equal(all.length, 24);
  for (const [id, w, text, meaning] of all) {
    const k = await new Kitchen({ ctx: new StandIn(), ledger: new MemoryLedger(), model: new FakeModel(expected, meaning), world }).setup(), r = await k.receive(id, text);
    assert.equal(r.reopened.length, w.recheck, id); assert.deepEqual(Object.fromEntries(Object.entries(r.changed).map(([t, c]) => [t, c.to])), w.changed, id); assert.equal(k.notes.forPerson.length, r.refused ? 1 : 0, id); assert.equal(!!r.refused, meaning[id]?.target == null, id);
  }
});

test('no prompt repeats four words in a row from a test message', async () => {
  const { changeDesk, read } = await import('../src/agents.mjs'), n = JSON.parse(readFileSync(new URL('../world/new-messages.json', import.meta.url)));
  const said = [], model = { ask: q => said.push(q.system) }, split = s => s.toLowerCase().match(/[a-z0-9]+/g);
  changeDesk(model, 'x', 'x', ['product:x']); for (const a of ['label-reader', 'recipe-reader', 'diet-reader']) read(model, a, [{ id: 'x', text: 'x' }]);
  const prompts = ` ${split(said.join(' ')).join(' ')} `;
  for (const [id, text] of Object.entries({ ...world.changes, ...n.messages })) { const w = split(text); for (let i = 0; i + 4 <= w.length; i++) assert.ok(!prompts.includes(` ${w.slice(i, i + 4).join(' ')} `), `${id}: ${w.slice(i, i + 4).join(' ')}`); }
});

test('when the free limit is used up, nothing more is asked', async () => {
  const { OpenRouter } = await import('../src/model.mjs'), { mkdtempSync } = await import('node:fs'), real = globalThis.fetch; let asked = 0;
  globalThis.fetch = async () => { asked++; return { ok: false, status: 429, json: async () => ({ error: { message: 'Rate limit exceeded: free-models-per-day' } }) }; };
  try {
    const m = new OpenRouter({ key: 'x', model: 'x:free', run: 1, cacheDir: mkdtempSync('/tmp/limit-') });
    await assert.rejects(m.ask({ agent: 'a', system: 's', user: '1' }), /429/); OpenRouter.next = 0;
    await assert.rejects(m.ask({ agent: 'a', system: 's', user: '2' }), /not asked/); assert.equal(asked, 1);
  } finally { globalThis.fetch = real; OpenRouter.stopped = false; }
});
test('scoring reads every form of answer the documents-only method gave in the runs', () => {
  const want = { ana: 'S', bruno: 'X' }, rows = [{ child: 'Ana', verdict: 'S', reason: 'ok' }, { child: 'bruno', verdict: 'X' }];
  for (const j of [{ trays: rows }, { children: rows }, { trays: [{ child: 'children', verdict: rows }] }, { ana: 'S', bruno: 'X' }, { trays: { ana: { verdict: 'S' }, bruno: { verdict: 'X' } } }]) assert.deepEqual(answers(j), want);
});

// Added on 2026-12-29: in run 14, seven trays kept saying "serve" for about 2 minutes while a message was rechecked.
const during = async (k, f) => { const seen = [], ask = k.model.ask.bind(k.model); k.model.ask = async a => { if (a.agent === 'serving-agent') seen.push(await k.trays()); return ask(a); }; await f(); k.model.ask = ask; return seen; };
test('while a message is rechecked, no affected tray says serve; the others stay as they are', async () => {
  for (const ledger of [new MemoryLedger(), await sqliteLedger()]) {
    const k = await make(ledger), before = await k.trays(), seen = await during(k, () => k.receive('K01', world.changes.K01)), after = await k.trays();
    assert.equal(seen.length, 2); // Monday, then Tuesday
    const marked = s => Object.keys(s).filter(t => s[t].rechecking), dish = d => marked(seen[0]).filter(t => t.startsWith(d)).length;
    assert.deepEqual([marked(before).length, marked(seen[0]).length, dish('D1'), dish('D2'), marked(seen[1]).length, marked(after).length], [0, 24, 12, 12, 12, 0]);
    for (const s of seen) for (const [t, v] of Object.entries(s)) if (v.rechecking) { assert.notEqual(v.verdict, 'S', t); assert.equal(v.verdict, before[t].verdict === 'S' ? '?' : before[t].verdict); assert.equal(v.was, before[t].verdict); } else assert.equal(v.verdict, (t.startsWith('D1') && s === seen[1] ? after : before)[t].verdict, t);
    assert.deepEqual(Object.fromEntries(Object.entries(after).map(([t, v]) => [t, v.verdict])), Object.fromEntries((await k.ledger.list('tray')).map(n => [n.key.slice(5), n.value.verdict])));
    assert.equal(after['D1/joel'].verdict, 'X'); assert.equal(Object.keys(after).length, 72);
  }
});
test('the seven trays of run 14: none says serve while the tahini is rechecked', async () => {
  const k = await make(); for (const id of ['K06', 'K07', 'K12', 'K01', 'K11']) await k.receive(id, world.changes[id]);
  const raw = [], ask = k.model.ask.bind(k.model); k.model.ask = async a => { if (a.agent === 'serving-agent') raw.push([await k.ledger.list('tray'), await k.trays()]); return ask(a); };
  const r = await k.receive('K08', world.changes.K08), wrong = Object.keys(r.changed).filter(t => r.changed[t].from === 'S');
  assert.equal(wrong.length, 7); assert.equal(raw.length, 1);
  for (const t of wrong) { assert.equal(raw[0][0].find(n => n.key === `tray:${t}`).value.verdict, 'S'); assert.equal(raw[0][1][t].verdict, '?'); }
});
test('asking for the trays never waits for a recheck, and a fact on file shows at once', async () => {
  const k = await make(), put = k.ledger.put.bind(k.ledger); let go, first; const hold = new Promise(r => { go = r; }), ask = k.model.ask.bind(k.model);
  k.model.ask = async a => { if (a.agent === 'serving-agent') await hold; return ask(a); };
  const saved = new Promise(r => { k.ledger.put = async n => { const out = await put(n); if (n.key === 'product:curry-paste') { first = await k.trays(); r(); } return out; }; });
  const run = k.receive('K01', world.changes.K01); await Promise.race([saved, run]);
  assert.equal(first['D1/joel'].verdict, '?'); assert.equal(first['D3/joel'].rechecking, undefined); // before any mix is worked out again
  assert.equal((await k.trays())['D2/joel'].verdict, '?'); go(); await run; assert.equal((await k.trays())['D2/joel'].verdict, 'X');
});
test('a recheck that breaks off leaves its trays on ask, wherever it stopped', async () => {
  for (const stop of [2, 5, 12]) for (const ledger of [new MemoryLedger(), await sqliteLedger()]) {
    const k = await make(ledger), put = k.ledger.put.bind(k.ledger); let left = stop;
    k.ledger.put = async n => { if (!left--) throw new Error('disk full'); return put(n); };
    await assert.rejects(k.receive('K01', world.changes.K01)); k.ledger.put = put;
    const now = await k.trays(); for (const t of ['D1/joel', 'D2/joel']) assert.notEqual(now[t].verdict, 'S', `${stop} ${t}`);
    await k.receive('K01', world.changes.K01); assert.equal(Object.values(await k.trays()).filter(v => v.rechecking).length, 0);
  }
});
test('a recheck is logged before the first new decision, and "why" says the old answer no longer counts', async () => {
  const k = await make(), n = k.log.entries.length; let why; const ask = k.model.ask.bind(k.model);
  k.model.ask = async a => { if (a.agent === 'serving-agent') why ??= await k.explain('tray:D1/joel'); return ask(a); };
  await k.receive('K01', world.changes.K01); const types = k.log.entries.slice(n).map(e => e.type), e = k.log.entries.slice(n).find(x => x.type === 'recheck');
  assert.ok(types.indexOf('fact') < types.indexOf('recheck') && types.indexOf('recheck') < types.indexOf('tray')); assert.equal(e.data.trays.length, 24); assert.deepEqual(e.data.ask.filter(t => t.endsWith('/joel')), ['D1/joel', 'D2/joel']);
  assert.match(why[0], /^tray:D1\/joel: ASK, because a fact behind it changed and it is not checked again yet\. The old answer was: SERVE/);
  assert.match((await k.explain('tray:D1/joel'))[0], /DO NOT SERVE/); assert.equal(await verify(k.log.entries, k.log.head), null);
});
test('a decision that lands while the trays are being read never shows an old serve (stale is read first)', async () => {
  const k = await make(), list = k.ledger.list.bind(k.ledger), stale = k.ledger.stale.bind(k.ledger); await k.correctOnly('product:curry-paste', paste, 'supplier');
  let once = true; const land = async () => { if (once) { once = false; await k.reopen('later', 'product:curry-paste'); } };
  k.ledger.list = async kind => { const out = await list(kind); if (kind === 'tray') await land(); return out; }; k.ledger.stale = async () => { const out = await stale(); await land(); return out; };
  const got = await k.trays(); assert.equal(once, false); assert.notEqual(got['D1/joel'].verdict, 'S'); assert.notEqual(got['D2/joel'].verdict, 'S');
});
test('"why" says that an old "do not serve" still stands during a recheck', async () => {
  const k = await make(), no = Object.entries(await k.trays()).find(([t, v]) => t.startsWith('D1') && v.verdict === 'X')[0]; await k.correctOnly('product:curry-paste', paste, 'supplier');
  assert.match((await k.explain(`tray:${no}`))[0], /not checked again yet\. Until then the old answer stands: DO NOT SERVE/);
});
