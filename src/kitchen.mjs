// The workflow. ctx is the memory layer (Meko or the stand-in), ledger holds versions and edges.
import { mix, decide, merge, doubt, settle, marked, allParts, allAvoids, productFact, childFact, same, RANK } from './rules.mjs';
import { quoted, names, plain, asAllergens, mentions, withoutFine, saysWithdrawn, saysHarm, onlyDislike, namesFood, saysAll, tidy } from './scan.mjs';
import { read, changeDesk, serve } from './agents.mjs';
import { Log } from './receipt.mjs';

const none = a => (a.length ? a.join(', ') : 'nothing');
const flat = s => s.toLowerCase().replace(/\s+/g, ' ').trim();
const uniq = a => [...new Set(a)].sort();
const TAG = /^\[([a-z]+:[\w-]+) v\d+\]/;
// The model sometimes writes "product:rice" for rice, or MILK for milk. That is spelling, not a different answer.
const bare = p => String(p).trim().replace(/^(product|recipe):/i, '').toLowerCase();
const WORDS = { S: 'SERVE', X: 'DO NOT SERVE', '?': 'ASK' };

const UNCHECKED = 'a fact behind it changed and it is not checked again yet';

export { quoted };

// How many results a search may bring back. On Meko a dish's own fact came as low as place 36 of 50
// (eval/results/meko-search-test.json). 100 holds every fact of this small kitchen; a big one needs a better way.
const ROOM = 100;

export class Kitchen {
  tokens = { input: 0, output: 0, calls: 0, cost: 0, ms: 0 };
  notes = { overruled: [], staleMemories: 0, missedMemories: 0, rejected: [], forPerson: [], failures: [], minor: [] };
  models = new Set();
  log = new Log();
  constructor({ ctx, ledger, model, world }) { Object.assign(this, { ctx, ledger, model, world }); this.allergens = new Set(world.allergens); }

