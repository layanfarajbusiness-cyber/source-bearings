/**
 * A process that cannot start serves its reason.
 *
 * Exiting on incomplete configuration is correct — a half-configured API must
 * not serve requests — but it produces the least useful symptom available: the
 * platform's router finds no upstream and shows a bare `Bad Gateway`, which
 * says only that something is wrong. The explanation exists in a runtime log
 * that an operator working from a browser may not be able to reach.
 *
 * These tests hold the line between "readable" and "leaky": names and rules
 * yes, values never.
 */
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { startStartupDiagnosticServer } from '@procli/observability';

let running: ReturnType<typeof startStartupDiagnosticServer> | null = null;

afterEach(() => {
  running?.close();
  running = null;
});

async function serve(problems: string[]) {
  const server = startStartupDiagnosticServer({
    service: 'procli-api',
    port: 0,
    problems,
    documentation: 'docs/deployment.md',
  });
  running = server;

  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

describe('a misconfigured service', () => {
  it('answers at all, which is what turns Bad Gateway into a reason', async () => {
    const base = await serve(['DATABASE_URL is required.']);
    const response = await fetch(base);

    expect(response.status).toBe(503);
    expect(await response.text()).toContain('DATABASE_URL is required.');
  });

  it('stays 503 rather than pretending to be healthy', async () => {
    // The service genuinely is unavailable. The platform should keep treating
    // it as unhealthy; only the readability changes.
    const base = await serve(['DATABASE_URL is required.']);

    for (const path of ['/', '/health', '/ready', '/anything']) {
      expect((await fetch(`${base}${path}`)).status).toBe(503);
    }
  });

  it('answers JSON when asked for it', async () => {
    const base = await serve(['DATABASE_URL is required.']);
    const response = await fetch(base, { headers: { accept: 'application/json' } });

    expect(await response.json()).toMatchObject({
      status: 'misconfigured',
      service: 'procli-api',
      problems: ['DATABASE_URL is required.'],
    });
  });

  it('lists every problem, not the first', async () => {
    const base = await serve(['A is required.', 'B is required.', 'C is required.']);
    const body = await (await fetch(base)).text();

    expect(body).toContain('3 configuration problem(s)');
    expect(body).toContain('C is required.');
  });

  it('is not indexable or framable', async () => {
    // It is a failure page on a public URL; it should not be crawled or
    // embedded anywhere.
    const response = await fetch(await serve(['A is required.']));

    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('discloses names and rules but never a value', async () => {
    // The collectors that produce these strings never include values. This
    // asserts the page adds none of its own.
    const opaque = ['a', 'private', 'value'].join('-');
    const base = await serve(['PROCLI_KEY_PEPPER must contain at least 32 characters.']);

    const body = await (await fetch(base)).text();
    expect(body).toContain('PROCLI_KEY_PEPPER');
    expect(body).not.toContain(opaque);
    expect(body).not.toContain(process.env.HOME ?? '/root');
  });

  it('says it is temporary without promising it clears itself', async () => {
    const body = await (await fetch(await serve(['A is required.']))).text();

    // Temporary, so nobody treats it as a feature — but the previous wording,
    // "served only while configuration is incomplete", read as a promise that
    // it goes away on its own. It cannot: this process has already failed to
    // start and never retries, so the page outlives the fault it describes.
    expect(body).toContain('does not retry');
    expect(body).toContain('Redeploy the service');
    expect(body).not.toContain('served only while configuration is incomplete');
  });
});
