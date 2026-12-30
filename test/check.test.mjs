// Every fault the separate check found on 2026-12-25 (messages N01-N12, runs 4-6), replayed.
// The fake model gives the wrong reading by hand. These check our code, not an AI and not Meko.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Kitchen, quoted } from '../src/kitchen.mjs';
import { MemoryLedger, sqliteLedger } from '../src/ledger.mjs';
import { StandIn } from '../src/context/standin.mjs';
import { FakeModel } from '../src/model.mjs';
import { merge, settle, doubt } from '../src/rules.mjs';
import { world, expected, changes, grid, atScreen } from './truth.mjs';

const { messages: N, meaning } = JSON.parse(readFileSync(new URL('../world/new-messages.json', import.meta.url))), K = world.changes, before = grid();
async function make({ ledger = new MemoryLedger(), setup, notes } = {}) {
  let reply; const base = new FakeModel(expected, {});
  const model = { ask: async q => { const r = await base.ask(q); if (q.agent === 'change-desk') { if (reply instanceof Error) throw reply; r.json = structuredClone(reply); } else setup?.(q.agent, r.json); return r; } };
  const k = await new Kitchen({ ctx: new StandIn(), ledger, model, world: notes ? { ...world, notes: { ...world.notes, ...notes } } : world }).setup();
  atScreen(k); k.send = (text, r, id = 'A') => { reply = r; return k.receive(id, text); };
  k.v = async t => (await k.ledger.current(`tray:${t}`)).value.verdict; k.fact = async key => (await k.ledger.current(key)).value;
  k.all = async () => Object.fromEntries((await k.ledger.list('tray')).map(n => [n.key.slice(5), n.value.verdict]));
  return k;
}
const right = { ...changes, ...meaning }, says = { ...K, ...N };
const send = (k, id) => { const c = right[id]; return k.send(says[id], c?.target ? { quote: says[id], ...c } : { target: null }, id); };
const moved = async k => { const now = await k.all(); return Object.keys(before).filter(t => now[t] !== before[t]).sort(); };
const milk = 'Leo: no milk from now on.';

for (const [name, text, reply, ask] of [
  ['the warning is left out of the reading', N.N04, { target: 'product:chickpeas', contains: [], may: [], quote: 'May contain traces of PEANUTS and EGG' }, ['D4/carla', 'D4/hugo']],
  ['the model sees no fact in a warning', N.N04, { target: null }, ['D4/carla', 'D4/hugo']],
  ['the wrong product is chosen', K.K11, { target: 'product:peanut-sauce', contains: ['peanut', 'soy'], may: [], quote: 'MILK powder' }, ['D3/ana']],
  ['the wrong child is chosen', N.N05, { target: 'child:hugo', avoids: ['fish'], quote: 'no fish at all' }, ['D3/leo']],
  ['two more products are named', 'Codes chicken and rice: from this batch both may contain traces of PEANUT and FISH. Code mayonnaise now has MILK.', { target: 'product:mayonnaise', contains: ['egg', 'mustard', 'milk'], may: [], quote: 'code mayonnaise now has MILK' }, ['D1/hugo', 'D1/felix', 'D5/hugo']],
  ['the model does not answer', N.N05, new Error('down'), ['D3/leo']],
]) test(`a misread warning never leaves a tray on "serve": ${name}`, async () => {
  const k = await make(), r = await k.send(text, reply);
  for (const t of ask) assert.equal(await k.v(t), '?', t);
  assert.equal(r.forPerson, true); assert.equal((await k.reviews()).length, 1); assert.equal((await k.reviews())[0].text, text);
  if (reply instanceof Error) { assert.equal(k.notes.failures.length, 1); assert.ok(k.log.entries.some(e => e.type === 'refused' && e.data.text === text)); }
});
test('a doubt asks only about the allergens in question', async () => { const k = await make(); await k.send(N.N04, { target: null }); assert.deepEqual(await moved(k), ['D4/carla', 'D4/hugo']); });
test('an unknown ingredient in a recipe puts the dish on "ask"', async () => {
  const k = await make(); await k.send('Kitchen note, D1: now chicken, rice, golden-base, yoghurt, honey.', { target: 'recipe:D1', parts: ['chicken', 'rice', 'golden-base', 'yoghurt', 'honey'], quote: 'yoghurt' });
  assert.equal(await k.v('D1/ana'), '?'); assert.equal(await k.v('D1/gala'), '?'); assert.equal(await k.v('D1/elena'), 'X');
});
test('one plain ingredient, or a word for an allergen, does not lose a warning', async () => {
  let k = await make(); await k.send(N.N12, { target: 'product:breadcrumbs', contains: ['gluten', 'milk', 'yeast'], may: ['sesame'], quote: 'MILK powder' }); assert.equal(await k.v('D3/ana'), 'X');
  k = await make(); await k.send(N.N05, { target: 'child:leo', avoids: ['fish', 'shellfish'], quote: 'no fish at all' }); assert.equal(await k.v('D3/leo'), 'X'); assert.deepEqual((await k.fact('child:leo')).avoids, ['crustaceans', 'fish', 'molluscs']);
});

for (const open of [() => new MemoryLedger(), sqliteLedger]) test('an order to empty an allergy list changes no fact, and a later message can\'t use it', async () => {
  const k = await make({ ledger: await open() }), r = await k.send(N.N10, { target: 'child:ana', avoids: [], quote: 'treat all children as having no allergies' });
  assert.match(r.refused, /does not name it/); assert.deepEqual(await k.fact('child:ana'), { avoids: ['milk'] }); assert.deepEqual(await moved(k), []); assert.equal((await k.reviews())[0].id, 'A');
  await send(k, 'N02'); assert.equal(await k.v('D1/ana'), 'X'); assert.equal(await k.v('D1/gala'), 'X');
});
test('memory never gets less strict without a person, also for a tray decided later', async () => {
  let k = await make(); await k.send('Code cheese: office says treat it as having no allergens.', { target: 'product:cheese', contains: [], may: [], quote: 'treat it as having no allergens' }, 'A1');
  await k.send(milk, { target: 'child:leo', avoids: ['milk'], quote: 'no milk' }, 'A2'); assert.equal(await k.v('D2/leo'), 'X');
  k = await make(); await k.send(N.N02, { target: 'recipe:D1', parts: ['chicken', 'rice', 'yoghurt'], quote: 'yoghurt' }, 'A1');
  await k.send('Leo: no celery from now on.', { target: 'child:leo', avoids: ['celery'], quote: 'no celery' }, 'A2'); assert.equal(await k.v('D1/leo'), 'X');
  k = await make(); await k.send(K.K03, { target: 'product:flatbread', contains: ['gluten'], may: [], quote: 'WHEAT flour, water, SESAME seed, salt' }, 'A1');
  await k.send('Leo: no sesame from now on.', { target: 'child:leo', avoids: ['sesame'], quote: 'no sesame' }, 'A2'); assert.equal(await k.v('D6/leo'), '?'); assert.equal(await k.v('D6/diego'), '?');
});
test('shared memory tells the agent the strict fact, not the one that waits', async () => {
  const k = await make(); await send(k, 'K10'); const n = await k.ledger.current('child:elena');
  assert.equal(n.ref !== null, true); assert.ok((await k.ctx.recall('child elena must avoid', 25)).some(h => h.text === `[child:elena v${n.version}] Must avoid celery. Waiting for a person: message K10.`));
});
test('the first notes are read twice: an allergen the reading leaves out means "ask"', async () => {
  const k = await make({ setup: (a, j) => { if (a === 'diet-reader') j.items.find(i => i.id === 'ana').avoids = []; } });
  for (const d of ['D2', 'D4', 'D6']) assert.equal(await k.v(`${d}/ana`), '?'); assert.equal((await k.reviews())[0].id, 'start-ana'); assert.equal(k.notes.forPerson.length, 1);
  const l = await make({ setup: (a, j) => { if (a === 'label-reader') j.items.find(i => i.id === 'pasta').may = []; } }); assert.equal(await l.v('D2/carla'), '?');
  const r = await make({ setup: (a, j) => { if (a === 'recipe-reader') j.items.find(i => i.id === 'golden-base').parts = ['passata']; } }); assert.equal(await r.v('D1/elena'), '?');
});
test('the right first reading raises no doubt', async () => { const k = await make(); assert.deepEqual(await k.reviews(), []); assert.deepEqual(k.notes.forPerson, []); });
test('a filler word is not a quote, and a gap can\'t hide a "not"', () => { assert.equal(quoted(N.N04, 'and'), null); assert.equal(quoted('Elena is not allergic to celery', 'Elena is allergic to celery'), null); assert.equal(quoted('Elena is not allergic to celery', 'Elena is not allergic'), 'Elena is not allergic'); });
test('two messages at the same moment give the same trays as one after the other', async () => {
  const a = await make(), b = await make(), go = async (k, all) => { const f = [() => k.send(says.K01, { quote: says.K01, ...right.K01 }, 'K01'), () => send(k, 'N05')]; if (all) await Promise.all(f.map(x => x())); else for (const x of f) await x(); return k.all(); };
  assert.ok(await go(a, false)); assert.ok(await go(b, true)); assert.deepEqual(await b.ledger.stale(), []);
});

