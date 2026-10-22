import { cp, mkdir, access, writeFile } from 'node:fs/promises';
await access('.open-next/assets');
await mkdir('pages-artifact', { recursive: true });
await cp('.open-next/assets', 'pages-artifact', { recursive: true });
await cp('deploy/pages/_worker.js', 'pages-artifact/_worker.js');
await writeFile(
  'pages-artifact/_routes.json',
  JSON.stringify({ version: 1, include: ['/*'], exclude: [] }, null, 2),
);
console.log(
  'Pages artifact ready. Deploy with: wrangler pages deploy --config wrangler.pages.toml',
);
