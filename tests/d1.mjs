import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));

function exec(db, sql, args) {
  const st = db.prepare(sql);
  // Statements that return columns are reads; the rest report changes.
  if (st.columns().length) {
    const results = st.all(...args).map((r) => ({ ...r }));
    return { results, success: true, meta: { changes: 0, last_row_id: 0 } };
  }
  const r = st.run(...args);
  return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
}

// In-memory SQLite exposing the D1 subset the Worker uses.
export function openTestDb() {
  const db = new DatabaseSync(':memory:');
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(MIGRATIONS + f, 'utf8'));
  }
  const prepare = (sql, args = []) => ({
    sql,
    args,
    bind: (...a) => prepare(sql, a),
    all: async () => exec(db, sql, args),
    first: async () => exec(db, sql, args).results[0] ?? null,
    run: async () => exec(db, sql, args),
  });
  return {
    prepare: (sql) => prepare(sql),
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const out = stmts.map((s) => exec(db, s.sql, s.args));
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
  };
}
