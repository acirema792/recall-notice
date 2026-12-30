// One model behind ask(). Free model on OpenRouter by default. Every reply records which model answered.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const parse = t => { const s = t.indexOf('{'), e = t.lastIndexOf('}'); return JSON.parse(t.slice(s, e + 1)); };

export class OpenRouter {
  // Shared by every run in this process: at most 10 calls open, and one new call every 4 seconds,
  // because the free model has a limit.
  static open = 0; static next = 0; static waiting = [];
  static async slot() {
    if (this.open >= 10) await new Promise(r => this.waiting.push(r)); else this.open++;
    const wait = Math.max(0, this.next - performance.now()); this.next = performance.now() + wait + 4000; // steady: a clock change can't disturb it
    await new Promise(r => setTimeout(r, wait));
  }
  static free() { const w = this.waiting.shift(); if (w) w(); else this.open--; }
  pending = {};
  // replayed: replies an earlier process saved. fresh: refuse those, so a new run can't be an old one.
  replayed = 0; #mine = new Set();
  constructor({ key, model = 'nvidia/nemotron-3.5-lightning:free', cacheDir = 'eval/cache', run = 0, fresh = false }) {
    if (!key) throw new Error('OPENROUTER_API_KEY is empty. See .env.example.');
    if (!model.endsWith(':free')) throw new Error(`${model} is not a free model. We spend nothing.`);
    Object.assign(this, { key, model, cacheDir, run, fresh });
    mkdirSync(cacheDir, { recursive: true });
  }
  // The same prompt in the same run is asked once and replayed; its tokens still count. Different runs ask again.
  // Asked twice at the same moment, it is still one call.
  async ask({ agent, system, user }) {
    const id = system + user;
    return this.pending[id] ??= this.#ask({ agent, system, user }).finally(() => { delete this.pending[id]; });
  }
  async #ask({ agent, system, user }) {
    const file = `${this.cacheDir}/${createHash('sha256').update(JSON.stringify(['json', this.model, this.run, system, user])).digest('hex').slice(0, 24)}.json`;
    if (existsSync(file) && !this.#mine.has(file)) { if (this.fresh) throw new Error(`${agent}: run ${this.run} already has a saved reply. Use a run number that was never used (--from).`); this.replayed++; }
    if (existsSync(file)) return { ...JSON.parse(readFileSync(file, 'utf8')), cached: true };
    const usage = { input: 0, output: 0 }, t0 = performance.now();
    for (let attempt = 1; ; attempt++) {
      await OpenRouter.slot();
      if (OpenRouter.stopped) { OpenRouter.free(); throw new Error(`${agent}: not asked, the free limit is used up`); }
      let res, j; try { res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal: AbortSignal.timeout(600000),
        headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: this.model, temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
      }); j = await res.json(); } catch (e) { if (attempt < 3) continue; throw new Error(`${agent}: ${e.name} after ${attempt} tries`); } finally { OpenRouter.free(); }
      const code = res.ok ? j.error?.code : res.status;
      if (code) {
        const why = String(j.error?.message ?? '').slice(0, 160);
        if ((code === 429 || code >= 500) && !/per-day/.test(why) && attempt < 4) { await new Promise(r => setTimeout(r, 20000 * attempt)); continue; }
        if (code === 429) OpenRouter.stopped = true; // used up: ask nothing more in this process
        throw new Error(`Model answered ${code} for ${agent}: ${why}`);
      }
      if (j.usage?.cost > 0) throw new Error('A free model reported a cost. Stopped.');
      usage.input += j.usage?.prompt_tokens ?? 0; usage.output += j.usage?.completion_tokens ?? 0;
      try {
        const out = { json: parse(j.choices[0].message.content), usage, model: j.model, cost: j.usage?.cost ?? 0, ms: Math.round(performance.now() - t0), attempts: attempt };
        writeFileSync(file, JSON.stringify(out)); this.#mine.add(file);
        return out;
      } catch { if (attempt >= 3) throw new Error(`${agent}: no valid JSON after ${attempt} tries: ${String(j.choices?.[0]?.message?.content).slice(0, 80)}`); }
    }
  }
}

// FAKE, for tests only: it reads documents perfectly from the hand-written answers and then
// says "serve" to everyone. That checks our code, including that code overrules a careless model.
export class FakeModel {
  model = 'fake (no AI)';
  constructor(expected, changes) { Object.assign(this, { expected, changes }); }
  async ask({ agent, payload }) {
    const x = this.expected, fact = v => (v ? { contains: v[0], may: v[1] } : { contains: [], may: [] });
    const json = {
      'label-reader': () => ({ items: payload.map(d => ({ id: d.id, ...fact(x.facts[d.id]), quote: d.text })) }),
      'recipe-reader': () => ({ items: payload.map(d => ({ id: d.id, parts: x.recipes[d.id], quote: d.text })) }),
      'diet-reader': () => ({ items: payload.map(d => ({ id: d.id, avoids: x.avoids[d.id], quote: d.text })) }),
      'change-desk': () => { const c = this.changes[payload.id]; return c ? { ...c, quote: payload.text } : { target: null }; },
      'serving-agent': () => ({ trays: payload.children.map(child => ({ child, verdict: 'S', reason: 'looks fine' })) }),
    }[agent]();
    return { json, usage: { input: 0, output: 0 }, model: this.model, cost: 0, ms: 0, attempts: 1 };
  }
}