  #count(r) {
    for (const k of ['input', 'output']) this.tokens[k] += r.usage[k];
    this.tokens.calls++; this.tokens.cost += r.cost; this.tokens.ms += r.ms; this.models.add(r.model);
    return r;
  }
  // Spelling is forgiven ("PEANUTS", "almonds"), and so is a plain ingredient that really is in the
  // text ("salt"). Any other unknown name is refused, never guessed.
  // For a child nothing is skipped: "chicken" in an allergy list is an allergy we can't check.
  #clean(list, text, child = false) {
    if (!Array.isArray(list)) throw new Error(`not an allergen list: ${JSON.stringify(list)}`);
    return uniq(list.flatMap(a => {
      const s = String(a).trim(), name = s.toLowerCase().replace(/[\s-]+/g, '_'), means = this.allergens.has(name) ? [name] : asAllergens(s);
      if (!means.length && (child || !(plain(s) && names(text, s)))) throw new Error(`not an allergen list: ${JSON.stringify(list)}`);
      return means;
    }));
  }
  #label(it, text) { const contains = this.#clean(it.contains, text); return { contains, may: this.#clean(it.may ?? [], text).filter(a => !contains.includes(a)) }; }
  // The list of things a person must read. Nothing waits for it: it is there so no miss is silent.
  async #person(id, why) { this.notes.forPerson.push(`${id}: ${why}`); await this.log.add('for a person', { id, why }); }
  // Shared memory gets the strict reading: what is still held counts, and what is open is said.
  #say(key, version, v) {
    const [kind] = key.split(':'), tag = `[${key} v${version}]`;
    if (v === null) return `${tag} Not known: no label on file.`;
    const open = uniq([...v.holds ?? [], ...v.doubts ?? []].map(x => x.id)), wait = open.length ? ` Waiting for a person: message ${open.join(', ')}.` : '';
    if (kind === 'child') { const f = childFact(v, true); return `${tag} ${f.asks.includes('unread') ? 'The diet note is not known yet. At least: m' : 'M'}ust avoid ${none(f.avoids)}.${f.maybe.length ? ` Perhaps also ${f.maybe.join(', ')}.` : ''}${wait}`; }
    if (kind === 'recipe') return `${tag} Made from ${none(allParts(v))}.${wait}`;
    const f = productFact(key, v, true), missing = v.unknown ? f.unknown : f.unknown.filter(k => k === key);
    return `${tag} Contains ${none(uniq(f.contains))}. May contain ${none(uniq(f.may).filter(a => !f.contains.includes(a)))}.${missing.length ? ` No label for ${missing.join(', ')}.` : ''}${wait}`;
  }
  // One place writes facts: the ledger version and the shared memory move together.
  async #fact(key, value, source, deps = [], quote = null) {
    const old = await this.ledger.current(key);
    if (old && same(old.value, value) && same(old.deps, deps)) return { node: old, changed: false };
    const text = this.#say(key, (old?.version ?? 0) + 1, value);
    const ref = old ? await this.ctx.correct(old.ref, text) : await this.ctx.remember(text);
    const node = await this.ledger.put({ key, kind: key.split(':')[0], value, deps, source, quote, ref });
    await this.log.add('fact', { key, version: node.version, value, source, quote, deps });
    return { node, changed: true };
  }

  async setup() {
    const { labels, recipes, notes } = this.world;
    const lab = Object.entries(labels).map(([id, text]) => ({ id, text })), rec = Object.entries(recipes).map(([id, r]) => ({ id, text: r.text })), kid = Object.entries(notes).map(([id, text]) => ({ id, text }));
    const codes = [...Object.keys(labels), ...Object.keys(recipes).filter(r => !/^D\d/.test(r)), 'flatbread'];
    // All reading comes first: a reply nobody can use stops the setup before anything is stored.
    const replies = {}; for (const [agent, list] of [['label-reader', lab], ['recipe-reader', rec], ['diet-reader', kid]]) replies[agent] = this.#count(await read(this.model, agent, list, codes)).json;
    const partsOf = d => { const it = replies['recipe-reader'].items?.find?.(i => i?.id === d.id); return (quoted(d.text, it?.quote) && Array.isArray(it.parts) ? it.parts : []).map(bare); };
    for (const d of rec) { const parts = partsOf(d).filter(p => p !== bare(d.id)); if (!parts.length || parts.some(p => !codes.includes(p))) throw new Error(`recipe ${d.id}: could not be read`); }
    const leads = (id, at, met = []) => partsOf(rec.find(r => r.id === at)).some(p => p !== at && recipes[p] && (p === id || (!met.includes(p) && leads(id, p, [...met, p]))));
    for (const d of rec) if (leads(d.id, d.id)) throw new Error(`recipe ${d.id} contains itself`);
    for (const d of [...lab, ...rec, ...kid]) await this.ctx.addDocument(d.id, d.text);
    const take = async (agent, list, field) => {
      const json = replies[agent];
      for (const d of list) {
        const it = json.items?.find?.(i => i?.id === d.id), quote = quoted(d.text, it?.quote);
        await field(d.id, quote ? { ...it, quote } : null, d.text, quote ? null : 'no usable quote from the document');
      }
    };
    // A document nobody could read stays "not known", which means "ask", never "no allergies". One that
    // mentions an allergen the reading leaves out is saved with a doubt. A person is told of both.
    const first = async (key, it, src, why, value, said) => {
      const own = key.startsWith('product:') ? [key.slice(8)] : [];
      let v = null;
      if (it) { try { v = value(it); } catch (e) { why = e.message; } }
      const missed = v && mentions(said, own, this.world.allergens).filter(a => ![...v.contains ?? [], ...v.may ?? [], ...v.avoids ?? []].includes(a)), id = `start-${key.split(':')[1]}`;
      if (missed?.length) { v = doubt(v, { id, may: missed }); why = `the text mentions ${missed.join(', ')}, the reading does not`; }
      else if (v?.avoids && !v.avoids.length && saysHarm(said) && namesFood(said)) { v = doubt(v, { id, all: true }); why = 'the note speaks of harm, the reading does not'; }
      await this.#fact(key, v, src, [], it?.quote);
      if (why) { this.notes.rejected.push(`${key}: ${why}`); await this.#review(id, { text: src, why: [why], targets: [key], target: key, read: v && { ...v, doubts: undefined }, warns: missed ?? [], refused: !v }); await this.#person('setup', `${key}: ${why}`); }
    };
    await take('label-reader', lab, (id, it, src, why) => first(`product:${id}`, it, src, why, x => this.#label(x, src), src));
    await take('recipe-reader', rec, async (id, it, src) => {
      // "Golden base: passata with curry paste" can be read as if golden base were in itself. That adds
      // no allergen, so the entry is dropped and noted. A loop through another recipe still stops the setup.
      const listed = (it?.parts ?? []).map(bare), parts = listed.filter(p => p !== bare(id)), left = codes.filter(c => c !== id && names(src, c) && !parts.includes(c));
      if (parts.length < listed.length) { this.notes.rejected.push(`recipe:${id}: listed itself, dropped`); await this.log.add('dropped', { key: `recipe:${id}`, listed, kept: parts, why: 'a recipe cannot be its own ingredient' }); }
      const key = `recipe:${id}`, d = `start-${id}`, why = `the text also names ${left.join(', ')}`;
      await this.#fact(key, left.length ? doubt({ parts }, { id: d, all: true }) : { parts }, src, [], it.quote);
      if (left.length) { this.notes.rejected.push(`${key}: ${why}`); await this.#review(d, { text: src, why: [why], targets: [key], target: key, read: { parts }, warns: [], refused: false }); await this.#person('setup', `${key}: ${why}`); }
    });
    await take('diet-reader', kid, (id, it, src, why) => first(`child:${id}`, it, src, why, x => ({ avoids: this.#clean(x.avoids, src, true) }), withoutFine(src)));
    for (const id of Object.keys(recipes)) await this.#mix(id);
    this.dishes = Object.keys(recipes).filter(r => /^D\d/.test(r)); this.children = kid.map(k => k.id);
    for (const d of this.dishes) await this.#serveDish(d, this.children);
    return this;
  }

  // Does making `parts` lead back to `id`? Such a recipe would never finish.
  async #loops(id, parts) {
    for (const p of parts) if (p === id || (this.world.recipes[p] && await this.#loops(id, allParts((await this.ledger.current(`recipe:${p}`)).value)))) return true;
    return false;
  }

  async #mix(id) {
    const recipe = await this.ledger.current(`recipe:${id}`), parts = [];
    for (const p of allParts(recipe.value)) {
      const key = this.world.recipes[p] ? `mix:${p}` : `product:${p}`;
      if (this.world.recipes[p]) await this.#mix(p);
      else if (!await this.ledger.current(key)) await this.#fact(key, null, 'no label on file');
      parts.push({ ...await this.ledger.current(key), kept: !recipe.value.parts.includes(p) });
    }
    const deps = [recipe, ...parts].map(n => ({ key: n.key, version: n.version })).sort((a, b) => (a.key < b.key ? -1 : 1));
    return this.#fact(`mix:${id}`, mix(parts, recipe.value.doubts), 'worked out from the recipe', deps);
  }

  // Shared memory is what the agent reads. Only a memory that says exactly what the ledger
  // holds now is used: old, altered or look-alike text is dropped and counted.
  async #recall(query, keys) {
    const got = new Map();
    for (const h of await this.#try('memory search', () => this.ctx.recall(query, ROOM)) ?? []) {
      const m = h.text.trim().match(TAG);
      if (!m || !keys.includes(m[1])) continue;
      const n = await this.ledger.current(m[1]);
      if (flat(h.text) !== flat(this.#say(n.key, n.version, n.value))) this.notes.staleMemories++;
      else got.set(m[1], h.text);
    }
    this.notes.missedMemories += keys.length - got.size; (this.notes.missedKeys ??= []).push(...keys.filter(k => !got.has(k)));
    return keys.map(k => got.get(k) ?? `[${k}] Not found in memory.`);
  }

  // The model, the search and the trace may fail. The rule still decides, so no tray waits on them.
  // Every failure is logged, and eval/run.mjs throws the whole run away if there is one.
  // minor: nothing the plan or a measured number rests on (a token record, a copy of the report).
  async #try(what, f, minor = false) {
    try { return await f(); } catch (e) { const error = String(e?.message ?? e); this.notes[minor ? 'minor' : 'failures'].push(`${what}: ${error}`); await this.log.add('failure', { what, error }); return null; }
  }

  async #serveDish(dish, children, by) {
    const name = this.world.recipes[dish].name, m = await this.ledger.current(`mix:${dish}`);
    const facts = [...await this.#recall(`What does ${name} (${dish}) contain, and what may it contain?`, [`mix:${dish}`]), ...await this.#recall('child must avoid allergy', children.map(c => `child:${c}`))];
    // One missing fact is a weak search, and is counted. None at all means the memory isn't working.
    if (facts.every(f => f.endsWith('Not found in memory.'))) await this.#try('memory search', () => { throw new Error(`nothing usable came back for ${dish}`); });
    const r = await this.#try('serving agent', async () => this.#count(await serve(this.model, name, children, facts)));
    const out = [];
    for (const c of children) {
      const child = await this.ledger.current(`child:${c}`), key = `tray:${dish}/${c}`, old = await this.ledger.current(key);
      const list = r?.json?.trays, said = Array.isArray(list) ? list.find(t => typeof t?.child === 'string' && t.child.toLowerCase() === c) : undefined, code = decide(child.value, m.value);
      if (r && said?.verdict !== code.verdict) this.notes.overruled.push({ tray: `${dish}/${c}`, model: said?.verdict ?? 'missing', code: code.verdict });
      const value = { ...code, model: said?.verdict ?? null, reason: said?.reason ?? null };
      // Making a tray less strict waits for a person. Making it stricter never waits. The facts already
      // hold back what a message takes away; this is the second lock, for any other way to get there.
      if (old && RANK[code.verdict] < RANK[old.value.verdict]) Object.assign(value, by ? { approvedBy: by } : { verdict: old.value.verdict, because: old.value.because, wanted: code.wanted ?? code.verdict, wantedBecause: code.wantedBecause ?? code.because });
      out.push({ key, value, deps: [child, m].map(n => ({ key: n.key, version: n.version })) });
    }
    const ref = await this.#trace(dish, {
      input: `Who may eat ${name} (${dish})?`, output: `[${dish}] ${name}: ${out.map(t => `${t.key.split('/')[1]} ${WORDS[t.value.verdict].toLowerCase()}${t.value.wanted ? ` (waiting for a person: ${WORDS[t.value.wanted].toLowerCase()})` : ''}`).join('; ')}`,
      reasoning: out.map(t => `${t.key}: ${t.value.because.join(', ')}${t.value.wanted ? `; the facts now say ${t.value.wantedBecause.join(', ')}` : ''} (used ${t.deps.map(d => `${d.key} v${d.version}`).join(', ')})`).join('\n'),
      plan: ['search shared memory', 'model proposes', 'code decides', 'save edges to the exact versions used'], seed: `${dish}-${m.version}-${out.map(t => `${t.key}v${t.deps[0].version}`).join('.')}` }, r);
    for (const t of out) { const n = await this.ledger.put({ ...t, kind: 'tray', source: 'serving-agent', ref }); await this.log.add('tray', { key: t.key, version: n.version, value: t.value, deps: t.deps }); }
    return out;
  }

  async #trace(dish, turn, r) {
    return this.#try('trace', async () => {
      this.threads ??= {};
      const thread = this.threads[dish] ??= await this.ctx.openThread(`${this.world.recipes[dish].name} (${dish})`), ref = await this.ctx.logTurn(thread, turn);
      if (r) await this.#try('token record', () => this.ctx.trackTokens(thread, { name: 'serving-agent', model: r.model, ...r.usage }), true);
      return ref;
    });
  }

  // One message or one decision at a time, so two of them can't mix and a double click does nothing.
  #busy = Promise.resolve();
  #inTurn(f) { const p = this.#busy.then(f); this.#busy = p.catch(() => {}); return p; }

  // The allergens one fact counts: all of it (strict), or only what it says itself plus what message
  // `id` took away. Another message's hold or doubt never covers this one: a person may drop it.
  async #counts(key, value, id) {
    if (value === undefined) value = (await this.ledger.current(key))?.value;
    if (!value) return [];
    const kind = key.split(':')[0], own = f => [...value[f] ?? [], ...(value.holds ?? []).filter(h => h.id === id).flatMap(h => h[f] ?? [])], strict = id === undefined;
    if (kind === 'child') { const f = childFact(value, true); return strict ? [...f.avoids, ...f.maybe] : own('avoids'); }
    if (kind === 'product') { const f = productFact(key, value, true); return strict ? [...f.contains, ...f.may] : [...own('contains'), ...own('may')]; }
    return [...(await Promise.all((strict ? allParts(value) : own('parts')).map(p => this.#counts(`${this.world.recipes[p] ? 'recipe' : 'product'}:${p}`, undefined, id)))).flat(), ...strict ? (value.doubts ?? []).flatMap(d => d.may ?? []) : []];
  }

  // What the strict reading of a fact counts now and `next` would not: allergens, ingredients, a warning
  // that turns from "contains" into "traces", a label that was missing, and questions nobody answered.
  async #missing(key, old, next) {
    const [kind, name] = key.split(':'), inside = async v => (kind === 'child' || !v ? [] : kind === 'product' ? productFact(key, v, true).contains : (await Promise.all(allParts(v).map(async p => { const x = `${this.world.recipes[p] ? 'recipe' : 'product'}:${p}`, n = (await this.ledger.current(x))?.value; return n ? this.world.recipes[p] ? inside(n) : productFact(x, n, true).contains : []; }))).flat());
    const [was, now, wasIn, nowIn] = [await this.#counts(key, old), await this.#counts(key, next), await inside(old), await inside(next)], asks = (v, id) => (v?.doubts ?? []).some(d => d.all && d.id === id);
    const unread = v => (kind === 'product' ? productFact(key, v, true).unknown.includes(key) : kind === 'child' && (v === null || childFact(v, true).asks.includes('unread')));
    return uniq([...was.filter(a => !now.includes(a)), ...wasIn.filter(a => now.includes(a) && !nowIn.includes(a)).map(a => `${a} as an ingredient`), ...kind === 'recipe' ? allParts(old).filter(p => !allParts(next).includes(p)) : [],
      ...unread(old) && !unread(next) ? [`the missing ${kind === 'child' ? 'note' : 'label'} of ${name}`] : [], ...(old?.doubts ?? []).filter(d => d.all && !asks(next, d.id)).length ? [`the open question about ${name}`] : []]);
  }

  // Code reads the message as well. Every child, product and recipe that the text names must be
  // explained by the reading. What is not explained is put in doubt; nothing is ever settled here.
  // value undefined = the reading was refused. Returns the doubts, and the allergens a person must see.
  async #doubts(id, text, facts, target, value, vague) {
    const { recipes, allergens } = this.world, on = (k, f) => facts.filter(x => x.startsWith(`${k}:`)).filter(x => f(x.slice(k.length + 1))), code = key => key.slice(key.indexOf(':') + 1), out = new Map();
    const kids = on('child', c => names(text, c)), goods = on('product', c => names(text, c) && !(kids.length && allergens.includes(c))), dishes = on('recipe', r => names(text, r) || names(text, recipes[r].name));
    const read = value !== undefined, kind = target?.split(':')[0], fact = async key => (await this.ledger.current(key)).value, next = read ? merge(await fact(target), value, id) : undefined, gone = saysWithdrawn(text);
    const add = (key, d) => out.set(key, { id, ...out.get(key), ...d }), said = own => mentions(text, own, allergens);
    // words: allergens said in words of their own. all: also those that a named product brings along.
    const words = said(goods.map(code)), brings = async own => uniq([...said(own.map(code)), ...(await Promise.all(goods.filter(g => !own.includes(g)).map(async g => (await fact(g))?.contains ?? []))).flat()]);
    const ask = async (key, list, v) => { const has = await this.#counts(key, v, id), may = list.filter(a => !has.includes(a)); if (may.length) add(key, { may }); return may.length; };
    const inside = (v, own) => new Set([...v?.parts ?? [], ...(v?.holds ?? []).filter(h => !own || h.id === id).flatMap(h => h.parts ?? [])]);
    const unexplained = (key, v) => { const has = inside(v, true); return [...goods, ...dishes].some(g => g !== key && !/^recipe:D\d/.test(g) && !has.has(code(g))); };

    for (const c of kids) {
      const v = c === target && read ? next : undefined;
      const list = onlyDislike(text) ? words : await brings([]);
      // "Leo is allergic to chicken": harm, a food, and no allergen we know.
      if (!await ask(c, list, v) && !list.length && saysHarm(text) && (goods.length || dishes.length || namesFood(text))) add(c, { all: true });
    }
    for (const g of goods) {
      if (g === target) continue;
      await ask(g, words);
      if (gone && !(read && kind === 'recipe' && value.parts.includes(code(g)) && !names(text, 'label'))) add(g, { all: true });
    }
    for (const x of dishes) {
      if (x === target) continue;
      const v = await fact(x);
      // A base in the dish, or a dish that uses the base, is reached by the links already.
      if (read && kind === 'recipe' && (inside(next).has(code(x)) || inside(v).has(code(target)))) continue;
      if (read || kind === 'product' || unexplained(x, v)) add(x, { all: true }); else await ask(x, words);
    }
    if (kind === 'product') {
      const all = await brings([target]);
      if (read) { await ask(target, all, next); if (gone && value !== null) add(target, { all: true }); }
      else if (goods.includes(target) || !(kids.length + goods.length + dishes.length)) { if (goods.includes(target) || all.length) { await ask(target, all); if (gone || vague || !all.length) add(target, { all: true }); } }
    }
    if (kind === 'recipe') {
      if (read) { await ask(target, words, next); if (unexplained(target, next)) add(target, { all: true }); }
      else if (dishes.includes(target)) add(target, { all: true });
    }
    if (kind === 'child' && !read) { if (kids.includes(target)) { if (vague) add(target, { all: true }); } else if (!(kids.length + goods.length + dishes.length) && words.length) await ask(target, words); }
    const named = kids.length + goods.length + dishes.length;
    return { open: out, warns: uniq([...[...out.values()].flatMap(d => d.may ?? []), ...named ? [] : words]) };
  }

  // Everything a person must settle is kept as an item, saved before anything else happens.
  async #review(id, item) {
    const before = (await this.ledger.current(`review:${id}`))?.value, old = before?.status === 'open' ? before : null;
    const value = { plain: false, ...item, readings: item.refused ? [] : [{ target: item.target, read: item.read }], status: 'open' };
    // The same message again: an open item may grow, never shrink. Every reading of it stays visible.
    if (old) {
      for (const f of ['why', 'targets', 'warns']) value[f] = uniq([...old[f], ...item[f]]);
      value.readings = [...old.readings, ...value.readings.filter(x => !old.readings.some(y => same(x, y)))];
      if (item.refused && !old.refused) Object.assign(value, { target: old.target, read: old.read, refused: false });
      value.plain = value.plain && old.plain; for (const f of ['corrected', 'typed', 'pending']) if (old[f]) value[f] = old[f];
    }
    if (old && same(old, value)) return;
    await this.ledger.put({ key: `review:${id}`, kind: 'review', value, source: item.text });
    await this.log.add('review opened', { id, ...value });
  }

  // Two different messages may carry the same number, and a settled one may arrive again. The second
  // gets its own number, so no message and no decision is lost.
  async #free(id, text) { let name = id; for (let i = 2, n; (n = await this.ledger.current(`review:${name}`)) && (n.value.text !== text || n.value.status !== 'open'); i++) name = `${id}-${i}`; return name; }

  // A message arrives. Returns what was reopened and what changed. Every message, also a clear one,
  // stays on the list until a person confirms how it was read. links: false = no tray is looked at.
  receive(id, text, { links = true } = {}) { return this.#inTurn(() => this.#receive(id, text, links)); }
  async #receive(id, text, links) {
    id = await this.#free(id, text);
    const nodes = [...await this.ledger.list('product'), ...await this.ledger.list('recipe'), ...await this.ledger.list('child')], facts = nodes.map(n => n.key);
    const reply = await this.#try('change desk', async () => this.#count(await changeDesk(this.model, id, text, facts)));
    const c = reply?.json && typeof reply.json === 'object' ? reply.json : {}, target = typeof c.target === 'string' && c.target ? c.target : null, known = facts.includes(target) ? target : null;
    // Refused: the fact stays. What the text touches is put in doubt, and a person must read it.
    const refuse = async (why, vague = false) => {
      const { open, warns } = await this.#doubts(id, text, facts, known, undefined, vague), targets = [...open.keys()].sort();
      this.notes.rejected.push(`${id}: ${why}`); this.notes.forPerson.push(target ? `${id}: ${target} was not changed: ${why}` : `${id}: not applied: ${why}`);
      await this.#review(id, { text, why: [why], targets, target, read: null, warns, refused: true });
      await this.log.add('refused', { id, text, why, forPerson: true, asks: targets });
      for (const [key, d] of open) await this.#doubt(key, d);
      return { ...links ? await this.#reopen(id, target) : this.#still(id, target), refused: why, forPerson: true };
    };
    if (!reply) return refuse('the model did not answer');
    if (!target) return refuse('no fact in the message');
    if (!known) return refuse('unknown fact');
    const [kind, code] = target.split(':'), quote = quoted(text, c.quote);
    if (!names(text, code) && !(kind === 'recipe' && names(text, this.world.recipes[code].name))) return refuse('the message does not name it');
    if (!quote) return refuse('no usable quote from the message');
    let value;
    try {
      if (kind === 'product') value = c.withdrawn === true ? null : this.#label(c, text);
      if (kind === 'child') value = { avoids: this.#clean(c.avoids, text, true) };
      if (kind === 'recipe') { const parts = c.parts?.map?.(bare), can = facts.map(f => f.split(':')).filter(([k, v]) => k === 'product' || (k === 'recipe' && !/^D\d/.test(v))).map(f => f[1]); if (!parts?.length || parts.some(p => !can.includes(p))) throw new Error('unknown ingredient'); if (await this.#loops(code, parts)) throw new Error('the recipe would contain itself'); value = { parts }; }
    } catch (e) { return refuse(e.message, true); }

    const { open, warns } = await this.#doubts(id, text, facts, target, value), old = nodes.find(n => n.key === target).value, next = merge(old, value, id), held = marked(next, id), dishes = [...open.keys()].filter(k => k.startsWith('recipe:') && k !== target).map(k => k.slice(7));
    const still = await this.#missing(target, old, value);
    const why = [...open.size ? [...open].map(([k, d]) => (d.may ? `the message mentions ${d.may.join(', ')}, but ${k} does not say so` : `the message may change ${k} in a way nobody could settle`)) : [], ...held ? ['it makes a fact less strict'] : [], ...!held && still.length ? [`it leaves out ${still.join(', ')}, which still counts`] : [], ...saysAll(text) ? ['it may be about more than one thing'] : []];
    await this.#review(id, { text, why: why.length ? why : ['a person must confirm how it was read'], plain: !why.length, targets: uniq([...held ? [target] : [], ...open.keys()]), target, read: value, warns, refused: false });
    for (const [key, d] of open) if (key !== target) await this.#doubt(key, d);
    await this.#correct(target, value, text, quote, id, open.get(target));
    const report = links ? await this.#reopen(id, target) : this.#still(id, target);
    if (dishes.length) await this.#person(id, `${target} was changed, but the message also names ${dishes.join(', ')}`);
    else if (open.size || saysAll(text)) await this.#person(id, `${target} was changed, but ${why[0]}`);
    return { ...report, forPerson: open.size > 0 || saysAll(text) };
  }
  #still(id, target) { return { id, target, causes: [], refused: null, reopened: [], changed: {} }; }
  // The fact keeps its words and its source; only the open question is added.
  async #doubt(key, d) { const n = await this.ledger.current(key); await this.#fact(key, doubt(n.value === null && key.startsWith('child:') ? { avoids: [], gone: true } : n.value, d), n.source, n.deps, n.quote); }

  // Corrects the fact in shared memory and stops there: what happens without the links.
  // Whatever the new value leaves out is held, so memory never gets less strict without a person.
  correctOnly(target, value, source, quote, id = 'correction') { return this.#inTurn(() => this.#correct(target, value, source, quote, id)); }
  async #correct(target, value, source, quote, id, open = null) {
    id = await this.#free(id, source);
    const old = await this.ledger.current(target);
    let next = merge(old?.value, value, id); if (open) next = doubt(next, open);
    const item = (await this.ledger.current(`review:${id}`))?.value;
    if (marked(next, id) && !(item?.status === 'open' && item.targets.includes(target))) await this.#review(id, { text: source, why: ['it makes a fact less strict'], targets: [target], target, read: value, warns: [], refused: false });
    const { node, changed } = await this.#fact(target, next, source, [], quote);
    if (!changed) await this.log.add('same fact', { key: target, version: node.version, source });
    return changed;
  }

  // Always looks for unfinished work, so sending a message again completes a recall that broke off.
  change(id, target, value, source, quote) {
    return this.#inTurn(async () => { id = await this.#free(id, source); await this.#correct(target, value, source, quote, id); return this.#reopen(id, target); });
  }

  // The messages a person must settle. seen: what a decision must hand back.
  // takes: what accepting it would stop counting. offFile: what it was read to say, but no fact counts (any
  // more), because a save broke off or a later message took it away. trays: what each one holds up, worked out by settling it on
  // paper: only a tray whose answer would differ is listed. uses: how many trays rest on those facts.
  // It waits its turn, so the facts on the screen and `seen` always belong together.
  reviews() { return this.#inTurn(() => this.#reviews()); }
  async #reviews() {
    const facts = new Map(), uses = async (d, key) => { for (const p of allParts(facts.get(`recipe:${d}`))) if (`product:${p}` === key || `recipe:${p}` === key || (this.world.recipes[p] && await uses(p, key))) return true; return false; };
    for (const kind of ['product', 'recipe', 'child']) for (const n of await this.ledger.list(kind)) facts.set(n.key, n.value);
    const blend = (d, f) => { const r = f.get(`recipe:${d}`); return mix(allParts(r).map(p => ({ key: `${this.world.recipes[p] ? 'mix' : 'product'}:${p}`, value: this.world.recipes[p] ? blend(p, f) : f.get(`product:${p}`) ?? null, kept: !r.parts.includes(p) })), r.doubts); };
    const plan = f => { const out = {}; for (const d of this.dishes) { const m = blend(d, f); for (const c of this.children) out[`${d}/${c}`] = decide(f.get(`child:${c}`), m); } return out; }, now = plan(facts), out = [];
    for (const n of await this.ledger.list('review')) {
      const item = { id: n.key.slice(7), seen: await this.#seen(n), ...n.value, trays: [], uses: 0, takes: [], offFile: [] };
      if (item.status === 'open') {
        const after = new Map(facts); for (const key of item.targets) after.set(key, settle(facts.get(key), item.id, true));
        const then = plan(after); for (const t of Object.keys(now)) if (then[t].verdict !== now[t].verdict || then[t].wanted !== now[t].wanted) item.trays.push({ tray: t, verdict: now[t].verdict, to: then[t].verdict });
        for (const key of item.targets) item.takes.push(...await this.#missing(key, facts.get(key), after.get(key)));
        for (const x of this.#stated(item)) item.offFile.push(...await this.#missing(x.target, x.value, facts.get(x.target)));
        item.takes = uniq(item.takes); item.offFile = uniq(item.offFile); if (item.offFile.length) item.plain = false;
        const on = uniq([...item.targets, ...item.readings.map(x => x.target)]);
        for (const t of Object.keys(now)) { const [d, c] = t.split('/'); for (const key of on) if (key === `child:${c}` || key === `recipe:${d}` || (!key.startsWith('child:') && await uses(d, key))) { item.uses++; break; } }
      }
      out.push(item);
    }
    return out;
  }

  // A person settles one message.
  //   correct : the person types one fact themself. The message stays open, because it may say more.
  //   accept  : everything the message says is on file as it should be. What it took away goes. It closes.
  //   dismiss : the message changes nothing. What it took away stays for good, what it added also stays. It closes.
  // What the message says as far as anyone knows: the person's words where they typed a fact, else the readings.
  #stated(item) { const typed = item.typed ?? {}; return [...item.readings.filter(x => !(x.target in typed)).map(x => ({ target: x.target, value: x.read })), ...Object.entries(typed).map(([target, value]) => ({ target, value }))]; }
  // Changes with the message and with every fact, so a decision never covers news the person hasn't seen.
  async #seen(n) { let sum = 0; for (const kind of ['product', 'recipe', 'child']) for (const f of await this.ledger.list(kind)) sum += f.version; return `${n.version}.${sum}`; }

  // seen: what reviews() gave with the message the person read. sure: the things they ticked, in
  // the words of the refusal (error.left). A tick only counts for what was on the screen.
  settle(id, choice) { return this.#inTurn(() => this.#settle(id, choice)); }
  async #settle(id, { action, by, why, target, value, seen, sure } = {}) {
    by = tidy(by).trim(); why = tidy(why).trim(); const word = /[\p{L}\p{N}]/u;
    if (!word.test(by)) throw new Error('A named person must decide.');
    if (!word.test(why)) throw new Error('A reason is needed.');
    const n = await this.ledger.current(`review:${id}`), item = n?.value;
    if (!item) throw new Error('No such message.');
    if (item.status !== 'open') throw new Error(`Already settled by ${item.by}.`);
    if (seen !== await this.#seen(n)) throw new Error('This message or a fact changed since you opened it. Read it again.');
    if (!['accept', 'dismiss', 'correct'].includes(action)) throw new Error('Choose accept, correct or dismiss.');
    // A decision that broke off is finished as it was made, never as another one.
    const begun = item.pending;
    if (begun && (begun.action !== action || (action === 'correct' && begun.target !== target))) throw new Error(`A decision by ${begun.by} was cut short (${begun.action}${begun.target ? ` ${begun.target}` : ''}). Finish that one first.`);
    const finishing = begun ? by : undefined, ticked = Array.isArray(sure) ? sure : []; if (begun) ({ by, why } = begun);
    if (action === 'accept' && item.refused && !item.corrected) throw new Error('This message was refused, so there is no reading to confirm. Correct a fact or dismiss the message.');
    let typed = begun?.typed;
    if (action === 'correct' && !begun) {
      const old = await this.ledger.current(target), [kind] = String(target).split(':');
      if (!old || !['product', 'child', 'recipe'].includes(kind)) throw new Error('Choose the fact to correct.');
      if (kind === 'recipe') { const parts = value?.parts ?? []; if (!parts.length || !(await Promise.all(parts.map(async p => this.world.recipes[p] ? !/^D\d/.test(p) : !!await this.ledger.current(`product:${p}`)))).every(Boolean)) throw new Error('Choose ingredients that are on file.'); if (await this.#loops(target.slice(7), parts)) throw new Error('The recipe would contain itself.'); typed = { parts }; }
      else if (kind === 'child') typed = { avoids: this.#clean(value?.avoids, '', true) };
      else typed = value === null ? null : this.#label(value ?? {}, '');
    }
    const targets = action === 'correct' ? [target] : item.targets, after = new Map(), open = [];
    for (const key of targets) { const f = await this.ledger.current(key); after.set(key, action === 'correct' ? settle(merge(f.value, typed, id), id, true) : settle(f.value, id, action === 'accept')); }
    // What would stop counting? Compare each fact before and after, and never forget the warnings.
    const lost = [], kept = []; for (const [key, v] of after) { kept.push(...await this.#counts(key, v)); lost.push(...await this.#missing(key, (await this.ledger.current(key)).value, v)); }
    // Closing the message also asks for its warnings, and for anything it was read to say that no fact counts.
    if (action !== 'correct') { for (const x of this.#stated(item)) lost.push(...await this.#missing(x.target, x.value, after.has(x.target) ? after.get(x.target) : (await this.ledger.current(x.target)).value)); lost.push(...item.warns.filter(a => !kept.includes(a))); }
    const left = uniq(lost);
    if (left.some(a => !ticked.includes(a))) throw Object.assign(new Error(`This leaves out ${left.join(', ')}. Confirm that you checked the message.`), { left });
    // An unrelated correction doesn't answer a warning: only what the person newly typed does.
    const before = action === 'correct' ? await this.#counts(target, (({ holds, doubts, ...base } = {}) => base)((await this.ledger.current(target)).value ?? {})) : [], added = action === 'correct' ? (await this.#counts(target, typed)).filter(a => !before.includes(a)) : [];
    // Saved first, so a stop halfway never leaves a decision that nobody can trace. Whoever finishes a
    // decision that broke off ticks again what is still to be lost; the log says who did.
    if (!begun) await this.ledger.put({ key: n.key, kind: 'review', value: { ...item, pending: { action, by, why, target, typed, warns: item.warns.filter(a => !added.includes(a)) } }, source: item.text });
    await this.log.add('review', { id, action, by, why, targets, ...action === 'correct' ? { value: typed } : {}, leftOut: left, ...finishing ? { finishedBy: finishing } : {} });
    for (const [key, v] of after) { const f = await this.ledger.current(key), typedNow = action === 'correct'; await this.#fact(key, v, typedNow ? `Typed by ${by}: ${why}` : f.source, f.deps, typedNow ? null : f.quote); }
    for (const key of item.targets) if (marked((await this.ledger.current(key)).value, id)) open.push(key);
    // The item closes last. If this breaks off, it is still open and can be settled again.
    const report = await this.#reopen(id, targets[0] ?? null, finishing && finishing !== by ? `${by}, finished by ${finishing}` : by);
    const { pending, ...rest } = item, saved = { ...rest, targets: open };
    if (action === 'correct') Object.assign(saved, { corrected: uniq([...item.corrected ?? [], target]), typed: { ...item.typed, [target]: typed }, warns: item.warns.filter(a => !added.includes(a) && (!begun || begun.warns.includes(a))) });
    else Object.assign(saved, { status: 'done', action, by, reason: why, ...finishing && finishing !== by ? { finishedBy: finishing } : {} });
    await this.ledger.put({ key: n.key, kind: 'review', value: saved, source: item.text });
    return { ...report, open };
  }

  // The corrected facts behind one decision, read from the versions it used. This also works
  // for a recall that broke off after the dish itself was brought up to date.
  async #causes(key, version, out, seen) {
    if (seen.has(`${key}@${version}`)) return;
    seen.add(`${key}@${version}`);
    for (const d of (await this.ledger.at(key, version)).deps) {
      if (d.key.startsWith('mix:')) await this.#causes(d.key, d.version, out, seen);
      else if ((await this.ledger.current(d.key)).version > d.version) out.add(d.key);
    }
  }

  // What a person at the counter may be told right now. From the moment a changed fact is on file until its new
  // decision is, a tray that said "serve" says "ask". A stricter answer stays. Nothing is written for this:
  // the links say it, so a recheck that breaks off leaves "ask" and never an old "serve". It doesn't wait its
  // turn. Stale is read first: a decision that lands in between shows as "ask" once more, not the other way round.
  async trays() {
    const stale = new Set(await this.ledger.stale());
    return Object.fromEntries((await this.ledger.list('tray')).map(n => [n.key.slice(5), stale.has(n.key) ? { ...n.value, ...n.value.verdict === 'S' && { verdict: '?', because: [UNCHECKED] }, was: n.value.verdict, rechecking: true } : n.value]));
  }

  // Follows the links from every corrected fact and decides the affected trays again.
  reopen(id, target) { return this.#inTurn(() => this.#reopen(id, target)); }
  async #reopen(id, target, by) {
    const stale = await this.ledger.stale(), before = {}, causes = new Set(), open = await Promise.all(stale.filter(key => key.startsWith('tray:')).map(key => this.ledger.current(key)));
    // After a person decided, also look at trays that wait although their facts no longer ask for it.
    if (by) for (const n of await this.ledger.list('tray')) if (n.value.wanted && !stale.includes(n.key)) { const [d, c] = n.key.slice(5).split('/'); if (decide((await this.ledger.current(`child:${c}`)).value, (await this.ledger.current(`mix:${d}`)).value).verdict !== n.value.verdict) stale.push(n.key); }
    if (!stale.length) return this.#still(id, target);
    if (open.length) await this.log.add('recheck', { id, trays: open.map(n => n.key.slice(5)), ask: open.filter(n => n.value.verdict === 'S').map(n => n.key.slice(5)) });
    for (const k of stale) if (k.startsWith('mix:')) await this.#mix(k.slice(4));
    // Ask again: a mix that was rebuilt is a new version, so its trays are stale now.
    const trays = uniq([...await this.ledger.stale(), ...stale]).filter(k => k.startsWith('tray:')).map(k => k.slice(5));
    const seen = new Set();
    for (const t of trays) { const n = await this.ledger.current(`tray:${t}`); before[t] = n.value; await this.#causes(n.key, n.version, causes, seen); }
    for (const d of this.dishes) { const kids = trays.filter(t => t.startsWith(`${d}/`)).map(t => t.split('/')[1]); if (kids.length) await this.#serveDish(d, kids, by); }
    const diff = {};
    for (const t of trays) {
      const v = (await this.ledger.current(`tray:${t}`)).value, b = before[t];
      if (v.verdict !== b.verdict) diff[t] = { from: b.verdict, to: v.verdict, held: false };
      else if (v.wanted && v.wanted !== b.wanted) diff[t] = { from: v.verdict, to: v.wanted, held: true };
    }
    const report = { id, target, causes: [...causes].sort(), refused: null, reopened: trays, changed: diff };
    await this.log.add('recall', report);
    report.file = await this.#try('report file', () => this.ctx.saveFile(`recall-${id}.json`, JSON.stringify({ ...report, log: this.log.entries })), true);
    return report;
  }

  // "Why?" in plain words, from the tray down to the words on the label.
  async explain(key, version, depth = 0) {
    const n = version ? await this.ledger.at(key, version) : await this.ledger.current(key), pad = '  '.repeat(depth);
    if (!n) return [`${pad}${key}: nothing on file`];
    const old = version && version < (await this.ledger.current(key)).version ? ' (OUT OF DATE)' : '';
    const line = n.kind === 'tray' ? `${key} v${n.version}: ${WORDS[n.value.verdict]}, because ${n.value.because.join(', ')}${n.value.wanted ? `. Waiting for a person: the facts now allow ${WORDS[n.value.wanted]}, because ${n.value.wantedBecause.join(', ')}` : ''}${n.value.approvedBy ? `. Approved by ${n.value.approvedBy}` : ''}` : `${this.#say(key, n.version, n.value)}${n.deps.length ? '' : ` Source: "${n.source}"`}`;
    const now = n.kind === 'tray' && !old && (await this.ledger.stale()).includes(key) ? `${key}: ${n.value.verdict === 'S' ? `${WORDS['?']}, because ${UNCHECKED}. The old answer was` : `${UNCHECKED}. Until then the old answer stands`}: ${line.slice(line.indexOf(': ') + 2)}` : line;
    const out = [pad + now + old];
    for (const d of n.deps) out.push(...await this.explain(d.key, d.version, depth + 1));
    return out;
  }
}
