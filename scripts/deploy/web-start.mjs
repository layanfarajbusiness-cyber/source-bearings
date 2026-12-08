#!/usr/bin/env node
/**
 * Starts the frontend's standalone server.
 *
 * A wrapper rather than a bare path in the dispatcher, because the entry point
 * moves depending on `outputFileTracingRoot`, and because a missing build
 * should say so plainly rather than failing as "cannot find module".
 *
 * When there is no build to serve it binds a diagnostic page instead of
 * exiting, for the same reason the API and worker do: exiting leaves the
 * platform's router with no upstream, and a bare gateway error says only that
 * something is wrong. The frontend is the service an operator is most likely to
 * be looking at, so it is the worst one to leave silent.
 */
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { bindHost, standaloneServerPath } from './web-standalone.mjs';

/**
 * Reads `--hostname` and `--port` out of the arguments, if a platform supplied
 * any.
 *
 * Some hosts invoke the frontend package script and append their own flags:
 *
 *     next start -- --hostname 0.0.0.0 --port 3000
 *
 * `next start` takes neither of those after a `--`, so it read `--hostname` as
 * the project directory and exited with "Invalid project directory provided" —
 * before binding anything, which is why the router answered 502 with no
 * upstream. The flags themselves are perfectly reasonable and say exactly where
 * the platform expects the server; the fault was only that nothing accepted
 * them. So they are honoured here, and take precedence over the environment.
 *
 * Both forms are accepted (`--port 3000` and `--port=3000`), and a bare `--`
 * separator is ignored, because the wrapper does not get to choose which of
 * those a platform emits.
 */
export function parseServerArgs(argv) {
  const options = {};
  const names = { '--hostname': 'hostname', '--host': 'hostname', '--port': 'port', '-p': 'port' };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--') continue;

    const equals = argument.indexOf('=');
    const flag = equals === -1 ? argument : argument.slice(0, equals);
    const key = names[flag];
    if (!key) continue;

    const value = equals === -1 ? argv[index + 1] : argument.slice(equals + 1);
    if (value === undefined || value.startsWith('-')) continue;
    options[key] = value;
    if (equals === -1) index += 1;
  }

  return options;
}

/**
 * Starts the frontend, or serves the diagnostic explaining why it cannot.
 *
 * Guarded behind a main check rather than run at import: `parseServerArgs` is
 * exported for its tests, and a module body that spawns a server as a side
 * effect of being imported would hang the test run instead of failing it.
 */
function main() {
  const server = standaloneServerPath();

  if (!server) {
    const message = [
      'procli-web cannot start.',
      '',
      'The frontend has not been built.',
      '',
      'Deploy this service with PROCLI_SERVICE=web. Without it the build runs the',
      'default, which deliberately skips `next build` — the frontend pins a',
      'production origin in next.config.mjs and cannot build without',
      'PROCLI_WEB_PUBLIC_ORIGIN and PROCLI_API_URL.',
      '',
      'Required on this service:',
      '  PROCLI_SERVICE=web',
      '  PROCLI_WEB_PUBLIC_ORIGIN',
      '  PROCLI_API_URL',
      '',
      'Then one authenticator. Either Clerk:',
      '  CLERK_SECRET_KEY',
      '  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY',
      '',
      'or preview mode, which has no user accounts at all:',
      '  PROCLI_PREVIEW_MODE=1',
      '  PROCLI_PREVIEW_SECRET  (48+ characters, same value on the API service)',
      '',
      'See docs/deployment.md',
      'This page is served only while the frontend is unbuilt.',
    ].join('\n');

    console.error(message);

    // 503, not 200: the service genuinely is unavailable and the platform should
    // keep treating it as unhealthy. Only the readability changes.
    createServer((_request, response) => {
      response.writeHead(503, {
        'content-type': 'text/plain; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex',
      });
      response.end(message);
    }).listen(Number(process.env.PORT ?? 3000), '0.0.0.0');
  } else {
    /*
     * HOSTNAME must be overwritten, not defaulted.
     *
     * Next's standalone server binds `process.env.HOSTNAME || '0.0.0.0'`. Every
     * The OCI runtime sets HOSTNAME to the
     * container's id. So in the only environment this script ever runs in, that
     * variable is always present and is always the wrong thing to bind: the id
     * has no DNS record, the server fails with
     *
     *     getaddrinfo ENOTFOUND <container id>
     *
     * and exits before binding anything. What reaches the platform's router is a
     * gateway error in a few milliseconds — indistinguishable from a build that
     * never produced a server, which is what makes it worth this comment.
     *
     * An earlier version of this file defaulted with `?? '0.0.0.0'`, which reads
     * as if it handles the case and never fires, because HOSTNAME is never unset
     * here. A container's own hostname is not an address to serve on, so the
     * value is replaced outright.
     *
     * PROCLI_WEB_BIND_HOST remains for the deployment that genuinely needs to
     * bind one interface. It is deliberately a Procli-specific name: nothing else
     * sets it by accident, which is exactly what went wrong with HOSTNAME.
     */
    // A flag the platform passed beats the environment: it is the more specific
    // statement of where this container is expected to listen.
    const flags = parseServerArgs(process.argv.slice(2));
    const host = flags.hostname ?? bindHost(process.env);
    const port = flags.port ?? process.env.PORT ?? '3000';

    console.log(JSON.stringify({ level: 'info', service: 'procli-web', event: 'starting', host, port }));

    const result = spawnSync(process.execPath, [server], {
      stdio: 'inherit',
      env: { ...process.env, HOSTNAME: host, PORT: port },
    });

    process.exit(result.status ?? 1);
  }
}

// Only when run as a program. Imported — by its tests — this file defines
// `parseServerArgs` and starts nothing.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