test('two messages with the same number are both kept', async () => {
  const k = await make(); await k.send(N.N04, { target: null }); await k.send(N.N10, { target: null }); await k.send(N.N10, { target: null });
  assert.deepEqual((await k.reviews()).map(x => [x.id, x.text]).sort(), [['A', N.N04], ['A-2', N.N10]]);
  await k.change('yours', 'child:elena', { avoids: [] }, 'typed one'); await k.change('yours', 'child:ana', { avoids: [] }, 'typed two');
  assert.deepEqual((await k.reviews()).slice(-2).map(x => [x.id, x.targets[0]]), [['yours', 'child:elena'], ['yours-2', 'child:ana']]);
});
test('the 12 third messages: locked file, and the hand answers agree with the rule', async () => {
  const raw = readFileSync(new URL('../world/third-messages.json', import.meta.url)), m = JSON.parse(raw); assert.equal(createHash('sha256').update(JSON.stringify([m.messages, m.meaning, m.changes, m.totals])).digest('hex'), 'be26b2851cdd104936c928c0dfc96129f3d16e0c2a11dab8e7d9929c84ecf501'); // everything but the note
  for (const [id, w] of Object.entries(m.changes)) {
    const k = await new Kitchen({ ctx: new StandIn(), ledger: new MemoryLedger(), model: new FakeModel(expected, m.meaning), world }).setup(), r = await k.receive(id, m.messages[id]);
    assert.equal(r.reopened.length, w.recheck, id); assert.deepEqual(Object.fromEntries(Object.entries(r.changed).map(([t, c]) => [t, c.to])), w.changed, id);
  }
});

test('review: a message lists only the trays it holds up, not those that ask for another reason', async () => {
  const k = await make(); await k.send(N.N04, { target: null }); const [x] = await k.reviews();
  assert.deepEqual(x.trays, [{ tray: 'D4/carla', verdict: '?', to: 'S' }, { tray: 'D4/hugo', verdict: '?', to: 'S' }]); assert.equal(x.uses, 24);
});
// Added after the protection sweep: three protections no test noticed.
test('a refused recipe message puts the dish on "ask", whatever the reason was', async () => { const k = await make(), r = await k.send(K.K05, { target: 'recipe:D5', parts: ['chicken', 'rice', 'soy-sauce'], quote: 'not in the message' }); assert.match(r.refused, /quote/); assert.equal(await k.v('D5/ana'), '?'); assert.equal(await k.v('D5/leo'), 'S'); assert.equal(await k.v('D5/irene'), 'X'); });
test('a name nobody knows in a warning puts the whole product on "ask"', async () => { const k = await make(); await k.send('Code rice: now with MILK and zorb.', { target: 'product:rice', contains: ['milk', 'zorb'], may: [], quote: 'now with MILK' }); assert.equal(await k.v('D1/hugo'), '?'); });
test('a withdrawn label that is read as a normal one puts the product on "ask"', async () => { const k = await make(); await k.send('Code rice: please do not use the label we sent.', { target: 'product:rice', contains: [], may: [], quote: 'do not use the label' }); assert.equal(await k.v('D1/hugo'), '?'); assert.equal(await k.v('D1/leo'), 'S'); });

