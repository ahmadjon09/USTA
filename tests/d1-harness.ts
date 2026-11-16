import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const migrationsDir = path.join(process.cwd(), 'db/d1/migrations');
export const schemaPath = path.join(migrationsDir, '0001_init.sql');

/**
 * Every migration in `db/d1/migrations`, in filename order, exactly as Wrangler
 * applies them. Keeping the tests on the same list means a new migration cannot
 * silently drift away from the schema the repository is tested against.
 */
export const readSchema = () =>
  readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => readFileSync(path.join(migrationsDir, file), 'utf8'))
    .join('\n');

/** One migration file by name, for a test that applies exactly that step. */
export const readMigration = (file: string) => readFileSync(path.join(migrationsDir, file), 'utf8');

/**
 * Every migration strictly before `limit`, in filename order. Lets a test build
 * a database in the shape an existing deployment has - rows, history and
 * galleries included - and then apply the new migration on top of real data.
 */
export const readSchemaUpTo = (limit: string) =>
  readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql') && file < limit)
    .sort()
    .map((file) => readFileSync(path.join(migrationsDir, file), 'utf8'))
    .join('\n');
