import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const web = new URL('../../apps/web/', import.meta.url);
const requireFromWeb = createRequire(new URL('package.json', web));
const child = spawn(
  process.execPath,
  [
    requireFromWeb.resolve('next/dist/bin/next'),
    'dev',
    '--hostname',
    '127.0.0.1',
  ],
  {
    cwd: fileURLToPath(web),
    env: {
      ...process.env,
      NODE_ENV: 'development',
      SOURCE_BEARINGS_DEMO: '1',
      NEXT_TELEMETRY_DISABLED: '1',
    },
    stdio: 'inherit',
  },
);

child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal));
}
