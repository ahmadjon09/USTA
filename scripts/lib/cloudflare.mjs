// Pure helpers for the Cloudflare setup scripts.
//
// Kept free of child_process so they can be unit-tested: parsing Wrangler output
// and reconciling `wrangler.toml` are the parts that actually broke on Windows,
// not the CLI invocation itself.

const UUID_RE = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/i;
const HEX32_RE = /\b([0-9a-f]{32})\b/i;

/** Wrangler prints banners/log lines around JSON; take the outermost JSON value. */
export function extractJson(text) {
  if (typeof text !== 'string') return null;
  const start = text.search(/[[{]/);
  if (start < 0) return null;
  const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
  if (end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const rows = (value) => {
  if (Array.isArray(value)) return value;
  // `wrangler ... --json` has returned `{ result: [...] }` in some versions.
  if (value && Array.isArray(value.result)) return value.result;
  return [];
};

/** Find a D1 database id by name in `wrangler d1 list --json` output. */
export function parseD1List(output, name) {
  const found = rows(extractJson(output)).find(
    (db) => db && (db.name === name || db.database_name === name),
  );
  return found?.uuid ?? found?.database_id ?? null;
}

/** Find a KV namespace id by title in `wrangler kv namespace list --json`. */
export function parseKvList(output, title) {
  const found = rows(extractJson(output)).find(
    (ns) => ns && (ns.title === title || ns.name === title),
  );
  return found?.id ?? null;
}

/** Read an id out of `wrangler d1 create` / `kv namespace create` console output. */
export function parseCreatedId(output, kind) {
  if (typeof output !== 'string') return null;
  if (kind === 'd1') {
    return output.match(/database_id"?\s*[:=]\s*"([0-9a-f-]{32,36})"/i)?.[1] ?? output.match(UUID_RE)?.[1] ?? null;
  }
  return output.match(/\bid"?\s*[:=]\s*"([0-9a-f]{32})"/i)?.[1] ?? output.match(HEX32_RE)?.[1] ?? null;
}

export const alreadyExists = (output) =>
  /already exists|already has a database|duplicate/i.test(String(output ?? ''));

export const isAuthError = (output) =>
  /authenticat|not logged in|CLOUDFLARE_API_TOKEN|code:\s*10000|EACCES|permission/i.test(
    String(output ?? ''),
  );

/** Reject placeholder ids such as 00000000-0000-0000-0000-000000000000. */
export const isRealId = (value) =>
  typeof value === 'string' &&
  (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ||
    /^[0-9a-f]{32}$/i.test(value)) &&
  !/^0+(-0+)*$/.test(value.replace(/-/g, '').replace(/^/, '')) &&
  !/^0+$/.test(value.replace(/-/g, ''));

/**
 * Read the D1 id declared in wrangler.toml.
 * Returns `{ id, binding, commented }` or null. Commented example blocks are
 * matched too, because a half-finished manual edit is a common starting point.
 */
export function configD1(config) {
  if (!config) return null;
  const active = /^[ \t]*\[\[d1_databases\]\][\s\S]*?(?=^[ \t]*\[\[|^[ \t]*\[[^[]|(?![\s\S]))/m.exec(config);
  const commented = /^[ \t]*#[ \t]*\[\[d1_databases\]\][\s\S]*?(?=^[ \t]*#?[ \t]*\[\[|^[ \t]*#?[ \t]*\[[^[]|(?![\s\S]))/m.exec(
    config,
  );
  for (const [match, commentedFlag] of [
    [active, false],
    [commented, true],
  ]) {
    if (!match) continue;
    // Strip the leading "#" so one regex handles both forms.
    const text = commentedFlag ? match[0].replace(/^[ \t]*#[ \t]?/gm, '') : match[0];
    const id = text.match(/database_id\s*=\s*"([^"]+)"/)?.[1];
    const binding = text.match(/\bbinding\s*=\s*"([^"]+)"/)?.[1];
    const name = text.match(/database_name\s*=\s*"([^"]+)"/)?.[1];
    if (isRealId(id)) return { id, binding, name, commented: commentedFlag };
  }
  return null;
}

/** Read the KV namespace id declared in wrangler.toml (active block wins). */
export function configKv(config) {
  if (!config) return null;
  const blocks =
    config.match(
      /^[ \t]*#?[ \t]*\[\[kv_namespaces\]\][\s\S]*?(?=^[ \t]*#?[ \t]*\[\[|^[ \t]*#?[ \t]*\[[^[]|(?![\s\S]))/gm,
    ) ?? [];
  let commentedMatch = null;
  for (const block of blocks) {
    const commented = /^[ \t]*#/m.test(block);
    const text = commented ? block.replace(/^[ \t]*#[ \t]?/gm, '') : block;
    const id = text.match(/\bid\s*=\s*"([^"]+)"/)?.[1];
    const binding = text.match(/\bbinding\s*=\s*"([^"]+)"/)?.[1];
    if (!isRealId(id)) continue;
    // An active [[kv_namespaces]] block always describes the deployed binding.
    if (!commented) return { id, binding, commented: false };
    commentedMatch ??= { id, binding, commented: true };
  }
  return commentedMatch;
}

/**
 * Rewrite the `[[d1_databases]]` / `[[kv_namespaces]]` blocks that this script
 * owns. Managed blocks are stored at the end of the file under a marker comment,
 * so the operation is deterministic and idempotent: every run produces exactly
 * the same bytes for the same ids, and hand-written configuration is untouched.
 *
 * @param {string} config current wrangler.toml contents
 * @param {{name: string, lines: string[]}[]} blocks blocks to write, in order
 */
export function writeManagedBlocks(config, blocks) {
  const markerPattern = /^# [^\n]*: managed by npm run d1:setup\n(?:[^\n]*\n)*/gm;
  const cleaned = config.replace(markerPattern, '').replace(/\n{3,}/g, '\n\n').trimEnd();
  const rendered = blocks
    .map(({ name, lines }) => `# ${name}: managed by npm run d1:setup\n${lines.join('\n')}`)
    .join('\n\n');
  return `${cleaned}\n\n${rendered}\n`;
}

/** True when wrangler.toml has active (uncommented) DB and CACHE bindings. */
export function hasRealBindings(config) {
  if (!config) return false;
  const d1 = /^[ \t]*\[\[d1_databases\]\]/m.test(config) && configD1(config);
  const kv = configKv(config);
  return Boolean(
    d1 &&
      !d1.commented &&
      d1.binding === 'DB' &&
      kv &&
      !kv.commented &&
      kv.binding === 'CACHE',
  );
}

/** R2 bucket name used for uploaded photos. */
export const R2_BUCKET = 'xolt-uploads';

/**
 * Read the R2 block declared in wrangler.toml (active or commented).
 * @returns {{ bucket: string, binding: string, commented: boolean } | null}
 */
export function configR2(config) {
  if (!config) return null;
  const blocks =
    config.match(
      /^[ \t]*#?[ \t]*\[\[r2_buckets\]\][\s\S]*?(?=^[ \t]*#?[ \t]*\[\[|^[ \t]*#?[ \t]*\[[^[]|(?![\s\S]))/gm,
    ) ?? [];
  let commentedMatch = null;
  for (const block of blocks) {
    const commented = /^[ \t]*#/m.test(block);
    const text = commented ? block.replace(/^[ \t]*#[ \t]?/gm, '') : block;
    const bucket = text.match(/\bbucket_name\s*=\s*"([^"]+)"/)?.[1];
    const binding = text.match(/\bbinding\s*=\s*"([^"]+)"/)?.[1];
    if (!bucket) continue;
    if (!commented) return { bucket, binding, commented: false };
    commentedMatch ??= { bucket, binding, commented: true };
  }
  return commentedMatch;
}

/**
 * Put an active `[[r2_buckets]]` block into wrangler.toml, replacing the
 * commented example. Idempotent: the same config produces the same bytes.
 */
export function activateR2(config, bucket = R2_BUCKET) {
  const block = ['[[r2_buckets]]', 'binding = "UPLOADS"', `bucket_name = "${bucket}"`].join('\n');
  const active = configR2(config);
  if (active && !active.commented) return config;
  const existing = config.match(
    /^[ \t]*#[ \t]*\[\[r2_buckets\]\][\s\S]*?(?=^[ \t]*#?[ \t]*\[\[|^[ \t]*#?[ \t]*\[[^[]|(?![\s\S]))/gm,
  );
  if (existing?.length) {
    let used = false;
    return config
      .replace(
        /^[ \t]*#[ \t]*\[\[r2_buckets\]\][\s\S]*?(?=^[ \t]*#?[ \t]*\[\[|^[ \t]*#?[ \t]*\[[^[]|(?![\s\S]))/gm,
        (match) => {
          if (used) return '';
          used = true;
          return block;
        },
      )
      .replace(/\n{3,}/g, '\n\n');
  }
  return `${config.trimEnd()}\n\n${block}\n`;
}
