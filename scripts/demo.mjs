import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
if (process.env.NODE_ENV === 'production') throw new Error('Demo mode is disabled in production');
const child = spawn(
  process.execPath,
  ['node_modules/next/dist/bin/next', 'dev', '--hostname', '0.0.0.0', ...process.argv.slice(2)],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      DEMO_MODE: 'true',
      AUTH_SECRET: process.env.AUTH_SECRET ?? randomBytes(48).toString('base64url'),
    },
  },
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 0));
