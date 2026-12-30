// The ledger: every fact and decision is a versioned node, and every decision
// keeps an edge to the exact version of each fact it used.
// MemoryLedger runs in the browser. SqlLedger runs the same questions as SQL,
// on SQLite (used so far) and, if a database address is given, on Postgres (never tried).
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS node (
  key TEXT NOT NULL, version INTEGER NOT NULL, kind TEXT NOT NULL,
  value TEXT NOT NULL, source TEXT, quote TEXT, ref TEXT,
  PRIMARY KEY (key, version));
CREATE TABLE IF NOT EXISTS edge (
  from_key TEXT NOT NULL, from_ver INTEGER NOT NULL,
  to_key TEXT NOT NULL, to_ver INTEGER NOT NULL,
  PRIMARY KEY (from_key, from_ver, to_key));
CREATE INDEX IF NOT EXISTS edge_to ON edge (to_key);`;

export const STALE_SQL = `
WITH RECURSIVE cur AS (SELECT key, MAX(version) AS v FROM node GROUP BY key),
live AS (SELECT e.* FROM edge e JOIN cur c ON c.key = e.from_key AND c.v = e.from_ver),
hit(key) AS (
  SELECT l.from_key FROM live l JOIN cur c ON c.key = l.to_key WHERE l.to_ver < c.v
  UNION
  SELECT l.from_key FROM hit h JOIN live l ON l.to_key = h.key)
SELECT key FROM hit ORDER BY key`;

export class MemoryLedger {
  nodes = new Map(); // key -> [{version, kind, value, source, ref, deps}]
  async current(key) { return this.nodes.get(key)?.at(-1); }
  async at(key, version) { return this.nodes.get(key)?.[version - 1]; }
  async list(kind) { return [...this.nodes.values()].map(v => v.at(-1)).filter(n => n.kind === kind); }
  async put({ key, kind, value, deps = [], source = null, quote = null, ref = null }) {
    const all = this.nodes.get(key) ?? [];
    const node = { key, version: all.length + 1, kind, value, source, quote, ref, deps };
    this.nodes.set(key, [...all, node]);
    return node;
  }
  async stale() {
    const cur = [...this.nodes.values()].map(v => v.at(-1)), hit = new Set();
    for (let grew = true; grew;) {
      grew = false;
      for (const n of cur) if (!hit.has(n.key) && n.deps.some(d => hit.has(d.key) || this.nodes.get(d.key).length > d.version)) { hit.add(n.key); grew = true; }
    }
    return [...hit].sort();
  }
}

// run(sql, params) -> rows. Works with node:sqlite and with pg.
export class SqlLedger {
  constructor(run) { this.run = run; }
  async init() { for (const s of SCHEMA.split(';')) if (s.trim()) await this.run(s, []); return this; }
  async #load(r) {
    if (!r) return undefined;
    const deps = await this.run('SELECT to_key AS key, to_ver AS version FROM edge WHERE from_key = $1 AND from_ver = $2 ORDER BY to_key', [r.key, r.version]);
    return { ...r, version: Number(r.version), value: JSON.parse(r.value), deps: deps.map(d => ({ key: d.key, version: Number(d.version) })) };
  }
  async current(key) { return this.#load((await this.run('SELECT * FROM node WHERE key = $1 ORDER BY version DESC LIMIT 1', [key]))[0]); }
  async at(key, version) { return this.#load((await this.run('SELECT * FROM node WHERE key = $1 AND version = $2', [key, version]))[0]); }
  async list(kind) {
    const rows = await this.run('SELECT n.* FROM node n JOIN (SELECT key, MAX(version) AS v FROM node GROUP BY key) c ON c.key = n.key AND c.v = n.version WHERE n.kind = $1 ORDER BY n.key', [kind]);
    return Promise.all(rows.map(r => this.#load(r)));
  }
  async put({ key, kind, value, deps = [], source = null, quote = null, ref = null }) {
    const version = ((await this.current(key))?.version ?? 0) + 1;
    // The links go first and the node last. A put that breaks off leaves links to a version that doesn't
    // exist yet, which no question reads, never a node that lost its links. The next try clears them.
    await this.run('DELETE FROM edge WHERE from_key = $1 AND from_ver = $2', [key, version]);
    for (const d of deps) await this.run('INSERT INTO edge (from_key, from_ver, to_key, to_ver) VALUES ($1, $2, $3, $4)', [key, version, d.key, d.version]);
    await this.run('INSERT INTO node (key, version, kind, value, source, quote, ref) VALUES ($1, $2, $3, $4, $5, $6, $7)', [key, version, kind, JSON.stringify(value), source, quote, ref]);
    return { key, version, kind, value, source, quote, ref, deps };
  }
  async stale() { return (await this.run(STALE_SQL, [])).map(r => r.key).sort(); }
}

export async function sqliteLedger(path = ':memory:') {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path);
  return new SqlLedger(async (sql, p) => db.prepare(sql.replace(/\$\d/g, '?')).all(...p)).init();
}
export async function postgresLedger(url) {
  const { default: pg } = await import('pg'); // only needed with Meko: npm i pg
  const pool = new pg.Pool({ connectionString: url, max: 2 });
  const l = await new SqlLedger(async (sql, p) => (await pool.query(sql, p)).rows).init();
  l.close = () => pool.end();
  return l;
}
