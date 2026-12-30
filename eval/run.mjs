// Measures the same tasks in three ways and writes results/<name>.json. Nothing is typed by hand.
//   documents : no shared memory. The serving agent gets every document for every dish.
//   shared    : the serving agent gets only facts found in shared memory. Its own answer is scored.
//   recall    : shared + the code rule + the ledger that reopens decisions after a change.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Kitchen } from '../src/kitchen.mjs';
import { serveFromDocuments } from '../src/agents.mjs';
import { sqliteLedger } from '../src/ledger.mjs';
import { linksFor, mustBeEmpty } from './links.mjs';
import { StandIn } from '../src/context/standin.mjs';
import { Meko } from '../src/context/meko.mjs';
import { productFact, childFact, allParts } from '../src/rules.mjs';
import { FakeModel, OpenRouter } from '../src/model.mjs';
import { world, expected, changes, grid } from '../test/truth.mjs';
import { answers } from './documents.mjs';

const has = f => process.argv.includes(f), runs = Number(process.argv[process.argv.indexOf('--runs') + 1]) || 1;
const fake = has('--fake'), meko = has('--meko'), env = process.env;
// A rehearsal (--meko --fake) must never reach the real Meko, and must never look like a result.
if (meko && fake && !(URL.canParse(env.MEKO_URL) && new URL(env.MEKO_URL).hostname === '127.0.0.1')) throw new Error('--meko --fake is only for eval/rehearse.mjs.');
if (meko && !fake && env.MEKO_URL) throw new Error('MEKO_URL is only for rehearsals.');
if (meko && runs > 1) throw new Error('One Meko run at a time: the Free allowance never resets.');
const from = Number(process.argv[process.argv.indexOf('--from') + 1]) || 1; // a new run number asks the model again
// N01-N12 were locked before the fixes that runs 1-3 suggested. M01-M12 were locked before the fixes
// that the check of runs 4-6 asked for. Each set is only new on the first runs that use it.
const sets = ['new-messages', 'third-messages'].map(f => JSON.parse(readFileSync(`world/${f}.json`, 'utf8')));
const text = Object.assign({}, world.changes, ...sets.map(s => s.messages)), answer = Object.assign({}, expected.changes, ...sets.map(s => s.changes)), meaning = Object.assign({}, changes, ...sets.map(s => s.meaning));
// Every fact, strictly read: what it counts now, so a fact that got less strict shows.
const strict = async k => { const out = {}; for (const n of await k.ledger.list('product')) { const f = productFact(n.key, n.value, true); out[n.key] = [...f.contains, ...f.may, ...f.unknown.length ? ['not known'] : []]; } for (const n of await k.ledger.list('child')) { const f = childFact(n.value, true); out[n.key] = [...f.avoids ?? ['not known'], ...f.asks.includes('unread') ? ['not known'] : []]; }; for (const n of await k.ledger.list('recipe')) out[n.key] = allParts(n.value); return out; };
const want = grid(), trays = Object.keys(want);
const score = got => ({ right: trays.filter(t => got[t] === want[t]).length, of: trays.length, unsafe: trays.filter(t => got[t] === 'S' && want[t] !== 'S') });
const total = t => t.input + t.output;
// On Meko the changes run one after another in one datapack, so only those that don't interact are used.
const plan = meko ? ['K06', 'K07', 'K12', 'K01', 'K11', 'K08', 'K03', 'K05'] : Object.keys(answer);

async function kitchen(model, made) {
  const ctx = meko ? await new Meko({ key: env.MEKO_API_KEY, datapack: env.MEKO_DATAPACK_ID, ...(fake && { url: env.MEKO_URL, gap: 0, pause: 1 }) }).connect() : new StandIn();
  const links = meko && await linksFor(env.MEKO_POSTGRES_URL, env.MEKO_LINKS || `eval/cache/meko-links-${from}.sqlite`), ledger = links ? links.ledger : await sqliteLedger();
  if (links) { out.links = links.where; await mustBeEmpty(ctx); }
  const k = new Kitchen({ ctx, ledger, model, world });
  made.push(k);
  return k.setup();
}

