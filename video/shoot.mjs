// Films video/film.html (the real page plus text scenes) in a hidden Chrome of its own, one picture per change.
//   node video/shoot.mjs            all frames -> $OUT/frames + list.json
//   node video/shoot.mjs 12.5 40    only the stills at these seconds
import { createServer } from 'node:http'; import { readFileSync, writeFileSync, mkdirSync, rmSync, mkdtempSync } from 'node:fs'; import { spawn } from 'node:child_process'; import { extname, join, resolve } from 'node:path';
const OUT = process.env.OUT ?? '/tmp/rn-film', FPS = 30, stills = process.argv.slice(2).map(Number), root = resolve('.');
const types = { '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg' }, allowed = /^\/(index\.html|video\/(film\.html|lines\.json|vo\/times\.json)|slides\/meko-run-14\.jpg)$/;
const srv = createServer((q, s) => { const p = q.url.split('?')[0]; if (!allowed.test(p)) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': types[extname(p)] }); s.end(readFileSync(join(root, p))); }); await new Promise(r => srv.listen(0, '127.0.0.1', r));
mkdirSync(OUT, { recursive: true }); const prof = mkdtempSync(join(OUT, 'profile-')), chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${prof}`, '--no-first-run', '--hide-scrollbars', '--window-size=1920,1080', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const browser = await new Promise((r, no) => { let s = ''; chrome.stderr.on('data', d => { s += d; const m = s.match(/ws:\/\/(\S+?)\//); if (m) r(m[1]); }); setTimeout(() => no(new Error('Chrome did not start: ' + s.slice(-300))), 40000).unref(); });
try {
  const page = (await (await fetch(`http://${browser}/json`)).json()).find(x => x.type === 'page'), ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise(r => { ws.onopen = r; });
  let n = 0; const wait = new Map(); ws.onmessage = e => { const m = JSON.parse(e.data); if (m.method === 'Runtime.exceptionThrown') console.log('PAGE ERROR', m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); if (wait.has(m.id)) { wait.get(m.id)(m); wait.delete(m.id); } };
  const send = (method, params = {}) => new Promise((r, no) => { wait.set(++n, m => (m.error ? no(new Error(m.error.message)) : r(m.result))); ws.send(JSON.stringify({ id: n, method, params })); });
  const run = async expression => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page error'); return r.result.value; };
  await send('Runtime.enable'); await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false }); await send('Page.navigate', { url: `http://127.0.0.1:${srv.address().port}/video/film.html` });
  for (let i = 0; !(await run('!!window.film')); i++) { if (i > 100) throw new Error('the film did not load'); await new Promise(r => setTimeout(r, 200)); }
  const { total, starts } = await run('({ total: film.total, starts: film.starts })'), last = Math.ceil(total * FPS), shot = async f => writeFileSync(f, Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 92 })).data, 'base64'));
  writeFileSync(join(OUT, 'starts.json'), JSON.stringify({ total, starts })); const t0 = Date.now();
  if (stills.length) { let t = 0; for (const s of stills.sort((a, b) => a - b)) { for (;;) { const r = await run(`film.step(${t})`); if (t >= s) break; t = Math.min(s, Math.max(t + .05, r.busy ? t + .2 : r.next)); } await shot(join(OUT, `still-${s}.jpg`)); } }
  else { rmSync(join(OUT, 'frames'), { recursive: true, force: true }); mkdirSync(join(OUT, 'frames')); const list = [];
    for (let i = 0; i < last;) { const r = await run(`film.step(${i / FPS})`), f = `frames/${String(i).padStart(5, '0')}.jpg`; await shot(join(OUT, f)); const next = r.busy ? i + 1 : Math.min(last, Math.max(i + 1, Math.ceil(r.next * FPS - 1e-6))); list.push([f, next - i]); i = next; if (list.length % 200 === 0) console.log(`${(i / FPS).toFixed(1)} s of ${total.toFixed(1)}, ${list.length} pictures, ${((Date.now() - t0) / 1000).toFixed(0)} s`); }
    writeFileSync(join(OUT, 'list.json'), JSON.stringify(list)); console.log(`${list.length} pictures for ${last} frames`); }
  console.log(`film ${total.toFixed(1)} s, took ${((Date.now() - t0) / 1000).toFixed(0)} s`); ws.close();
} finally { chrome.kill(); srv.close(); setTimeout(() => { rmSync(prof, { recursive: true, force: true }); process.exit(); }, 1500); }
