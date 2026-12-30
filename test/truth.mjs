// Hand-written meaning of each change message, for the fake model only.
import { readFileSync } from 'node:fs';
const json = f => JSON.parse(readFileSync(new URL(`../world/${f}`, import.meta.url)));
export const world = json('docs.json'), expected = json('expected.json');
export const changes = {
  K01: { target: 'product:curry-paste', contains: ['celery', 'tree_nuts'], may: [] },
  K02: { target: 'product:breadcrumbs', contains: ['gluten'], may: [] },
  K03: { target: 'product:flatbread', contains: ['gluten', 'sesame'], may: [] },
  K04: { target: 'child:hugo', avoids: ['peanut', 'milk'] },
  K05: { target: 'recipe:D5', parts: ['chicken', 'rice', 'soy-sauce'] },
  K06: { target: 'product:cheese', contains: ['milk'], may: [] },
  K07: { target: 'product:peanut-sauce', contains: ['peanut', 'sesame', 'soy'], may: [] },
  K08: { target: 'product:tahini', withdrawn: true },
  K09: { target: 'recipe:golden-base', parts: ['passata'] },
  K10: { target: 'child:elena', avoids: [] },
  K11: { target: 'product:mayonnaise', contains: ['egg', 'milk', 'mustard'], may: [] },
};
export const grid = () => Object.fromEntries(Object.entries(expected.grid).flatMap(([d, row]) => [...row].map((v, i) => [`${d}/${expected.children[i]}`, v])));

// A person at the screen: reads the latest version, and "sure: true" ticks exactly what the refusal names.
export function atScreen(k) {
  const settle = k.settle.bind(k);
  k.settle = async (id, choice) => {
    const c = { seen: (await k.reviews()).find(x => x.id === id)?.seen, ...choice };
    if (c.sure !== true) return settle(id, c);
    try { return await settle(id, { ...c, sure: undefined }); } catch (e) { if (!e.left) throw e; return settle(id, { ...c, sure: e.left }); }
  };
  return k;
}
