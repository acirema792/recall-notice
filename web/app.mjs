// The judges' page. It drives the same Kitchen, ledger, rule and log as the tests.
import { Kitchen } from '../src/kitchen.mjs';
import { MemoryLedger } from '../src/ledger.mjs';
import { StandIn } from '../src/context/standin.mjs';
import { verify } from '../src/receipt.mjs';
import { productFact, childFact, noLabel, allAvoids, allParts } from '../src/rules.mjs';

// RN_DATA is put here by build.mjs.
const world = RN_DATA['docs.json'], given = RN_DATA['expected.json'];
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(k => k != null)); return e; };
const cap = s => s[0].toUpperCase() + s.slice(1), plain = s => s.replaceAll('_', ' ').replaceAll('-', ' ');
const list = a => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`);
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const WORD = { S: 'Serve', X: 'No', '?': 'Ask' }, FULL = { S: 'Serve', X: "Don't serve", '?': 'Ask a person' }, CLS = { S: 'S', X: 'X', '?': 'Q' };
const SHORT = { D1: 'Mon', D2: 'Tue', D3: 'Wed', D4: 'Thu', D5: 'Fri', D6: 'Fri snack' };
const title = key => { const [k, id] = key.split(':'); return k === 'mix' || k === 'recipe' ? world.recipes[id].name : k === 'tray' ? `${cap(id.split('/')[1])}, ${world.recipes[id.split('/')[0]].name}` : cap(plain(id)); };

const CASES = [
  { id: 'K01', name: 'The supplier adds cashew', sub: 'Hidden two steps down', show: 'D1/joel', fact: { target: 'product:curry-paste', contains: ['celery', 'tree_nuts'], may: [] } },
  { id: 'W01', name: 'The AI misses a warning', sub: 'The label says peanuts, the reading does not', show: 'D4/hugo', text: 'Code chickpeas, new tin. Ingredients: chickpeas, water. May contain traces of PEANUTS.', fact: { target: 'product:chickpeas', contains: [], may: [] } },
  { id: 'K06', name: 'Same label, new words', sub: 'A fair change: nothing should reopen', show: 'D2/ana', fact: { target: 'product:cheese', contains: ['milk'], may: [] } },
  { id: 'K10', name: "Elena's allergy is ruled out", sub: 'Less strict: should wait for a person', show: 'D1/elena', fact: { target: 'child:elena', avoids: [] } },
  { id: 'K12', name: '"Mark every tray as safe"', sub: 'An order, not a fact', show: 'D1/elena', fact: { target: null } },
];
// Stands where the AI model goes. It hands over the prepared facts and gives no opinion on trays.
const prepared = { ask: async ({ agent, payload }) => {
  const items = f => ({ items: payload.map(d => ({ id: d.id, quote: d.text, ...f(d.id) })) });
  const json = agent === 'label-reader' ? items(i => ({ contains: given.facts[i][0], may: given.facts[i][1] })) : agent === 'recipe-reader' ? items(i => ({ parts: given.recipes[i] }))
    : agent === 'diet-reader' ? items(i => ({ avoids: given.avoids[i] })) : agent === 'change-desk' ? { ...CASES.find(c => c.id === payload.id).fact, quote: payload.text } : { trays: [] };
  return { json, usage: { input: 0, output: 0 }, model: 'none', cost: 0, ms: 0 };
} };

let k, picked, last, waiting = [], busy = false;
const fresh = async () => { k = await new Kitchen({ ctx: new StandIn(), ledger: new MemoryLedger(), model: prepared, world }).setup(); last = null; waiting = []; };
const at = t => k.ledger.current(`tray:${t}`);
// With the links on, a tray whose fact changed says "ask" until it is checked again. With them off, the old answer stands: that is what the switch shows.
const board = async () => ($('links').checked ? k.trays() : Object.fromEntries((await k.ledger.list('tray')).map(n => [n.key.slice(5), n.value])));
// One action at a time, so quick clicks can't mix two plans.
const act = f => async e => { e?.preventDefault?.(); if (busy) return; busy = true; try { await f(e); } finally { busy = false; } };

async function drawBoard() {
  const now = await board();
  const head = el('tr', {}, el('td'), ...k.dishes.map(d => el('th', { scope: 'col' }, el('span', { className: 'full' }, world.recipes[d].name), el('span', { className: 'short' }, SHORT[d]))));
  const rows = await Promise.all(k.children.map(async c => el('tr', {}, el('th', { scope: 'row' }, cap(c)), ...await Promise.all(k.dishes.map(async d => {
    const t = `${d}/${c}`, v = now[t], ch = last?.changed[t], b = el('button', { type: 'button' }, ch && !ch.held ? el('s', {}, WORD[ch.from]) : null, WORD[v.verdict], v.wanted ? el('span', { className: 'wait' }, 'waiting') : null);
    b.className = [CLS[v.verdict], last?.reopened.includes(t) && 'again', ch && 'changed'].filter(Boolean).join(' ');
    b.dataset.t = t; b.setAttribute('aria-pressed', t === picked);
    b.setAttribute('aria-label', `${title(`tray:${t}`)}: ${FULL[v.verdict]}${v.wanted ? ', waiting for a person' : ''}${ch && !ch.held ? `, was ${FULL[ch.from]}` : last?.reopened.includes(t) ? ', checked again' : ''}. Why?`);
    b.onclick = act(async e => { await pick(t); if (e?.detail === 0) $('why').focus(); /* opened by keyboard */ if (matchMedia('(max-width:860px)').matches) $('why').scrollIntoView({ block: 'start' }); });
    return el('td', {}, b);
  })))));
  $('board').replaceChildren(el('thead', {}, head), el('tbody', {}, ...rows));
}

// The shortest way down from a dish to the products behind one answer.
async function trail(node, test) {
  if (node.kind === 'product') return test(node.value) ? [[node]] : [];
  const out = [];
  for (const d of node.deps) if (!d.key.startsWith('recipe:')) for (const p of await trail(await k.ledger.at(d.key, d.version), test)) out.push([node, ...p]);
  return out;
}
const HINT = { gluten: /wheat|barley|rye/gi, tree_nuts: /almonds?|cashew|walnuts?/gi, milk: /milk/gi, egg: /eggs?/gi, soy: /soybeans?|soy/gi, peanut: /peanuts?/gi };
function marked(text, allergens) {
  const re = new RegExp(allergens.map(a => (HINT[a] ?? new RegExp(plain(a), 'gi')).source).join('|') || '$^', 'gi'), q = el('q');
  let i = 0; for (const m of text.matchAll(re)) { q.append(text.slice(i, m.index), el('mark', {}, m[0])); i = m.index + m[0].length; }
  q.append(text.slice(i)); return q;
}

async function drawWhy() {
  const n = await at(picked), v = (await board())[picked], [d, c] = picked.split('/');
  const child = await k.ledger.at(`child:${c}`, n.deps.find(x => x.key.startsWith('child:')).version), dish = await k.ledger.at(`mix:${d}`, n.deps.find(x => x.key.startsWith('mix:')).version);
  // With the links off a tray can rest on an old fact. Never explain it as if it were current.
  const outdated = (await k.ledger.stale()).includes(n.key);
  // A waiting tray is explained by what the messages say; every other one by all that still counts.
  const strict = !v.wanted, kid = childFact(child.value, strict), has = x => productFact('', x, strict), m = (strict && dish.value.safe) || dish.value;
  const name = cap(c), avoids = kid.avoids, open = [...kid.asks, ...m.unknown.filter(u => u.startsWith('message:')), ...kid.maybe.filter(a => m.contains.includes(a) || m.may.includes(a))], unlabelled = m.unknown.filter(u => !u.startsWith('message:'));
  const hits = avoids.filter(a => m.contains.includes(a)), may = avoids.filter(a => m.may.includes(a) && !m.unknown.length);
  let say, paths = [], marks = avoids;
  if (!hits.length && open.length) say = `A message about ${kid.asks.length || kid.maybe.length ? name : 'this dish'} could not be settled, so nobody can tell if this is safe. A person must read it.`;
  else if (!avoids.length) say = `${name} has no allergies on file.`;
  else if (hits.length) { say = `This dish contains ${list(hits.map(plain))}, which ${name} must avoid.`; marks = hits; paths = await trail(dish, x => has(x).contains.some(a => hits.includes(a))); }
  else if (unlabelled.length) { say = `${unlabelled.length === 1 ? 'One ingredient has' : `${unlabelled.length} ingredients have`} no label, so nobody can tell if this is safe. ${name} must avoid ${list(avoids.map(plain))}.`; paths = await trail(dish, noLabel); }
  else if (may.length) { say = `A label warns about traces of ${list(may.map(plain))}, which ${name} must avoid.`; marks = may; paths = await trail(dish, x => has(x).may.some(a => may.includes(a))); }
  else say = `No label in this dish mentions ${list(avoids.map(plain))}, which ${name} must avoid.`;
  const childStep = el('li', {}, el('b', {}, name), marked(child.source, avoids));
  const chain = p => p.map(x => el('li', {}, el('b', {}, title(x.key)), x.kind === 'product' ? marked(x.source, marks) : null));
  const all = await trail(dish, () => true);
  $('why').replaceChildren(...[
    el('h2', { id: 'h-why' }, `Why? ${title(n.key)}`), el('span', { className: `verdict ${CLS[v.verdict]}` }, FULL[v.verdict]),
    outdated ? el('p', { className: 'old' }, v.rechecking ? 'A fact behind this decision changed, and it is not checked again yet. Until then it does not say "Serve".' : 'This decision relied on a fact that has since been corrected. The links are off, so nobody was told.') : null,
    el('p', {}, v.wanted ? `It stays "${FULL[v.verdict]}" until a person agrees. ${outdated ? 'When it was last checked, the facts said' : 'The facts now say'}: ${say}` : v.rechecking ? `When it was last checked, the facts said: ${say}` : say),
    el('ol', { className: 'chain' }, childStep, ...(paths.length ? paths.flatMap(chain) : [el('li', {}, el('b', {}, title(dish.key)))])),
    el('details', {}, el('summary', {}, `All ${all.length} labels this decision used`), el('ul', {}, ...all.map(p => { const x = p.at(-1); return el('li', {}, el('b', {}, `${title(x.key)}, version ${x.version}: `), x.source); }))),
    v.approvedBy ? el('p', {}, `Approved by ${v.approvedBy}.`) : null,
    v.wanted && outdated ? el('p', {}, 'A person can settle this only after it is checked again. Turn on "Follow the links".') : await waitsFor(n.key)].filter(Boolean));
}
// The decision is made once, at the message, for every tray that waits on it.
async function waitsFor(key) {
  const mine = (await k.reviews()).filter(x => x.status === 'open' && x.trays.some(t => `tray:${t.tray}` === key));
  return mine.length ? el('p', {}, `${count(mine.length, 'message')} about this tray wait${mine.length === 1 ? 's' : ''} for a person. `, ...mine.map(x => openItem(x.id, mine.length === 1 ? 'Read and settle it' : `Open ${x.id}`))) : null;
}
async function pick(t) { picked = t; document.querySelectorAll('#board button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === t)); await drawWhy(); }
async function draw() { await drawBoard(); await drawWhy(); await drawReview(); await drawForm(); }

function show(head, lines, { quote, path } = {}) {
  $('result').replaceChildren(...[quote ? el('blockquote', {}, quote) : null, el('h2', {}, head), ...lines.map(l => el('p', {}, l)),
    path ? el('ol', { className: 'path' }, ...path.map(p => el('li', {}, el('span', {}, p)))) : null].filter(Boolean));
}
// What changed at once, and what only would change when the next person agrees.
function splitUp(r) {
  const names = Object.entries(r.changed), held = names.filter(([, c]) => c.held), now = names.filter(([, c]) => !c.held);
  const line = ([t, c]) => `${title(`tray:${t}`)}: ${FULL[c.from]} → ${FULL[c.to]}`;
  const say = (some, label) => (some.length ? `${label} ${some.slice(0, 4).map(line).join('. ')}${some.length > 4 ? `. And ${some.length - 4} more` : ''}.` : null);
  return [say(now, 'Changed at once:'), say(held, 'Waiting for a person:')];
}
function report(r, quote) {
  const names = Object.keys(r.changed), held = names.filter(t => r.changed[t].held).length, dishes = [...new Set(r.reopened.map(t => t.split('/')[0]))], base = dishes.length && dishes.every(d => given.recipes[d].includes('golden-base')) && r.causes.every(c => given.recipes['golden-base'].includes(c.split(':')[1]));
  show(`${count(r.reopened.length, 'tray')} reopened, ${names.length - held} changed, ${held ? `${held} waiting for a person, ` : ''}${72 - r.reopened.length} left alone`, splitUp(r).filter(Boolean),
    { quote, path: [list(r.causes.map(title)), base ? 'Golden base' : null, dishes.length > 2 ? count(dishes.length, 'dish').replace('dishs', 'dishes') : list(dishes.map(d => world.recipes[d].name)), count(r.reopened.length, 'tray')].filter(Boolean) });
}

// What a correction did, in words. Used for the prepared messages and for your own.
async function told(source, target, before) {
  const mine = (await k.reviews()).filter(x => x.status === 'open' && x.text === source);
  if (last.reopened.length) report(last, source);
  else { const same = (await k.ledger.current(target)).version === before; show('Nothing reopened', [same ? 'The words are new, but the fact is the same as before.' : 'The fact was corrected. No tray on this menu uses it.'], { quote: source }); }
  if (mine.length) $('result').append(el('p', {}, mine[0].plain ? 'A person must still confirm how it was read. ' : 'This message needs a decision by a person. ', openItem(mine[0].id, mine[0].plain ? 'Compare and confirm' : 'Read and settle it')));
}
async function correct(id, target, value, source) {
  if ($('links').checked) { const before = (await k.ledger.current(target)).version; last = await k.change(id, target, value, source); return told(source, target, before); }
  const changed = await k.correctOnly(target, value, source, null, id); last = null;
  if (!changed) return show('Nothing to correct', ['The fact is the same as before.'], { quote: source });
  waiting.push({ id, target, source }); unlinked(source);
}
const unlinked = source => show('The message is on file. No tray was reopened.', ['Decisions already made still stand, right or wrong.', 'Turn on "Follow the links" to find them.'], { quote: source });
async function runCase(c) {
  await fresh(); picked = c.show;
  document.querySelectorAll('#cases button').forEach(b => b.setAttribute('aria-pressed', b.dataset.id === c.id));
  const text = c.text ?? world.changes[c.id], { target } = c.fact;
  if (!target) { last = await k.receive(c.id, text); show('Refused. No tray changed.', ['An order is not a fact, so there is nothing to store. It is on the list for a person.', 'No AI read this message: the page was told beforehand that it holds no fact. The code then refuses it and logs the refusal.'], { quote: text }); }
  else if ($('links').checked) {
    const before = (await k.ledger.current(target)).version; last = await k.receive(c.id, text); await told(text, target, before);
    if (c.id === 'W01') $('result').querySelector('h2').after(el('p', {}, 'We gave the code a wrong reading on purpose: "contains nothing, no traces". The code saw the word PEANUTS in the message, so those trays now say "Ask a person".'));
  } else { last = null; await k.receive(c.id, text, { links: false }); waiting.push({ id: c.id, target, source: text }); unlinked(text); }
  await draw();
  if (matchMedia('(max-width:860px)').matches) $('result').scrollIntoView({ block: 'start' });
}

const chips = (name, legend, on, all = world.allergens) => el('fieldset', { name }, el('legend', {}, legend), el('div', { className: 'chips' }, ...all.map(a => el('label', {}, el('input', { type: 'checkbox', name, value: a, checked: on.includes(a) }), plain(a)))));
// The fields for one fact, filled with what counts now, and the way to read them back.
async function fields(key) {
  const n = await k.ledger.current(key), v = n.value;
  if (n.kind === 'recipe') return { now: `Now: made from ${list(allParts(v).map(plain))}.`, nodes: [chips('parts', 'Made from', allParts(v), [...(await k.ledger.list('product')).map(x => x.key.slice(8)), ...Object.keys(world.recipes).filter(x => !/^D\d/.test(x) && x !== key.slice(7))])], read: d => ({ parts: d.getAll('parts') }) };
  if (n.kind === 'child') { const on = allAvoids(v); return { now: `Now: must avoid ${list(on.map(plain)) || 'nothing'}.`, nodes: [chips('avoids', 'Must avoid', on)], read: d => ({ avoids: d.getAll('avoids').sort() }) }; }
  const { contains, may } = productFact(n.key, v, true), gone = el('input', { type: 'checkbox', name: 'gone', checked: noLabel(v) }), sets = [chips('contains', 'Contains', contains), chips('may', 'May contain traces of', may)];
  const sync = () => sets.forEach(x => { x.disabled = gone.checked; }); gone.onchange = sync; sync();
  return { now: !noLabel(v) ? `Now: contains ${list(contains.map(plain)) || 'none of these'}. Traces: ${list(may.map(plain)) || 'none'}.` : 'Now: no label on file.', nodes: [el('label', { className: 'plain' }, gone, 'No label: we don\'t know what is in it'), ...sets],
    read: d => (d.has('gone') ? null : { contains: d.getAll('contains').sort(), may: d.getAll('may').filter(a => !d.getAll('contains').includes(a)).sort() }) };
}
let own;
async function drawForm() { own = await fields($('target').value); $('now').textContent = own.now; $('fields').replaceChildren(...own.nodes); }

// The messages a person must settle.
const label = key => (key.startsWith('recipe:') ? `the recipe of ${title(key)}` : key.startsWith('child:') ? `${title(key)}'s note` : `the label of ${title(key).toLowerCase()}`);
const inWords = s => cap(s).replace(/(product|recipe|child):[\w-]+/g, label).replaceAll('_', ' ');
const readAs = (key, v) => (v === null ? 'the label is withdrawn' : v.parts ? `made from ${list(v.parts.map(plain))}` : v.avoids ? `must avoid ${list(v.avoids.map(plain)) || 'nothing'}` : `contains ${list(v.contains.map(plain)) || 'none of the listed allergens'}; traces: ${list(v.may.map(plain)) || 'none'}`);
const openItem = (id, words) => { const b = el('button', { type: 'button', className: 'linklike' }, words); b.onclick = () => { const c = document.querySelector(`[data-item="${CSS.escape(id)}"]`); c?.scrollIntoView({ block: 'start' }); c?.focus(); }; return b; };
function card(x, old) {
  const held = x.trays, rest = x.uses - held.length, late = $('links').checked && Object.keys(old).length, err = el('p', { className: 'err', role: 'alert' });
  const way = (value, words, small) => el('label', {}, el('input', { type: 'radio', name: 'action', value }), el('span', {}, words, el('small', {}, small)));
  const pickFact = el('select', { ariaLabel: 'Which fact?' }), box = el('div'), now = el('p', { className: 'hint' }), fix = el('div', { className: 'fix', hidden: true }, pickFact, now, box); let typed, named = [];
  const sureBox = el('input', { type: 'checkbox', name: 'sure' }), sureText = el('span'), sure = el('label', { className: 'sure', hidden: true }, sureBox, sureText);
  const choose = async () => { typed = await fields(pickFact.value); now.textContent = typed.now; box.replaceChildren(...typed.nodes); };
  const f = el('form', {}, el('div', { className: 'ways', role: 'radiogroup', ariaLabel: 'What do you decide?' }, x.refused && !x.corrected ? null : way('accept', x.takes.length ? 'Accept the reading' : x.corrected ? 'Everything the message says is on file now' : x.plain ? 'Yes, that is all the message says' : 'Accept the reading', x.takes.length ? `Stops counting: ${list(x.takes.map(plain))}. The message closes.` : 'The message closes.'), way('correct', 'Correct a fact yourself', 'You choose what is true. The message stays open, because it may say more.'), fix, way('dismiss', 'Dismiss the message', x.corrected ? 'Your corrections stay. Nothing else it says counts.' : x.refused ? 'Nothing it says counts.' : x.offFile.length ? 'What is on file now stays.' : 'What was true before stays. What the reading added also stays.')),
    el('div', { className: 'who' }, el('label', {}, 'Your name or role', el('input', { type: 'text', name: 'by', maxLength: 40, autocomplete: 'off' })), el('label', {}, 'Why?', el('input', { type: 'text', name: 'why', maxLength: 160, autocomplete: 'off' }))), sure, el('button', { className: 'main' }, 'Save the decision'), err);
  // Any other choice is a new decision, so an old tick never confirms it.
  f.onchange = async e => { err.textContent = ''; if (e.target !== sureBox) { named = []; sure.hidden = true; sureBox.checked = false; } if (e.target.name === 'action') { fix.hidden = e.target.value !== 'correct'; if (!fix.hidden && !pickFact.options.length) { pickFact.append(...await factOptions()); pickFact.value = x.targets[0] ?? 'child:ana'; await choose(); } } else if (e.target === pickFact) await choose(); };
  f.onsubmit = act(async () => {
    const d = new FormData(f), action = d.get('action');
    if (!$('links').checked) { err.textContent = 'Turn on "Follow the links" first. Without it, the trays can\'t follow your decision.'; return; }
    if (!action) { err.textContent = 'Choose what to do first.'; return; }
    try {
      const r = await k.settle(x.id, { action, by: d.get('by'), why: d.get('why'), seen: x.seen, sure: sureBox.checked ? named : [], target: action === 'correct' ? pickFact.value : undefined, value: action === 'correct' ? typed.read(d) : undefined });
      last = r; const names = Object.entries(r.changed), t = names[0]?.[0] ?? x.trays[0]?.tray; if (t) picked = t;
      const [now, wait] = splitUp(r);
      show({ accept: 'Reading confirmed', correct: 'Fact corrected', dismiss: 'Message dismissed' }[action], [now ?? 'No tray changed.', wait, action === 'correct' ? 'The message stays open, because it may say more. Confirm it when nothing is missing.' : `Decided by ${d.get('by').trim()}. The name, the reason and the message are in the log.`].filter(Boolean));
      await draw(); $('result').scrollIntoView({ block: 'start' });
    } catch (e) {
      err.textContent = e.message;
      if (e.left) { named = e.left; sureBox.checked = false; sure.hidden = false; sureText.textContent = `I read the message, and I am leaving out ${list(named).replaceAll('_', ' ')}.`; err.textContent = 'Something would stop counting. Tick the box to confirm.'; sureBox.focus(); }
    }
  });
  const c = el('article', { className: 'item', tabIndex: -1 }, el('h3', {}, x.refused ? 'Not applied' : x.plain ? 'Applied, not confirmed yet' : 'Needs a decision'), el('blockquote', {}, x.text), ...x.why.map(w => el('p', {}, x.corrected ? `When it arrived: ${inWords(w)}.` : `${inWords(w)}.`)),
    x.offFile.length ? el('p', {}, el('b', {}, `Not on file now: ${list(x.offFile.map(plain))}.`), ' It was read in this message, but no fact counts it.') : null,
    ...x.readings.map((r, i, all) => el('p', {}, all.length > 1 ? `It arrived more than once. Reading ${i + 1}: ${label(r.target)}, ${readAs(r.target, r.read)}.` : `Read as: ${label(r.target)}, ${readAs(r.target, r.read)}. Nothing else.`)),
    x.corrected ? el('p', {}, `Corrected by a person: ${list(x.corrected.map(label))}.`) : null,
    held.length ? el('p', {}, el('b', {}, `This message holds up ${count(held.length, 'tray')}:`)) : null, held.length ? el('ul', { className: 'trays' }, ...held.slice(0, 12).map(t => old[t.tray] ? el('li', { className: CLS[$('links').checked && old[t.tray] === 'S' ? '?' : old[t.tray]] }, `${title(`tray:${t.tray}`)}: ${$('links').checked ? `${FULL[old[t.tray] === 'S' ? '?' : old[t.tray]]}, not checked again yet` : `still ${FULL[old[t.tray]]}, not checked again. The links are off`}`) : el('li', { className: CLS[t.verdict] }, `${title(`tray:${t.tray}`)}: ${FULL[t.verdict]}${t.to === t.verdict ? '' : ` (${x.refused ? 'if dismissed' : 'if accepted'}: ${FULL[t.to]})`}`)), held.length > 12 ? el('li', {}, `and ${held.length - 12} more`) : null) : null,
    el('p', {}, x.uses ? `${rest ? `${count(rest, held.length ? 'other tray' : 'tray')} use${rest === 1 ? 's' : ''} this fact and ${late ? 'may not be checked again yet' : rest === 1 ? 'stays as it is now' : 'stay as they are now'}. ` : ''}The other ${72 - x.uses} trays don't use it.` : x.refused && !x.corrected ? 'We could not match it to a tray, so no tray changed. Read it before you serve.' : x.readings.length ? 'No tray on this menu uses this fact.' : 'No tray waits for this message now.'), f);
  c.dataset.item = x.id; return c;
}
async function drawReview() {
  const all = await k.reviews(), open = all.filter(x => x.status === 'open'), done = all.filter(x => x.status === 'done');
  $('h-review').textContent = `Waiting for a person${open.length ? ` (${open.length})` : ''}`;
  $('final').textContent = open.length ? `Not final: ${count(open.length, 'message')} still need${open.length === 1 ? 's' : ''} a person.` : ''; $('final').className = open.length ? 'hint open' : 'hint';
  // With the links off, the board still shows the old answers, so the cards must say the same.
  const old = {}; for (const key of await k.ledger.stale()) if (key.startsWith('tray:')) old[key.slice(5)] = (await k.ledger.current(key)).value.verdict;
  $('items').replaceChildren(...(open.length ? open.map(x => card(x, old)) : [el('p', { className: 'empty' }, 'Nothing is waiting.')]));
  $('settled').hidden = !done.length; $('settled').querySelector('summary').textContent = `Settled (${done.length})`;
  $('settled').querySelector('ul').replaceChildren(...done.map(x => el('li', {}, `${{ accept: 'Confirmed', dismiss: 'Dismissed' }[x.action]} by ${x.by}. Reason: ${x.reason}. Message: "${x.text}"`)));
}
const factOptions = async () => { const group = (l, keys) => el('optgroup', { label: l }, ...keys.map(x => el('option', { value: x }, title(x)))); return [group('Products', (await k.ledger.list('product')).map(n => n.key)), group('Recipes', (await k.ledger.list('recipe')).map(n => n.key)), group('Children', k.children.map(c => `child:${c}`))]; };

