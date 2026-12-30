// The rule. Code decides every tray; the model reads documents and explains.
// A fact can carry two extras until a person decides:
//   holds  : what a message wants to take away. It still counts, so memory never gets less strict by itself.
//   doubts : [{ id, may } or { id, all }], messages nobody could settle. "may" lists the allergens in
//            question, "all" means nobody knows what is in it. Either way the trays say "ask".
export const RANK = { S: 0, '?': 1, X: 2 };
const uniq = a => [...new Set(a)].sort();
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const held = (v, f) => (v?.holds ?? []).flatMap(h => h[f] ?? []);
const waiting = v => (v?.doubts ?? []).filter(d => d.all).map(d => `message:${d.id}`), perhaps = v => (v?.doubts ?? []).flatMap(d => d.may ?? []);
export const marked = (v, id) => [...v?.holds ?? [], ...v?.doubts ?? []].some(x => x.id === id);
export const allAvoids = v => uniq([...v?.avoids ?? [], ...held(v, 'avoids')]);
export const noLabel = v => v === null || !!v.gone;
export const allParts = v => uniq([...v.parts, ...held(v, 'parts')]);

// What a fact means today (strict) or would mean if a person agreed to every removal (not strict).
export function productFact(key, v, strict) {
  if (v?.unknown) { const x = (strict && v.safe) || v; return { contains: x.contains, may: x.may, unknown: x.unknown }; } // already a mix
  const open = strict && held(v, 'unknown').length;
  return { contains: [...v?.contains ?? [], ...strict ? held(v, 'contains') : []], may: [...v?.may ?? [], ...perhaps(v), ...strict ? held(v, 'may') : []], unknown: [...noLabel(v) || open ? [key] : [], ...waiting(v)] };
}
export function childFact(v, strict) {
  if (v === null) return { avoids: null, maybe: [], asks: [] };
  return { avoids: strict ? allAvoids(v) : v.avoids, maybe: uniq(perhaps(v)), asks: [...v.gone || (strict && held(v, 'unknown').length) ? ['unread'] : [], ...waiting(v)] };
}
const sum = list => { const contains = uniq(list.flatMap(p => p.contains)); return { contains, may: uniq(list.flatMap(p => p.may)).filter(a => !contains.includes(a)), unknown: uniq(list.flatMap(p => p.unknown)) }; };

// parts: [{ key, value, kept }]; kept = dropped from the recipe by a message no person has agreed to.
export function mix(parts, doubts = []) {
  const extra = { contains: [], may: perhaps({ doubts }), unknown: waiting({ doubts }) };
  const now = sum([...parts.filter(p => !p.kept).map(p => productFact(p.key, p.value, false)), extra]), safe = sum([...parts.map(p => productFact(p.key, p.value, true)), extra]);
  return same(now, safe) ? now : { ...now, safe };
}

const why = k => (k.startsWith('message:') ? `message ${k.slice(8)} waits for a person` : `no label for ${k.split(':')[1]}`);
export function tray(avoids, m, { maybe = [], asks = [] } = {}) {
  if (avoids === null) return { verdict: '?', because: ['no diet note on file'] };
  const hit = avoids.filter(a => m.contains.includes(a));
  if (hit.length) return { verdict: 'X', because: hit.map(a => `contains ${a}`) };
  if (asks.length) return { verdict: '?', because: asks.map(k => (k === 'unread' ? 'the diet note waits for a person' : why(k))) };
  if (!avoids.length && !maybe.length) return { verdict: 'S', because: ['no allergies on file'] };
  if (m.unknown.length) return { verdict: '?', because: m.unknown.map(why) };
  const trace = avoids.filter(a => m.may.includes(a)), open = maybe.filter(a => m.contains.includes(a) || m.may.includes(a));
  if (trace.length || open.length) return { verdict: '?', because: [...trace.map(a => `may contain ${a}`), ...open.map(a => `${a}: a message about this child waits for a person`)] };
  return { verdict: 'S', because: uniq([...avoids, ...maybe]).map(a => `no ${a}`) };
}
// Today's verdict uses everything still held. If agreeing would make it less strict, that is what waits.
export function decide(child, m) {
  const s = childFact(child, true), n = childFact(child, false), today = tray(s.avoids, m.safe ?? m, s), then = tray(n.avoids, m, n);
  return RANK[then.verdict] < RANK[today.verdict] ? { ...today, wanted: then.verdict, wantedBecause: then.because } : today;
}

