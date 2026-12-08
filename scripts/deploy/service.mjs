#!/usr/bin/env node
/**
 * Build and start dispatch for platforms with one command per repository.
 *
 * This monorepo deploys three services from one repository, and they need
 * different build and start commands. Some platforms do not expose a per-service build or start field: they auto-detect
 * `pnpm run build` and the root `start` script and run the same thing for every
 * service.
 *
 * With one command and three services, the only place left to make the
 * distinction is configuration the platform *does* expose, which is environment
 * variables. So `PROCLI_SERVICE` selects, and the root `build` and `start`
 * scripts route through here.
 *
 * The alternative — one root command that builds and runs everything — is worse
 * than it sounds. It would put a Next.js frontend inside the API image, make
 * the API hold web origin secrets it has no business holding, and start three
 * processes in a container sized for one.
 *
 * Defaults are chosen so the failure modes are the safe ones:
 *
 *   build, unset  → everything except the frontend. This is what local work and
 *                   the audit gates already expect, and it is the build that
 *                   succeeds without any service-specific configuration.
 *   start, unset  → refuse, with the list of valid values. There is no safe
 *                   default for "which process should this container be": a
 *                   guess would start an API where a worker was intended, and
 *                   the deployment would look healthy while no job ever ran.
 */
import { spawnSync } from 'node:child_process';

const SERVICES = {
  api: {
    build: ['pnpm', ['--filter', '@procli/api...', 'build']],
    start: ['node', ['apps/api/dist/main.js']],
  },
  worker: {
    build: ['pnpm', ['--filter', '@procli/worker...', 'build']],
    start: ['node', ['apps/worker/dist/main.js']],
  },
  /*
   * The frontend, served by its standalone server rather than `next start`.
   *
   * next.config.mjs sets output: 'standalone', and Next 15 refuses to serve
   * that build with `next start` — but it refuses by warning and then
   * answering every request with a 500 rather than by exiting, so what reaches
   * a platform router is a gateway error indistinguishable from a container
   * that never started.
   *
   * The static-asset copy that finishes a standalone build belongs to
   * `@procli/web`'s own build script, not to this dispatcher. It has to live
   * there because a platform that treats apps/web as the application runs that
   * script and never reaches this file — and once it lives there, doing it
   * again here only repeats the copy, which is what put two identical
   * "Standalone build completed" lines in the deploy log.
   */
  web: {
    build: ['pnpm', ['--filter', '@procli/web', 'build']],
    start: ['node', ['scripts/deploy/web-start.mjs']],
  },
  /*
   * A one-shot schema task, for platforms with nowhere to run a command.
   *
   * Migrations are normally an operator step run from a shell against the
   * database, and `infrastructure/docker/Dockerfile.migrate` is the image that
   * does it. A platform that exposes only environment variables leaves no way
   * to invoke that, and the alternative — having the API migrate itself at
   * startup — is worse: several instances would race the same DDL, and the
   * process that must refuse an unmigrated database would be the one deciding
   * it is migrated.
   *
   * So this is deliberately its own selection, chosen on purpose and set back
   * afterwards. It builds only what the migration runner needs.
   */
  migrate: {
    build: ['pnpm', ['--filter', '@procli/persistence...', 'build']],
    start: ['node', ['scripts/deploy/migrate.mjs']],
  },
};

const VALID = Object.keys(SERVICES).join(', ');

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', shell: process.platform === 'win32' });

  if (result.error) {
    console.error(`Failed to run ${command}: ${result.error.message}`);
    process.exit(1);
  }
  // A process killed by a signal reports a null status. Exiting 0 there would
  // report a container that was OOM-killed as a clean shutdown.
  if (result.status === null) {
    console.error(`${command} terminated by signal ${result.signal ?? 'unknown'}.`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status);
}

const phase = process.argv[2];
const service = process.env.PROCLI_SERVICE?.trim().toLowerCase();

if (phase !== 'build' && phase !== 'start') {
  console.error(`Usage: service.mjs <build|start>. PROCLI_SERVICE selects one of: ${VALID}.`);
  process.exit(1);
}

/**
 * The closest valid service name, when one is close enough to be a typo.
 *
 * Refusing an unknown value is right — a guess would start an API where a
 * worker was intended. But refusing without naming the near-miss costs a whole
 * build-and-read cycle to discover that "migration" was meant to be "migrate",
 * and the platform only surfaces the failure minutes later. Levenshtein over a
 * four-item list is cheap, and a suggestion changes nothing about the refusal.
 */
function closestService(value) {
  const distance = (a, b) => {
    const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 0; j <= b.length; j += 1) rows[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      for (let j = 1; j <= b.length; j += 1) {
        rows[i][j] = Math.min(
          rows[i - 1][j] + 1,
          rows[i][j - 1] + 1,
          rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
        );
      }
    }
    return rows[a.length][b.length];
  };

  let best = null;
  for (const name of Object.keys(SERVICES)) {
    const score = distance(value, name);
    if (!best || score < best.score) best = { name, score };
  }
  // Three edits is about where "a typo" stops and "a different word" starts.
  // Suggesting past that turns a clear refusal into a misleading hint.
  return best && best.score <= 3 ? best.name : null;
}

if (service && !(service in SERVICES)) {
  const suggestion = closestService(service);
  console.error(
    `PROCLI_SERVICE="${service}" is not a service. Valid values: ${VALID}.` +
      (suggestion ? `\nDid you mean "${suggestion}"?` : ''),
  );
  process.exit(1);
}

if (!service) {
  if (phase === 'start') {
    console.error(
      'PROCLI_SERVICE is required to start.\n' +
        `Set it to one of: ${VALID}.\n` +
        'There is no default: guessing would start an API where a worker was ' +
        'intended, and the deployment would look healthy while no job ever ran.',
    );
    process.exit(1);
  }

  // The default build: every workspace package plus the API, the worker and the
  // CLI. Not the frontend, whose config pins a production origin on purpose and
  // so cannot build without service-specific configuration.
  run('pnpm', ['exec', 'tsc', '-b', 'tsconfig.json']);
  run('node', ['scripts/build/copy-persistence-assets.mjs']);
  process.exit(0);
}

const [command, args] = SERVICES[service][phase];

if (phase === 'build') {
  run(command, args);
  // Persistence ships SQL migrations and role scripts as assets rather than as
  // compiled output, so they have to be copied after any build that includes
  // it. Running it for the frontend too is harmless and keeps this branchless.
  run('node', ['scripts/build/copy-persistence-assets.mjs']);
  process.exit(0);
}

run(command, args);