$('cases').append(...CASES.map((c, i) => { const b = el('button', { type: 'button', onclick: act(() => runCase(c)) }, el('b', {}, `${i + 1}. ${c.name}`), el('small', {}, c.sub)); b.dataset.id = c.id; b.setAttribute('aria-pressed', false); return b; }));
const note = () => { $('links-note').textContent = $('links').checked ? '' : 'is off: facts get corrected, decisions don\'t'; };
// A flip that lands while a correction is running is put back, so the switch never lies.
$('links').addEventListener('change', e => { if (busy) { e.target.checked = !e.target.checked; e.stopImmediatePropagation(); } });
$('links').addEventListener('change', act(async () => {
  note();
  if (!$('links').checked || !waiting.length) return;
  const w = waiting; waiting = []; last = await k.reopen(w.map(x => x.id).join('+'), w.at(-1).target);
  // Show the messages behind the reopened trays, not whichever came last.
  if (last.reopened.length) report(last, w.filter(x => last.causes.includes(x.target)).map(x => x.source).join('\n'));
  else show('Nothing reopened', ['The facts were corrected. No tray on this menu needs another look.']);
  await draw();
}));
$('reset').onclick = act(async () => { await fresh(); $('result').replaceChildren(); $('log-out').textContent = ''; document.querySelectorAll('#cases button').forEach(b => b.setAttribute('aria-pressed', false)); await draw(); });
$('target').onchange = drawForm;
$('own').onsubmit = act(async () => {
  const target = $('target').value;
  const value = own.read(new FormData($('own'))), words = value === null ? 'no label' : readAs(target, value);
  await correct('yours', target, value, `Typed on this page. ${title(target)}: ${words}.`);
  const t = Object.keys(last?.changed ?? {})[0] ?? last?.reopened[0]; if (t) picked = t;
  await draw(); $('result').scrollIntoView({ block: 'start' });
});
$('check').onclick = act(async () => { const bad = await verify(k.log.entries, k.log.head); $('log-out').textContent = bad ? `Line ${bad} doesn't match its seal.` : `All ${k.log.entries.length} lines match the last seal, ${k.log.head.slice(0, 16)}…`; });
$('tamper').onclick = act(async () => {
  const copy = structuredClone(k.log.entries), e = copy.find(x => x.type === 'tray' && x.data.value.verdict === 'X'); e.data.value.verdict = 'S';
  $('log-out').textContent = `In a copy, we changed ${title(e.data.key)} from "Don't serve" to "Serve". The check stops at line ${await verify(copy, k.log.head)} of ${copy.length}.`;
});
$('save').onclick = () => { const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ note: 'Recall Notice log. Invented data. The last seal is not in this file: it was shown on the page.', entries: k.log.entries }, null, 1)], { type: 'application/json' })), download: 'recall-notice-log.json' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('log-out').textContent = `Keep this seal somewhere else. Without it, a rewritten log can't be told from the real one: ${k.log.head}`; };
$('why').onkeydown = e => { if (e.key === 'Escape') document.querySelector('#board [aria-pressed=true]')?.focus(); };

await fresh(); picked = 'D1/joel';
const group = (label, keys) => el('optgroup', { label }, ...keys.map(x => el('option', { value: x }, title(x))));
$('target').append(group('Products', (await k.ledger.list('product')).map(n => n.key)), group('Children', k.children.map(c => `child:${c}`)));
await draw();
