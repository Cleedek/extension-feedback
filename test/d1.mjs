// A stand-in for Cloudflare D1 on Node's own SQLite, for the tests and `npm run dev`.
// Covers what the Worker uses: prepare().bind().run/first/all and batch.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';

export function localD1(file = ':memory:') {
  const db = new DatabaseSync(file);
  const dir = new URL('../migrations/', import.meta.url);
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.sql')).sort()) db.exec(readFileSync(new URL(name, dir), 'utf8'));
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    run: async () => { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; },
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
  });
  return {
    raw: db,
    prepare: (sql) => statement(sql),
    batch: async (list) => Promise.all(list.map((s) => s.all())),
  };
}
