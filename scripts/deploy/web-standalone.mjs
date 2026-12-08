#!/usr/bin/env node
/**
 * Finishes a standalone Next build, and locates its server.
 *
 * `apps/web/next.config.mjs` sets `output: 'standalone'`, and Next 15 refuses to
 * serve that build with `next start`:
 *
 *     "next start" does not work with "output: standalone" configuration.
 *     Use "node .next/standalone/server.js" instead.
 *
 * It does not exit on that warning — it starts, and then answers every request
 * with a 500, which reaches a platform router as a gateway error. So the
 * symptom is indistinguishable from a container that never started.
 *
 * Two things have to happen for the standalone server to work.
 *
 * **The static assets have to be copied.** Next deliberately does not put
 * `.next/static` or `public` inside the standalone tree — they are expected to
 * be served by a CDN in the deployments standalone was designed for. Serving
 * from the standalone server without them gives a page whose HTML loads and
 * whose CSS and JavaScript all 404, which looks like a broken app rather than a
 * missing copy step.
 *
 * **The server path depends on `outputFileTracingRoot`.** It is set to the
 * monorepo root, so the entry point is nested under `apps/web` inside the
 * standalone tree rather than sitting at its top level.
 */
import { cpSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/*
 * Paths are anchored to this file, not to the working directory.
 *
 * These scripts are invoked two ways. The repository-root dispatcher runs them
 * from the root, and a platform that treats `apps/web` as the application runs
 * the frontend's own package scripts from inside `apps/web`. Relative paths
 * were correct for the first and silently wrong for the second: the standalone
 * server was simply "not found", which the start script reported as an unbuilt
 * frontend even though the build had succeeded.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const WEB = join(ROOT, 'apps', 'web');
const STANDALONE = join(WEB, '.next', 'standalone');
/** The server's path inside the standalone tree mirrors its path in the repo. */
const NESTED_SUFFIX = join('apps', 'web', 'server.js');

/**
 * The address the standalone server should bind.
 *
 * Next reads `process.env.HOSTNAME || '0.0.0.0'`, and every OCI runtime sets
 * HOSTNAME to the container's id — which has no DNS record, so the server exits
 * with `getaddrinfo ENOTFOUND <id>` before binding anything, and the platform
 * router answers 502 in a few milliseconds. HOSTNAME is therefore replaced
 * rather than defaulted: defaulting reads as if it handles the case, and never
 * fires, because the variable is never unset where this runs.
 *
 * Exported and pure so the rule is testable without a build. See web-start.mjs.
 */
export function bindHost(env = process.env) {
  return env.PROCLI_WEB_BIND_HOST?.trim() || '0.0.0.0';
}

/** Where the entry point actually is, given `outputFileTracingRoot`. */
export function standaloneServerPath() {
  const nested = join(STANDALONE, 'apps', 'web', 'server.js');
  const flat = join(STANDALONE, 'server.js');

  if (existsSync(nested)) return nested;
  if (existsSync(flat)) return flat;
  return null;
}

/** Copies what Next leaves out of the standalone tree. */
export function completeStandaloneBuild() {
  const server = standaloneServerPath();
  if (!server) {
    throw new Error(
      'No standalone server found. The web build did not run, or output: standalone was removed from next.config.mjs.',
    );
  }

  const root = server.endsWith(NESTED_SUFFIX) ? join(STANDALONE, 'apps', 'web') : STANDALONE;

  cpSync(join(WEB, '.next', 'static'), join(root, '.next', 'static'), { recursive: true });

  // `public` is optional; a project without one is not broken.
  if (existsSync(join(WEB, 'public'))) {
    cpSync(join(WEB, 'public'), join(root, 'public'), { recursive: true });
  }

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = completeStandaloneBuild();
  console.log(`Standalone build completed. Server at ${server}`);
}
