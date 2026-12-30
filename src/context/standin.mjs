// STAND-IN, NOT MEKO. A local, in-memory imitation of the few Meko tools we use,
// so the project runs before an account exists. Its search is plain word overlap,
// far simpler than Meko's. Results from it are never proof of how Meko performs.
const STOP = new Set('the a an and or of to for in is are what who does with no none on from'.split(' '));
const words = s => [...new Set(s.toLowerCase().match(/[a-z0-9]+/g) ?? [])].filter(w => !STOP.has(w));

export class StandIn {
  name = 'local stand-in (not Meko)';
  isMeko = false;
  calls = {};
  #id = 0; #mem = new Map(); #docs = new Map(); #threads = new Map(); #files = new Map(); #searches = [];
  #hit(meter) { this.calls[meter] = (this.calls[meter] ?? 0) + 1; }
  #rank(q, items, limit) {
    const w = words(q);
    return items.map(i => ({ ...i, score: w.length ? words(i.text).filter(x => w.includes(x)).length / w.length : 0 }))
      .filter(i => i.score > 0).sort((a, b) => b.score - a.score || (a.ref < b.ref ? -1 : 1)).slice(0, limit);
  }
  async addDocument(name, text) { this.#hit('documents'); this.#docs.set(name, text); return name; }
  async remember(text) { this.#hit('memory_adds'); const ref = `mem-${++this.#id}`; this.#mem.set(ref, text); return ref; }
  async correct(ref, text) { this.#hit('memory_updates'); if (!this.#mem.has(ref)) throw new Error(`no memory ${ref}`); this.#mem.set(ref, text); return ref; }
  async recall(query, limit = 10) {
    this.#hit('searches');
    const items = [...[...this.#mem].map(([ref, text]) => ({ ref, text, from: 'memory' })), ...[...this.#docs].map(([ref, text]) => ({ ref, text, from: 'knowledge' })),
      ...[...this.#threads].flatMap(([t, turns]) => turns.map((x, i) => ({ ref: `${t}/${i}`, text: x.output, from: 'conversation' })))];
    // Like context_search, each source keeps its own bucket.
    const out = ['memory', 'knowledge', 'conversation'].flatMap(f => this.#rank(query, items.filter(i => i.from === f), limit));
    this.#searches.push({ query, best: Math.max(0, ...out.map(o => o.score)) });
    return out;
  }
  async openThread(title) { const id = `thread-${++this.#id}`; this.#threads.set(id, []); return id; }
  async logTurn(thread, turn) { this.#hit('turns'); const t = this.#threads.get(thread); t.push(turn); return `${thread}/${t.length - 1}`; }
  async trackTokens() { this.#hit('token_records'); }
  async saveFile(name, text) { this.#hit('files'); const h = `file-${++this.#id}`; this.#files.set(h, { name, text }); return h; }
  async promote(refs) { this.#hit('promotions'); return refs.length; }
  async weakSearches() { return this.#searches.filter(s => s.best < 0.5); }
  async close() {}
}