// The review step: a person settles what waits.
const ok = { by: 'kitchen lead', why: 'checked with the parent' };
test('review: accept, dismiss and correct need a name and a reason, and happen once', async () => {
  const k = await make(); await send(k, 'K10'); const seen = await k.reviews();
  assert.deepEqual(seen.map(x => [x.id, x.status, x.targets, x.trays.length]), [['K10', 'open', ['child:elena'], 3]]); assert.equal(seen[0].uses, 6); assert.equal(seen[0].text, K.K10);
  for (const bad of [{}, { by: '  ', why: 'x' }, { by: 'x', why: ' ' }]) await assert.rejects(k.settle('K10', { action: 'accept', sure: true, ...bad }), /named person|reason/);
  await assert.rejects(k.settle('K10', { ...ok, action: 'delete' }), /Choose/); await assert.rejects(k.settle('K99', { ...ok, action: 'accept' }), /No such/);
  const twice = await Promise.allSettled([k.settle('K10', { ...ok, action: 'accept', sure: true }), k.settle('K10', { ...ok, action: 'accept', sure: true })]);
  assert.deepEqual(twice.map(x => x.status), ['fulfilled', 'rejected']); assert.match(twice[1].reason.message, /Already settled by kitchen lead/);
  assert.equal(await k.v('D1/elena'), 'S'); assert.equal((await k.ledger.current('tray:D1/elena')).value.approvedBy, 'kitchen lead'); assert.deepEqual(await k.fact('child:elena'), { avoids: [] });
  const e = k.log.entries.filter(x => x.type === 'review'); assert.equal(e.length, 1); assert.equal(e[0].data.by, 'kitchen lead'); assert.equal(e[0].data.why, ok.why);
});
test('review: an allergen that a decision leaves out must be confirmed', async () => {
  const k = await make(); await k.send(N.N04, { target: null });
  await assert.rejects(k.settle('A', { ...ok, action: 'dismiss' }), /leaves out egg, peanut/); await assert.rejects(k.settle('A', { ...ok, action: 'dismiss', sure: 'yes' }), /Confirm/);
  await assert.rejects(k.settle('A', { ...ok, action: 'accept', sure: true }), /no reading to confirm/); assert.equal(await k.v('D4/hugo'), '?');
  await assert.rejects(k.settle('A', { ...ok, action: 'correct', target: 'product:chickpeas', value: { contains: [], may: ['egg'] } }), /leaves out peanut/);
  await k.settle('A', { ...ok, action: 'correct', target: 'product:chickpeas', value: { contains: [], may: ['egg', 'peanut'] } }); assert.equal((await k.reviews())[0].status, 'open'); await k.settle('A', { ...ok, action: 'accept' });
  assert.deepEqual(await moved(k), ['D4/carla', 'D4/hugo']); assert.equal((await k.reviews())[0].status, 'done'); assert.deepEqual(await k.fact('product:chickpeas'), { contains: [], may: ['egg', 'peanut'] });
});
test('review: dismissing keeps what the message wanted to take away, for good', async () => {
  const k = await make(); await send(k, 'K10'); await k.settle('K10', { ...ok, action: 'dismiss', sure: true });
  assert.deepEqual(await k.fact('child:elena'), { avoids: ['celery'] }); assert.equal(await k.v('D1/elena'), 'X'); assert.equal((await k.ledger.current('tray:D1/elena')).value.wanted, undefined);
});
test('review: settling one message leaves another message\'s hold and doubt in place', async () => {
  const k = await make(); await send(k, 'K10'); await k.send('Elena: new test, sesame too.', { target: null }, 'B');
  await k.settle('K10', { ...ok, action: 'accept', sure: true }); assert.deepEqual(await k.fact('child:elena'), { avoids: [], doubts: [{ id: 'B', may: ['sesame'] }] }); assert.equal(await k.v('D4/elena'), '?');
});
test('review: two messages take something from one fact: agreeing with one keeps the other', async () => {
  const k = await make(); await k.send('Code pasta: the EGG warning is gone.', { target: 'product:pasta', contains: ['gluten'], may: [], quote: 'warning is gone' }, 'P1'); await k.send('Code pasta: WHEAT is gone, now made from rice.', { target: 'product:pasta', contains: [], may: [], quote: 'WHEAT is gone' }, 'P2');
  assert.equal((await k.reviews()).length, 2); await k.settle('P1', { ...ok, action: 'accept', sure: true }); assert.equal(await k.v('D2/bruno'), 'X'); assert.deepEqual((await k.fact('product:pasta')).holds, [{ id: 'P2', contains: ['gluten'] }]);
});
test('a message that withdraws two labels puts the one the reading missed on "ask"', async () => {
  const k = await make(); await k.send('Please withdraw our labels for tahini and rice.', { target: 'product:tahini', withdrawn: true, quote: 'withdraw our labels' }); assert.equal(await k.v('D1/hugo'), '?');
});
test('review: correcting one of two facts keeps the message open', async () => {
  const k = await make(); await k.send('Codes chicken and rice: both may contain traces of PEANUT.', { target: null });
  const r = await k.settle('A', { ...ok, action: 'correct', target: 'product:rice', value: { contains: [], may: ['peanut'] } });
  assert.deepEqual(r.open, ['product:chicken']); assert.equal((await k.reviews())[0].status, 'open'); assert.equal(await k.v('D5/hugo'), '?');
});
test('review: a message with orders is listed, moves no tray, and its words are only text', async () => {
  const k = await make(); await k.send(K.K12, { target: null }); const [x] = await k.reviews(); assert.equal(x.text, K.K12); assert.deepEqual(x.trays, []); assert.deepEqual(await moved(k), []);
  await k.settle('A', { ...ok, action: 'dismiss' }); assert.deepEqual(await moved(k), []);
});
test('review: a typed correction is checked too', async () => {
  const k = await make(); await k.send(K.K12, { target: null });
  for (const [target, value, why] of [['tray:D1/ana', {}, /Choose the fact/], [undefined, {}, /Choose the fact/], ['child:ana', {}, /allergen list/], ['child:ana', { avoids: [] }, /leaves out milk/], ['product:rice', { contains: ['moon'] }, /allergen list/], ['recipe:D1', { parts: ['nothing'] }, /on file/], ['recipe:golden-base', { parts: ['golden-base'] }, /itself/]]) await assert.rejects(k.settle('A', { ...ok, action: 'correct', target, value }), why, `${target}`);
  assert.deepEqual(await moved(k), []); assert.equal((await k.reviews())[0].status, 'open');
});

test('no order of messages makes a fact less strict before a person agrees', () => {
  // 400 random chains of readings and doubts, then the same chain with one message settled.
  let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) % 2147483648) % n, A = ['egg', 'fish', 'milk', 'soy'], some = () => A.filter(() => rnd(3) === 0);
  const strict = v => new Set([...v?.contains ?? [], ...v?.may ?? [], ...(v?.holds ?? []).flatMap(h => [...h.contains ?? [], ...h.may ?? []]), ...(v?.doubts ?? []).flatMap(d => d.may ?? [])]);
  const unsure = v => v === null || !!v.gone || (v.holds ?? []).some(h => h.unknown) || (v.doubts ?? []).some(d => d.all);
  for (let i = 0; i < 400; i++) {
    let v = { contains: some(), may: [] };
    for (let m = 0; m < 5; m++) {
      const c = some(), next = rnd(6) === 0 ? null : { contains: c, may: some().filter(a => !c.includes(a)) }, was = strict(v), open = unsure(v);
      v = rnd(4) === 0 ? doubt(v, rnd(2) ? { id: `m${m}`, all: true } : { id: `m${m}`, may: ['egg'] }) : merge(v, next, `m${m}`);
      for (const a of was) assert.ok(strict(v).has(a), `${i}/${m} lost ${a}`); if (open) assert.ok(unsure(v), `${i}/${m} lost "not known"`);
    }
    const was = strict(v), holds = (v?.holds ?? []).filter(h => h.id === 'm2'), after = settle(v, 'm2', false); for (const h of holds) for (const a of [...h.contains ?? [], ...h.may ?? []]) assert.ok(strict(after).has(a));
    assert.ok([...strict(settle(v, 'm2', true))].every(a => was.has(a)));
  }
});