const pack = (base, holds, doubts) => {
  const out = { ...base, ...holds.length ? { holds } : {}, ...doubts.length ? { doubts } : {} };
  return out.gone && !holds.length && !doubts.length && out.contains && !out.contains.length && !out.may.length ? null : out;
};
const open = v => (v === null ? { contains: [], may: [], gone: true } : v);
const FIELDS = ['contains', 'may', 'avoids', 'parts'];

// Saves a new reading of a fact. Whatever is stricter in the old one stays, as a hold of this message.
export function merge(old, next, id) {
  if (old === undefined) return next; // the first time there is nothing to keep
  const base = open(next), { holds: kept = [], doubts = [], ...was } = old ?? {}, product = !base.avoids && !base.parts;
  const covered = (f, x) => (base[f] ?? []).includes(x) || (['may', 'avoids'].includes(f) && (base.contains ?? base.avoids).includes(x));
  const clear = (h, f) => { if (!h[f]) return; h[f] = h[f].filter(x => !covered(f, x)); if (!h[f].length) delete h[f]; };
  // What the new reading says itself is no longer held or in doubt.
  const holds = kept.map(h => { h = { ...h }; FIELDS.forEach(f => clear(h, f)); if (base.gone) delete h.unknown; return h; }).filter(h => Object.keys(h).length > 1);
  const left = doubts.map(d => { d = { ...d }; if (d.may && product) d.may = d.may.filter(x => !covered('contains', x) && !covered('may', x)); else if (d.may && base.avoids) d.may = d.may.filter(x => !covered('avoids', x)); if (d.may && !d.may.length) delete d.may; return d; }).filter(d => d.all || d.may);
  const h = { id }, already = f => holds.flatMap(x => x[f] ?? []);
  for (const f of product ? ['contains', 'may'] : base.avoids ? ['avoids'] : ['parts']) {
    const gone = (was[f] ?? []).filter(x => !covered(f, x) && !already(f).includes(x) && !(f === 'may' && already('contains').includes(x)));
    if (gone.length) h[f] = gone;
  }
  if ((old === null || was.gone) && !base.gone && !holds.some(x => x.unknown)) h.unknown = ['label'];
  return pack(base, Object.keys(h).length > 1 ? [...holds, h] : holds, left);
}
// Puts a doubt on a fact without changing what it says.
export function doubt(v, d) {
  const { holds = [], doubts = [], ...base } = open(v), old = doubts.find(x => x.id === d.id);
  const one = old?.all || d.all ? { id: d.id, all: true } : { id: d.id, may: [] }, may = uniq([...old?.may ?? [], ...d.may ?? []]);
  if (may.length) one.may = may; else delete one.may;
  return pack(base, holds, [...doubts.filter(x => x.id !== d.id), one]);
}
// A person settled one message. agree: what it wanted to take away goes. Otherwise it stays for good.
export function settle(v, id, agree) {
  if (v === null) return null;
  const { holds = [], doubts = [], ...base } = v, out = structuredClone(base);
  if (!agree) for (const h of holds.filter(x => x.id === id)) { for (const f of FIELDS) if (h[f]) out[f] = uniq([...out[f] ?? [], ...h[f]]); if (h.unknown) out.gone = true; }
  if (out.contains && out.may) out.may = out.may.filter(a => !out.contains.includes(a));
  return pack(out, holds.filter(h => h.id !== id), doubts.filter(d => d.id !== id));
}
