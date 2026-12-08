#!/usr/bin/env node
/**
 * The schema task, as a service.
 *
 * Selected with `PROCLI_SERVICE=migrate`. It provisions the runtime role when
 * asked, applies every unapplied migration, then serves the outcome and stays
 * up.
 *
 * **Why it stays up.** A platform that only runs long-lived services treats a
 * process that exits as a crash and restarts it, which would re-run the task in
 * a loop. Holding a port means the result is readable in a browser and the
 * container is stable while the operator reads it. Nothing is scheduled and no
 * further work happens after the report.
 *
 * **Why it is a separate selection rather than something the API does.** Two
 * reasons, and both matter. Several API instances starting together would race
 * the same DDL. And the process whose job is to *refuse* an unmigrated database
 * would be the one deciding it is migrated, which is not a check any more.
 *
 * **The two roles.** Migrations run as an owner; the services connect as a
 * restricted role that owns nothing and cannot bypass row-level security. That
 * separation is the whole basis of tenant isolation here: against a role with
 * BYPASSRLS every policy is silently inert, and against a role that owns the
 * tables the policies do not apply either. So this task deliberately does not
 * accept one URL for both jobs.
 */
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';

const steps = [];

function record(name, status, detail) {
  steps.push({ name, status, detail });
  console.log(JSON.stringify({ level: status === 'failed' ? 'error' : 'info', service: 'procli-migrate', step: name, status, detail }));
}

function runNode(script, env) {
  const result = spawnSync(process.execPath, [script], {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  });
  return result.status === 0;
}

const adminUrl = process.env.PROCLI_ADMIN_DATABASE_URL?.trim();
const migrationUrl = process.env.PROCLI_MIGRATION_DATABASE_URL?.trim();

/*
 * Schema first, then privileges. The order is the whole point.
 *
 * This used to provision the runtime role and then migrate, which grants
 * privileges on the objects that exist at that moment and leaves everything the
 * migrations go on to create ungranted. Default privileges cover tables and
 * sequences, so the gap is invisible in the obvious place — the role can read
 * and write every table — and shows up only where a migration added a function:
 * the code reaches a table through a function it may not execute, and the
 * request fails with an internal error naming nothing.
 *
 * Migrating first means the provisioner sees the finished schema and grants
 * across all of it. No migration references the runtime role, so nothing in the
 * schema depends on it existing yet.
 */
if (!migrationUrl) {
  record(
    'migrate',
    'failed',
    'PROCLI_MIGRATION_DATABASE_URL is required. It must be an owner role, and must not be the same role the services connect as.',
  );
} else {
  const ok = runNode('packages/persistence/dist/database/run-migrations.js');
  record('migrate', ok ? 'ok' : 'failed', ok ? 'All migrations applied.' : 'See the runtime log.');
}

// Provisioning is optional: a deployment whose runtime role already exists,
// or whose provider created one, should not be forced to hand over superuser
// credentials just to migrate. It is also idempotent, and re-running it is what
// grants the runtime role access to whatever the migrations above just added.
if (adminUrl) {
  const ok = runNode('packages/persistence/dist/database/provision-app-role.js');
  const rotating = process.env.PROCLI_APP_ROLE_ROTATE_PASSWORD?.trim() === '1';
  record(
    'provision-app-role',
    ok ? 'ok' : 'failed',
    ok
      ? 'Runtime role provisioned against the migrated schema. ' +
        (rotating
          ? 'PASSWORD ROTATED — update DATABASE_URL on every service before redeploying, or they will fail to authenticate.'
          : 'An existing role keeps its current password; set PROCLI_APP_ROLE_ROTATE_PASSWORD=1 only if you intend to change it.')
      : 'See the runtime log.',
  );
} else {
  record(
    'provision-app-role',
    'skipped',
    'PROCLI_ADMIN_DATABASE_URL not set. Skipped — but any object the migrations above added is ungranted until this runs, so set it whenever a migration was applied.',
  );
}

/*
 * Last: prove the runtime role can actually log in.
 *
 * Everything above can succeed and every service still fail to start, because
 * what a service uses is not the role and the password separately — it is a
 * connection URL somebody assembled from them. The URL can carry a previous
 * password, or the password can contain a character that means something in a
 * URI and was pasted raw. Both surface as `password authentication failed`,
 * and both look like a broken database rather than a wrong string.
 *
 * Connecting the way a service would is the only check that settles it.
 */
if (adminUrl && process.env.PROCLI_APP_ROLE_PASSWORD?.trim()) {
  const ok = runNode('packages/persistence/dist/database/verify-app-login.js');
  record(
    'verify-runtime-login',
    ok ? 'ok' : 'failed',
    ok
      ? 'The runtime role can log in with the configured password. Every service\'s DATABASE_URL must carry that same password.'
      : 'The runtime role could NOT log in with PROCLI_APP_ROLE_PASSWORD. See the runtime log — it says whether the password is wrong or merely needs percent-encoding in a URL.',
  );
} else {
  record(
    'verify-runtime-login',
    'skipped',
    'Needs PROCLI_ADMIN_DATABASE_URL and PROCLI_APP_ROLE_PASSWORD to attempt a login.',
  );
}

const failed = steps.some((step) => step.status === 'failed');

const summary = [
  failed ? 'Schema task FAILED.' : 'Schema task completed.',
  '',
  ...steps.map((step) => `  ${step.status.toUpperCase().padEnd(7)} ${step.name} — ${step.detail}`),
  '',
  failed
    ? 'Fix the above and redeploy this service.'
    : 'Set PROCLI_SERVICE back to api, worker or web and redeploy. This task should not stay deployed.',
].join('\n');

console.log(summary);

// 503 on failure so the platform keeps treating it as unhealthy; 200 on success
// because the task genuinely did what it was asked and its report is the point.
const status = failed ? 503 : 200;
const port = Number(process.env.PORT ?? 8080);

createServer((_request, response) => {
  response.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'x-robots-tag': 'noindex',
  });
  response.end(summary);
}).listen(port, '0.0.0.0', () => {
  console.log(JSON.stringify({ level: 'info', service: 'procli-migrate', event: 'report_listening', port }));
});
