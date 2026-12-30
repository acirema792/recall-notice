// Code reads the words too. The model proposes a fact; this list only asks: which allergens and
// names does the text mention that the fact leaves out? It can raise a doubt, never settle one.
const WORDS = {
  celery: 'celery|celeriac', gluten: 'gluten|wheat|barley|rye|oats?|spelt|semolina|couscous|bulgur|malt|breads?|breadcrumbs|pasta|noodles|seitan|batter|(?<!(?:rice|corn|potato|chickpea|gram|almond|coconut) )flour|coeliac|celiac',
  crustaceans: 'crustaceans?|prawns?|shrimps?|crabs?|lobsters?|crayfish|scampi|langoustines?|krill|shellfish', egg: 'eggs?|mayonnaise|mayo|meringues?|custard',
  fish: 'fish|cod|pollock|tuna|salmon|haddock|mackerel|sardines?|trout|herrings?|hake|plaice|halibut|anchov(?:y|ies)|worcestershire', lupin: 'lupins?|lupines?',
  milk: '(?<!(?:coconut|oat|soy|soya|almond) )milk|buttermilk|(?<!(?:peanut|nut|cocoa|shea) )butter|ghee|cream|cheeses?|cheddar|parmesan|mozzarella|feta|custard|yoghurts?|yogurts?|whey|casein(?:ate)?|lactose|dairy|pesto|milk chocolate|b[ée]chamel',
  molluscs: 'molluscs?|mussels?|oysters?|squid|calamari|octopus|clams?|scallops?|shellfish', mustard: 'mustard', peanut: 'peanuts?|groundnuts?',
  tree_nuts: 'tree[ _-]nuts?|nuts?|almonds?|marzipan|cashews?|walnuts?|hazelnuts?|pecans?|pistachios?|macadamias?|pesto|praline|nougat|nutella', sesame: 'sesame|tahini|hummus|houmous', soy: 'soy|soya|soy[ -]?beans?|soyabeans?|tofu|tempeh|tamari|miso|edamame',
  sulphites: 'sul(?:ph|f)ites?|sul(?:ph|f)ur dioxide|(?:meta)?bisul(?:ph|f)ites?|e ?22[0-8]',
};
const RE = Object.entries(WORDS).map(([a, w]) => [a, new RegExp(`(?<![\\p{L}\\p{N}])(?:${w})(?![\\p{L}\\p{N}])`, 'iu')]);
const WITHDRAWN = /\b(withdraw\w*|recall(ed|ing|s)?|by mistake|in error|incorrect|not correct|mislabell?ed|wrong (label|product)|(do not|don't|stop) us(e|ing)|ignore (our|the) (last|previous|old) label|off the market|belonged to another)\b/i;
const HARM = /allerg|react|\bill\b|sick|rash|swell|swollen|hospital|doctor|clinic|vomit|threw up|throws? up|unwell|upset stomach|breath|hives|intoleran|itch|can't|cannot|\bnot (eat|have)|must not|avoid/i, DISLIKE = /(does ?n[o']t|do ?n[o']t|not) like|\bhates?\b|dislikes?|not keen|prefers?/i;
// Plain ingredients the model sometimes lists next to the allergens. Anything else unknown is refused.
const PLAIN = new Set('water|salt|sugar|yeast|rice|chickpeas|chicken|tomatoes|onion|garlic|coriander|cumin|turmeric|vinegar|coconut oil|rapeseed oil|sunflower oil|olive oil|potato starch|live cultures'.split('|'));

// Invisible characters and look-alike forms must not hide a word.
export const tidy = s => String(s ?? '').normalize('NFKC').replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, '');
const split = s => tidy(s).toLowerCase().match(/[\p{L}\p{N}%]+/gu) ?? [];
export const words = s => split(s).join(' ');
export const names = (text, s) => ` ${words(text)} `.includes(` ${words(s)} `);
export const allergensIn = text => { const t = tidy(text); return RE.filter(([, re]) => re.test(t)).map(([a]) => a); };
export const plain = s => PLAIN.has(words(s));
// What one entry of the model's list means: "PEANUTS" is peanut, "almonds" is tree_nuts. A guess
// ("nuts?") or a denial ("no milk") means nothing, so it is refused.
export const asAllergens = s => (/^[\p{L}\s_-]+$/u.test(s) && !/\b(no|not|without|free)\b/i.test(s.replaceAll('_', ' ')) ? allergensIn(s) : []);

// The allergens a text mentions, leaving out the given names ("code cheese" is not about milk), unless
// the name is an allergen itself ("fish"). "Nut-free" is not a mention, but "no longer nut-free" is.
export function mentions(text, own = [], allergens = []) {
  let t = tidy(text).replace(/(\b(?:no longer|not|never|no|isn't|aren't|was|were|until|lost|used to)\b[^.,;]{0,20}?)?\b([\p{L}]+)-free\b/giu, (_, no, a) => (no ? `${no}${a} ` : ' '));
  for (const c of own) if (!allergens.includes(c)) t = t.replace(new RegExp(`(?<![\\p{L}\\p{N}])${c.split('-').join('[\\s-]+')}(?![\\p{L}\\p{N}])`, 'giu'), ' ');
  return allergensIn(t);
}
// In a parent's first note, "peanuts are fine" is not something to avoid. Only that clause is dropped.
export const withoutFine = text => text.split(/(?<=[.;,!?])\s+|\s+(?=(?:but|if|when|unless|except|as long as|while)\b)/i).filter(s => !(/\bfine\b/i.test(s) && !/\b(no|not|never)\b|n't/i.test(s))).join(' ');
const healthy = text => text.replace(/\b(no|not)( known)?( food)? allerg\w*/gi, ' ');
export const saysHarm = text => HARM.test(healthy(text));
export const onlyDislike = text => DISLIKE.test(text) && !saysHarm(text);
// Words that reach further than one fact: "all our products", "every dish".
export const saysAll = text => /\b(all|every|each|other|any)( of)?( our| the| your)?( other)? (products?|labels?|items?|goods|codes?|dish(es)?|recipes?|bases?|child(ren)?|kids|pupils)\b/i.test(text);
export const namesFood = text => [...PLAIN].some(p => names(text, p));
export const saysWithdrawn = text => WITHDRAWN.test(text);

// A quote must be whole words from the document, in its order; it may come in pieces, and then the
// gaps show ("WHEAT … EGG"). A filler word is not a quote, and a gap may not hide a "not".
const FILLER = new Set('and the for from with now our are was has have this that may but you your not all one two new code its'.split(' '));
export function quoted(text, q) {
  if (![q].flat().every(x => typeof x === 'string')) return null;
  if (Array.isArray(q)) q = q.join(' ');
  const doc = split(text), ask = split(q), long = a => a.some(w => /\p{L}{3}/u.test(w)), pieces = [];
  if (!ask.some(w => /\p{L}{3}/u.test(w) && !FILLER.has(w))) return null;
  if (names(text, q)) return String(q).trim();
  for (let i = 0, from = 0; i < ask.length;) {
    let best = [], start = 0, end = 0;
    for (let d = from; d < doc.length; d++) { let n = 0; while (i + n < ask.length && doc[d + n] === ask[i + n]) n++; if (n > best.length) { best = ask.slice(i, i + n); start = d; end = d + n; } }
    if (!long(best)) return null;
    if (pieces.length && doc.slice(from, start).some(w => /^(not|no|never|without|free)$/.test(w))) return null;
    pieces.push(best.join(' ')); i += best.length; from = end;
  }
  return pieces.join(' … ');
}
