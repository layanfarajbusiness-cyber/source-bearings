import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

import { createServerStore } from '@procli/persistence/store/create-server-store';
import { createWorkspaceStore } from '@procli/persistence/workspace/create-workspace-store';
import { createCollaborationStore } from '@procli/persistence/collaboration/create-collaboration-store';
import { createSaasStore } from '@procli/persistence/saas/saas-store';
import { RepositoryConnectionService } from '@procli/application/repositories/repository-connection-service';
import { WorkspaceRunService } from '@procli/application/repositories/workspace-run-service';
import { GitHubRepositoryGateway } from '@procli/github';
import { SystemQueryService } from '@procli/application/system/system-query-service';
import { SystemCommandService } from '@procli/application/system/system-command-service';
import { BuilderOnlyQueryService } from '@procli/application/builder-only/builder-only-query-service';
import { createCollaborationSystemGateway } from '@procli/persistence/system/collaboration-system-gateway';
import { createStoreBackedSystemReadStore } from '@procli/persistence/system/store-backed-system-stores';
import { assertDurableComposition } from '@procli/persistence/durability';
import { createBillingStore } from '@procli/persistence/billing/billing-store';
import { EntitlementService } from '@procli/application/billing/entitlement-service';
import { loadPgPoolConstructor } from '@procli/persistence/database/pg-pool';
import { latestMigrationFilename } from '@procli/persistence/database/latest-migration';
import { describeConnection } from '@procli/persistence/database/verify-app-login';
import { acmeChallengeToken, readAcmeChallenge } from './auth/acme-challenge';
import {
  createLogger,
  createMetricsRegistry,
  resolveCorrelationId,
  startStartupDiagnosticServer,
  statusClass,
} from '@procli/observability';

import { authenticateDashboardRequest, DashboardAuthError } from './auth/authenticate-dashboard';
import { collectConfigProblems, readApiRuntimeConfig } from './bootstrap/env/runtime';
import { handleCloudApiRequest } from './http/controllers/cloud-api';
import { handleManifestRequest, isManifestPath } from './http/controllers/workspace-api';
import { handleSystemRequest, isSystemPath } from './http/controllers/system-api';
import {
  handleBuilderOnlyRequest,
  isBuilderOnlyPath,
} from './http/controllers/builder-only-api';
import { handleRepositoriesRequest, isRepositoriesPath } from './http/controllers/repositories-api';
import { handleSaasRequest } from './http/controllers/saas-api';
import { handleClerkWebhook, handleGitHubWebhook } from './http/controllers/webhooks';

/**
 * Response headers every API reply carries.
 *
 * This is a JSON API, not a document server, so the posture is the strict one:
 * nothing here is meant to be framed, sniffed, cached or used as a referrer
 * source.
 *
 * `default-src 'none'` is the one worth explaining. A JSON endpoint has no
 * legitimate subresources at all, and the reason to set a policy on a response
 * nobody renders is that browsers *do* render an API response when it is opened
 * directly or when a content-type is confused — and a stored value echoed into
 * an error body then becomes script. Denying everything costs nothing here.
 */
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'geolocation=(), camera=(), microphone=(), payment=()',
  // Only meaningful over HTTPS, which is the only way this is deployed. Kept
  // unconditional so a misconfigured proxy cannot quietly drop it.
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
} as const;

function json(response: ServerResponse, status: number, body: unknown, correlationId?: string): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
    ...SECURITY_HEADERS,
    ...(correlationId ? { 'x-correlation-id': correlationId } : {}),
  });
  response.end(payload);
}

