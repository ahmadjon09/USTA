import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// All business routes are dynamic. Static assets are cached by Cloudflare.
// No shared Next/ISR cache is used for private equipment or sessions.
const cloudflareConfig = defineCloudflareConfig({});

export default {
  ...cloudflareConfig,
  // `npm run build` runs the full OpenNext build below, so the nested Next.js
  // build must not call `npm run build` again (that would recurse forever).
  buildCommand: 'npm run build:next',
};
