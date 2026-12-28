#!/usr/bin/env node
/**
 * Optional: vendors the *legacy* Transformers.js/Whisper runtime into
 * `public/asr/<version>/`. This is not the active TinyASR web worker: TinyASR's
 * pinned model/VAD/WASM URLs are defined in `lib/client/tinyasr-store.ts`.
 *
 * The legacy browser worker loads Transformers.js and ONNX Runtime WASM from
 * our own origin either way:
 *
 *   /asr/<version>/<file>  →  app/asr/[version]/[...file]/route.ts
 *                          →  jsDelivr, streamed + edge cached, immutable
 *
 * Running this script instead puts the same legacy URLs in `public/asr/`,
 * which the asset layer answers *before* the route. Use it only when that
 * fallback must not depend on jsDelivr, or when the runtime should live in our
 * own storage (R2/Workers assets) rather than be proxied on first use:
 *
 *   public/asr/3.5.2/transformers.min.js               (~830 KB)
 *   public/asr/3.5.2/ort-wasm-simd-threaded.jsep.wasm  (~21 MB, < 25 MiB
 *                                                       per Worker asset)
 *   public/asr/3.5.2/ort-wasm-simd-threaded.jsep.mjs   (~44 KB)
 *
 * Sources, in order (first one that has all three files wins):
 *   1. `ASR_RUNTIME_DIR=/path/to/@huggingface/transformers/dist` (offline CI)
 *   2. an installed `node_modules/@huggingface/transformers/dist`
 *   3. jsDelivr, the CDN the proxy route uses (`@version` pinned)
 *   4. the npm registry tarball (`npm pack`), for builds without jsDelivr
 *
 * Usage:
 *   npm run asr:prepare                     # skip if already prepared
 *   npm run asr:prepare -- --force          # always re-copy
 *   npm run asr:prepare -- --strict         # exit 1 instead of warning
 *
 * The output is generated (git-ignored); `ASR_TRANSFORMERS_VERSION` in
 * `lib/asr-model.ts` must match `VERSION` here — a test pins the two together.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

/** Must match `ASR_TRANSFORMERS_VERSION` in `lib/asr-model.ts`. */
const VERSION = '3.5.2';
const PACKAGE = '@huggingface/transformers';

/** Files the browser needs, with a sanity floor so a truncated download fails loudly. */
const FILES = [
  { name: 'transformers.min.js', minimum: 700_000 },
  { name: 'ort-wasm-simd-threaded.jsep.wasm', minimum: 5_000_000 },
  { name: 'ort-wasm-simd-threaded.jsep.mjs', minimum: 10_000 },
];

const CDN_BASE = `https://cdn.jsdelivr.net/npm/${PACKAGE}@${VERSION}/dist/`;
const REGISTRY_TARBALL = `https://registry.npmjs.org/${PACKAGE}/-/transformers-${VERSION}.tgz`;

const root = fileURLToPath(new URL('..', import.meta.url));
const outDir = path.join(root, 'public', 'asr', VERSION);

const force = process.argv.includes('--force');
const strict = process.argv.includes('--strict');

function prepared() {
  return FILES.every(({ name, minimum }) => {
    const file = path.join(outDir, name);
    return existsSync(file) && statSync(file).size >= minimum;
  });
}

async function copyFrom(dir) {
  if (!dir) return false;
  if (!FILES.every(({ name }) => existsSync(path.join(dir, name)))) return false;
  await mkdir(outDir, { recursive: true });
  for (const { name } of FILES) await copyFile(path.join(dir, name), path.join(outDir, name));
  console.log(`[asr] runtime copied from ${dir}`);
  return true;
}

async function downloadFile(url, destination) {
  const response = await fetch(url, { redirect: 'follow' });
  if (!response.ok) throw new Error(`${url} → HTTP ${response.status}`);
  await writeFile(destination, Buffer.from(await response.arrayBuffer()));
}