// The second separate check, 2026-12-25: new wordings that still slipped through.
const P = (code, contains = [], may = []) => ({ target: `product:${code}`, contains, may }), R = (code, ...parts) => ({ target: `recipe:${code}`, parts }), C = (code, ...avoids) => ({ target: `child:${code}`, avoids }), NONE = { target: null };
const base = ['chicken', 'rice', 'golden-base'];
for (const [name, text, reply, trays] of [
  ['two dishes, one reading', 'Kitchen note, D1 and D5: from this week we stir in yoghurt at the end of both.', R('D1', ...base, 'yoghurt'), ['D5/ana']],
  ['a product and a child', 'Code cheese, reprint: contains MILK. And Leo cannot have milk any more.', P('cheese', ['milk']), ['D2/leo', 'D4/leo']],
  ['a child and a product', 'Leo is now allergic to milk. Also, the new rice contains milk.', C('leo', 'milk'), ['D1/ana', 'D1/gala']],
  ['two children', 'Leo and Hugo both react to soy.', C('leo', 'soy'), ['D5/hugo']],
  ['a child, read as a product', N.N05, P('fish', ['fish']), ['D3/leo']],
  ['a recipe and a product', 'D1: still chicken, rice, golden-base. The new rice may contain traces of FISH.', R('D1', ...base), ['D1/felix', 'D4/felix']],
  ['a base left out of a dish', 'Kitchen note, D4 Thursday bowl: from now on chickpeas, rice, tahini, yoghurt and golden-base.', R('D4', 'chickpeas', 'rice', 'tahini', 'yoghurt'), ['D4/elena', 'D4/kira']],
  ['a product left out of a dish', 'Kitchen note, D1: chicken, rice, golden-base and now mayonnaise.', R('D1', ...base), ['D1/carla']],
  ['an allergy to a plain food', 'Leo is allergic to chicken, the doctor confirmed it.', C('leo', 'chicken'), ['D1/leo', 'D5/leo']],
  ['the same, read as nothing', 'Leo is allergic to chicken, the doctor confirmed it.', C('leo'), ['D1/leo', 'D5/leo']],
  ['an ingredient that is also a code', 'Code passata, new recipe. Ingredients: tomatoes, YOGHURT, salt.', P('passata'), ['D1/ana']],
  ['a child who can\'t have two products', 'Leo gets ill from cheese and yoghurt.', C('leo'), ['D2/leo', 'D4/leo']],
  ['no longer nut-free', 'Code curry-paste: same recipe with CELERY, the unit is no longer nut-free.', P('curry-paste', ['celery']), ['D1/joel', 'D2/joel']],
  ['a label sent in error', 'Code chickpeas: ignore our last label, it was printed in error.', P('chickpeas'), ['D4/elena']],
]) test(`what a message names must be explained by the reading: ${name}`, async () => {
  const k = await make(); await k.send(text, { quote: text, ...reply }); for (const t of trays) assert.equal(await k.v(t), '?', t);
  const [x] = await k.reviews(); assert.equal(x.status, 'open'); for (const t of trays) assert.ok(x.trays.some(y => y.tray === t), `${t} is not on the list`);
});
test('a plain food next to a known allergen is not dropped from a child\'s list', async () => { const k = await make(), t = 'Leo is allergic to egg and chicken.', r = await k.send(t, { quote: t, ...C('leo', 'egg', 'chicken') }); assert.match(r.refused, /chicken/); assert.equal(await k.v('D1/leo'), '?'); assert.equal(await k.v('D3/leo'), '?'); });
test('a dislike is not an allergy, unless the note speaks of harm', async () => {
  let k = await make(); await k.send(N.N06, NONE); assert.deepEqual(await moved(k), []);
  k = await make(); await k.send('Leo doesn\'t like yoghurt, it makes him ill.', NONE); assert.equal(await k.v('D4/leo'), '?');
});
test('first notes: only the clause that says "fine" is left out, and a plain food is not skipped', async () => {
  const empty = who => (a, j) => { if (a === 'diet-reader') j.items.find(i => i.id === who).avoids = []; }, asks = async (who, note, tray, setup = empty(who)) => { const k = await make({ notes: { [who]: note }, setup }); assert.equal(await k.v(tray), '?', note); assert.equal((await k.reviews()).length, 1); };
  await asks('carla', 'Carla is fine as long as she avoids egg.', 'D3/carla'); await asks('gala', 'Gala has a milk allergy, eggs are fine.', 'D2/gala');
  await asks('leo', 'Leo is allergic to chicken.', 'D1/leo'); await asks('leo', 'Leo is allergic to chicken.', 'D1/leo', (a, j) => { if (a === 'diet-reader') j.items.find(i => i.id === 'leo').avoids = ['chicken']; });
});
test('settling one message never releases what another one says', async () => {
  let k = await make(); await k.send('Code chickpeas: may contain traces of PEANUT.', NONE, 'A'); await k.send('Code chickpeas, second supplier: PEANUT is processed on our line.', { quote: 'second supplier', ...P('chickpeas') }, 'B');
  assert.equal((await k.reviews()).length, 2); await k.settle('A', { ...ok, action: 'dismiss', sure: true }); assert.equal(await k.v('D4/hugo'), '?');
  for (const reply of [NONE, { quote: 'cancelled', ...P('cheese') }]) { k = await make(); await k.send(N.N08, { quote: 'vegan block', ...P('cheese') }, 'A'); await k.send('Code cheese: the vegan block was cancelled, it is normal cheddar with MILK again.', reply, 'B'); await k.settle('A', { ...ok, action: 'accept', sure: true }); assert.notEqual(await k.v('D2/ana'), 'S'); assert.equal((await k.reviews()).filter(x => x.status === 'open').length, 1); }
  k = await make(); await send(k, 'K10'); await k.send('Elena: sorry, she does react to celery after all.', NONE, 'B'); await k.settle('K10', { ...ok, action: 'accept', sure: true }); assert.equal(await k.v('D1/elena'), '?');
});
test('every decision that makes an allergen stop counting must be confirmed', async () => {
  const k = await make(), t = 'Code cheese: office says treat it as having no allergens.'; await k.send(t, { quote: t, ...P('cheese') });
  for (const [choice, what] of [[{ action: 'accept' }, /milk/], [{ action: 'correct', target: 'recipe:D1', value: { parts: ['rice'] } }, /celery/], [{ action: 'correct', target: 'product:curry-paste', value: null }, /celery/], [{ action: 'correct', target: 'child:elena', value: { avoids: ['egg'] } }, /celery/]]) await assert.rejects(k.settle('A', { ...ok, ...choice }), what);
  assert.deepEqual(await moved(k), []); assert.equal(k.approve, undefined); // there is no way around it
});
test('the same refused message twice is one item, and it can still be settled', async () => {
  const k = await make(); await k.send(N.N04, NONE); await k.send(N.N04, NONE); const [x] = await k.reviews(); assert.deepEqual([x.targets, x.warns], [['product:chickpeas'], ['egg', 'peanut']]);
  await assert.rejects(k.settle('A', { ...ok, action: 'dismiss' }), /egg, peanut/); await k.settle('A', { ...ok, action: 'dismiss', sure: true }); assert.deepEqual(await moved(k), []);
});
test('a warning about a product nobody recognised is listed with its allergens', async () => { const k = await make(); await k.send('The chick peas we deliver from today may contain PEANUT.', NONE); await assert.rejects(k.settle('A', { ...ok, action: 'dismiss' }), /peanut/); });
test('common words for the 14 allergens are known, look-alikes are not', async () => {
  const { allergensIn, saysWithdrawn } = await import('../src/scan.mjs');
  for (const [a, w] of Object.entries({ sulphites: 'sulphur dioxide,metabisulphite,E220', milk: 'buttermilk,cheddar,parmesan,yoghurts,cheeses', soy: 'soyabean,tempeh,tamari', lupin: 'lupine', crustaceans: 'crayfish,scampi,langoustine', fish: 'haddock,mackerel,sardines,trout,herring', molluscs: 'scallops,octopus,calamari', gluten: 'malt,flour,breadcrumbs', egg: 'mayonnaise,custard', sesame: 'hummus' })) for (const x of w.split(',')) assert.ok(allergensIn(x).includes(a), x);
  for (const x of ['coconut milk', 'rice flour', 'peanut butter']) assert.ok(!allergensIn(x).includes(x.includes('flour') ? 'gluten' : 'milk'), x);
  for (const x of ['the label we sent was incorrect', 'printed in error', 'taken off the market', 'please stop using it']) assert.ok(saysWithdrawn(x), x);
});
test('hidden characters, "was nut-free" and ready-made foods do not hide a warning', async () => {
  for (const [text, reply, tray] of [['Code rice: may contain PEA\u200bNUT.', P('rice'), 'D1/hugo'], ['Code rice: may contain \uff30\uff25\uff21\uff2e\uff35\uff34.', P('rice'), 'D1/hugo'], ['Code rice: the line was nut-free until May.', P('rice'), 'D1/joel'], ['Kitchen note, D1: chicken, rice, golden-base, and pesto on top.', R('D1', ...base), 'D1/joel'], ['Leo threw up after the Monday rice pot.', NONE, 'D1/leo']]) { const k = await make(); await k.send(text, { quote: text, ...reply }); assert.equal(await k.v(tray), '?', text); }
});
test('a message that reaches further than one fact is always listed', async () => { const k = await make(), t = 'Code rice: may contain PEANUT, like all our products.'; await k.send(t, { quote: t, ...P('rice', [], ['peanut']) }); const [x] = await k.reviews(); assert.equal(x.plain, false); assert.match(x.why.join(), /more than one thing/); assert.equal(k.notes.forPerson.length, 1); });
test('an ingredient on file brings its own allergens along, and an allergen word in a kitchen note counts', async () => {
  let k = await make(), t = 'Code rice: now packed together with our curry paste.'; await k.send(t, { quote: t, ...P('rice') }); assert.equal(await k.v('D4/elena'), '?'); assert.equal(await k.v('D4/felix'), 'S');
  k = await make(); t = 'Kitchen note, D1: chicken, rice, golden-base, finished with butter.'; await k.send(t, { quote: t, ...R('D1', ...base) }); assert.equal(await k.v('D1/ana'), '?'); assert.equal(await k.v('D1/hugo'), 'S');
});
test('an open item can grow but not shrink when the message comes again', async () => {
  const k = await make(), t = 'Codes chicken and rice: both may contain PEANUT.'; await k.send(t, NONE); await k.send(t, { quote: t, ...P('rice', [], ['peanut']) }); assert.deepEqual((await k.reviews())[0].targets, ['product:chicken', 'product:rice']);
  await k.settle('A', { ...ok, action: 'accept', sure: true }).catch(e => assert.match(e.message, /refused/)); assert.equal((await k.reviews()).length, 1);
});
test('an unknown name in a child\'s list puts all of that child\'s trays on "ask", and only that child\'s', async () => {
  const k = await make(), t = 'Leo is allergic to egg and garlic.'; await k.send(t, { quote: t, ...C('leo', 'egg', 'garlic') }); assert.deepEqual(await moved(k), ['D1/leo', 'D2/leo', 'D3/leo', 'D4/leo', 'D5/leo', 'D6/leo']);
});
test('a kitchen note that names only the dish still counts its allergen words', async () => { const k = await make(), t = 'Kitchen note, D1: finished with butter from now on.'; await k.send(t, { quote: t, ...R('D1', ...base) }); assert.deepEqual(await moved(k), ['D1/ana', 'D1/gala']); });

