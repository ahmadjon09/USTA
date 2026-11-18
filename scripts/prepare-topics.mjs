import { cp, rm, access } from 'node:fs/promises';

const source = new URL('../public/topics/', import.meta.url);
const artifact = new URL('../topics-artifact/', import.meta.url);
await access(new URL('index.html', source));
await rm(artifact, { force: true, recursive: true });
await cp(new URL('../deploy/topics/', import.meta.url), artifact, { recursive: true });
await cp(source, new URL('topics/', artifact), { recursive: true });
console.log('Feed assets ready. Deploy: npm run wr -- deploy --config wrangler.topics.toml');