async function downloadAll(base) {
  await mkdir(outDir, { recursive: true });
  for (const { name } of FILES) await downloadFile(base + name, path.join(outDir, name));
}

/** Minimal tar reader: enough to pull three known files out of an npm tarball. */
function readTarEntries(buffer, wanted) {
  const found = new Map();
  let offset = 0;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break; // end of archive
    const name = header
      .subarray(0, 100)
      .toString('utf8')
      .replace(/\0[\s\S]*$/, '');
    const size =
      parseInt(
        header
          .subarray(124, 136)
          .toString('utf8')
          .replace(/\0[\s\S]*$/, '')
          .trim(),
        8,
      ) || 0;
    const prefix = header
      .subarray(345, 500)
      .toString('utf8')
      .replace(/\0[\s\S]*$/, '');
    const entry = prefix ? `${prefix}/${name}` : name;
    const start = offset + 512;
    const base = path.basename(entry);
    if (wanted.includes(base)) found.set(base, buffer.subarray(start, start + size));
    offset = start + Math.ceil(size / 512) * 512;
  }
  return found;
}

async function fromRegistry() {
  // `npm pack` is available wherever `npm ci` was, skips lifecycle scripts and
  // works on Windows without a separate tar binary.
  const work = mkdtempSync(path.join(tmpdir(), 'usta-asr-'));
  try {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    execFileSync(npm, ['pack', `${PACKAGE}@${VERSION}`, '--pack-destination', work, '--silent'], {
      cwd: work,
      stdio: ['ignore', 'ignore', 'inherit'],
      shell: process.platform === 'win32',
    });
    const tarball = readdirSync(work).find((file) => file.endsWith('.tgz'));
    if (!tarball) throw new Error('npm pack produced no tarball');
    const entries = readTarEntries(
      gunzipSync(await readFile(path.join(work, tarball))),
      FILES.map(({ name }) => name),
    );
    if (entries.size !== FILES.length) throw new Error('tarball is missing runtime files');
    await mkdir(outDir, { recursive: true });
    for (const [name, bytes] of entries) await writeFile(path.join(outDir, name), bytes);
    return true;
  } finally {
    await rm(work, { force: true, recursive: true });
  }
}

async function main() {
  if (!force && prepared()) {
    console.log(`[asr] runtime already prepared in public/asr/${VERSION}/`);
    return;
  }

  const sources = [
    ['ASR_RUNTIME_DIR', () => copyFrom(process.env.ASR_RUNTIME_DIR)],
    ['node_modules', () => copyFrom(path.join(root, 'node_modules', PACKAGE, 'dist'))],
    ['jsDelivr', () => downloadAll(CDN_BASE)],
    ['npm registry', fromRegistry],
  ];

  for (const [label, prepare] of sources) {
    try {
      if (await prepare()) {
        if (label !== 'ASR_RUNTIME_DIR' && label !== 'node_modules')
          console.log(`[asr] runtime downloaded from ${label}`);
        if (!prepared()) throw new Error('files are incomplete');
        console.log(`[asr] public/asr/${VERSION}/ ready (${FILES.length} files)`);
        return;
      }
    } catch (error) {
      console.warn(`[asr] ${label} failed: ${error instanceof Error ? error.message : error}`);
      for (const { name } of FILES) await rm(path.join(outDir, name), { force: true });
    }
  }

  const message =
    `[asr] could not prepare the on-device ASR runtime.\n` +
    `      The legacy ASR fallback needs public/asr/${VERSION}/ (Transformers.js ${PACKAGE}@${VERSION}).\n` +
    `      Either allow the build to reach cdn.jsdelivr.net / registry.npmjs.org,\n` +
    `      or run: ASR_RUNTIME_DIR=/path/to/${PACKAGE}/dist npm run asr:prepare`;
  if (strict) {
    console.error(message);
    process.exit(1);
  }
  console.warn(message);
}

await main();