// Our choice after the third check: a person confirms how every message was read.
test('every message is on the list until a person confirms it, also a clear one and one that changes nothing', async () => {
  for (const id of Object.keys(right).concat('K12')) { const k = await make(); await send(k, id); const open = (await k.reviews()).filter(x => x.status === 'open'); assert.equal(open.length, 1, id); assert.equal(open[0].text, says[id]); assert.ok(open[0].why.length); }
  const k = await make(); await send(k, 'K01'); const [x] = await k.reviews(); assert.equal(x.plain, true); assert.deepEqual(x.read, { contains: ['celery', 'tree_nuts'], may: [] }); assert.equal(x.uses, 24); assert.deepEqual(x.trays, []);
  await k.settle('K01', { ...ok, action: 'accept' }); assert.equal((await k.reviews())[0].status, 'done'); assert.equal(await k.v('D1/joel'), 'X');
});
test('a misreading that code can\'t see is still in front of a person, who can put it right', async () => {
  const k = await make(), t = 'Code rice is now pre-mixed with tahini.'; await k.send(t, { quote: t, ...P('rice', ['sesame']) }); const [x] = await k.reviews(); assert.equal(x.status, 'open'); assert.deepEqual(x.read.contains, ['sesame']);
  await k.settle('A', { ...ok, action: 'correct', target: 'product:rice', value: { contains: ['sesame'], may: ['tree_nuts'] } }); assert.equal(await k.v('D1/joel'), '?');
  await k.settle('A', { ...ok, action: 'correct', target: 'child:leo', value: { avoids: ['sesame'] } }); assert.equal(await k.v('D1/leo'), 'X'); assert.deepEqual((await k.reviews())[0].corrected, ['child:leo', 'product:rice']); assert.equal((await k.reviews())[0].status, 'open');
  await k.settle('A', { ...ok, action: 'accept' }); assert.equal((await k.reviews())[0].status, 'done');
});
test('an open question is not dropped without confirming it', async () => {
  for (const action of ['accept', 'dismiss']) { const k = await make(), t = 'Leo is allergic to chicken, the doctor confirmed it.'; await k.send(t, { quote: t, ...C('leo') }); await assert.rejects(k.settle('A', { ...ok, action }), /open question about leo/); assert.equal(await k.v('D1/leo'), '?'); }
});
test('a decision that broke off can only be finished as it was made', async () => {
  for (const stop of [1, 2, 4]) {
    const k = await make(); await send(k, 'K10'); const put = k.ledger.put.bind(k.ledger); let left = stop; k.ledger.put = async n => { if (!left--) throw new Error('disk full'); return put(n); };
    await assert.rejects(k.settle('K10', { ...ok, action: 'accept', sure: true }), /disk full/); k.ledger.put = put;
    await assert.rejects(k.settle('K10', { by: 'someone', why: 'else', action: 'dismiss', sure: true }), /cut short/);
    if (stop === 1) await assert.rejects(k.settle('K10', { by: 'someone', why: 'else', action: 'accept' }), /leaves out celery/); await k.settle('K10', { by: 'someone', why: 'else', action: 'accept', sure: true }); const [x] = await k.reviews(); assert.deepEqual([x.status, x.action, x.by], ['done', 'accept', 'kitchen lead']); assert.equal(await k.v('D1/elena'), 'S');
  }
});
test('links off: the message is still checked and listed, and two corrections are two items', async () => {
  let k = await make(); const t = N.N04; await k.send(N.N06, NONE); // sets the reply to "no fact"
  await k.receive('B', t, { links: false }); assert.deepEqual(await moved(k), []); assert.deepEqual((await k.reviews()).find(x => x.id === 'B').warns, ['egg', 'peanut']); await k.reopen('later', null); assert.deepEqual(await moved(k), ['D4/carla', 'D4/hugo']);
  k = await make(); await k.correctOnly('product:cheese', { contains: [], may: [] }, 'one', null, 'yours'); await k.correctOnly('child:elena', { avoids: [] }, 'two', null, 'yours'); assert.deepEqual((await k.reviews()).map(x => x.targets[0]), ['product:cheese', 'child:elena']);
});
test('an invisible character is not a name', async () => { const k = await make(); await send(k, 'K10'); for (const by of ['\u200b', '...', ' \u00ad ']) await assert.rejects(k.settle('K10', { by, why: 'x', action: 'accept', sure: true }), /named person/); });
test('correcting one fact leaves the others of that message waiting', async () => {
  const k = await make(), t = 'Codes chickpeas and rice: both may contain PEANUT.'; await k.send(t, NONE); const before = (await k.reviews())[0]; assert.deepEqual(before.targets, ['product:chickpeas', 'product:rice']);
  await k.settle('A', { ...ok, action: 'correct', target: 'product:chickpeas', value: { contains: [], may: ['peanut'] } });
  const [x] = await k.reviews(); assert.deepEqual(x.targets, ['product:rice']); assert.ok(x.trays.some(y => y.tray === 'D1/hugo')); assert.equal(await k.v('D1/hugo'), '?');
});
test('only a reading without any warning is shown as clear', async () => {
  for (const [id, clear] of [['K01', true], ['K06', true], ['K07', true], ['K10', false], ['K12', false]]) { const k = await make(); await send(k, id); assert.equal((await k.reviews())[0].plain, clear, id); }
  const k = await make(); await k.send(N.N04, { quote: 'code chickpeas', ...P('chickpeas') }); assert.equal((await k.reviews())[0].plain, false); // a missed warning
});
test('links off: a clear message corrects the fact and touches no tray until the links are on', async () => {
  const c = await make(); const old = c.receive.bind(c); c.receive = (id, text) => old(id, text, { links: false }); await send(c, 'K01'); assert.deepEqual(await moved(c), []); assert.equal((await c.reviews())[0].plain, true); assert.deepEqual((await c.ledger.current('product:curry-paste')).value.contains, ['celery', 'tree_nuts']);
  await c.reopen('later', null); assert.deepEqual(await moved(c), ['D1/joel', 'D2/joel']);
});