export async function main(): Promise<void> {
  const config = readApiRuntimeConfig();
  const isProduction = config.nodeEnv === 'production';
  const metrics = createMetricsRegistry();
  const logger = createLogger({
    context: { service: 'procli-api' },
    minimumLevel: isProduction ? 'info' : 'debug',
  });
  const serverStore = await createServerStore();
  const manifestStore = await createWorkspaceStore();
  const collaborationStore = await createCollaborationStore({ isProduction });
  const saasStore = createSaasStore({
    connectionString: config.databaseUrl,
    maxConnections: config.maxConnections,
    connectionTimeoutMs: config.connectionTimeoutMs,
    statementTimeoutMs: config.statementTimeoutMs,
  });
  if (isProduction) {
    const posture = await saasStore.readiness(latestMigrationFilename());
    if (!posture.ok) {
      throw new Error(`Unsafe production database posture: ${posture.issues.join('; ')}`);
    }
  }

  // Keep workspace capability and usage checks backed by the local database.
  const BillingPool = await loadPgPoolConstructor();
  const billingStore = createBillingStore({
    pool: new BillingPool({ connectionString: config.databaseUrl }),
  });
  const entitlements = new EntitlementService({
    sources: {
      findSubscription: (tenantId) => billingStore.findSubscription(tenantId),
      findPlanEntitlements: async (planId) =>
        (await billingStore.findPlan(planId))?.entitlements ?? null,
      readUsage: async (tenantId, periodStart) => ({
        // Counted from the tables that own them rather than from a counter: a
        // counter that can drift from the thing it counts eventually will, and
        // the failure mode is refusing a customer something they paid for.
        activeProjects: (
          await collaborationStore.withUnitOfWork({ tenantId, userId: null }, (unitOfWork) =>
            unitOfWork.projects.list(),
          )
        ).length,
        builderSeats: 0,
        repositoryRunsThisPeriod: periodStart
          ? await billingStore.readPeriodUsage(tenantId, periodStart, 'repository_runs')
          : 0,
      }),
    },
  });
  // Named at boot so a deployment missing one is visible in the log rather than
  // discovered when an expected event never arrives.
  logger.info('webhooks_configured', {
    clerk: Boolean(config.clerkWebhookSigningSecret),
    github: Boolean(config.githubWebhookSecret),
  });

  /*
   * Preview mode is announced at `warn`, every boot, on purpose.
   *
   * It disables user authentication for the whole deployment. That is a fact an
   * operator should meet in the log rather than infer from the absence of a
   * sign-in page, and a warning is what makes it visible in a filtered view
   * weeks later when nobody remembers how this instance was configured. The
   * secret itself is of course never logged.
   */
  if (config.preview) {
    logger.warn('preview_mode_enabled', {
      detail:
        'Dashboard authentication is a shared secret. Every persona is reachable by anyone holding it. Do not use this for real customer data.',
    });
  }

  const systemReadModels = createStoreBackedSystemReadStore({ store: collaborationStore });
  const systemDeps = {
    queries: new SystemQueryService({
      gateway: createCollaborationSystemGateway({ store: collaborationStore }),
      readModels: systemReadModels,
      // Saved views come from their own table through their own seam. Keeping
      // it separate from the model gateway is what stops human-authored notes
      // and hand-drawn links being served through a canonical read.
      readViews: (context) =>
        collaborationStore.withUnitOfWork(
          { tenantId: context.tenantId, userId: context.userId },
          (unitOfWork) => unitOfWork.systemModel.listCanvasViews(context.projectId),
        ),
    }),
    commands: new SystemCommandService({
      withStore: (actor, work) => collaborationStore.withUnitOfWork(
        { tenantId: actor.tenantId, userId: actor.userId },
        (unitOfWork) => work(unitOfWork.systemModel),
      ),
    }),
  };
  // Builder Only reads the same canonical bundle through the same gateway.
  // A separate query service rather than a method on the system one, because
  // the two products' read surfaces are allowlisted separately and sharing a
  // service is how one product's route quietly gains access to the other's.
  const builderOnlyDeps = {
    queries: new BuilderOnlyQueryService({
      gateway: createCollaborationSystemGateway({ store: collaborationStore }),
      // Reached through the unit of work rather than held per-process: the
      // worker writes pages during a run and the API serves them, so a store
      // scoped to whichever process built it is a store the reader never sees.
      pages: {
        savePageModels: (models) =>
          collaborationStore.withUnitOfWork(
            { tenantId: models[0]?.tenantId ?? "", userId: null },
            (uow) => uow.pageModels.savePageModels(models),
          ),
        appendPageModels: (models) =>
          collaborationStore.withUnitOfWork(
            { tenantId: models[0]?.tenantId ?? "", userId: null },
            (uow) => uow.pageModels.appendPageModels(models),
          ),
        loadPageModel: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.pageModels.loadPageModel(key),
          ),
        listExtractedRouteIds: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.pageModels.listExtractedRouteIds(key),
          ),
        listPageModels: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.pageModels.listPageModels(key),
          ),
      },
      reconstructions: {
        savePageReconstructions: (records) =>
          collaborationStore.withUnitOfWork(
            { tenantId: records[0]?.tenantId ?? "", userId: null },
            (uow) => uow.pageReconstructions.savePageReconstructions(records),
          ),
        loadPageReconstruction: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.pageReconstructions.loadPageReconstruction(key),
          ),
        listPageReconstructions: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.pageReconstructions.listPageReconstructions(key),
          ),
      },
      // Same arrangement, same reason: the worker traces flows during a run
      // and the API serves them.
      dataFlows: {
        saveDataFlows: (records) =>
          collaborationStore.withUnitOfWork(
            { tenantId: records[0]?.tenantId ?? "", userId: null },
            (uow) => uow.dataFlows.saveDataFlows(records),
          ),
        loadDataFlow: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.dataFlows.loadDataFlow(key),
          ),
        listDataFlows: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.dataFlows.listDataFlows(key),
          ),
      },
      // Same arrangement, same reason: the worker runs the gap analysis during
      // a run and the API serves it.
      gapAnalyses: {
        saveGapAnalysis: (analysis) =>
          collaborationStore.withUnitOfWork(
            { tenantId: analysis.tenantId, userId: null },
            (uow) => uow.gapAnalyses.saveGapAnalysis(analysis),
          ),
        loadGapAnalysis: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.gapAnalyses.loadGapAnalysis(key),
          ),
        loadGapAnalysisSummary: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.gapAnalyses.loadGapAnalysisSummary(key),
          ),
      },
      // The one write on this surface. The user id travels into the unit of
      // work rather than being read off the record, because the audit entry
      // records who acted and the record records what they decided — and a
      // write attributed to a null actor is an audit trail that answers the
      // wrong question.
      gapAnnotations: {
        listAnnotations: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.gapAnnotations.listAnnotations(key),
          ),
        saveAnnotation: (annotation, audit) =>
          collaborationStore.withUnitOfWork(
            { tenantId: annotation.tenantId, userId: audit.actorUserId },
            (uow) => uow.gapAnnotations.saveAnnotation(annotation, audit),
          ),
        listAnnotationAudit: (key) =>
          collaborationStore.withUnitOfWork({ tenantId: key.tenantId, userId: null }, (uow) =>
            uow.gapAnnotations.listAnnotationAudit(key),
          ),
      },
      // The analysed snapshot before this one, by capture time. Read from the
      // snapshot list rather than from the bundle, which knows the selected
      // snapshot and the latest one and nothing in between — comparing against
      // the latest would compare a pinned commit against itself.
      previousAnalysedSnapshotId: (context, snapshotId) =>
        collaborationStore.withUnitOfWork(
          { tenantId: context.tenantId, userId: null },
          async (uow) => {
            const snapshots = await uow.snapshots.listForProject(context.projectId);
            const ordered = snapshots
              .filter((snapshot) => snapshot.manifestScanId !== null)
              .sort((left, right) => left.capturedAt.localeCompare(right.capturedAt));
            const position = ordered.findIndex((snapshot) => snapshot.id === snapshotId);
            return position > 0 ? ordered[position - 1]?.id : undefined;
          },
        ),
      listSnapshots: (context) =>
        collaborationStore.withUnitOfWork(
          { tenantId: context.tenantId, userId: null },
          async (uow) =>
            (await uow.snapshots.listForProject(context.projectId)).map((snapshot) => ({
              snapshotId: snapshot.id,
              branchName: snapshot.branchName,
              commitSha: snapshot.commitSha,
              capturedAt: snapshot.capturedAt,
              analysed: snapshot.manifestScanId !== null,
            })),
        ),
    }),
  };
  // Production refuses to start on in-memory durability.
  //
  // `createCollaborationStore` falls back to the in-memory store when Postgres
  // is not selected, and every in-memory adapter satisfies the same interface as
  // its durable counterpart — so a misconfigured deployment used to boot
  // cleanly, serve requests, and lose every projection, delegation and queued
  // export on the next restart. Nothing about that is visible in a health check,
  // which is why it is checked here instead.
  //
  // The assertion names ports, never the values behind them, so a startup
  // failure log carries no connection string or adapter internals.
  if (isProduction) {
    const durability = assertDurableComposition({
      collaborationStore,
      saasStore,
      systemReadModels,
      billingStore,
    });
    logger.info('durability_verified', { ports: durability.satisfied });
  }

  const repositoryGateway = new GitHubRepositoryGateway();
  // Queued by default, executed here only when the deployment says it has no
  // worker. Composing `jobs` is what makes a run durable and visible to every
  // process; omitting it makes this process do the work, which is the only way
  // a single-service deployment ever finishes a run.
  const workspaceRuns = new WorkspaceRunService({
    store: collaborationStore,
    workspaces: manifestStore,
    gateway: repositoryGateway,
    ...(config.workspaceRunsInline ? {} : { jobs: saasStore }),
  });
  if (config.workspaceRunsInline) {
    logger.warn('workspace_runs_inline', {
      reason:
        'PROCLI_WORKSPACE_RUNS_INLINE=1 — repository analysis runs in this API process. ' +
        'Runs are lost on restart and compete with request handling.',
    });
  }
  const repositoryConnections = new RepositoryConnectionService({
    store: collaborationStore,
    gateway: repositoryGateway,
    runs: workspaceRuns,
  });
  const repositoryDeps = { connections: repositoryConnections, runs: workspaceRuns };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const path = request.url?.split('?')[0] ?? '';
    // Validated rather than truncated: a caller-supplied id carrying a newline
    // is a forged log line, and slicing does not remove one.
    const correlationId = resolveCorrelationId(request.headers['x-correlation-id'], 'http');

    /*
     * `auth` names which authenticator is in effect.
     *
     * Preview mode is a property of the whole deployment and both services have
     * to agree on it: the frontend presents a shared secret, and an API still
     * in Clerk mode reads that secret as a malformed session token and answers
     * 401. From the outside that is indistinguishable from a wrong secret, a
     * stale deployment, or a missing variable — so the mode is stated here,
     * where it can be checked in one unauthenticated request against each
     * service. The secret itself is never exposed, only which mode is on.
     */
    /*
     * ACME challenges, ahead of every authenticator.
     *
     * A certificate authority fetches this path as nobody and cannot present a
     * credential, so authenticating it answers the CA with 401 and the
     * certificate is never issued — a failure that only surfaces when the
     * current one expires. Placed above /health so no later branch can put a
     * gate in front of it by accident.
     */
    const acmeToken = acmeChallengeToken(path);
    if (acmeToken) {
      const keyAuthorization = await readAcmeChallenge(acmeToken);
      if (keyAuthorization === null) {
        // 404, never 401: this box does not hold the answer, which is a
        // different statement from refusing the question.
        response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        response.end('Not found');
        return;
      }
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
      response.end(keyAuthorization);
      return;
    }

    if (path === '/health') {
      return json(
        response,
        200,
        { status: 'ok', service: 'procli-api', auth: config.preview ? 'preview' : 'clerk' },
        correlationId,
      );
    }
    if (path === '/ready') {
      try {
        const ready = await saasStore.readiness(latestMigrationFilename());
        metrics.gauge('procli_readiness_state', ready.ok ? 1 : 0, { dependency: 'database' });
        return json(response, ready.ok ? 200 : 503, { status: ready.ok ? 'ready' : 'not_ready', issues: ready.issues }, correlationId);
      } catch {
        metrics.gauge('procli_readiness_state', 0, { dependency: 'database' });
        return json(response, 503, { status: 'not_ready', issues: ['database unavailable'] }, correlationId);
      }
    }
    // Unauthenticated but bound to the loopback-facing listener in deployment,
    // and carrying no tenant-identifying labels by construction — see the
    // cardinality note in the metrics registry.
    if (path === '/metrics') {
      return json(response, 200, { samples: metrics.snapshot() }, correlationId);
    }
    // Disabled, not weakened.
    //
    // Falling through with an empty secret would be far worse than refusing:
    // an HMAC keyed on the empty string is one any caller can compute, so the
    // route would become an unauthenticated way to change account state. A
    // deployment without the secret simply does not have the endpoint.
    if (path === '/webhooks/clerk') {
      if (!config.clerkWebhookSigningSecret) {
        return json(response, 503, { error: { code: 'WEBHOOK_NOT_CONFIGURED', correlationId } }, correlationId);
      }
      return handleClerkWebhook({ request, response, store: saasStore, signingSecret: config.clerkWebhookSigningSecret });
    }
    if (path === '/webhooks/github') {
      if (!config.githubWebhookSecret) {
        return json(response, 503, { error: { code: 'WEBHOOK_NOT_CONFIGURED', correlationId } }, correlationId);
      }
      return handleGitHubWebhook({ request, response, store: saasStore, signingSecret: config.githubWebhookSecret });
    }
    if (path === '/v1/quality' || path === '/v1/audit') {
      return handleCloudApiRequest({
        request, response, store: serverStore, saasStore,
        keyPepper: config.keyPepper, dailyLimit: config.dailyLimit, monthlyLimit: config.monthlyLimit,
      });
    }
    if (path === '/v1/beta/users') {
      return json(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found.', correlationId } }, correlationId);
    }

    try {
      const actor = await authenticateDashboardRequest({ request, store: saasStore, config });
      const routeGroup = request.method === 'GET' || request.method === 'HEAD' ? 'dashboard-read' : 'dashboard-mutation';
      const [userAllowed, tenantAllowed] = await Promise.all([
        saasStore.consumeRateLimit({ tenantId: actor.tenantId, subjectType: 'user', subject: actor.procliUserId, routeGroup, limit: 120, windowSeconds: 60 }),
        saasStore.consumeRateLimit({ tenantId: actor.tenantId, subjectType: 'tenant', subject: actor.tenantId, routeGroup, limit: 600, windowSeconds: 60 }),
      ]);
      if (!userAllowed || !tenantAllowed) {
        response.setHeader('retry-after', '60');
        return json(response, 429, { error: { code: 'RATE_LIMITED', message: 'Too many requests.', correlationId } }, correlationId);
      }
      // Legacy controller adapters read these fields. They are deleted before
      // verification and replaced only with values resolved from Clerk + DB.
      delete request.headers['x-procli-user'];
      delete request.headers['x-procli-tenant'];
      delete request.headers['x-procli-role'];
      request.headers['x-procli-user'] = actor.userId;
      request.headers['x-procli-tenant'] = actor.tenantId;

      if (await handleSaasRequest({
        request, response, actor, store: saasStore, keyPepper: config.keyPepper,
        dailyLimit: config.dailyLimit, monthlyLimit: config.monthlyLimit,
        repositories: repositoryConnections,
      })) return;

      // The capability response the UI reads.
      //
      // The same decisions this API will make, from one read, rather than a
      // parallel set of rules in the browser. That is what stops a button being
      // offered for something the API then refuses, and it is why the UI is
      // never told a plan or a price it could send back.
      if (path === '/v1/billing/capabilities' && request.method === 'GET') {
        return json(response, 200, await entitlements.capabilities(actor.tenantId), correlationId);
      }

      if (path.startsWith('/v1/dashboard/')) {
        return json(response, 410, { error: { code: 'INLINE_SCAN_REMOVED', message: 'Connect a repository and enqueue a workspace run.', correlationId } }, correlationId);
      }
      if (isManifestPath(path)) {
        return handleManifestRequest({ request, response, store: manifestStore, trustedRole: 'engineering' });
      }
      if (isRepositoriesPath(path)) return handleRepositoriesRequest({ request, response, deps: repositoryDeps });
      if (isSystemPath(path)) return handleSystemRequest({ request, response, store: collaborationStore, deps: systemDeps });
      if (isBuilderOnlyPath(path)) return handleBuilderOnlyRequest({ request, response, store: collaborationStore, deps: builderOnlyDeps });
      return json(response, 404, { error: { code: 'NOT_FOUND', message: 'Not found.', correlationId } }, correlationId);
    } catch (error) {
      if (error instanceof DashboardAuthError) {
        // Counted separately from 5xx: a rise in denials is an access-control
        // or integration story, and burying it in the error rate hides both.
        metrics.counter('procli_auth_denials_total', { kind: 'dashboard', reason: error.code });
        logger.warn('auth_denied', { correlationId, code: error.code, path });
        return json(response, error.status, { error: { code: error.code, message: error.message, correlationId } }, correlationId);
      }
      logger.error('request_failed', { correlationId, path, error });
      return json(response, 500, { error: { code: 'INTERNAL_ERROR', message: 'Internal server error.', correlationId } }, correlationId);
    }
  };

  /**
   * Measures every request, whatever it did.
   *
   * Wrapped around `handle` rather than threaded through its returns: the
   * handler has upwards of twenty exit points, and an instrumented subset would
   * produce a latency graph that silently omits the slow paths.
   *
   * The route group is the path's first two segments, never the whole path.
   * Project and evidence ids in a metric label are both unbounded cardinality
   * and a disclosure.
   */
  const observed = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const startedAt = process.hrtime.bigint();
    const path = request.url?.split('?')[0] ?? '';
    const routeGroup = path.split('/').slice(0, 3).join('/') || '/';
    const method = request.method ?? 'GET';

    try {
      await handle(request, response);
    } finally {
      const seconds = Number(process.hrtime.bigint() - startedAt) / 1e9;
      const labels = { route_group: routeGroup, method, status_class: statusClass(response.statusCode) };
      metrics.observe('procli_http_request_duration_seconds', seconds, labels);
      metrics.counter('procli_http_requests_total', labels);
    }
  };

  const server = createServer((request, response) => void observed(request, response));
  server.requestTimeout = config.requestTimeoutMs;
  server.headersTimeout = Math.min(config.requestTimeoutMs, 15_000);
  server.keepAliveTimeout = 5_000;

  let stopping = false;
  const shutdown = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info('shutdown', { signal });
    server.close(async () => {
      await Promise.allSettled([collaborationStore.close(), saasStore.close()]);
      process.exitCode = 0;
    });
    setTimeout(() => { process.exitCode = 1; }, 25_000).unref();
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
  server.listen(config.port, config.host, () => {
    logger.info('listening', { host: config.host, port: config.port });
  });
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'unknown error';
    console.error(JSON.stringify({ level: 'fatal', service: 'procli-api', event: 'startup_failed', message }));

    // Serve the reason rather than vanishing.
    //
    // Exiting here is correct in the sense that a half-configured API must not
    // serve requests, but it produces the least useful symptom available: the
    // platform's router finds no upstream and shows a bare Bad Gateway. The
    // explanation exists only in a runtime log an operator may not be able to
    // reach. Every response from this listener is 503, so the service is still
    // honestly unavailable — what changes is that the reason is readable from
    // the URL they already have. It disappears once configuration is complete,
    // because then the process starts normally and this is never constructed.
    /*
     * A database failure gets the connection it was made with, minus the
     * password.
     *
     * `password authentication failed for user "procli_app"` names the role and
     * nothing else, so two connections differing in host, database or TLS look
     * identical in the failure — and Postgres matches pg_hba.conf on database
     * and address as well as role, so those differences decide whether the same
     * credential is accepted. Without them the message sends the reader to
     * check the password, which may well be correct.
     */
    const problems = collectConfigProblems(process.env);
    const connection = process.env.DATABASE_URL?.trim();
    const detail =
      connection && /password|authentication|role .* does not exist|database .* does not exist/i.test(message)
        ? `${message} — DATABASE_URL connects as ${describeConnection(connection)}. ` +
          'Check the role name, database and sslmode against the ones the schema task provisioned, ' +
          'not only the password.'
        : message;

    startStartupDiagnosticServer({
      service: 'procli-api',
      port: Number(process.env.PORT ?? 3001),
      problems: problems.length > 0 ? problems : [detail],
      documentation: 'docs/deployment.md',
    });
  });
}