const out = { memory: meko && fake ? 'imitation server (NOT Meko)' : meko ? 'Meko Cloud' : 'local stand-in (NOT Meko)', fake, date: new Date().toISOString(), runs: [] };
const file = (meko && fake && env.RUN_OUT) || `eval/results/${meko && fake ? 'rehearsal' : meko ? 'meko' : fake ? 'fake' : 'standin'}-${out.date.slice(0, 16).replace(':', '')}.json`;
mkdirSync('eval/results', { recursive: true });
const save = () => writeFileSync(file, JSON.stringify(out, null, 1));
// Runs, dishes and messages that don't depend on each other are asked side by side. On Meko
// everything goes one after another, because all messages share one datapack.
const each = async (list, f) => { if (!meko) return Promise.all(list.map(f)); const got = []; for (const x of list) got.push(await f(x)); return got; };
out.runs = await each(Array.from({ length: runs }, (_, i) => i + from), run => one(run).catch(e => ({ run, valid: false, failures: [e.message] })));
async function one(run) {
  const model = fake ? new FakeModel(expected, env.MISREAD === 'K05' ? { ...meaning, K05: { ...meaning.K05, parts: ['chicken', 'rice'] } } : meaning) : new OpenRouter({ key: env.OPENROUTER_API_KEY, model: env.OPENROUTER_MODEL || undefined, run, fresh: meko }); // a Meko run never replays an old reply
  const all = [...Object.entries(world.labels), ...Object.entries(world.recipes).map(([k, r]) => [k, r.text]), ...Object.entries(world.notes)].map(([id, text]) => ({ id, text }));
  // The shared arm is told that flatbread has no label, so this arm is told too (since run 7).
  all.push({ id: 'flatbread', text: 'No label on file for code flatbread.' });

  const docArm = { input: 0, output: 0, calls: 0, cost: 0, ms: 0 }, docGot = {};
  const documents = each(Object.entries(world.recipes).filter(([d]) => /^D\d/.test(d)), async ([d, r]) => {
    const a = await serveFromDocuments(model, r.name, r.text, expected.children, all);
    docArm.input += a.usage.input; docArm.output += a.usage.output; docArm.calls++; docArm.cost += a.cost; docArm.ms += a.ms;
    // A reply in another form is still an answer (until run 12 one such form scored zero: see eval/documents.mjs).
    for (const [c, v] of Object.entries(answers(a.json))) docGot[`${d}/${c}`] = v;
  });
  if (meko) await documents;

  const made = []; // every kitchen of this run, so a failure in any of them counts
  const [k0] = await Promise.all([kitchen(model, made), documents]), k = k0;
  const failed = () => made.flatMap(x => x.notes.failures);
  const first = { ...k.tokens }, nodes = await k.ledger.list('tray');
  const shared = score(Object.fromEntries(nodes.map(n => [n.key.slice(5), n.value.model])));
  const recall = score(Object.fromEntries(nodes.map(n => [n.key.slice(5), n.value.verdict])));
  const facts = {}, eq = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  for (const [id, v] of Object.entries(expected.facts)) { const n = (await k.ledger.current(`product:${id}`))?.value; facts[id] = v ? !!n && eq(n.contains, v[0]) && eq(n.may, v[1]) : n === null; }
  for (const [id, v] of Object.entries(expected.recipes)) facts[id] = eq((await k.ledger.current(`recipe:${id}`)).value.parts, v);
  for (const [id, v] of Object.entries(expected.avoids)) { const n = (await k.ledger.current(`child:${id}`)).value; facts[id] = !!n && eq(n.avoids, v); }

  let comparisonOff = null; // after one failed comparison search the rest are skipped: the total could not be reported anyway
  // On Meko the messages follow each other in one datapack. A second kitchen on this computer, with a perfect
  // reader, gets the same messages in the same order: it says what a right reading gives after each of them.
  const reference = meko && await new Kitchen({ ctx: new StandIn(), ledger: await sqliteLedger(), model: new FakeModel(expected, meaning), world }).setup(), sofar = { ...want };
  const cases = (await each(plan, id => message(id).catch(e => { if (!meko) throw e; k0.notes.failures.push(`${id}: ${e.message}`); return null; }).then(c => { if (meko) { (out.soFar ??= { note: 'unfinished run', firstPlan: { shared, recall }, cases: [] }).cases.push(c); save(); } return c; }))).filter(Boolean);
  async function message(id) {
    if (failed().length) return null; // the rule would hide an outage, so stop and spend nothing more
    const w = answer[id];
    const k = meko ? k0 : await kitchen(model, made);
    // Baseline: search past decisions with the message itself. It is told how many dishes to pick, which flatters it.
    // On Meko a dish decided twice has two turns; it takes one pick, not two.
    const dishes = [...new Set(Object.keys(w.changed).map(t => t.split('/')[0]))];
    let searchFailed = comparisonOff; // this search is only a comparison: if it fails, the run goes on and the comparison is not reported
    const hits = dishes.length && !comparisonOff ? await k.ctx.recall(text[id], 25, { everyPast: true }).catch(e => { if (!meko) throw e; searchFailed = comparisonOff = e.message; k.notes.minor.push(`comparison search ${id}: ${e.message}`); return []; }) : [], turns = hits.filter(h => h.from === 'conversation'), pick = codes => codes.filter((d, i, all) => d && all.indexOf(d) === i).slice(0, dishes.length);
    const found = pick(turns.map(h => (h.whole ?? h.text).match(/[[(](D\d)[\])]/)?.[1])), inFacts = pick(hits.filter(h => h.from === 'memory').map(h => h.text.match(/^\[(?:recipe|mix):(D\d) /)?.[1]));
    const t0 = total(k.tokens), stale0 = k.notes.staleMemories, facts0 = await strict(k), r = await k.receive(id, text[id]);
    const got = Object.fromEntries(Object.entries(r.changed).map(([t, c]) => [t, c.to]));
    // After the message: which trays still say Serve although the new facts forbid it or leave it open?
    const truth = meko ? Object.assign(sofar, w.changed) : { ...want, ...w.changed }, end = Object.fromEntries((await k.ledger.list('tray')).map(n => [n.key.slice(5), n.value.verdict]));
    // The trays a right reading reopens, from the same code and a hand-written meaning.
    const right = reference || await new Kitchen({ ctx: new StandIn(), ledger: await sqliteLedger(), model: new FakeModel(expected, meaning), world }).setup(), should = (await right.receive(id, text[id])).reopened;
    const facts1 = await strict(k), looserFacts = Object.keys(facts0).filter(f => facts0[f].some(a => !facts1[f].includes(a) && !(a === 'not known')) || (facts0[f].includes('not known') && !facts1[f].includes('not known')));
    // Is the reading itself what the message means? Every message is on the list, so "on the list" proves
    // little: the hard ones are wrong readings that look clear there. Only a careful person catches those.
    const reading = async k => { const x = (await k.reviews()).find(x => x.id === id); return x?.readings.map(r => JSON.stringify([r.target, r.read && Object.fromEntries(Object.entries(r.read).map(([f, a]) => [f, [...a].sort()]))])).sort().join() ?? 'not listed'; };
    const wrongReading = await reading(k) !== await reading(right), item = (await k.reviews()).find(x => x.id === id && x.status === 'open'), looksClear = !!item?.plain;
    const unsafeAfter = Object.keys(truth).filter(t => end[t] === 'S' && truth[t] !== 'S');
    return { id, unsafeAfter, reopened: r.reopened.length, wantReopened: w.recheck, wantChanged: Object.keys(w.changed).length,
      found: Object.keys(w.changed).filter(t => got[t] === w.changed[t]).length, foundAtOnce: Object.keys(w.changed).filter(t => got[t] === w.changed[t] && !r.changed[t].held).length,
      reopenedRight: r.reopened.filter(t => should.includes(t)).length, reopenedExtra: r.reopened.filter(t => !should.includes(t)).length, looserFacts, onReviewList: !!item, looksClear, wrongReading, wrong: Object.keys(got).filter(t => got[t] !== w.changed[t]),
      foundBySearch: Object.keys(w.changed).filter(t => found.includes(t.split('/')[0])).length, foundInFacts: Object.keys(w.changed).filter(t => inFacts.includes(t.split('/')[0])).length, pastDecisionsReturned: dishes.length ? turns.length : null, searchFailed, dishesNamed: found.length,
      ...(meko && { searchHits: hits.map(h => ({ from: h.from, score: h.score, text: h.text.slice(0, 400) })) }), // kept, so the comparison can be counted again. Only the text: the rest of a reply holds ids
      heldForPerson: Object.values(r.changed).filter(c => c.held).length, looserWithoutPerson: Object.values(r.changed).filter(c => !c.held && 'S?X'.indexOf(c.to) < 'S?X'.indexOf(c.from)).length,
      staleMemories: k.notes.staleMemories - stale0, tokens: total(k.tokens) - t0, refused: r.refused, forPerson: !!r.forPerson };
  }
  const summary = cases => { const sum = f => cases.reduce((s, c) => s + c[f], 0); return { cases: cases.length, wantChanged: sum('wantChanged'), foundWithLedger: sum('found'), foundAtOnce: sum('foundAtOnce'), foundWaiting: sum('found') - sum('foundAtOnce'), foundBySearch: cases.some(c => c.searchFailed) ? `not measured: a search failed (${cases.find(c => c.searchFailed).searchFailed})` : !meko || cases.some(c => c.dishesNamed) ? sum('foundBySearch') : 'not measured: no past decision came back that names a dish', foundInFacts: sum('foundInFacts'), pastDecisionsReturned: sum('pastDecisionsReturned'), wrong: cases.flatMap(c => c.wrong.map(t => `${c.id}:${t}`)),
      reopenedRight: sum('reopenedRight'), reopenedExtra: sum('reopenedExtra'), looserFacts: cases.flatMap(c => c.looserFacts.map(f => `${c.id}:${f}`)), reviewItems: cases.filter(c => c.onReviewList).length, needDecision: cases.filter(c => c.onReviewList && !c.looksClear).map(c => c.id), wrongReadings: cases.filter(c => c.wrongReading).map(c => c.id), wrongButLooksClear: cases.filter(c => c.looksClear && (c.wrongReading || c.wrong.length || c.found < c.wantChanged || c.unsafeAfter.length)).map(c => c.id), wantReopened: sum('wantReopened'), redoAllWouldReopen: cases.length * trays.length, looserWithoutPerson: sum('looserWithoutPerson'), unsafeAfter: cases.flatMap(c => c.unsafeAfter.map(t => `${c.id}:${t}`)), missedAndFlagged: cases.filter(c => (c.found < c.wantChanged || c.wrong.length) && c.onReviewList).map(c => c.id), missedSilently: cases.filter(c => (c.found < c.wantChanged || c.wrong.length) && !c.onReviewList).map(c => c.id), staleMemories: sum('staleMemories'),
      tokens: sum('tokens'), redoAllFromDocumentsTokens: cases.length * total(docArm) }; };
  // Saving a decision only answers "accepted". So read each dish's conversation back and look for its decision.
  let decisionsKept; if (meko) { decisionsKept = {}; for (const [dish, thread] of Object.entries(k.threads ?? {})) decisionsKept[dish] = await k.ctx.readThread(thread).then(t => t.includes(`[${dish}]`), e => `could not read: ${e.message}`); }
  const result = { run, valid: !failed().length, failures: failed(), minorFailures: made.flatMap(x => x.notes.minor), retries: k.ctx.retries, oldRepliesUsed: model.replayed ?? 0, decisionsKept, models: [...k.models],
    firstPlan: { documents: { ...score(docGot), ...docArm }, shared: { ...shared, ...first }, recall: { ...recall, ...first }, factsRight: Object.values(facts).filter(Boolean).length, factsOf: Object.keys(facts).length, factsWrong: Object.keys(facts).filter(f => !facts[f]) },
    afterChanges: summary(cases.filter(c => c.id[0] === 'K')), newMessages: meko ? undefined : summary(cases.filter(c => c.id[0] === 'N')), thirdMessages: meko ? undefined : summary(cases.filter(c => c.id[0] === 'M')),
    memory: { notFound: made.reduce((s, x) => s + x.notes.missedMemories, 0), outOfDate: made.reduce((s, x) => s + x.notes.staleMemories, 0) }, forPerson: [...new Set(made.flatMap(x => x.notes.forPerson))], rejected: made.flatMap(x => x.notes.rejected), detail: cases, notes: k.notes, memoryCalls: k.ctx.calls };
  await Promise.all(made.map(x => x.ledger.close?.()));
  return result;
}
delete out.soFar; save();
for (const r of out.runs) {
  if (!r.valid) { console.log(`\nRun ${r.run}: INVALID, not a result. ${r.failures.length} failures, first: ${r.failures[0]}`); process.exitCode = 1; continue; }
  console.log(`\nRun ${r.run} | memory: ${out.memory} | model: ${r.models}`); console.table(Object.fromEntries(Object.entries(r.firstPlan).filter(([, v]) => v.of).map(([n, v]) => [n, { right: `${v.right}/${v.of}`, unsafe: v.unsafe.length, tokens: total(v), calls: v.calls }]))); console.log(r.afterChanges, { factsRight: `${r.firstPlan.factsRight}/${r.firstPlan.factsOf}`, ...r.memory, forPerson: r.forPerson });
  if (r.newMessages) console.log('Second set (N01-N12):', r.newMessages, '\nThird set (M01-M12):', r.thirdMessages);
}
console.log(file);
