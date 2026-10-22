import { describe, it, expect } from 'vitest';
// @ts-ignore -- plain .mjs helper, intentionally untyped
import {
  activateR2,
  alreadyExists,
  configD1,
  configKv,
  configR2,
  extractJson,
  hasRealBindings,
  isAuthError,
  isRealId,
  parseCreatedId,
  parseD1List,
  parseKvList,
  writeManagedBlocks,
} from '../scripts/lib/cloudflare.mjs';

const REAL_DB = 'c119d106-5da5-4744-b392-cd8f153b7db5';
const REAL_KV = 'a259736832e1429091ce70a349149ee5';

const commentedConfig = `
name = "xolt"
[vars]
APP_ORIGIN = "https://example.com"

# [[d1_databases]]
# binding = "xolt_db"
# database_name = "xolt-db"
# database_id = "${REAL_DB}"
# migrations_dir = "db/d1/migrations"

# [[kv_namespaces]]
# binding = "CACHE"
# id = "${REAL_KV}"

[[services]]
binding = "WORKER_SELF_REFERENCE"
service = "xolt"
`;

describe('wrangler.toml reconciliation', () => {
  it('reads a commented example block left by a manual edit', () => {
    const d1 = configD1(commentedConfig);
    expect(d1).toMatchObject({ id: REAL_DB, binding: 'xolt_db', name: 'xolt-db', commented: true });
    expect(configKv(commentedConfig)).toMatchObject({
      id: REAL_KV,
      binding: 'CACHE',
      commented: true,
    });
  });

  it('treats commented bindings as NOT active', () => {
    expect(hasRealBindings(commentedConfig)).toBe(false);
  });

  const blocks = [
    {
      name: 'D1 (SQLite database)',
      lines: [
        '[[d1_databases]]',
        'binding = "DB"',
        'database_name = "xolt-db"',
        `database_id = "${REAL_DB}"`,
        'migrations_dir = "db/d1/migrations"',
      ],
    },
    {
      name: 'KV (summary cache)',
      lines: ['[[kv_namespaces]]', 'binding = "CACHE"', `id = "${REAL_KV}"`],
    },
  ];

  it('activates both bindings with the names the code expects', () => {
    const config = writeManagedBlocks(commentedConfig, blocks);
    expect(hasRealBindings(config)).toBe(true);
    expect(configD1(config)).toMatchObject({ binding: 'DB', commented: false });
    expect(configKv(config)).toMatchObject({ binding: 'CACHE', commented: false });
  });

  it('is idempotent: re-running setup produces byte-identical output', () => {
    const once = writeManagedBlocks('name = "xolt"\n', blocks);
    const twice = writeManagedBlocks(once, blocks);
    expect(twice).toBe(once);
  });

  it('rewrites ids in place without duplicating blocks', () => {
    const first = writeManagedBlocks('name = "xolt"\n', blocks);
    const changed = writeManagedBlocks(
      first,
      blocks.map((block) =>
        block.name.startsWith('D1')
          ? { ...block, lines: block.lines.map((l) => l.replace(/database_id.*/, 'database_id = "11111111-1111-4111-8111-111111111111"')) }
          : block,
      ),
    );
    expect(changed.match(/\[\[d1_databases\]\]/g)).toHaveLength(1);
    expect(changed).toContain('11111111-1111-4111-8111-111111111111');
    expect(changed).not.toContain(REAL_DB);
  });

  it('rejects placeholder ids', () => {
    expect(isRealId('00000000-0000-0000-0000-000000000000')).toBe(false);
    expect(isRealId('0'.repeat(32))).toBe(false);
    expect(isRealId(REAL_DB)).toBe(true);
    expect(isRealId('<REAL_D1_DATABASE_ID>')).toBe(false);
    expect(hasRealBindings('database_id = "00000000-0000-0000-0000-000000000000"')).toBe(false);
  });
});

describe('wrangler output parsing', () => {
  it('finds an existing database from `d1 list --json`', () => {
    const output = `▲ banner line\n[{"uuid":"${REAL_DB}","name":"xolt-db","version":"production"}]`;
    expect(parseD1List(output, 'xolt-db')).toBe(REAL_DB);
    expect(parseD1List(output, 'other-db')).toBeNull();
    // Some Wrangler versions wrap the array in an object.
    expect(parseD1List(JSON.stringify({ result: [{ uuid: 'x', name: 'xolt-db' }] }), 'xolt-db')).toBe(
      'x',
    );
  });

  it('finds a KV namespace and reads created ids', () => {
    expect(parseKvList(`[{"id":"${REAL_KV}","title":"xolt-cache"}]`, 'xolt-cache')).toBe(REAL_KV);
    expect(
      parseCreatedId(`[[d1_databases]]\ndatabase_id = "${REAL_DB}"\n`, 'd1'),
    ).toBe(REAL_DB);
    expect(parseCreatedId(`id = "${REAL_KV}"`, 'kv')).toBe(REAL_KV);
    expect(parseCreatedId('no ids here', 'd1')).toBeNull();
  });

  it('tolerates non-JSON and empty output', () => {
    expect(extractJson('no json at all')).toBeNull();
    expect(extractJson('')).toBeNull();
    expect(parseD1List('boom', 'xolt-db')).toBeNull();
  });

  it('classifies the two failure modes the setup must recover from', () => {
    // This exact message caused `npm run d1:setup` to abort on Windows.
    expect(alreadyExists('✘ [ERROR] A database with that name already exists')).toBe(true);
    expect(alreadyExists('database_id = "..."')).toBe(false);
    expect(isAuthError('In a non-interactive environment, set CLOUDFLARE_API_TOKEN')).toBe(true);
    expect(isAuthError('A database with that name already exists')).toBe(false);
  });
});

describe('R2 binding reconciliation', () => {
  const withCommentedR2 = `${commentedConfig}
# R2 bucket for uploaded photos. Create it with: npm run r2:setup
#
# [[r2_buckets]]
# binding = "UPLOADS"
# bucket_name = "xolt-uploads"
`;

  it('detects the commented example and treats it as inactive', () => {
    expect(configR2(withCommentedR2)).toMatchObject({
      bucket: 'xolt-uploads',
      binding: 'UPLOADS',
      commented: true,
    });
  });

  it('activates the block in place and stays idempotent', () => {
    const once = activateR2(withCommentedR2);
    const active = configR2(once);
    expect(active).toMatchObject({ bucket: 'xolt-uploads', binding: 'UPLOADS', commented: false });
    expect(once.match(/\[\[r2_buckets\]\]/g)).toHaveLength(1);
    expect(once).not.toMatch(/^# \[\[r2_buckets\]\]/m);
    expect(activateR2(once)).toBe(once);
  });

  it('appends the block when the file has none', () => {
    const activated = activateR2('name = "xolt"\n');
    expect(configR2(activated)).toMatchObject({ binding: 'UPLOADS', commented: false });
  });
});
