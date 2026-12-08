/**
 * The worker's health listener.
 *
 * The worker does no HTTP work, so left alone it binds no port. That is right
 * as architecture and wrong as deployment: a platform that assigns every
 * service a URL and routes to it sees a container that never accepts a
 * connection, calls it unhealthy, and shows a gateway error for a process that
 * is working perfectly.
 *
 * These tests exist because that failure is indistinguishable from a crash
 * unless something actually connects.
 */
import type { AddressInfo } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { createLogger } from '@procli/observability';
import { startWorkerHealthServer } from '../../apps/worker/src/health-server';

const silentLogger = createLogger({ context: { service: 'test' }, sink: () => undefined });
let running: ReturnType<typeof startWorkerHealthServer> | null = null;

afterEach(() => {
  running?.close();
  running = null;
});

async function start(checkReady?: () => Promise<{ ok: boolean; issues: string[] }>) {
  // Port 0 asks the OS for a free port, so the suite cannot collide with
  // anything else running on the machine.
  const server = startWorkerHealthServer({
    port: 0,
    logger: silentLogger,
    ...(checkReady ? { checkReady } : {}),
  });
  running = server;

  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

describe('liveness', () => {
  it('accepts a connection at all, which is the whole point', async () => {
    const base = await start();
    const response = await fetch(`${base}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', service: 'procli-worker' });
  });

  it('stays healthy when the database is down', async () => {
    // Restarting a worker because Postgres blinked makes an outage worse, so
    // liveness must not fail for a dependency's problems.
    const base = await start(async () => ({ ok: false, issues: ['migration behind'] }));

    expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});

describe('readiness', () => {
  it('reports not ready when the dependency check fails', async () => {
    const base = await start(async () => ({ ok: false, issues: ['migration behind'] }));
    const response = await fetch(`${base}/ready`);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ status: 'not_ready', issues: ['migration behind'] });
  });

  it('reports ready when the dependency check passes', async () => {
    const base = await start(async () => ({ ok: true, issues: [] }));
    const response = await fetch(`${base}/ready`);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ready' });
  });

  it('answers 503 rather than hanging when the check throws', async () => {
    // A readiness probe that never responds is worse than one that fails: the
    // platform waits for its timeout on every poll.
    const base = await start(async () => {
      throw new Error('connection refused');
    });
    const response = await fetch(`${base}/ready`);

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ issues: ['database unavailable'] });
  });

  it('does not leak the failure detail from a thrown check', async () => {
    const base = await start(async () => {
      throw new Error('password authentication failed for user procli_app');
    });

    expect(JSON.stringify(await (await fetch(`${base}/ready`)).json())).not.toContain('password');
  });
});

describe('surface', () => {
  it('serves nothing beyond the two probes', async () => {
    // This port is reachable from the internet on most platforms. Every extra
    // route on it is another thing to get authorization wrong on.
    const base = await start();

    for (const path of ['/', '/jobs', '/metrics', '/admin']) {
      expect((await fetch(`${base}${path}`)).status).toBe(404);
    }
  });
});
