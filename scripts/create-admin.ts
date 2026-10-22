import { config } from 'dotenv';
import { Client } from 'pg';
import { hash } from 'bcryptjs';
import { phoneSchema, passwordSchema } from '../lib/validation';
config({ path: '.env.local' });
config();
async function main() {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new Error('Set MIGRATION_DATABASE_URL');
  const fullName = process.env.ADMIN_NAME?.trim();
  if (!fullName || fullName.length < 2) throw new Error('Set ADMIN_NAME');
  const phone = phoneSchema.parse(process.env.ADMIN_PHONE),
    password = passwordSchema.parse(process.env.ADMIN_PASSWORD);
  const name = process.env.WORKSPACE_NAME?.trim() ?? 'Xolt servis markazi',
    city = process.env.WORKSPACE_CITY?.trim() ?? 'Toshkent';
  const passwordHash = await hash(password, 12);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    await db.query('BEGIN');
    const { rows } = await db.query(
      'INSERT INTO workspaces(name,city) VALUES($1,$2) RETURNING id',
      [name, city],
    );
    const wid = rows[0].id;
    await db.query('INSERT INTO workspace_counters(workspace_id) VALUES($1)', [wid]);
    const { rows: users } = await db.query(
      "INSERT INTO users(workspace_id,full_name,phone,password_hash,role) VALUES($1,$2,$3,$4,'admin') RETURNING id",
      [wid, fullName, phone, passwordHash],
    );
    await db.query('COMMIT');
    console.log(
      `Workspace created: ${wid}\nAdmin created: ${users[0].id}\nPassword was hashed and is not logged.`,
    );
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