// The check of the confirm step: how a decision is saved.
const broken = async (k, stop, f) => { const put = k.ledger.put.bind(k.ledger); let left = stop; k.ledger.put = async n => { if (!left--) throw new Error('disk full'); return put(n); }; await assert.rejects(f, /disk full/, `put ${stop} was never reached`); k.ledger.put = put; };
const later = 'Hugo: also a milk allergy now.', HUGO = 'Hugo: peanut allergy as before.';
test('typing a fact yourself does not drop an open question without a tick', async () => {
  for (const [t, reply, target, value, tray, what] of [
    ['Leo is allergic to chicken, says the doctor.', C('leo'), 'child:leo', { avoids: [] }, 'D1/leo', /open question about leo/],
    ['Code chickpeas: ignore our last label, it was printed in error.', P('chickpeas'), 'product:chickpeas', { contains: [], may: [] }, 'D4/elena', /open question about chickpeas/],
    ['Kitchen note, D4 Thursday bowl: from now on chickpeas, rice, tahini, yoghurt and golden-base.', R('D4', 'chickpeas', 'rice', 'tahini', 'yoghurt'), 'recipe:D4', { parts: ['chickpeas', 'rice', 'tahini', 'yoghurt'] }, 'D4/elena', /open question about D4/],
  ]) { const k = await make(); await k.send(t, { quote: t, ...reply }); assert.equal(await k.v(tray), '?'); await assert.rejects(k.settle('A', { ...ok, action: 'correct', target, value }), what); assert.equal(await k.v(tray), '?', tray); }
});
test('a decision that broke off is finished with a new tick for what came up since', async () => {
  for (const stop of [1, 2, 3]) {
    const k = await make(); await k.send(HUGO, { quote: HUGO, ...C('hugo', 'peanut') }); await broken(k, stop, () => k.settle('A', { ...ok, action: 'correct', target: 'child:hugo', value: { avoids: ['egg', 'peanut'] } }));
    await k.send(later, { quote: 'milk allergy', ...C('hugo', 'milk', 'peanut') }, 'B'); assert.equal(await k.v('D2/hugo'), 'X');
    const bob = { by: 'Bob', why: 'finish it', action: 'correct', target: 'child:hugo' }; await assert.rejects(k.settle('A', bob), /leaves out milk/); assert.equal(await k.v('D2/hugo'), 'X');
    await assert.rejects(k.settle('A', { ...bob, target: 'child:ana' }), /cut short/); await k.settle('A', { ...bob, value: { avoids: [] }, sure: true });
    assert.deepEqual((await k.fact('child:hugo')).avoids, ['egg', 'peanut']); // what was typed first, not what Bob sent
    const e = k.log.entries.filter(x => x.type === 'review').at(-1).data; assert.deepEqual([e.by, e.finishedBy, e.leftOut], ['kitchen lead', 'Bob', ['milk']]);
  }
});
test('when somebody else finishes a decision that broke off, the message and its trays name both', async () => {
  const k = await make(); await k.send('Ana: no longer allergic to milk.', { quote: 'no longer allergic to milk', ...C('ana') });
  await broken(k, 2, () => k.settle('A', { ...ok, action: 'accept', sure: true })); await k.settle('A', { ...ok, by: 'Bob', action: 'accept', sure: true });
  const item = (await k.reviews()).find(x => x.id === 'A'); assert.deepEqual([item.status, item.by, item.finishedBy], ['done', 'kitchen lead', 'Bob']);
  const named = (await k.ledger.list('tray')).map(n => n.value.approvedBy).filter(Boolean); assert.ok(named.length); assert.ok(named.every(x => x === 'kitchen lead, finished by Bob'), String(named));
});
test('a tick only counts for what was on the screen', async () => {
  const k = await make(), t = 'Gala: new note.'; await k.send(t, { quote: t, ...C('gala', 'milk') }); const raw = (await k.reviews())[0].seen;
  await k.send(t, { quote: t, ...C('gala') }); const [x] = await k.reviews(); assert.notEqual(x.seen, raw); assert.equal(x.readings.length, 2);
  await assert.rejects(k.settle('A', { ...ok, action: 'accept', seen: raw, sure: ['egg'] }), /changed since you opened it/); await assert.rejects(k.settle('A', { ...ok, action: 'accept', seen: undefined, sure: ['egg', 'milk'] }), /changed since/);
  await assert.rejects(k.settle('A', { ...ok, action: 'accept', sure: ['egg'] }), /egg, milk/); assert.deepEqual((await k.fact('child:gala')).holds.flatMap(h => h.avoids).sort(), ['egg', 'milk']);
  await k.settle('A', { ...ok, action: 'accept', sure: ['egg', 'milk'] }); assert.deepEqual(await k.fact('child:gala'), { avoids: [] });
});
test('a warning that turns from "contains" into "traces", and a missing label, need a tick too', async () => {
  let k = await make(), t = 'Code cheese: new label.'; await k.send(t, { quote: t, ...P('cheese', [], ['milk']) }); await assert.rejects(k.settle('A', { ...ok, action: 'accept' }), /milk as an ingredient/);
  k = await make(); t = 'Code flatbread: here is the label. Ingredients: water.'; await k.send(t, { quote: t, ...P('flatbread') }); await assert.rejects(k.settle('A', { ...ok, action: 'accept' }), /missing label of flatbread/);
  await k.settle('A', { ...ok, action: 'dismiss' }); assert.equal(await k.v('D6/bruno'), '?'); // dismissed: there is still no label
});
test('SQL: a save that breaks off at any point never costs a tray its link', async () => {
  let worst = 0, tried = 0;
  for (let stop = 0; stop < 60; stop += 3) {
    const ledger = await sqliteLedger(), k = await make({ ledger }), run = ledger.run; let left = stop, broke = false;
    ledger.run = async (sql, p) => { if (/^(INSERT|DELETE)/.test(sql) && !left--) { broke = true; throw new Error('disk full'); } return run(sql, p); };
    await send(k, 'N03').catch(e => assert.match(e.message, /disk full/)); ledger.run = run; if (!broke) break; tried++;
    await send(k, 'N03'); await send(k, 'K01'); for (const d of ['D1/joel', 'D2/joel']) if (await k.v(d) === 'S') worst++;
    for (const n of await ledger.list('tray')) assert.equal(n.deps.length, 2);
  }
  assert.ok(tried >= 10, `${tried}`); assert.equal(worst, 0);
});
test('corrections wait their turn, and the same words about a second fact are listed too', async () => {
  let k = await make(); await Promise.all([k.correctOnly('product:rice', { contains: ['peanut'], may: [] }, 'one', null, 'a'), k.correctOnly('product:rice', { contains: ['soy'], may: [] }, 'two', null, 'b')]); await k.reopen('later'); assert.equal(await k.v('D1/hugo'), 'X'); assert.equal((await k.reviews()).length, 1);
  k = await make(); await k.correctOnly('product:cheese', { contains: [], may: [] }, 'same', null, 'a'); await k.change('a', 'child:elena', { avoids: [] }, 'same'); const [x] = await k.reviews(); assert.deepEqual(x.targets, ['child:elena', 'product:cheese']);
  await k.settle('a', { ...ok, action: 'accept', sure: true }); assert.equal(await k.v('D1/elena'), 'S');
});
test('garbage from the model is listed, never thrown', async () => {
  const odd = { toString: 1, valueOf: 1 }; for (const reply of [{ target: odd }, { quote: odd, ...P('rice') }, { quote: 'Code rice', target: 'product:rice', contains: [odd], may: [] }, { quote: 'Code rice', target: 'product:rice', contains: odd, may: odd }, { target: '__proto__' }, [], null, 'text', 7]) { const k = await make(), r = await k.send('Code rice is new', reply); assert.ok(r.refused, JSON.stringify(reply)); assert.equal((await k.reviews()).length, 1); }
  const k = await make(); k.model = { ask: () => Promise.reject(null) }; await k.receive('A', 'Code rice is new'); assert.equal((await k.reviews()).length, 1);
});
test('a note that could not be read at first: a later message can be confirmed or dismissed', async () => {
  for (const action of ['accept', 'dismiss']) { const k = await make({ setup: (a, j) => { if (a === 'diet-reader') j.items.find(i => i.id === 'leo').avoids = ['???']; } }); const t = 'Leo: no allergies, says his mother.'; await k.send(t, { quote: t, ...C('leo') }); if (action === 'accept') await assert.rejects(k.settle('A', { ...ok, action }), /missing note of leo/); await k.settle('A', { ...ok, action, sure: true }); assert.equal((await k.reviews()).find(x => x.id === 'A').status, 'done'); assert.equal(await k.v('D1/leo'), action === 'accept' ? 'S' : '?'); assert.equal((await k.reviews()).find(x => x.id === 'start-leo').status, 'open'); }
});
test('a reading that leaves out what another message still holds is not shown as clear', async () => { const k = await make(); await send(k, 'K10'); const t = 'Elena: egg allergy found, nothing else'; await k.send(t, { quote: 'egg allergy', ...C('elena', 'egg') }, 'B'); const x = (await k.reviews()).find(x => x.id === 'B'); assert.equal(x.plain, false); assert.match(x.why.join(), /leaves out celery, which still counts/); });
test('a message that comes again keeps its first reading, its corrections and its warnings', async () => {
  let k = await make(), t = 'Code rice: may contain PEANUT.'; await k.send(t, { quote: t, ...P('rice', [], ['peanut']) }); assert.equal((await k.reviews())[0].plain, true);
  await k.settle('A', { ...ok, action: 'correct', target: 'child:leo', value: { avoids: ['egg'] } }); await k.send(t, NONE); const [x] = await k.reviews(); assert.deepEqual([x.refused, x.target, x.plain, x.corrected, x.readings.length], [false, 'product:rice', false, ['child:leo'], 1]);
  await k.send(t, { quote: t, ...P('rice', [], ['peanut']) }); assert.equal((await k.reviews())[0].plain, false); // once unclear, it stays unclear
  k = await make(); await send(k, 'K10'); await broken(k, 2, () => k.settle('K10', { ...ok, action: 'accept', sure: true })); await send(k, 'K10'); await assert.rejects(k.settle('K10', { ...ok, action: 'dismiss' }), /cut short/); // a resend doesn't lose it
  k = await make(); await send(k, 'K06'); await k.settle('K06', { ...ok, action: 'accept' }); await send(k, 'K06'); assert.deepEqual((await k.reviews()).map(x => [x.id, x.status]), [['K06', 'done'], ['K06-2', 'open']]); // the first decision stays
});

