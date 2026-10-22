import { config } from 'dotenv';
import { Client } from 'pg';
import { readdir, readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
config({ path: '.env.local' });
config();
const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error('Set MIGRATION_DATABASE_URL using a DDL-capable role');
const client = new Client({ connectionString: url });
async function main() {
  await client.connect();
  await client.query('SELECT pg_advisory_lock(77219026)');
  try {
    await client.query(
      'CREATE TABLE IF NOT EXISTS _migrations(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    for (const file of (await readdir('db')).filter((f) => /^\d+.*\.sql$/.test(f)).sort()) {
      const sql = await readFile(path.join('db', file), 'utf8'),
        checksum = createHash('sha256').update(sql).digest('hex');
      const applied = await client.query('SELECT checksum FROM _migrations WHERE name=$1', [file]);
      if (applied.rows[0]) {
        if (applied.rows[0].checksum !== checksum)
          throw new Error(`Applied migration changed: ${file}`);
        console.log(`Already applied: ${file}`);
        continue;
      }
      await client.query('BEGIN');
      try {
        const body = sql.replace(/^BEGIN;\s*/, '').replace(/COMMIT;\s*$/, '');
        await client.query(body);
        await client.query('INSERT INTO _migrations(name,checksum) VALUES($1,$2)', [
          file,
          checksum,
        ]);
        await client.query('COMMIT');
        console.log(`Applied: ${file}`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock(77219026)');
    await client.end();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
