import { cp, mkdir, access, readFile, writeFile } from 'node:fs/promises';
import { withPagesIsolationHeaders } from './pages-headers.mjs';
await access('.open-next/assets');
await mkdir('pages-artifact', { recursive: true });
await cp('.open-next/assets', 'pages-artifact', { recursive: true });
await cp('deploy/pages/_worker.js', 'pages-artifact/_worker.js');
const sourceHeaders = await readFile('.open-next/assets/_headers', 'utf8');
await writeFile(
  'pages-artifact/_headers',
  withPagesIsolationHeaders(sourceHeaders, process.env.TINYASR_ENABLE_THREADS === '1'),
);
await writeFile(
  'pages-artifact/_routes.json',
  JSON.stringify({ version: 1, include: ['/*'], exclude: [] }, null, 2),
);
console.log(
  'Pages artifact ready. Deploy with: wrangler pages deploy --config wrangler.pages.toml',
);
