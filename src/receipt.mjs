// Hash-chained log. Change one character in an exported log and verify() names the entry.
const canon = v => Array.isArray(v) ? `[${v.map(canon)}]` : v && typeof v === 'object'
  ? `{${Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + canon(v[k]))}}` : JSON.stringify(v);
async function sha(s) {
  const bytes = new TextEncoder().encode(s);
  if (!globalThis.crypto?.subtle) return shaPlain(bytes);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(x => x.toString(16).padStart(2, '0')).join('');
}
// SHA-256 written out (FIPS 180-4), for pages opened where the browser hides its own.
export function shaPlain(bytes) {
  const primes = []; for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
  const frac = x => ((x - Math.floor(x)) * 2 ** 32) | 0, K = primes.map(p => frac(Math.cbrt(p))), H = primes.slice(0, 8).map(p => frac(Math.sqrt(p)));
  const size = ((bytes.length + 8 >> 6) + 1) * 64, m = new DataView(new ArrayBuffer(size)), r = (x, n) => x >>> n | x << 32 - n;
  bytes.forEach((b, i) => m.setUint8(i, b)); m.setUint8(bytes.length, 128);
  m.setUint32(size - 8, Math.floor(bytes.length / 2 ** 29)); m.setUint32(size - 4, bytes.length * 8);
  for (let o = 0; o < size; o += 64) {
    const w = []; let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      w[i] = i < 16 ? m.getInt32(o + i * 4) : (r(w[i - 2], 17) ^ r(w[i - 2], 19) ^ w[i - 2] >>> 10) + w[i - 7] + (r(w[i - 15], 7) ^ r(w[i - 15], 18) ^ w[i - 15] >>> 3) + w[i - 16] | 0;
      const t = h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i] | 0, u = (r(a, 2) ^ r(a, 13) ^ r(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
      h = g; g = f; f = e; e = d + t | 0; d = c; c = b; b = a; a = t + u | 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = H[i] + v | 0; });
  }
  return H.map(v => (v >>> 0).toString(16).padStart(8, '0')).join('');
}
export class Log {
  entries = [];
  head = '0'; // the last seal: show it, write it down, keep it away from the log
  async add(type, data) {
    const prev = this.head, body = { n: this.entries.length + 1, at: new Date().toISOString(), type, data: JSON.parse(JSON.stringify(data)) };
    this.head = await sha(prev + canon(body));
    this.entries.push({ ...body, prev, hash: this.head });
  }
}
// Returns null when intact, else the number of the first broken entry.
// head: the last seal, kept somewhere else. A log rewritten from start to end, or cut short,
// agrees with itself, so there is no answer without that seal.
export async function verify(entries, head) {
  if (!/^[0-9a-f]{64}$/.test(head ?? '')) throw new Error('Give the full seal you kept (64 characters).');
  let prev = '0';
  for (const [i, e] of entries.entries()) {
    const { prev: p, hash, ...body } = e; // everything else is sealed, so an added field shows
    if (body.n !== i + 1 || p !== prev || hash !== await sha(prev + canon(body))) return i + 1;
    prev = e.hash;
  }
  return head !== prev ? entries.length + 1 : null;
}
