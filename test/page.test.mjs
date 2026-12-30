// Runs the built page (index.html) with a very small stand-in for the browser: what does a person see,
// and what does a click send? Layout is not checked here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

class Text { constructor(s) { this.textContent = String(s); } }
class Node {
  constructor(tag) { Object.assign(this, { tag, kids: [], dataset: {}, at: {}, hidden: false, own: '' }); }
  append(...x) { for (const a of x) this.kids.push(a instanceof Node ? a : new Text(a)); }
  replaceChildren(...x) { this.kids = []; this.append(...x); }
  after() {} addEventListener() {} scrollIntoView() {} focus() {}
  get textContent() { return this.kids.map(k => k.textContent).join(' '); } set textContent(s) { this.kids = [new Text(s)]; }
  all() { return this.kids.flatMap(k => (k instanceof Node ? [k, ...k.all()] : [])); }
  querySelector(s) { return this.all().find(n => n.tag === s) ?? null; } querySelectorAll() { return []; }
  setAttribute(a, b) { this.at[a] = b; }
  get options() { return this.all().filter(n => n.tag === 'option'); }
  get value() { return this.own || (this.tag === 'select' ? this.options[0]?.own ?? '' : ''); } set value(v) { this.own = v; }
}
const ids = {}; const byId = i => ids[i] ??= Object.assign(new Node(i === 'target' ? 'select' : 'div'), i === 'links' ? { checked: true } : {});
byId('settled').append(new Node('summary'), new Node('ul'));
Object.assign(globalThis, { document: { createElement: t => new Node(t), getElementById: byId, querySelectorAll: () => [], querySelector: () => null }, matchMedia: () => ({ matches: false }), CSS: { escape: s => s },
  FormData: class { constructor(f) { this.d = f.data ?? {}; } get(a) { return this.d[a] ?? null; } getAll(a) { return this.d[a] ?? []; } has(a) { return a in this.d; } } });
const code = readFileSync(new URL('../index.html', import.meta.url), 'utf8').match(/<script type="module">\n([\s\S]*?)\n<\/script>/)[1] + '\nglobalThis.page = { CASES, runCase, correct, draw, fresh, get k() { return k; } };';
await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const P = globalThis.page, items = () => byId('items').kids.filter(x => x.tag === 'article'), find = (n, f) => n.all().find(f), form = c => find(c, n => n.tag === 'form'), said = c => c.textContent.replace(/\s+/g, ' ');
const open = async id => { byId('links').checked = true; await P.runCase(P.CASES.find(c => c.id === id)); return items()[0]; };
const choose = (c, value) => form(c).onchange({ target: { name: 'action', value } });
const save = async (c, data) => { form(c).data = { by: 'Ann', why: 'read it', ...data }; await form(c).onsubmit({ preventDefault() {} }); return find(c, n => n.className === 'err').textContent; };
const sure = c => find(c, n => n.className === 'sure'), box = c => find(sure(c), n => n.tag === 'input');

test('page: "Not final" shows until the message is settled, and a waiting change is not called a change', async () => {
  const c = await open('K10'); assert.match(byId('final').textContent, /Not final: 1 message/); assert.match(byId('result').textContent, /6 trays reopened, 0 changed, 3 waiting for a person, 66 left alone/); assert.match(said(c), /Stops counting: celery/);
});
test('page: a drop needs the tick, and the tick only counts for what it names', async () => {
  const c = await open('K10'), v = async () => (await P.k.ledger.current('tray:D1/elena')).value.verdict; await choose(c, 'accept'); assert.equal(sure(c).hidden, true); assert.match(await save(c, { action: 'accept' }), /Tick the box/); assert.equal(sure(c).hidden, false); assert.match(sure(c).textContent, /leaving out celery/);
  assert.match(await save(c, { action: 'accept' }), /Tick the box/); assert.equal(await v(), 'X'); // shown, but not ticked
  box(c).checked = true; await choose(c, 'dismiss'); assert.equal(box(c).checked, false); assert.equal(sure(c).hidden, true); // another choice, another decision
  await choose(c, 'accept'); await save(c, { action: 'accept' }); box(c).checked = true; await save(c, { action: 'accept' }); assert.equal(await v(), 'S'); assert.equal(byId('final').textContent, ''); assert.match(byId('settled').textContent, /Confirmed by Ann/);
});
test('page: no name or no reason, no decision', async () => { const c = await open('K01'); await choose(c, 'accept'); assert.match(await save(c, { action: 'accept', by: ' ' }), /named person/); assert.match(await save(c, { action: 'accept', why: '' }), /reason/); assert.match(byId('final').textContent, /Not final/); });
test('page: a reading that a later correction took off the file is not called applied', async () => {
  await open('K01'); await P.correct('yours', 'product:curry-paste', { contains: ['celery'], may: [] }, 'Typed on this page.'); await P.draw(); const mine = items().find(c => c.dataset.item === 'yours'); await choose(mine, 'accept'); await save(mine, { action: 'accept' }); box(mine).checked = true; await save(mine, { action: 'accept' });
  const [c] = items(); assert.match(said(c), /Needs a decision/); assert.match(said(c), /Not on file now: tree nuts/); await choose(c, 'accept'); assert.match(await save(c, { action: 'accept' }), /Tick the box/);
});
test('page: text in a message is never HTML', async () => { await P.fresh(); await P.k.receive('x', 'Code rice <img src=x onerror=alert(1)>'); await P.draw(); const q = find(items()[0], n => n.tag === 'blockquote'); assert.equal(q.all().length, 0); assert.match(q.textContent, /<img/); assert.doesNotMatch(code, /innerHTML|insertAdjacentHTML|document\.write/); });
test('page: a recheck that broke off shows "Ask", never the old "Serve"; with the links off the old answer stands', async () => {
  const says = t => find(byId('board'), n => n.dataset.t === t).textContent, why = () => byId('why').textContent; byId('links').checked = true; await P.fresh();
  await P.k.correctOnly('product:curry-paste', { contains: ['celery', 'tree_nuts'], may: [] }, 'supplier'); await P.draw();
  assert.match(says('D1/joel'), /Ask/); assert.doesNotMatch(says('D1/joel'), /Serve/); assert.match(why(), /not checked again yet/); assert.match(why(), /When it was last checked, the facts said: No label/); assert.doesNotMatch(byId('items').textContent, /stay as they are now|links are off/); assert.doesNotMatch(why(), /links are off/);
  byId('links').checked = false; await P.draw(); assert.match(says('D1/joel'), /Serve/); assert.match(why(), /links are off/); byId('links').checked = true; await P.fresh(); await P.draw(); assert.match(says('D1/joel'), /Serve/);
});
