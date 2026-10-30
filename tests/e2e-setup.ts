import { request, type FullConfig } from '@playwright/test';
import { mkdir, rm } from 'node:fs/promises';

/** Sign in to the disposable local demo; private pages and APIs require a session. */
export default async function setup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL;
  if (baseURL !== 'http://localhost:3000') {
    throw new Error('End-to-end tests must run against the local demo server.');
  }

  const context = await request.newContext({ baseURL });
  try {
    const response = await context.post('/api/auth/login', {
      headers: { Origin: baseURL },
      data: { phone: '+998901234567', password: 'XoltDemo2026!' },
    });
    if (!response.ok()) throw new Error(`Demo login failed: ${response.status()}`);
    const { user } = await response.json();
    if (user.id !== '11111111-1111-4111-8111-111111111111') {
      throw new Error('End-to-end tests require the disposable demo administrator.');
    }
    await mkdir('.data', { recursive: true });
    await context.storageState({ path: '.data/playwright-admin.json' });
  } finally {
    await context.dispose();
  }

  return async () => {
    try {
      const signedIn = await request.newContext({
        baseURL,
        storageState: '.data/playwright-admin.json',
      });
      try {
        await signedIn.post('/api/auth/logout', { headers: { Origin: baseURL } });
      } finally {
        await signedIn.dispose();
      }
    } catch {
      // The demo server may have already stopped; still remove the local state file.
    } finally {
      await rm('.data/playwright-admin.json', { force: true });
    }
  };
}
