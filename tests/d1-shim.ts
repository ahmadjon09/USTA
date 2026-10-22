import { DatabaseSync, type StatementSync } from 'node:sqlite';
import type { D1Database, D1PreparedStatement, D1Result } from '@/lib/server/env';

/**
 * A thin D1-compatible adapter over Node's built-in SQLite (`node:sqlite`).
 *
 * It exists so the real migration file and the real repository code can be
 * executed against a genuine SQLite engine in unit tests, without a network or
 * a Cloudflare account. D1 itself is SQLite, so dialect behaviour (triggers,
 * UPSERT ... RETURNING, STRICT typing, batch atomicity) matches; the only thing
 * not covered here is D1's platform limits and its HTTP-level error shapes.
 */
export function createD1Shim() {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');

  const result = (changes = 0, lastRowId = 0): D1Result => ({
    results: [],
    success: true,
    meta: { changes, last_row_id: lastRowId, duration: 0 },
  });

  const run = (statement: StatementSync, params: unknown[], sql = ''): D1Result => {
    // SQLite only exposes RETURNING rows through all()/get(), so a statement
    // that returns rows is executed that way — mirroring D1, whose batch
    // results carry `results` for RETURNING statements.
    if (/\bRETURNING\b/i.test(sql)) {
      const rows = statement.all(...(params as never[]));
      return { ...result(rows.length), results: rows };
    }
    const info = statement.run(...(params as never[]));
    return result(Number(info.changes), Number(info.lastInsertRowid));
  };

  function prepare(sql: string, params: unknown[] = []): D1PreparedStatement {
    return {
      bind: (...values: unknown[]) => prepare(sql, values),
      first: async <T>() => (db.prepare(sql).get(...(params as never[])) as T) ?? null,
      all: async <T>() =>
        ({
          ...result(),
          results: db.prepare(sql).all(...(params as never[])) as T[],
        }) as D1Result<T>,
      run: async <T>() => run(db.prepare(sql), params, sql) as D1Result<T>,
    };
  }

  // D1 serialises transactions; the shim must too, otherwise two concurrent
  // batch() calls from Promise.all would nest BEGIN statements.
  let locked: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = locked.then(fn, fn);
    locked = run.catch(() => undefined);
    return run;
  };

  const database: D1Database = {
    prepare: (sql: string) => prepare(sql),
    batch: <T>(statements: D1PreparedStatement[]) =>
      exclusive(async () => {
        db.exec('BEGIN');
        try {
          const results: D1Result<T>[] = [];
          for (const statement of statements) results.push((await statement.run()) as D1Result<T>);
          db.exec('COMMIT');
          return results;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      }),
    exec: async (sql: string) => {
      db.exec(sql);
      return { count: 0, duration: 0 };
    },
  };

  return {
    database,
    /** Apply the real migration file, statements separated by the CLI rules. */
    apply: (sql: string) => db.exec(sql),
    raw: db,
    dispose: () => db.close(),
  };
}
