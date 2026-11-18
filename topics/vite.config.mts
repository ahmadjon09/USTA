import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = dirname(fileURLToPath(import.meta.url));
const base = '/topics/';
const publicFiles = [
  'icon-192.png',
  'icon-512.png',
  'mark.svg',
  'pattern.svg',
  'manifest.webmanifest',
  'demo/xray.webp',
  'demo/ultrasound.webp',
  'demo/ecg.webp',
  'demo/monitor.webp',
];

export default defineConfig({
  root,
  base,
  resolve: { alias: { '@': resolve(root, '..') } },
  build: {
    outDir: resolve(root, '../public/topics'),
    emptyOutDir: true,
    sourcemap: false,
    target: ['es2022', 'chrome100', 'safari16'],
  },
  plugins: [
    {
      name: 'topics-static-offline-shell',
      apply: 'build',
      enforce: 'post',
      generateBundle(_options, bundle) {
        const source = readFileSync(resolve(root, 'sw.js'), 'utf8');
        const built = Object.keys(bundle)
          .filter((file) => file.startsWith('assets/'))
          .sort();
        const hash = createHash('sha256').update(source).update(built.join('\n'));
        const html = bundle['index.html'];
        if (html?.type === 'asset') hash.update(html.source);
        for (const file of publicFiles) hash.update(readFileSync(resolve(root, 'public', file)));
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: source
            .replace('__VERSION__', hash.digest('hex').slice(0, 16))
            .replace(
              '__ASSETS__',
              JSON.stringify([...built, ...publicFiles].map((file) => base + file)),
            ),
        });
      },
    },
  ],
});
