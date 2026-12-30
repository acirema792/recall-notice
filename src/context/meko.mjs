// The real thing: Meko Cloud over its one MCP endpoint (streamable HTTP, JSON-RPC).
// Tool names and inputs follow the list our key returns (eval/results/meko-tools.json).
// Reply fields were seen for real on 2026-12-29 (`npm run probe`, `npm run probe2` and two check searches), except
// memory_promote, which is still a guess. A search never finds a decision saved in its own conversation.
import { createHash } from 'node:crypto';
const pick = (o, names) => {
  if (o == null || typeof o !== 'object') return undefined;
  for (const n of names) if (o[n] != null) return o[n];
  for (const v of Object.values(o)) { const r = Array.isArray(v) ? undefined : pick(v, names); if (r != null) return r; }
};
const need = (o, names, tool) => { const v = pick(o, names); if (v == null) throw new Error(`${tool}: none of ${names} in the reply. Run "npm run probe".`); return v; };

// Meko refuses inputs a tool doesn't list, and these don't take an agent.
const NO_AGENT = new Set(['selflearning_status', 'selflearning_query_log', 'datapack_describe', 'track_token_usage']);

// Trouble that passes by itself. Anything else (a wrong input, a wrong key) is not tried again.
const PASSING = /rate.?limit|too many requests|temporar|unavailable|timed? ?out/i;