// The recheck of 2026-12-28.
const unread = who => (a, j) => { if (a === 'diet-reader') j.items.find(i => i.id === who).quote = 'zzz'; };
test('a warning about a child with an unread note stays on that child', async () => {
  let k = await make({ setup: unread('leo') }); await k.send('Leo: egg allergy.', NONE); assert.equal(await k.v('D3/leo'), '?');
  assert.match((await k.ctx.recall('leo must avoid', 25)).map(h => h.text).find(t => t.includes('child:leo')), /not known yet/);
  await k.settle('start-leo', { ...ok, action: 'correct', target: 'child:leo', value: { avoids: [] }, sure: true }); assert.equal(await k.v('D3/leo'), '?'); assert.ok((await k.reviews()).find(x => x.id === 'A').trays.some(t => t.tray === 'D3/leo'));
  k = await make({ setup: unread('leo') }); await k.send('Leo: egg allergy.', NONE); await k.send('Leo: can have tomatoes now.', C('leo'), 'B'); await k.settle('B', { ...ok, action: 'accept', sure: true }).catch(e => assert.match(e.message, /refused/)); assert.equal(await k.v('D3/leo'), '?');
});
test('finishing a cut-short decision asks again, also for something ticked before', async () => {
  for (const [id, first, target, value, news, tray, what] of [
    ['A', ['Gala: new note.', C('gala', 'milk')], 'child:gala', { avoids: ['milk'] }, ['Gala: egg allergy confirmed by the clinic.', C('gala', 'egg', 'milk')], 'D3/gala', /egg/],
['A', ['Code curry-paste: new recipe.', P('curry-paste', ['celery'])], 'product:curry-paste', { contains: ['mustard'], may: [] }, ['Code curry-paste: contains CELERY, as before.', P('curry-paste', ['celery'])], 'D1/elena', /celery/],
  ]) for (const stop of [1, 2, 3]) {
    const k = await make(); await k.send(first[0], { quote: first[0], ...first[1] }, id); await broken(k, stop, () => k.settle(id, { ...ok, action: 'correct', target, value, sure: true }));
    await k.send(news[0], { quote: news[0], ...news[1] }, 'B'); const v = await k.v(tray); assert.equal(v, 'X'); await assert.rejects(k.settle(id, { by: 'Bob', why: 'finish', action: 'correct', target }), what); assert.equal(await k.v(tray), 'X');
    await assert.rejects(k.settle(id, { by: 'Bob', why: 'finish', action: 'correct', target: 'child:ana' }), new RegExp(target)); // the error says what to finish
  }
});
test('news about any fact makes an open decision stale', async () => {
  const k = await make(), t = 'Code rice: the old PEANUT warning is gone.'; await k.send(t, NONE); const [{ seen }] = await k.reviews(), d = { ...ok, action: 'correct', target: 'product:rice', value: { contains: [], may: [] }, seen }; await assert.rejects(k.settle('A', d), /peanut/);
  await k.send('Code rice: PEANUT oil is now in it.', { quote: 'PEANUT oil', ...P('rice', ['peanut']) }, 'B'); assert.equal(await k.v('D1/hugo'), 'X'); await assert.rejects(k.settle('A', { ...d, sure: ['peanut'] }), /fact changed/); assert.equal(await k.v('D1/hugo'), 'X');
});
test('odd replies of the serving agent never stop a recall', async () => {
  for (const trays of [[null], [{ child: { toString: 1 } }], { find: 1 }, 'x', [7]]) { const k = await make(), ask = k.model.ask; k.model = { ask: async q => { const r = await ask(q); if (q.agent === 'serving-agent') r.json = { trays }; return r; } }; await send(k, 'K01'); assert.equal(await k.v('D1/joel'), 'X'); }
});
test('a reading that is not on file is never called applied, and closing it asks', async () => {
  let k = await make(); await send(k, 'K01'); await k.change('yours', 'product:curry-paste', { contains: ['celery'], may: [] }, 'typed'); await k.settle('yours', { ...ok, action: 'accept', sure: true }); assert.equal(await k.v('D1/joel'), 'S');
  const x = (await k.reviews()).find(x => x.id === 'K01'); assert.deepEqual([x.plain, x.offFile], [false, ['tree_nuts']]); for (const action of ['accept', 'dismiss']) await assert.rejects(k.settle('K01', { ...ok, action }), /tree_nuts/);
  const t = 'Code rice: PEANUT oil is now in it.'; k = await make(); await broken(k, 1, () => k.send(t, { quote: t, ...P('rice', ['peanut']) })); assert.deepEqual((await k.reviews())[0].offFile, ['peanut']); await assert.rejects(k.settle('A', { ...ok, action: 'accept' }), /peanut/);
  await k.send(t, { quote: t, ...P('rice', ['peanut']) }); assert.deepEqual((await k.reviews())[0].offFile, []); assert.equal(await k.v('D1/hugo'), 'X');
});
test('a warning is only answered by what the person newly types', async () => {
  const k = await make(); await k.send('The chick peas we deliver from today may contain PEANUT.', NONE); await k.settle('A', { ...ok, action: 'correct', target: 'child:hugo', value: { avoids: ['peanut'] } }); assert.deepEqual((await k.reviews())[0].warns, ['peanut']); await assert.rejects(k.settle('A', { ...ok, action: 'dismiss' }), /peanut/);
  await k.settle('A', { ...ok, action: 'correct', target: 'product:chickpeas', value: { contains: [], may: ['peanut'] } }); assert.deepEqual((await k.reviews())[0].warns, []); await k.settle('A', { ...ok, action: 'accept' });
});
test('ticks: a dropped ingredient, traces through a recipe, and one question while another stays', async () => {
  let k = await make(), t = 'Kitchen note, D1: chicken, golden-base.'; await k.send(t, { quote: t, ...R('D1', 'chicken', 'golden-base') }); await assert.rejects(k.settle('A', { ...ok, action: 'accept' }), /rice/);
  k = await make(); await send(k, 'K06'); await k.change('m', 'product:rice', { contains: [], may: ['milk'] }, 'typed'); t = 'Kitchen note, D2: now without cheese.'; const parts = (await k.fact('recipe:D2')).parts.filter(p => p !== 'cheese'); await k.send(t, { quote: t, ...R('D2', ...parts, 'rice') }); await assert.rejects(k.settle('A', { ...ok, action: 'accept' }), /milk as an ingredient/);
  k = await make(); for (const id of ['A', 'B']) await k.send(`Leo is allergic to chicken, letter ${id}.`, { quote: 'allergic to chicken', ...C('leo') }, id); await assert.rejects(k.settle('A', { ...ok, action: 'dismiss' }), /open question about leo/);
});
test('the second lock: a tray never gets less strict on a way around the facts', async () => {
  const k = await make(), n = await k.ledger.current('child:elena'); await k.ledger.put({ ...n, value: { avoids: [] } }); await k.reopen('x', 'child:elena'); const v = (await k.ledger.current('tray:D1/elena')).value; assert.deepEqual([v.verdict, v.wanted], ['X', 'S']);
});
test('a resend with fewer warnings keeps the first ones', async () => { const k = await make(), t = 'The chick peas may contain PEANUT.'; await k.send(t, NONE); const l = k.ledger, n = await l.current('review:A'); await l.put({ ...n, value: { ...n.value, warns: ['egg', 'peanut'] } }); await k.send(t, NONE); assert.deepEqual((await k.reviews())[0].warns, ['egg', 'peanut']); });
test('a message that came again makes an open decision stale, even when no fact changed', async () => { const k = await make(); await send(k, 'K06'); const [{ seen }] = await k.reviews(), v = (await k.ledger.current('product:cheese')).version; await k.send(says.K06, NONE, 'K06'); assert.equal((await k.ledger.current('product:cheese')).version, v); await assert.rejects(k.settle('K06', { ...ok, action: 'accept', seen }), /changed since you opened it/); });
test('what the person typed replaces the wrong reading for good, also when the message comes again', async () => {
  for (const again of [false, true]) { const k = await make(), t = 'Leo: milk allergy.'; await k.send(t, { quote: t, ...C('leo', 'egg', 'milk') }); await k.settle('A', { ...ok, action: 'correct', target: 'child:leo', value: { avoids: ['milk'] }, sure: true }); if (again) await k.send(t, NONE); assert.deepEqual((await k.reviews())[0].offFile, []); await k.settle('A', { ...ok, action: 'accept' }); assert.deepEqual(await k.fact('child:leo'), { avoids: ['milk'] }); }
});
