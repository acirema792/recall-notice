// Rehearses the full Meko run without Meko: an imitation server on this computer and the fake model.
// Replies have the shapes Meko really sent on 2026-12-29 (eval/results/meko-shapes*.json). A found past
// decision holds the question and the answer in one text, and is not found from inside its own conversation. This checks our code and counts calls. It says nothing about Meko.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StandIn } from '../src/context/standin.mjs';
// Options: trouble = some requests fail and the session is forgotten twice; nohits = no past decision ever comes back;
// misread = the fake AI reads one message wrongly; nosearch = every search for all past decisions fails, as on 2026-12-29;
// used = an earlier run left a fact in the datapack.
const store = new StandIn(), count = {}, kept = {}, on = o => process.argv.includes(o); let requests = 0, session = 1;
if (on('used')) await store.remember('[mix:D4 v1] Contains milk. May contain nothing.');
const act = {
  conversation_create: async a => ({ id: await store.openThread(a.title), title: a.title }),
  memory_add: async a => ({ results: [{ id: await store.remember(a.text), memory: a.text, event: 'ADD' }] }),
  memory_update: async a => { await store.correct(a.memory_id, a.text); return { message: 'Memory updated successfully!' }; },
  context_search: async a => { if (a.conversation_hit_distance === 2 && on('nosearch')) return { error: 'langfuse_unavailable' }; const h = await store.recall(a.query, a.limit), of = f => h.filter(x => x.from === f); return { results: { knowledge_base: of('knowledge').map(x => ({ id: x.ref, chunk_text: x.text, document_id: x.ref })), memory: of('memory').map(x => ({ id: x.ref, memory: x.text, score: x.score })), conversation: { hits: a.conversation_hit_distance === 2 && !on('nohits') ? of('conversation').filter(x => !x.ref.startsWith(`${a.conversation_id}/`)).map(x => { const [t, i] = x.ref.split('/'); return { content: `${kept[t][i].input}\n\n${x.text}`, distance: 0.5, conversation_id: t, message_id: x.ref, user_id: 'test-user' }; }) : [], thread: [] } }, match_quality: 'mid' }; },
  conversation_add_message: async a => { (kept[a.conversation_id] ??= []).push({ input: a.input, output: a.output }); return { status: 'accepted', message_id: await store.logTurn(a.conversation_id, a), conversation_id: a.conversation_id }; },
  track_token_usage: async () => ({ recorded: true }),
  knowledgebase_upload_document: async a => { await store.addDocument(a.filename, Buffer.from(a.content_head_base64, 'base64').toString()); return { key: a.filename, url: '', already_uploaded: true }; },
  conversation_get: async a => ({ id: a.conversation_id, messages: kept[a.conversation_id] ?? [] }),
  artifact_put: async a => ({ artifact_id: a.filename, content_hash: a.filename }),
};
const server = createServer(async (q, s) => {
  let b = ''; for await (const c of q) b += c;
  const { id, method, params } = JSON.parse(b); requests++; let result = {};
  if (on('trouble')) {
    if (requests === 30 || requests === 120) session++;
    if (method === 'initialize') s.setHeader('mcp-session-id', `s${session}`); else if (q.headers['mcp-session-id'] !== `s${session}`) { s.statusCode = 404; return s.end('gone'); }
    if (requests % 17 === 0) { s.statusCode = [500, 429, 503][requests % 3]; return s.end('busy'); }
    if (requests === 77) return q.socket.destroy();
    if (requests === 95) return s.end(JSON.stringify({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'Rate limit reached, try again' }] } }));
    if (requests === 99) return s.end(JSON.stringify({ jsonrpc: '2.0', id, result: { structuredContent: { error: 'langfuse_unavailable' } } }));
  }
  if (method === 'tools/call') { count[params.name] = (count[params.name] ?? 0) + 1; try { result = { structuredContent: await act[params.name](params.arguments) }; } catch (e) { result = { isError: true, content: [{ type: 'text', text: e.message }] }; } }
  s.setHeader('content-type', 'application/json'); s.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
}).listen(0, '127.0.0.1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rehearse-')), file = join(dir, 'out.json');
  spawn(process.execPath, ['eval/run.mjs', '--meko', '--fake'], { stdio: ['ignore', 'ignore', 'inherit'], env: { PATH: process.env.PATH, MEKO_URL: `http://127.0.0.1:${server.address().port}/`, MEKO_API_KEY: 'none', MEKO_DATAPACK_ID: 'none', ...(on('misread') && { MISREAD: 'K05' }), MEKO_LINKS: join(dir, 'links.sqlite'), RUN_OUT: file } }).on('exit', code => {
    server.close(); const r = JSON.parse(readFileSync(file, 'utf8')); rmSync(dir, { recursive: true });
    const [run] = r.runs, a = run.afterChanges;
    console.log(JSON.stringify({ code, memory: r.memory, links: r.links, valid: run.valid, failures: run.failures, plan: run.firstPlan?.recall?.right, wantChanged: a?.wantChanged, found: a?.foundWithLedger, bySearch: a?.foundBySearch, notFound: run.memory?.notFound, outOfDate: run.memory?.outOfDate, unsafeAfter: a?.unsafeAfter, wrongReadings: a?.wrongReadings, reopenedExtra: a?.reopenedExtra, decisionsKept: run.decisionsKept, minorFailures: run.minorFailures, retries: run.retries?.length, unfinished: 'soFar' in r, searchHits: run.detail?.flatMap(c => c.searchHits ?? []), calls: count, requests }, null, 1));
  });
});
