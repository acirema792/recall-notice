// The numbers in the slides, the page and the texts must be the ones the scripts wrote to eval/results.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const text = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), json = f => JSON.parse(text(`eval/results/${f}`));
const plain = f => text(f).replace(/<style>[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replaceAll('**', '').replace(/\s+/g, ' ');
const R = json('recount-7-12.json'), raw = ['standin-2026-12-29T0354.json', 'standin-2026-12-29T0432.json'].flatMap(f => json(f).runs), good = raw.filter(r => r.valid), docs = json('documents-from-saved-replies.json').filter(d => d.run >= 7);
const same = f => { const v = [...new Set(R.map(f))]; assert.equal(v.length, 1, 'the runs differ, so one number is not enough'); return v[0]; }, span = a => [Math.min(...a), Math.max(...a)];
const all = same(r => r.changes), waiting = same(r => r.rightWaiting), once = same(r => r.rightAtOnce), search = same(r => r.foundBySearch), more = same(r => r.foundBySearchWithoutLimit), messages = same(r => r.messages), again = same(r => r.reopened / r.messages);
const [lo, hi] = span(R.map(r => r.aiOnReopened.saidServeButMustNot)), sets = ['afterChanges', 'newMessages', 'thirdMessages'], [cheap, dear] = span(good.map(r => sets.reduce((s, x) => s + r[x].redoAllFromDocumentsTokens, 0) / sets.reduce((s, x) => s + r[x].tokens, 0))).map(Math.round), [low, high] = span(docs.map(d => d.right));
const has = (f, ...list) => { const t = plain(f); for (const x of list) assert.ok(t.includes(x), `${f} does not say "${x}"`); };

test('the recount and the runs agree', () => {
  assert.deepEqual(R.map(r => r.run), good.map(r => r.run)); assert.equal(once + waiting, all);
  for (const [i, r] of good.entries()) { const s = f => sets.reduce((a, x) => a + r[x][f], 0); assert.deepEqual([s('foundWithLedger'), s('foundWaiting'), s('foundBySearch'), s('reopenedRight')], [all, waiting, search, R[i].reopened]); assert.deepEqual(sets.flatMap(x => r[x].unsafeAfter), []); assert.deepEqual([R[i].unsafeShown, R[i].misreadShownAsClear], [[], []]); }
  assert.deepEqual(raw.filter(r => !r.valid).map(r => r.run), [8, 9]); assert.ok(docs.every(d => !d.unsafe.length));
});
test('slides', () => has('slides/slides.html', `${messages} messages, ${all} tray changes. Following the links reached all ${all}.`, `${all} in each of ${R.length} runs`, `${once} shown at once, ${waiting} waiting`, `past decisions ${search} `, `${more} if it may`, `${cheap} to ${dear} times the tokens (calculated)`, `${again} of 72 trays`, `${lo} to ${hi} trays per run`, `${low} or ${high} of 72`, 'Runs 8 and 9 stopped', 'not Meko'));
test('README', () => { const row = (a, f) => `| ${a} | ${R.map(f).join(' | ')} |`; has('README.md', row(`Right changes reached by following the links, of ${all}`, r => r.rightAtOnce + r.rightWaiting), row('Of these, waiting for a person to agree', r => r.rightWaiting), row(`Dishes named by a simple search of past decisions (${more} without a limit on its picks)`, r => r.foundBySearch), row('Unsafe trays shown afterwards', r => r.unsafeShown.length), row(`Messages the AI misread, of ${messages} (none looked clear to the person)`, r => r.misread.length), row('Trays where the AI alone said "serve" but must not', r => r.aiOnReopened.saidServeButMustNot), `${again} of 72 trays`, `${low} or ${high} of 72`, `${cheap} to ${dear} times the tokens (calculated)`, 'Runs 8 and 9 stopped'); });
test('page and JUDGES.md', () => {
  for (const f of ['web/page.html', 'index.html']) has(f, `${all} of ${all}`, `after ${messages} messages, in each of ${R.length} runs. ${waiting} of them wait`, `${search} of ${all}`, `${more} if it may`, `${lo} to ${hi} trays it must not`, 'not on Meko');
  has('JUDGES.md', `${messages} messages call for ${all} tray changes`, `all ${all} in each of ${R.length} valid runs, with ${waiting} of them`, `named ${search}`, 'not on Meko');
});
test('video script', () => { assert.deepEqual([messages, all, search, R.length, raw.length], [36, 97, 28, 4, 6]); has('docs/VIDEO.md', `links ${all} of ${all} (${waiting} wait for a person), simple search ${search} of ${all}`, `${messages} messages`, `${all} tray changes`, `named ${search}`, `${more} without a limit`); });
const old = json('recount-13.json'), [M, N, Q] = json('recount-14.json'), F = M.fromTheRunFileOnly, G = N.fromTheRunFileOnly, num = x => x.toLocaleString('en-US');
test('the two Meko runs: the recount agrees with the runs', () => {
  for (const [m, file] of [[M, 'meko-2026-12-29T1518.json'], [N, 'meko-2026-12-30T0020.json']]) {
    const f = json(file), r = f.runs[0]; assert.deepEqual([r.run, r.valid, f.memory, r.oldRepliesUsed], [m.run, true, 'Meko Cloud', 0]); assert.deepEqual([...r.failures, ...r.retries, ...r.afterChanges.unsafeAfter], []);
    assert.deepEqual([r.firstPlan.recall.right, r.firstPlan.shared.right, r.afterChanges.foundWithLedger, r.afterChanges.foundWaiting, r.afterChanges.reopenedRight, r.memory.notFound], [m.firstPlan.rule, m.firstPlan.aiAlone, m.right, m.waiting, m.reopened, m.fromTheRunFileOnly.factsNotFound]);
    assert.equal(m.unsafeAtEnd, 0); assert.equal(m.aiOnReopened.final + m.waiting, m.reopened); assert.equal(m.aiOnReopened.rightOfFinal, m.aiOnReopened.right); }
  assert.deepEqual([old.firstPlan.aiAlone, old.aiOnReopened.right, old.right], [M.firstPlan.aiAlone, M.aiOnReopened.right, M.right]);
  assert.deepEqual([N.simpleSearch.inRunFile, N.simpleSearch.orStoredFacts], [N.simpleSearch.countedAgain, N.simpleSearch.orStoredFactsCountedAgain]); assert.deepEqual(M.aiOnReopened.saidServeButMustNot, N.aiOnReopened.saidServeButMustNot);
});
test('the texts show both Meko runs, with the weak points', () => {
  const M8 = ['K06', 'K07', 'K12', 'K01', 'K11', 'K08', 'K03', 'K05'], detail = json('meko-2026-12-30T0020.json').runs[0].detail, by = id => detail.find(c => c.id === id).foundBySearch, redone = N.reopened / 12, tenth = (x, y) => Math.round(10 * x / y) / 10;
  const stand = old.sameMessagesOnStandIn, A = M.aiOnReopened, B = N.aiOnReopened, D = Q.answersDiffer, people = m => `${m.right} (${m.waiting} wait for a person)`;
  has('README.md', `dish's own fact, of 12 | ${F.factsNotFound} | ${G.factsNotFound} | 0 |`, `| First plan, the AI alone, of 72 | ${M.firstPlan.aiAlone} | ${N.firstPlan.aiAlone} | ${stand.map(x => x.aiFirstPlan).join(', ')} |`, `of ${A.final} with a final answer | ${A.rightOfFinal} | ${B.rightOfFinal} |`, `but must not | ${A.saidServeButMustNot.length} | ${B.saidServeButMustNot.length} |`, `| Right changes, of ${M.changes} | ${people(M)} | ${people(N)} | 22 in each |`,
    `on ${D.sameAsRule[0]} of ${D.trays} trays, then on ${D.sameAsRule[1]} of ${D.trays}`, `${num(G.documentsTokens)} against ${num(G.firstPlanTokens)}`, `for ${N.simpleSearch.countedAgain} of the ${N.changes} changes in both runs (${stand[0].search} on the stand-in), and for ${N.simpleSearch.orStoredFacts} if`, 'one run each, with two changes at once');
  // The stand-in cells "62, 55, 55, 55" and "0, 7, 7, 7" are fixed text here: check 10 counted them from the saved replies, no script in this folder does.
  const st = [7, 10, 11, 12].map(r => good.find(x => x.run === r)).map(r => r.detail.filter(c => M8.includes(c.id))), unsafe = m => m.unsafeAtEnd;
  assert.ok(st.every(d => d.length === 8 && !d.some(c => c.unsafeAfter.length)));
  has('README.md', `final answer | ${A.rightOfFinal} | ${B.rightOfFinal} | 62, 55, 55, 55 |`, `but must not | ${A.saidServeButMustNot.length} | ${B.saidServeButMustNot.length} | 0, 7, 7, 7 |`, `after a message | ${unsafe(M)} | ${unsafe(N)} | 0 |`, `${F.documentsRight} of 72 both times`, `matched the rule on`); assert.equal(F.documentsRight, G.documentsRight);
  has('docs/EVAL.md', `of 12 questions | ${F.factsNotFound} | ${G.factsNotFound} |`, ...[[0, M, F], [1, N, G]].map(([, m, g]) => `${m.firstPlan.rule} / ${m.firstPlan.aiAlone} / ${g.documentsRight}`), `(waiting for a person) | ${M.right} (${M.waiting}) | ${N.right} (${N.waiting}) |`, `after any message | ${M.reopened} / ${unsafe(M)} | ${N.reopened} / ${unsafe(N)} |`, `but must not | ${A.saidServeButMustNot.length} | ${B.saidServeButMustNot.length}, the same trays |`, `stored facts) | ${M.simpleSearch.inRunFile} (${M.simpleSearch.orStoredFacts}) | ${N.simpleSearch.countedAgain} (${N.simpleSearch.orStoredFacts}) |`,
    `K03 gives ${by('K03')} of the ${N.simpleSearch.countedAgain} and K05 gives ${by('K05')}`, `it is ${tenth(6 * G.documentsTokens, G.firstPlanTokens + G.tokens)} times`, `(${tenth(G.documentsTokens * (1 + redone / 6), G.firstPlanTokens + G.tokens)} times)`);
  for (const f of ['README.md', 'JUDGES.md']) has(f, 'They do not measure Meko');
  has('JUDGES.md', `${N.right} of ${N.changes} right changes, ${N.waiting} of them waiting`, `${F.factsNotFound} of 12 questions, and the AI alone got ${M.firstPlan.aiAlone} of 72`, `${12 - G.factsNotFound} of 12 questions, and the AI alone got ${N.firstPlan.aiAlone} of 72`, 'one run each');
  has('slides/slides.html', `${F.factsNotFound} of 12 questions, and the AI alone got ${M.firstPlan.aiAlone} of 72`, `${G.factsNotFound} of 12 missed, ${N.firstPlan.aiAlone} of 72`, 'One run each');
  has('docs/EVAL.md', `on the ${A.final} reopened trays with a final answer | ${A.rightOfFinal} | ${B.rightOfFinal} |`, `shown meanwhile | ${A.sameAsShown} | ${B.sameAsShown} |`, `same on all ${Q.answersTheSame.trays} trays in both runs (${Q.answersTheSame.sameAsRule} match`, `from ${D.sameAsRule[0]} to ${D.sameAsRule[1]} of ${D.trays}`, `use ${N.timesWithFirstPlan} times as many`, `(${M.timesWithFirstPlan} for run 13)`, `${[F.tokens, F.firstPlanTokens, F.documentsTokens].map(num).join(' / ')} | ${[G.tokens, G.firstPlanTokens, G.documentsTokens].map(num).join(' / ')} |`);
  for (const f of ['README.md', 'JUDGES.md', 'docs/EVAL.md', 'docs/MEKO-CHANGES.md', 'slides/slides.html', 'web/page.html']) assert.doesNotMatch(plain(f), /one (valid )?full (AI )?run on Meko|no full run with this change|not yet used in a full run/i, f);
});
test('the search test: counted again from the saved replies', () => {
  const s = json('meko-search-test.json').searches, n = way => s.filter(x => x.way === way && x.hits.some(h => h.from === 'memory' && h.text.startsWith(`[mix:${x.dish} v2] `))).length;
  assert.deepEqual([s.length, n('old'), n('name'), n('more')], [15, 3, 6, 3]);
  has('docs/EVAL.md', 'D4 came 21st of 25', '3 of 6 (missed D3, D5, D6)', '3 of 3 tried');
});
test('the stand-in results are never shown as Meko results', () => { for (const f of ['slides/slides.html', 'README.md', 'JUDGES.md', 'index.html']) assert.match(plain(f), /not (on )?Meko/, f); });
test('the recheck replay: the file is what the script gives, and the texts say the same', () => {
  const w = json('wait.json'), rows = [w.all, w.mekoOrder], both = f => rows.map(f).join(' | ');
  assert.deepEqual(rows.map(r => [r.messagesWithAWrongServe.shown, r.wrongServeWhileAsking.shown, r.wrongServeAfterAnySave.shown, r.wrongAtEnd, r.stillMarked]), [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0]]); assert.equal(w.detail.all.length, 36);
  assert.deepEqual(w.detail.mekoOrder.find(c => c.id === 'K08').whileAsking.saved, json('recount-14.json')[1].aiOnReopened.saidServeButMustNot.map(t => String(t.tray ?? t)).sort());
  has('docs/EVAL.md', `during the recheck, before / now | ${both(r => `${r.messagesWithAWrongServe.saved} / 0`)} |`, `| Trays with a wrong "serve" during the recheck, before / now | ${both(r => `${r.wrongServeWhileAsking.saved} / 0`)} |`, `| ${both(r => r.asked)} |`, `the price | ${both(r => r.forNothing)} |`);
  has('README.md', `${w.all.wrongServeWhileAsking.saved} trays in ${w.all.messagesWithAWrongServe.saved} messages showed a wrong "serve"`, `${w.all.forNothing} trays that were fine`, 'not yet on Meko'); has('JUDGES.md', 'not yet on Meko');
});
test('the portal picture: the slide has it, and it shows what our links file holds', () => {
  const b = readFileSync(new URL('../slides/meko-run-14.jpg', import.meta.url)); assert.ok(b.length > 20000 && b[0] === 0xff); has('slides/slides.html', "Saved in Meko: Joel's old and new answer", 'The yellow boxes are ours'); assert.match(text('slides/slides.html'), /src="meko-run-14\.jpg"/); assert.doesNotMatch(plain('slides/slides.html'), /picture of the real run/);
  // Read from the portal by hand on 2026-12-29, so fixed text here; only the number of searches is also in the run file.
  assert.equal(json('meko-2026-12-30T0020.json').runs[0].memoryCalls.searches, 30); has('docs/EVAL.md', 'of 1,156 results over 30 searches, 1 was a high match, 62 were mid and 1,093 low'); assert.equal(1 + 62 + 1093, 1156); has('README.md', '1,093 of 1,156');
});
test('the film says the same numbers as the results and the page', async () => {
  const lines = JSON.parse(text('video/lines.json')), said = id => { const l = lines.find(x => x.id === id); return `${l.say} | ${l.cap}`; }, says = (id, ...list) => { for (const x of list) assert.ok(said(id).includes(x), `line ${id} does not say "${x}"`); };
  assert.deepEqual([messages, all, search, R.length, raw.length - R.length, waiting], [36, 97, 28, 4, 2, 44]); says('11', 'thirty-six messages', 'four full runs', 'all ninety-seven tray changes', 'named twenty-eight', '36 messages', 'all 97 tray changes', 'named 28');
  const k = JSON.parse(text('world/expected.json')).changes, n = Object.keys(k.K01.changed).length; assert.deepEqual([k.K01.recheck, n, 72 - k.K01.recheck, Object.keys(k.K01.changed).every(t => t.endsWith('/joel'))], [24, 2, 48, true]); says('06', 'Twenty-four trays', 'Two change, both Joel', 'Forty-eight are left alone', '24 trays', '48 are left alone');
  assert.deepEqual(Object.keys(k.K10.changed), ['D1/elena', 'D2/elena', 'D6/elena']); says('09', 'Three of her trays wait, for a name, a reason, and a tick', 'Three of her trays wait for a name, a reason and a tick', 'The kitchen lead approves');
  const film = text('video/film.html'), quoted = s => [...s.matchAll(/'([^']+)'/g)].map(m => m[1]), one = r => { const m = film.match(r); assert.ok(m, `not found: ${r}`); return m[1]; };
  assert.deepEqual(quoted(one(/TAG = \{(.*?)\}, PAGE/)), ['c-fish', 'Fictional school. Real AI, local stand-in for Meko.', 'c-res', 'Fictional school. Real AI, local stand-in for Meko.', 'c-meko', 'Fictional school. Real AI, on Meko Cloud.', 'c-both', 'Fictional school. How the full Meko runs work.', 'c-mail', 'Fictional school. Invented messages.', 'c-title', 'Fictional school.', 'c-end', 'Fictional school.', 'c-link', 'Fictional school.']);
  assert.deepEqual(quoted(one(/PAGE = \[(.*?)\]/)), ['Fictional school. Working demo on a stand-in memory, no live AI.', 'Fictional school. Working demo on a local stand-in for Meko, no live AI.']);
  const shown = film.replace(/<script[\s\S]*/, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '); for (const x of [`${messages} messages, read by a real AI, in four full runs`, `${all} of ${all}`, `${waiting} of them wait`, `${search} of ${all}`, `${more} without a limit on how many it names`, 'links, in each run', 'messages we wrote, stand-in memory, not Meko. Eight other runs used older code or stopped on a fault; they are in the README', 'in our own database', 'after the second full run, 29 December 2026', "The app only says \"Don't serve\""]) assert.ok(shown.includes(x), `the film does not show "${x}"`);
  const pic = one(/(<div class="card" id="c-meko".*)/), at = x => { const i = pic.indexOf(x); assert.ok(i >= 0, `the Meko scene lacks ${x}`); return i; }; assert.deepEqual(["Before the supplier's message<", 'top:-127px', 'After it<', 'top:-755px'].map(at).toSorted((a, b) => a - b), ["Before the supplier's message<", 'top:-127px', 'After it<', 'top:-755px'].map(at)); assert.match(film, /'12': \{[^\n]*named = 1;/); assert.equal(12 - R.length, 8);
  const readme = plain('README.md'); for (const x of ['Run 1 | Run 2 | Run 3', 'Runs 4 to 6', 'Run 7 | Run 10 | Run 11 | Run 12', 'Runs 8 and 9 stopped']) assert.ok(readme.includes(x), `README does not show ${x}`);
  const doc = plain('docs/VIDEO.md').replace(/"/g, ''); for (const l of lines) assert.ok(doc.includes(l.cap.replaceAll('|', ' ').replace(/"/g, '')), `docs/VIDEO.md differs from line ${l.id}`);
});
test('every line is spoken with the free voice, and has a start for each caption', () => {
  const times = JSON.parse(text('video/vo/times.json')), lines = JSON.parse(text('video/lines.json')); assert.deepEqual(Object.keys(times).toSorted(), lines.map(l => l.id).toSorted());
  for (const l of lines) { const t = times[l.id]; assert.equal(t.say, l.say); assert.equal(t.voice, 'af_heart'); assert.equal(t.caps.length, l.cap.split('|').length); assert.ok(t.caps.every((c, i) => c >= (t.caps[i - 1] ?? 0) && c < t.seconds)); }
});
test('the caption file belongs to the current film', () => {
  const said = JSON.parse(text('video/lines.json')).flatMap(l => l.cap.split('|')), shown = text('video/captions.srt').trim().split('\n\n').map(x => x.split('\n').slice(2).join(' ')); assert.deepEqual(shown, said);
});
