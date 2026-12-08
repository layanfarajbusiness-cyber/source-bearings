/**
 * A health listener for the worker.
 *
 * The worker does no HTTP work — it wakes on a timer, claims jobs and writes
 * projections. Left alone it binds no port at all, which is correct as
 * architecture and wrong as deployment: a platform that assigns every service a
 * URL and routes to it sees a container that never accepts a connection, calls
 * it unhealthy, and shows the operator a gateway error for a process that is in
 * fact working perfectly.
 *
 * So this is the smallest listener that resolves the mismatch honestly. It
 * serves two endpoints and nothing else — no job control, no queue inspection,
 * no tenant data — because this port is reachable from the internet on most
 * platforms and every extra route on it is an extra thing to get authorization
 * wrong on.
 *
 * `/health` is liveness: the process is up. `/ready` is readiness: the database
 * it depends on is reachable and the schema is current. They are separate for
 * the usual reason — restarting a worker because its database is briefly down
 * makes an outage worse, so liveness must not fail for a dependency's problems.
 */
import { createServer, type Server } from 'node:http';

import type { Logger } from '@procli/observability';

export interface WorkerHealthServerInput {
  readonly port: number;
  readonly host?: string;
  readonly logger: Logger;
  /**
   * Readiness probe. Absent means readiness reports the process only, which is
   * honest for a deployment that has no database check wired up yet.
   */
  readonly checkReady?: () => Promise<{ ok: boolean; issues: string[] }>;
}

export function startWorkerHealthServer(input: WorkerHealthServerInput): Server {
  const { port, host = '0.0.0.0', logger, checkReady } = input;

  const server = createServer((request, response) => {
    const path = request.url?.split('?')[0] ?? '';

    const send = (status: number, body: unknown): void => {
      const payload = JSON.stringify(body);
      response.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'content-length': Buffer.byteLength(payload),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      response.end(payload);
    };

    if (path === '/health') {
      // Liveness only. Deliberately says nothing about the database: a worker
      // restarted because Postgres blinked is an outage made worse.
      send(200, { status: 'ok', service: 'procli-worker' });
      return;
    }

    if (path === '/ready') {
      if (!checkReady) {
        send(200, { status: 'ready', service: 'procli-worker', issues: [] });
        return;
      }

      void checkReady()
        .then((result) => {
          // Issue strings come from the readiness check and name conditions,
          // never configuration values.
          send(result.ok ? 200 : 503, {
            status: result.ok ? 'ready' : 'not_ready',
            service: 'procli-worker',
            issues: result.issues,
          });
        })
        .catch(() => {
          send(503, { status: 'not_ready', service: 'procli-worker', issues: ['database unavailable'] });
        });
      return;
    }

    // Everything else, including anything that looks like an admin route.
    send(404, { error: 'not_found' });
  });

  server.on('error', (error: NodeJS.ErrnoException) => {
    // A port collision must be loud. A worker that silently failed to bind
    // would go back to being invisible to the platform, which is the exact
    // problem this server exists to solve.
    logger.error('health_server_failed', { code: error.code ?? 'unknown' });
  });

  server.listen(port, host, () => {
    logger.info('health_listening', { host, port });
  });

  return server;
}
