import { defineCloudflareConfig } from '@opennextjs/cloudflare';
// All business routes are dynamic. Static assets are cached by Cloudflare.
// No shared Next/ISR cache is used for private equipment or sessions.
export default defineCloudflareConfig({});
