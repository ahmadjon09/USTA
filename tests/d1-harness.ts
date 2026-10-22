import { readFileSync } from 'node:fs';
import path from 'node:path';

export const schemaPath = path.join(process.cwd(), 'db/d1/migrations/0001_init.sql');
export const readSchema = () => readFileSync(schemaPath, 'utf8');
