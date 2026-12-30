// What does a tray say WHILE a message is rechecked? Replays every message on this computer with a perfect reader
// (no AI, no Meko, cost 0) and looks at all 72 trays each time the AI would be asked about a dish, which is where the
// minutes go, and after every save from the moment a changed fact is on file. A tray counts as wrong when it says
// "serve" although the hand-written right answer after the message is not "serve".
// asked: trays that said "serve" and say "ask" meanwhile. forNothing: those of them that say "serve" again afterwards, the price of it.
//   saved: the last decision on file, which is what we showed until 2026-12-29. shown: kitchen.trays(), since then.
import { readFileSync, writeFileSync } from 'node:fs';
import { Kitchen } from '../src/kitchen.mjs';
import { MemoryLedger } from '../src/ledger.mjs';
import { StandIn } from '../src/context/standin.mjs';
import { FakeModel } from '../src/model.mjs';
import { world, expected, changes, grid } from '../test/truth.mjs';

const sets = ['new-messages', 'third-messages'].map(f => JSON.parse(readFileSync(`world/${f}.json`, 'utf8')));
const text = Object.assign({}, world.changes, ...sets.map(s => s.messages)), answer = Object.assign({}, expected.changes, ...sets.map(s => s.changes)), meaning = Object.assign({}, changes, ...sets.map(s => s.meaning));
const make = () => new Kitchen({ ctx: new StandIn(), ledger: new MemoryLedger(), model: new FakeModel(expected, meaning), world }).setup();
const before = grid(), uniq = a => [...new Set(a)].sort();

async function replay(k, id, truth) {
  const put = k.ledger.put.bind(k.ledger), ask = k.model.ask.bind(k.model), got = { asking: { saved: [], shown: [] }, saving: { saved: [], shown: [] } }, asked = new Set(); let changed = false, asks = 0;
  const look = async when => {
    const wrong = all => Object.keys(all).filter(t => all[t].verdict === 'S' && truth[t] !== 'S');
    got[when].saved.push(...wrong(Object.fromEntries((await k.ledger.list('tray')).map(n => [n.key.slice(5), n.value])))); const now = await k.trays(); got[when].shown.push(...wrong(now)); for (const t in now) if (now[t].was === 'S') asked.add(t);
  };
  k.ledger.put = async n => { const out = await put(n); changed ||= /^(product|recipe|child):/.test(n.key); if (changed) await look('saving'); return out; };
  k.model.ask = async a => { if (a.agent === 'serving-agent') { asks++; await look('asking'); } return ask(a); };
  const r = await k.receive(id, text[id]); k.ledger.put = put; k.model.ask = ask;
  const end = await k.trays(), wrongAtEnd = Object.keys(end).filter(t => end[t].verdict === 'S' && truth[t] !== 'S');
  return { id, dishesAsked: asks, reopened: r.reopened.length, whileAsking: { saved: uniq(got.asking.saved), shown: uniq(got.asking.shown) }, afterAnySave: { saved: uniq(got.saving.saved), shown: uniq(got.saving.shown) }, wrongAtEnd, asked: asked.size, forNothing: [...asked].filter(t => end[t].verdict === 'S').length, stillMarked: Object.values(end).filter(v => v.rechecking).length };
}
const sum = list => ({ messages: list.length, messagesWithAWrongServe: { saved: list.filter(c => c.whileAsking.saved.length).length, shown: list.filter(c => c.whileAsking.shown.length).length }, wrongServeWhileAsking: { saved: list.reduce((s, c) => s + c.whileAsking.saved.length, 0), shown: list.reduce((s, c) => s + c.whileAsking.shown.length, 0) }, wrongServeAfterAnySave: { saved: list.reduce((s, c) => s + c.afterAnySave.saved.length, 0), shown: list.reduce((s, c) => s + c.afterAnySave.shown.length, 0) }, wrongAtEnd: list.reduce((s, c) => s + c.wrongAtEnd.length, 0), asked: list.reduce((s, c) => s + c.asked, 0), forNothing: list.reduce((s, c) => s + c.forNothing, 0), reopened: list.reduce((s, c) => s + c.reopened, 0), stillMarked: list.reduce((s, c) => s + c.stillMarked, 0) });

const each = []; for (const id of Object.keys(answer)) each.push(await replay(await make(), id, { ...before, ...answer[id].changed }));
// The 8 messages of the Meko runs, one after another in one kitchen, as there.
const k = await make(), truth = { ...before }, row = []; for (const id of ['K06', 'K07', 'K12', 'K01', 'K11', 'K08', 'K03', 'K05']) row.push(await replay(k, id, Object.assign(truth, answer[id].changed)));
const out = { note: 'Local replay with a perfect reader. No AI, no Meko.', all: sum(each), mekoOrder: sum(row), detail: { all: each, mekoOrder: row } };
writeFileSync('eval/results/wait.json', JSON.stringify(out, null, 1)); console.log(JSON.stringify({ all: out.all, mekoOrder: out.mekoOrder }, null, 1));
for (const c of [...each, ...row]) if (c.whileAsking.saved.length || c.afterAnySave.shown.length) console.log(c.id, 'saved', c.whileAsking.saved.join(' ') || '-', '| shown', c.whileAsking.shown.join(' ') || '-', '| after a save', c.afterAnySave.shown.join(' ') || '-');
