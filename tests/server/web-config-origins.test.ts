import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

function loadConfig(overrides: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, ['-e', "import('./apps/web/next.config.mjs')"], {
    cwd: process.cwd(),
    env: {
      NODE_ENV: 'production',
      PROCLI_WEB_PUBLIC_ORIGIN: 'https://app.example.test',
      PROCLI_API_URL: 'https://api.example.test',
      ...overrides,
    },
    encoding: 'utf8',
  });
}

describe('production web origin configuration', () => {
  it('accepts deployment-specific HTTPS origins', () => {
    const result = loadConfig();
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it.each([
    ['PROCLI_WEB_PUBLIC_ORIGIN', ''],
    ['PROCLI_WEB_PUBLIC_ORIGIN', 'http://app.example.test'],
    ['PROCLI_WEB_PUBLIC_ORIGIN', 'https://app.example.test/not-an-origin'],
    ['PROCLI_API_URL', 'http://api.example.test'],
    ['PROCLI_API_URL', 'https://api.example.test/?query'],
    ['PROCLI_API_URL', 'https://api.example.test/#fragment'],
  ])('rejects an invalid %s value', (name, value) => {
    const result = loadConfig({ [name]: value });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(`${name} must be an HTTPS origin`);
  });

  it('still forbids fixture mode in production', () => {
    const result = loadConfig({ PROCLI_WEB_FIXTURES: '1' });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('PROCLI_WEB_FIXTURES=1 is forbidden in production');
  });
});