export class Meko {
  name = 'Meko Cloud';
  isMeko = true;
  calls = {};
  retries = []; // published with the run: a call tried again may have been counted, or stored, twice
  #id = 0; #session; #next = 0; #base; #thread;
  // caps: our own ceiling for this process, below the Free plan's one-time allowance.
  constructor({ key, url = 'https://mcp.mekodata.ai/mcp', datapack, agent = 'recall-notice', gap = 1050, pause = 5000, caps = { searches: 150, turns: 150, memory_adds: 600 } }) {
    if (!key) throw new Error('MEKO_API_KEY is empty. See .env.example.');
    Object.assign(this, { key, url, datapack, agent, gap, pause, caps });
  }
  #hit(meter) {
    this.calls[meter] = (this.calls[meter] ?? 0) + 1;
    if (this.calls[meter] > (this.caps[meter] ?? Infinity)) throw new Error(`Stopped by our own cap on ${meter}: the Free allowance never resets.`);
  }
  // At most 4 tries for one request, and at most 25 extra tries for the whole run.
  async rpc(method, params, notify = false) {
    for (let n = 1; ; n++) {
      try { return await this.#once(method, params, notify); } catch (e) {
        if (!e.passing || n >= 4 || this.retries.length >= 25) throw e;
        this.retries.push({ call: params?.name ?? method, why: e.message });
        // The server forgot our session: open a new one, then ask again.
        if (e.lost && method !== 'initialize') { this.#session = undefined; await this.connect(); }
        else await new Promise(r => setTimeout(r, Math.max(this.pause * n, Math.min(e.after ?? 0, 60) * 1000)));
      }
    }
  }
  async #once(method, params, notify) {
    const wait = this.#next - Date.now(); // the key's default limit is 60 requests a minute
    this.#next = Math.max(Date.now(), this.#next) + this.gap;
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    const id = notify ? undefined : ++this.#id;
    let res, raw;
    try { res = await fetch(this.url, {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { Authorization: `Bearer ${this.key}`, 'User-Agent': 'recall-notice/0.1', 'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream', ...(this.#session && { 'Mcp-Session-Id': this.#session }) },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    }); raw = await res.text(); } catch (e) { throw Object.assign(new Error(`Meko didn't answer ${method}: ${e.name}`), { passing: true }); }
    this.#session = res.headers.get('mcp-session-id') ?? this.#session;
    if (!res.ok) { const lost = !!this.#session && (res.status === 404 || (res.status === 400 && /session/i.test(raw))); throw Object.assign(new Error(`Meko answered ${res.status} to ${method}`), { lost, passing: lost || res.status === 429 || res.status >= 500, after: Number(res.headers.get('retry-after')) || 0 }); }
    if (notify) return;
    const msgs = (res.headers.get('content-type') ?? '').includes('event-stream')
      ? raw.split(/\r?\n\r?\n/).map(b => b.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('\n')).filter(s => s.trim()).map(s => JSON.parse(s))
      : [JSON.parse(raw)].flat();
    const m = msgs.find(x => x.id === id);
    if (!m) throw new Error(`No reply to ${method}`);
    if (m.error) throw Object.assign(new Error(`Meko: ${m.error.message}`), { passing: PASSING.test(m.error.message) });
    // A tool can also say "too many requests" or "langfuse_unavailable" (seen 2026-12-29) inside a normal reply.
    const words = (m.result?.content ?? []).map(c => c.text ?? '').join(' '); let inside = m.result?.structuredContent?.error;
    if (!inside) try { inside = JSON.parse(words)?.error; } catch { /* not JSON */ }
    const said = inside ? JSON.stringify(inside).slice(0, 200) : m.result?.isError ? words.slice(0, 200) : '';
    if (PASSING.test(said)) throw Object.assign(new Error(`${params.name}: ${said}`), { passing: true });
    return m.result;
  }
  async connect() {
    await this.rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'recall-notice', version: '0.1.0' } });
    await this.rpc('notifications/initialized', {}, true);
    return this;
  }
  async tool(name, args) {
    const r = await this.rpc('tools/call', { name, arguments: { datapack_id: this.datapack, ...(!NO_AGENT.has(name) && { agent_id: this.agent }), ...args } });
    const text = (r.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    let out = r.structuredContent;
    if (!out) try { out = JSON.parse(text); } catch { out = { text }; }
    // An error is not an empty result: the docs ask callers to tell them apart.
    if (r.isError || out?.error) throw new Error(`${name}: ${JSON.stringify(out?.error ?? text).slice(0, 200)}`);
    return out;
  }
  async #conv() { return this.#thread ??= await this.openThread('Recall Notice: setup'); }

  async addDocument(name, text) {
    this.#hit('documents');
    const bytes = Buffer.from(text, 'utf8');
    const r = await this.tool('knowledgebase_upload_document', { conversation_id: await this.#conv(), filename: `${name}.txt`, size: bytes.length,
      content_hash: createHash('sha256').update(bytes).digest('hex'), content_head_base64: bytes.subarray(0, 3072).toString('base64') });
    if (r.already_uploaded) return pick(r, ['key', 'document_key']) ?? name;
    const form = new FormData();
    for (const [k, v] of Object.entries(pick(r, ['fields', 'form_fields']) ?? {})) form.append(k, v);
    form.append('file', new Blob([bytes], { type: 'text/plain' }), `${name}.txt`);
    const to = new URL(need(r, ['url', 'upload_url'], 'upload'));
    // Meko's docs say the file goes to Amazon S3. Anywhere else, we don't send it.
    if (to.protocol !== 'https:' || !to.hostname.endsWith('.amazonaws.com')) throw new Error(`Upload of ${name}: ${to.host} is not the storage Meko documents`);
    for (let n = 1; ; n++) {
      const status = await fetch(to, { method: 'POST', body: form, signal: AbortSignal.timeout(30000) }).then(u => (u.ok ? 0 : u.status), e => e.name);
      if (!status) break;
      if (n >= 3 || (status >= 400 && status < 500 && status !== 429)) throw new Error(`Upload of ${name} answered ${status}`);
      this.retries.push({ call: 'file upload', why: String(status) }); await new Promise(r => setTimeout(r, this.pause * n));
    }
    return need(r, ['key', 'document_key'], 'upload');
  }
  async remember(text) {
    this.#hit('memory_adds');
    const r = await this.tool('memory_add', { text, conversation_id: await this.#conv() });
    return String(need(r.results?.[0] ?? r, ['memory_id', 'id'], 'memory_add'));
  }
  async correct(ref, text) { this.#hit('memory_updates'); await this.tool('memory_update', { memory_id: ref, text, conversation_id: await this.#conv() }); return ref; }
  // everyPast: also ask for past decisions that match weakly. By default Meko returns only near matches. Only the
  // comparison needs it; the kitchen reads facts, so its searches keep the plain form that has worked so far.
  async recall(query, limit = 10, { everyPast = false } = {}) {
    this.#hit('searches');
    const r = await this.tool('context_search', { query, limit, conversation_id: await this.#conv(), ...(everyPast && { conversation_hit_distance: 2 }) });
    const found = r?.results, rows = v => (Array.isArray(v) ? v : v?.hits);
    if (!Array.isArray(found?.memory)) throw new Error('context_search: no memory list in the reply. Run "npm run probe".');
    const bucket = (v, from) => (rows(v) ?? []).map(i => ({ ref: String(pick(i, ['memory_id', 'id', 'document_id', 'message_id']) ?? ''), text: String(pick(i, ['memory', 'chunk_text', 'output', 'text', 'content']) ?? ''), score: i.score ?? 0, from, ...(from === 'conversation' && { whole: JSON.stringify(i) }) })); // whole: the question names the dish as well
    return [...bucket(found.memory, 'memory'), ...bucket(found.knowledge_base, 'knowledge'), ...bucket(found.conversation, 'conversation')];
  }
  // What Meko really kept of one conversation, as text. Saving a turn only answers "accepted".
  async readThread(thread) { return JSON.stringify(await this.tool('conversation_get', { conversation_id: thread, include_messages: true })); }
  async openThread(title) { return String(need(await this.tool('conversation_create', { title, session_id: `recall-notice-${title}-${Date.now()}` }), ['conversation_id', 'id'], 'conversation_create')); }
  async logTurn(thread, { input, output, reasoning, plan, seed }) {
    this.#hit('turns');
    return String(need(await this.tool('conversation_add_message', { conversation_id: thread, input, output, reasoning, plan, seed }), ['message_id', 'id'], 'conversation_add_message'));
  }
  async trackTokens(thread, u) { this.#hit('token_records'); await this.tool('track_token_usage', { conversation_id: thread, name: u.name, model: u.model, input_tokens: u.input, output_tokens: u.output, total_tokens: u.input + u.output }); }
  async saveFile(name, text) { this.#hit('files'); return String(need(await this.tool('artifact_put', { filename: name, content_type: 'application/json', content_base64: Buffer.from(text).toString('base64'), conversation_id: await this.#conv() }), ['content_hash', 'hash'], 'artifact_put')); }
  // One-way, and visible to everyone on the datapack. Call only after the kitchen lead says yes.
  async promote(refs) { this.#hit('promotions'); await this.tool('memory_promote', { memory_ids: refs, conversation_id: await this.#conv() }); return refs.length; }
  async weakSearches() { const r = await this.tool('selflearning_query_log', { band: 'low', last: '7d', conversation_id: await this.#conv() }); return pick(r, ['queries', 'items', 'results', 'rows']) ?? []; }
  async close() {}
}
