import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { saasAccessControlBoundaryV2Detector } from "@procli/audit/patterns/saas-access-control-boundary-detector-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  name: string;
  content: string;
  path?: string;
  roles?: FileRole[];
};

const RULE_ID = "SEC-SAAS-ACCESS-BOUNDARY-001";

function makeFile(input: Fixture): ClassifiedFile {
  const path = input.path ?? "src/app/api/projects/route.ts";
  const fileName = path.split("/").at(-1) ?? "route.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content: input.content,
    extension: fileName.endsWith(".tsx") ? ".tsx" : ".ts",
    roles: input.roles ?? [FileRole.API_ROUTE],
  };
}

function detect(fixture: Fixture) {
  return saasAccessControlBoundaryV2Detector.detect(makeFile(fixture));
}

function authRoute(body: string): string {
  return `
    export async function GET(request: Request, { params }: { params: Record<string, string> }) {
      const { userId } = await auth();
      if (!userId) return Response.json({ error: "Sign in" }, { status: 401 });
      const url = new URL(request.url);
      ${body}
    }
  `;
}

function postRoute(body: string): string {
  return `
    export async function POST(request: Request) {
      const { userId } = await auth();
      if (!userId) return Response.json({ error: "Sign in" }, { status: 401 });
      const body = await request.json();
      ${body}
    }
  `;
}

function orgRoute(body: string): string {
  return postRoute(`
    const membership = await requireMembership(userId, body.orgId);
    ${body}
  `);
}

function projectRoute(body: string): string {
  return postRoute(`
    const authorizedProject = await requireProjectAccess(userId, body.projectId);
    ${body}
  `);
}

function scanRoute(body: string): string {
  return postRoute(`
    const authorizedScan = await requireScanAccess(userId, body.scanId);
    ${body}
  `);
}

function reportRoute(body: string): string {
  return postRoute(`
    const authorizedReport = await requireReportAccess(userId, body.reportId);
    ${body}
  `);
}

function service(content: string, path = "src/server/services/saas.ts"): Fixture {
  return { name: "", content, path, roles: [FileRole.SERVICE] };
}

function expectStructuredEvidence(finding: { evidence?: string }) {
  const evidence = String(finding.evidence ?? "");

  expect(evidence).toContain(`ruleId: ${RULE_ID}`);
  expect(evidence).toContain("surface:");
  expect(evidence).toContain("surfaceType:");
  expect(evidence).toContain("boundary:");
  expect(evidence).toContain("trustedContext:");
  expect(evidence).toContain("downstreamSink:");
  expect(evidence).toContain("missingControl:");
  expect(evidence).toContain("problem:");
  expect(evidence).toContain("evidence:");
  expect(evidence).toContain("recommendation:");
}

const positiveFixtures: Fixture[] = [
  { name: "001 authenticated route lists all projects without user/org scope", content: authRoute("const projects = await prisma.project.findMany(); return Response.json(projects);") },
  { name: "002 authenticated route lists all organizations without membership scope", content: authRoute("const orgs = await prisma.organization.findMany(); return Response.json(orgs);") },
  { name: "003 route checks org membership then lists repositories globally", content: orgRoute("const repos = await prisma.repository.findMany(); return Response.json(repos);") },
  { name: "004 route checks project access then fetches scan globally", content: projectRoute("const scan = await prisma.scan.findUnique({ where: { id: body.scanId } }); return Response.json(scan);") },
  { name: "005 route checks scan access then fetches finding globally", content: scanRoute("const finding = await prisma.finding.findUnique({ where: { id: body.findingId } }); return Response.json(finding);") },
  { name: "006 route checks report access then export service queries global findings", content: reportRoute("const findings = await prisma.finding.findMany(); return Response.json(await exportReport(findings));") },
  { name: "007 route checks org membership then creates scan job with body.repositoryId unverified", content: orgRoute("await queue.add('scan', { repositoryId: body.repositoryId }); return Response.json({ ok: true });") },
  { name: "008 route checks project access then job payload uses body.scanId unverified", content: projectRoute("await queue.add('scan-report', { scanId: body.scanId }); return Response.json({ ok: true });") },
  { name: "009 route checks user auth then GitHub installation ID from body is used for provider call", content: postRoute("const token = await createInstallationToken(body.installationId); return Response.json({ tokenCreated: Boolean(token) });") },
  { name: "010 route checks org membership then repository full name from body is used for GitHub call", content: orgRoute("await github.repos.get({ full_name: body.repositoryId }); return Response.json({ ok: true });") },
  { name: "011 route checks membership then billing invoiceId from query is fetched globally", content: orgRoute("const invoiceId = new URL(request.url).searchParams.get('invoiceId'); const invoice = await billing.getInvoice(invoiceId); return Response.json(invoice);") },
  { name: "012 route checks membership then subscriptionId from body is used without customer/org mapping", content: orgRoute("await stripe.subscriptions.update(body.subscriptionId, { metadata: { plan: 'team' } }); return Response.json({ ok: true });") },
  { name: "013 route checks auth then storage key from request is signed without org/project check", content: postRoute("const url = await getSignedUrl(body.artifactId); return Response.json({ url });") },
  { name: "014 route checks project access then artifactId from body is downloaded globally", content: projectRoute("const file = await downloadArtifact(body.artifactId); return Response.json({ file });") },
  { name: "015 route checks org access then API key ID from body is loaded globally", content: orgRoute("const key = await prisma.apiKey.findUnique({ where: { id: body.apiKeyId } }); return Response.json(key);") },
  { name: "016 route checks auth then integrationId from request is used globally", content: postRoute("const integration = await prisma.integration.findUnique({ where: { id: body.integrationId } }); return Response.json(integration);") },
  { name: "017 route checks auth then workflowId is updated without project/org boundary", content: postRoute("await prisma.workflow.update({ where: { id: body.workflowId }, data: { enabled: true } }); return Response.json({ ok: true });") },
  { ...service("export async function listProjects(userId: string, orgId: string) { return prisma.project.findMany(); }"), name: "018 route checks user membership but service helper ignores user/org scope" },
  { ...service("export async function getProjectsForUser(userId: string) { return prisma.project.findMany(); }"), name: "019 function named getProjectsForUser but query uses findMany without user/org predicate" },
  { ...service("export async function loadReports(userId: string) { return prisma.report.findMany(); }"), name: "020 helper receives userId but does not use it in query" },
  { ...service("export async function processScanJob(job) { const repo = await prisma.repository.findUnique({ where: { id: job.repositoryId } }); return runProcliEngineScan(repo); }", "src/workers/scan-worker.ts"), name: "021 background job fetches repository by ID globally from job payload" },
  { ...service("export async function processExportJob(job) { const scan = await prisma.scan.findUnique({ where: { id: job.scanId } }); const report = await prisma.report.findUnique({ where: { id: job.reportId } }); return exportReport({ scan, report }); }", "src/workers/export-worker.ts"), name: "022 background job fetches scan/report globally from job payload" },
  { ...service("export async function processScanJob(job) { const token = await createInstallationToken(job.installationId); return runProcliEngineScan({ repositoryId: job.repositoryId, token }); }", "src/workers/scan-worker.ts"), name: "023 scan worker processes repositoryId without revalidating org/project boundary" },
  { ...service("export async function processReportJob(job) { const findings = await prisma.finding.findMany(); return exportReport(findings); }", "src/workers/report-worker.ts"), name: "024 export worker generates report from global findings query" },
  { ...service("export async function processInstallationJob(job) { const token = await createInstallationToken(job.installationId); return github.apps.listRepos(token); }", "src/workers/github-worker.ts"), name: "025 queue job uses installationId without authorized installation lookup" },
  { name: "026 cache key uses project id only for tenant-specific dashboard result", content: projectRoute("const data = await cache.get(`project:${body.projectId}`); return Response.json(data);") },
  { name: "027 cache key uses repo id only for user-specific provider data", content: orgRoute("const data = await redis.get(`repo:${body.repositoryId}`); return Response.json(data);") },
  { name: "028 cache stores user dashboard data without user/org key", content: authRoute("await cache.set('dashboard', await prisma.dashboard.findMany()); return Response.json({ ok: true });") },
  { name: "029 internal API forwards x-org-id from client request without service signature", content: authRoute("await fetch('/internal/run', { headers: { 'x-org-id': request.headers.get('x-org-id') ?? '' } }); return Response.json({ ok: true });") },
  { ...service("export async function proxy(req) { const orgId = req.headers['x-org-id']; return fetch('/internal/projects', { headers: { 'x-org-id': orgId } }); }"), name: "030 internal service trusts forwarded userId/orgId header" },
  { name: "031 webhook verifies signature but updates subscription by customerId without org mapping", path: "src/app/api/webhooks/stripe/route.ts", content: "export async function POST(request: Request) { const event = stripe.webhooks.constructEvent(await request.text(), request.headers.get('stripe-signature'), secret); const customerId = event.data.object.customerId; await prisma.subscription.update({ where: { customerId }, data: { active: true } }); return Response.json({ ok: true }); }" },
  { name: "032 webhook updates installation/repository records by external ID without tenant mapping", path: "src/app/api/webhooks/github/route.ts", content: "export async function POST(request: Request) { const event = verifyWebhook(await request.text(), request.headers.get('x-hub-signature')); await prisma.repository.update({ where: { installationId: event.installationId }, data: { synced: true } }); return Response.json({ ok: true }); }" },
  { name: "033 provider callback mutates project by external ID without server-owned mapping", content: postRoute("await providerCall(body.projectId); await prisma.project.update({ where: { id: body.projectId }, data: { synced: true } }); return Response.json({ ok: true });") },
  { name: "034 admin/support route accesses tenant data with requireAuth only", path: "src/app/api/support/customer/route.ts", content: postRoute("const account = await prisma.organization.findUnique({ where: { id: body.orgId } }); return Response.json(account);") },
  { name: "035 impersonation route sets targetUserId without admin/support permission and audit boundary", path: "src/app/api/support/impersonate/route.ts", content: postRoute("await setImpersonationCookie(body.userId); return Response.json({ ok: true });") },
  { name: "036 support route has admin check but no tenant scope/audit for customer data access", path: "src/app/api/admin/support/customer/route.ts", content: "export async function POST(request: Request) { await requireAdmin(); const body = await request.json(); const customer = await prisma.customer.findUnique({ where: { id: body.customerId } }); return Response.json(customer); }" },
  { name: "037 public share route uses reportId but no share token/object public proof", path: "src/app/share/[reportId]/route.ts", content: "export async function GET(_request: Request, { params }) { const report = await prisma.report.findUnique({ where: { id: params.reportId } }); return Response.json(report); }" },
  { name: "038 route checks org membership but child project relationship to org is not proven", content: orgRoute("const project = await prisma.project.findUnique({ where: { id: body.projectId } }); return Response.json(project);") },
  { name: "039 route checks project access but repository relationship to project is not proven", content: projectRoute("const repo = await prisma.repository.findUnique({ where: { id: body.repositoryId } }); return Response.json(repo);") },
  { name: "040 route checks repository access but scan relationship to repository is not proven", content: postRoute("await requireRepositoryAccess(userId, body.repositoryId); const scan = await prisma.scan.findUnique({ where: { id: body.scanId } }); return Response.json(scan);") },
  { name: "041 route checks scan access but artifact relationship to scan is not proven", content: scanRoute("const artifact = await prisma.artifact.findUnique({ where: { id: body.artifactId } }); return Response.json(artifact);") },
  { ...service("export const resolvers = { Query: { projects: (_r, args, ctx) => { if (!ctx.user) throw new Error('auth'); return prisma.project.findMany(); } } };"), name: "042 GraphQL context has user but resolver queries all tenant records" },
  { ...service("export const resolvers = { Query: { repos: async (_r, args, ctx) => { await requireOrgAccess(ctx.user.id, args.orgId); return prisma.repository.findMany(); } } };"), name: "043 GraphQL resolver checks org but child resource query unscoped" },
  { ...service("export const router = t.router({ projects: protectedProcedure.query(({ ctx }) => prisma.project.findMany()) });"), name: "044 tRPC protectedProcedure lists all projects without membership scope" },
  { ...service("export const router = t.router({ scan: orgProcedure.mutation(({ input, ctx }) => queue.add('scan', { repositoryId: input.repositoryId })) });"), name: "045 tRPC orgProcedure then worker job uses unverified repositoryId" },
  { name: "046 API key route verifies API key exists but does not enforce API key tenant/project scope", content: "export async function POST(request: Request) { const keyAuth = await verifyApiKey(request.headers.get('authorization')); const body = await request.json(); const project = await prisma.project.findUnique({ where: { id: body.projectId } }); return Response.json(project); }" },
  { name: "047 API key used to trigger scan for arbitrary projectId", content: "export async function POST(request: Request) { const keyAuth = await verifyApiKey(request.headers.get('authorization')); const body = await request.json(); await queue.add('scan', { projectId: body.projectId }); return Response.json({ ok: true }); }" },
  { name: "048 billing checkout session uses price/customer/org IDs without org mapping", content: orgRoute("await stripe.checkout.sessions.create({ customer: body.customerId, subscription: body.subscriptionId }); return Response.json({ ok: true });") },
  { name: "049 dashboard aggregation query omits organization filter", content: orgRoute("const rows = await prisma.dashboard.findMany(); return Response.json(rows);") },
  { name: "050 analytics query aggregates across all tenants", content: authRoute("const rows = await prisma.analytics.findMany(); return Response.json(rows);") },
  { name: "051 notification route sends message for organizationId without membership-boundary check", content: postRoute("await sendNotification({ organizationId: body.organizationId, message: 'updated' }); return Response.json({ ok: true });") },
  { name: "052 invitation accept flow joins org by inviteId without token/org validation", content: postRoute("const invite = await prisma.invitation.findUnique({ where: { id: body.invitationId } }); await prisma.membership.create({ data: { organizationId: invite.organizationId, userId } }); return Response.json({ ok: true });") },
  { name: "053 membership list route checks auth only and returns all members", content: authRoute("const members = await prisma.membership.findMany(); return Response.json(members);") },
  { name: "054 repository settings route checks user auth but not repository/org access", content: postRoute("const repo = await prisma.repository.findUnique({ where: { id: body.repositoryId } }); return Response.json(repo);") },
  { name: "055 integration action route checks auth but uses integrationId globally", content: postRoute("const integration = await prisma.integration.findUnique({ where: { id: body.integrationId } }); return Response.json(integration);") },
  { name: "056 workflow run route checks project access but workflowId not tied to project", content: projectRoute("await prisma.workflow.update({ where: { id: body.workflowId }, data: { lastRunAt: new Date() } }); return Response.json({ ok: true });") },
  { name: "057 generated report is written/read from global path without tenant key", content: reportRoute("await writeFile(`reports/${body.reportId}.pdf`, 'data'); return Response.json({ ok: true });") },
  { name: "058 tenant config selected by slug without proving slug belongs to authorized org", content: orgRoute("const config = await prisma.tenant.findUnique({ where: { id: body.tenantId } }); return Response.json(config);") },
  { ...service("export async function getScopedFindings(membership: Membership) { return getAllFindings(); }"), name: "059 service receives membership but then calls unscoped getAllFindings" },
  { name: "060 route resolves authorizedOrg but downstream uses request.orgId instead", content: orgRoute("const projects = await prisma.project.findMany({ where: { organizationId: body.orgId } }); return Response.json(projects);") },
  { name: "061 route resolves authorizedProject but downstream uses body.projectId instead", content: projectRoute("const scans = await prisma.scan.findMany({ where: { projectId: body.projectId } }); return Response.json(scans);") },
  { name: "062 route loads authorized repositories but provider call uses raw request repositoryId", content: orgRoute("const authorizedRepositories = await getAuthorizedRepositories(membership.organizationId); await providerCall(body.repositoryId); return Response.json({ ok: true });") },
  { name: "063 server action has auth but passes unverified IDs to action service", path: "src/app/actions.ts", roles: [FileRole.SERVER_ACTION], content: "\"use server\"; export async function runScan(input) { const { userId } = await auth(); await createScanJob({ projectId: input.projectId }); return { ok: true }; }" },
  { name: "064 internal cron endpoint triggered by user request uses global processing with request IDs", content: postRoute("await queue.add('cron', { projectId: body.projectId }); return Response.json({ ok: true });") },
  { name: "065 cross-tenant list query uses OR condition that includes unscoped data", content: orgRoute("const projects = await prisma.project.findMany({ where: { OR: [{ organizationId: membership.organizationId }, {}] } }); return Response.json(projects);") },
  { name: "066 query includes organizationId but value comes directly from client instead of membership", content: orgRoute("const projects = await prisma.project.findMany({ where: { organizationId: body.organizationId } }); return Response.json(projects);") },
  { name: "067 route checks membership after downstream provider call/job creation", content: postRoute("await createInstallationToken(body.installationId); const membership = await requireMembership(userId, body.orgId); return Response.json({ ok: Boolean(membership) });") },
  { name: "068 route checks boundary after export/report generation", content: postRoute("const findings = await prisma.finding.findMany(); const report = await exportReport(findings); await requireReportAccess(userId, body.reportId); return Response.json(report);") },
  { name: "069 route builds scoped query but then also merges unscoped results", content: orgRoute("const scoped = await prisma.project.findMany({ where: { organizationId: membership.organizationId } }); const allProjects = await prisma.project.findMany(); return Response.json([...scoped, ...allProjects]);") },
  { name: "070 route authorizes one organization then returns data for all organizations in account", content: orgRoute("const orgs = await prisma.organization.findMany(); return Response.json(orgs);") },
  { name: "071 GitHub installation authorization helper imported but not used", content: "import { resolveAuthorizedInstallation } from '@/authz'; " + postRoute("const token = await createInstallationToken(body.installationId); return Response.json({ ok: Boolean(token) });") },
  { name: "072 repository access helper result ignored", content: postRoute("const allowed = await requireRepositoryAccess(userId, body.repositoryId); const token = await createInstallationToken(body.installationId); return Response.json({ ok: Boolean(allowed && token) });") },
  { name: "073 boundary context computed but not passed to service", content: projectRoute("const accessContext = authorizedProject; await createScanJob({ projectId: body.projectId }); return Response.json({ ok: true });") },
  { ...service("export async function runScanService(accessContext: AccessContext, body) { return prisma.scan.findUnique({ where: { id: body.scanId } }); }"), name: "074 boundary context passed to service but service ignores it" },
  { name: "075 policy check exists but checks action only, not resource relationship", content: postRoute("if (!policy.can(userId, 'runScan')) return Response.json({ error: 'Forbidden' }, { status: 403 }); await queue.add('scan', { projectId: body.projectId }); return Response.json({ ok: true });") },
];

const negativeFixtures: Fixture[] = [
  { name: "076 private route lists projects scoped by membership-derived org IDs", content: orgRoute("const projects = await prisma.project.findMany({ where: { organizationId: membership.organizationId } }); return Response.json(projects);") },
  { name: "077 route lists repositories through authorizedRepositories lookup", content: orgRoute("const repos = await getAuthorizedRepositories(membership.organizationId); return Response.json(repos);") },
  { name: "078 route creates scan job only after repository belongs to authorized project/org", content: projectRoute("const repository = await getRepositoryForProject(authorizedProject.id, body.repositoryId); await queue.add('scan', { repositoryId: repository.id, projectId: authorizedProject.id }); return Response.json({ ok: true });") },
  { name: "079 scan job payload includes signed scoped job token", content: projectRoute("const scopedJobPayload = signScopedJobPayload({ projectId: authorizedProject.id, repositoryId: body.repositoryId }); await queue.add('scan', scopedJobPayload); return Response.json({ ok: true });") },
  { ...service("export async function processScanJob(job) { const scope = verifyScopedJobToken(job.token); const repo = await revalidateRepositoryAccess(scope.repositoryId, scope.projectId); return runProcliEngineScan(repo); }", "src/workers/scan-worker.ts"), name: "080 worker revalidates repository belongs to org/project before processing" },
  { ...service("export async function processExportJob(job) { const scope = verifyScopedJobToken(job.token); const report = await getReportForOrg(scope.reportId, scope.organizationId); const findings = await prisma.finding.findMany({ where: { reportId: report.id, organizationId: scope.organizationId } }); return exportReport(findings); }", "src/workers/export-worker.ts"), name: "081 worker revalidates scan/report/finding chain before export" },
  { ...service("export async function exportForOrg(authorizedOrgId: string) { return prisma.finding.findMany({ where: { organizationId: authorizedOrgId } }); }"), name: "082 export service receives authorizedOrgId and query uses it" },
  { name: "083 report generation uses scoped query plan", content: reportRoute("const plan = scopedQueryPlan(authorizedReport.organizationId); return Response.json(await runReport(plan));") },
  { name: "084 dashboard aggregation filters by authorized organization IDs", content: authRoute("const authorizedOrgIds = await listAuthorizedOrgIds(userId); const rows = await prisma.dashboard.findMany({ where: { organizationId: { in: authorizedOrgIds } } }); return Response.json(rows);") },
  { name: "085 cache key includes tenant/org/user/project scope", content: orgRoute("const data = await cache.get(`org:${membership.organizationId}:project:${body.projectId}`); return Response.json(data);") },
  { name: "086 storage key derived from session.user.id/org/project", content: postRoute("const storageKey = `users/${userId}/projects/${body.projectId}/artifact`; const url = await getSignedUrl(storageKey); return Response.json({ url });") },
  { name: "087 signed URL issued after DB ownership/membership check", content: scanRoute("const artifact = await getArtifactForScan(body.artifactId, authorizedScan.id); const url = await getSignedUrl(artifact.storageKey); return Response.json({ url });") },
  { name: "088 webhook verifies signature and maps customerId to org before mutation", path: "src/app/api/webhooks/stripe/route.ts", content: "export async function POST(request: Request) { const event = stripe.webhooks.constructEvent(await request.text(), request.headers.get('stripe-signature'), secret); const org = await mapCustomerToOrg(event.data.object.customerId); await prisma.subscription.update({ where: { organizationId: org.id }, data: { active: true } }); return Response.json({ ok: true }); }" },
  { name: "089 GitHub webhook maps installationId to known org before update", path: "src/app/api/webhooks/github/route.ts", content: "export async function POST(request: Request) { const event = verifyWebhook(await request.text(), request.headers.get('x-hub-signature')); const org = await mapInstallationToOrg(event.installationId); await prisma.repository.update({ where: { organizationId: org.id }, data: { synced: true } }); return Response.json({ ok: true }); }" },
  { name: "090 billing subscription resolved through org/customer mapping", content: orgRoute("const subscription = await resolveSubscriptionForOrg(body.subscriptionId, membership.organizationId); return Response.json(subscription);") },
  { name: "091 API key scope verified before project action", content: "export async function POST(request: Request) { const apiKey = await verifyApiKey(request.headers.get('authorization')); assertApiKeyScope(apiKey, 'project:scan'); const project = await prisma.project.findUnique({ where: { id: apiKey.projectId, organizationId: apiKey.organizationId } }); return Response.json(project); }" },
  { name: "092 internal service request has signed boundary context and downstream validates it", content: orgRoute("const signedBoundaryContext = signServiceRequest({ organizationId: membership.organizationId }); await fetch('/internal/run', { headers: signedBoundaryContext }); return Response.json({ ok: true });") },
  { ...service("export async function listProjectsForMembership(membership: Membership) { return prisma.project.findMany({ where: { organizationId: membership.organizationId } }); }"), name: "093 service helper resolved and enforces membership scope" },
  { ...service("export const router = t.router({ scans: projectProcedure.query(({ ctx }) => prisma.scan.findMany({ where: { projectId: ctx.projectId } })) });"), name: "094 projectProcedure/tRPC middleware proves project access and resolver uses projectId from context" },
  { ...service("export const resolvers = { Query: { projects: (_r, args, ctx) => prisma.project.findMany({ where: { organizationId: { in: ctx.authorizedOrgIds } } }) } };"), name: "095 GraphQL context includes authorizedOrgIds and resolver filters by them" },
  { name: "096 admin/support route requires support permission, scoped tenant selection, and audit event", path: "src/app/api/support/customer/route.ts", content: "export async function POST(request: Request) { await requireSupportPermission('customer:read'); const body = await request.json(); const tenantId = body.tenantId; await recordSupportAudit({ tenantId }); const customer = await prisma.customer.findUnique({ where: { tenantId } }); return Response.json(customer); }" },
  { name: "097 impersonation route requires admin/support permission and audit event", path: "src/app/api/support/impersonate/route.ts", content: "export async function POST(request: Request) { await requirePermission('support:impersonate'); const body = await request.json(); await auditImpersonation({ targetUserId: body.userId, tenantId: body.tenantId }); return Response.json({ ok: true }); }" },
  { name: "098 public route returns public data only", path: "src/app/api/public/catalog/route.ts", content: "export async function GET() { const catalog = await prisma.publicCatalog.findMany(); return Response.json(catalog); }" },
  { name: "099 share route verifies share token before report", path: "src/app/share/[reportId]/route.ts", content: "export async function GET(request: Request, { params }) { const token = new URL(request.url).searchParams.get('token'); await verifyShareToken(token, params.reportId); const report = await prisma.report.findUnique({ where: { id: params.reportId } }); return Response.json(report); }" },
  { ...service("export async function processScanJob(job) { const scoped = verifyScopedJobToken(job.token); return runProcliEngineScan(scoped); }", "src/workers/scan-worker.ts"), name: "100 background job is system-only and uses server-generated scoped payload" },
  { name: "101 repository access uses server-side authorized installation lookup", content: orgRoute("const installation = await resolveAuthorizedInstallation(membership.organizationId, body.installationId); const token = await createInstallationToken(installation.id); return Response.json({ ok: Boolean(token) });") },
  { name: "102 integration access verifies integration belongs to org", content: orgRoute("const integration = await getIntegrationForOrg(body.integrationId, membership.organizationId); return Response.json(integration);") },
  { name: "103 workflow run verifies workflow belongs to project/org", content: projectRoute("const workflow = await getWorkflowForProject(body.workflowId, authorizedProject.id); return Response.json(await runWorkflow(workflow));") },
  { name: "104 invitation accept verifies token and invite/org relationship", content: "export async function POST(request: Request) { const body = await request.json(); const invite = await verifyInviteToken(body.inviteToken); await prisma.membership.create({ data: { organizationId: invite.organizationId, userId: invite.userId } }); return Response.json({ ok: true }); }" },
  { name: "105 organization membership list scoped by org membership", content: orgRoute("const members = await prisma.membership.findMany({ where: { organizationId: membership.organizationId } }); return Response.json(members);") },
  { name: "106 API route verifies API key tenant scope before query", content: "export async function GET(request: Request) { const apiKey = await verifyApiKey(request.headers.get('authorization')); assertApiKeyScope(apiKey, 'tenant:read'); const projects = await prisma.project.findMany({ where: { tenantId: apiKey.tenantId } }); return Response.json(projects); }" },
  { name: "107 query uses composite tenant/user/org predicate", content: authRoute("const projects = await prisma.project.findMany({ where: { userId, organizationId: context.organizationId, tenantId: context.tenantId } }); return Response.json(projects);") },
  { name: "108 parent-child chain proves finding -> scan -> project -> org membership", content: orgRoute("const scan = await getScanForProject(body.scanId, membership.organizationId); const finding = await getFindingForScan(body.findingId, scan.id); return Response.json(finding);") },
  { name: "109 storage artifact proves artifact -> scan -> project -> org membership", content: scanRoute("const artifact = await getArtifactForScan(body.artifactId, authorizedScan.id); const url = await getSignedUrl(artifact.storageKey); return Response.json({ url });") },
  { ...service("export async function listFindings(accessContext: AccessContext) { return prisma.finding.findMany({ where: { organizationId: accessContext.organizationId, projectId: accessContext.projectId } }); }"), name: "110 service receives authorized context and uses it in all downstream queries" },
  { ...service("export async function getProjectsForUser(userId: string, orgId: string) { return prisma.project.findMany({ where: { userId, organizationId: orgId } }); }"), name: "111 helper named getProjectsForUser actually filters by user/org" },
  { name: "112 safe docs/tests/fixtures/generated examples", path: "tests/fixtures/saas-boundary-example.test.ts", content: authRoute("const projects = await prisma.project.findMany(); return Response.json(projects);") },
  { name: "113 simple IDOR fixture already covered by P06/P07 with no workflow boundary", content: "export async function GET(_request: Request, { params }) { const project = await prisma.project.findUnique({ where: { id: params.id } }); return Response.json(project); }" },
  { name: "114 private route missing auth fixture already covered by P04 with no SaaS downstream boundary", content: "export async function GET() { const projects = await prisma.project.findMany(); return Response.json(projects); }" },
  { name: "115 client-trusted body.orgId fixture already covered by P10 with no multi-hop boundary", content: "export async function POST(request: Request) { const body = await request.json(); await updateUserOrgScope(body.orgId); return Response.json({ ok: true }); }" },
  { name: "116 rate limit/provider-cost fixture covered by P12 with no access-boundary issue", content: authRoute("await sendEmail({ to: userId, template: 'welcome' }); return Response.json({ ok: true });") },
  { name: "117 constant public catalog query", content: "export async function GET() { const rows = await prisma.publicCatalog.findMany(); return Response.json(rows); }" },
  { name: "118 admin global analytics route with explicit admin guard and documented cross-tenant purpose", path: "src/app/api/admin/analytics/route.ts", content: "export async function GET() { await requireAdmin(); await recordSupportAudit({ tenantId: 'global' }); const rows = await prisma.analytics.findMany({ where: { tenantId: 'global' } }); return Response.json(rows); }" },
  { name: "119 migration/seed/static test data", path: "src/migrations/seed-saas.ts", content: authRoute("const rows = await prisma.organization.findMany(); return Response.json(rows);") },
  { name: "120 route logs IDs but performs no data/action sink", content: postRoute("console.log({ projectId: body.projectId, orgId: body.orgId }); return Response.json({ ok: true });") },
];

const manualReviewFixtures: Fixture[] = [
  { name: "121 access helper imported but unresolved", content: postRoute("const allowed = canAccessProject(body.projectId); return Response.json(await buildReport(allowed));") },
  { name: "122 service-layer boundary enforcement unavailable", content: postRoute("const result = serviceBoundary({ scan: body.scanId }); return Response.json(result);") },
  { name: "123 job payload signed helper unresolved", content: postRoute("const payload = signJobPayloadMaybe(body.projectId); return Response.json(runDeferredWorkflow(payload));") },
  { name: "124 external policy engine may enforce scope but config unavailable", content: postRoute("const ok = policy.can(userId, 'readReport'); return Response.json(await buildReport(ok));") },
  { name: "125 provider ID mapping helper unresolved", content: postRoute("const mapping = providerMapping(body.customerId); return Response.json(applyProviderMutation(mapping));") },
  { name: "126 cache scoping unclear", content: postRoute("const key = scopedCacheKey(body.projectId); return Response.json(await cacheFetch(key));") },
  { name: "127 route appears internal-only but reachability unclear", content: postRoute("if (internalOnly(request)) return Response.json(await runScan(body.projectId)); return Response.json({ ok: false });") },
  { name: "128 admin/support audit helper unresolved", path: "src/app/api/support/report/route.ts", content: postRoute("adminAudit(body.userId); return Response.json(await supportReport(body.userId));") },
  { ...service("export const resolvers = { Query: { projects: orgProcedureWrapper(() => prisma.project.findMany()) } };"), name: "129 GraphQL/tRPC context wrapper unresolved" },
  { ...service("export async function process(job) { const context = withTenantBoundary(job); return processWorkflow(context); }", "src/workers/workflow-worker.ts"), name: "130 background job source trust unclear" },
  { name: "131 tenant slug public/private status unclear", content: authRoute("const boundary = canAccessTenantSlug(params.slug); return Response.json(await renderTenantReport(boundary));") },
  { name: "132 integration provider ownership mapping unclear", content: postRoute("const mapping = providerMapping(body.integrationId); return Response.json(await integrationAction(mapping));") },
  { name: "133 API key scope helper unresolved", content: "export async function POST(request: Request) { const apiKey = await verifyApiKey(request.headers.get('authorization')); const scope = accessHelper(apiKey); return Response.json(await scanProject(scope)); }" },
  { name: "134 internal service auth signature unresolved", content: postRoute("const boundary = verifyBoundary(request); return Response.json(await fetchInternalReport(boundary));") },
  { name: "135 workflow/project relationship helper unresolved", content: postRoute("const relation = canAccessWorkflow(body.workflowId); return Response.json(await runWorkflow(relation));") },
];

describe("P21-V2 SaaS access-control boundary detector", () => {
  it.each(positiveFixtures)("$name", (fixture) => {
    const findings = detect(fixture);
    const finding = findings.find((candidate) => candidate.status === "found");

    expect(finding, fixture.name).toBeDefined();
    expect(finding?.patternId).toBe("P21-V2");
    expect(finding?.confidence, fixture.name).not.toBe("low");
    expectStructuredEvidence(finding ?? {});
  });

  it.each(negativeFixtures)("$name", (fixture) => {
    expect(detect(fixture), fixture.name).toEqual([]);
  });

  it.each(manualReviewFixtures)("$name", (fixture) => {
    const findings = detect(fixture);

    expect(findings, fixture.name).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          patternId: "P21-V2",
          status: "low_confidence",
          confidence: "low",
          severity: "info",
        }),
      ]),
    );
    expectStructuredEvidence(findings[0] ?? {});
  });

  describe("landing false-positive regressions", () => {
    it("does not treat the word support inside identifiers/prose as an admin surface", () => {
      const content = `
        export async function GET() {
          const { userId } = await auth();
          if (!userId) return Response.json({ error: "contact support" }, { status: 401 });
          const items = files.map((f) => ({ supported: isSupportedScanFile(f.path) }));
          return Response.json({ items });
        }
      `;
      expect(detect({ name: "supported-substring", path: "src/app/api/dashboard/contents/route.ts", content })).toEqual([]);
    });

    it("still flags a genuine impersonation surface without support permission", () => {
      const content = `
        export async function POST(req: Request) {
          const targetUserId = (await req.json()).targetUserId;
          const rows = await db.organization.findMany({ where: { ownerId: targetUserId } });
          return Response.json({ rows });
        }
      `;
      expect(detect({ name: "impersonation", path: "src/app/api/admin/impersonate/route.ts", content }).length).toBeGreaterThan(0);
    });

    it("does not flag a fail-closed HMAC-verified webhook acting on the signed installation id", () => {
      const content = `
        import { createHmac, timingSafeEqual } from "node:crypto";
        function verify(body: string, sig: string | null) {
          const secret = process.env.GITHUB_WEBHOOK_SECRET;
          if (!secret) return false;
          if (!sig) return false;
          const expected = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
          return timingSafeEqual(Buffer.from(expected), Buffer.from(sig));
        }
        export async function POST(req: Request) {
          const body = await req.text();
          if (!verify(body, req.headers.get("x-hub-signature-256"))) return Response.json({ error: "bad" }, { status: 401 });
          const installationId = String(JSON.parse(body).installation?.id || "");
          await sql\`delete from repos where installation_id = \${installationId}\`;
          return Response.json({ ok: true });
        }
      `;
      expect(detect({ name: "hmac-webhook", path: "src/app/api/github/webhook/route.ts", content })).toEqual([]);
    });

    it("still flags a verified webhook that mutates by an unmapped external id", () => {
      const content = `
        export async function POST(req: Request) {
          const event = stripe.webhooks.constructEvent(await req.text(), req.headers.get("stripe-signature"), secret);
          const customerId = event.data.object.customer;
          await prisma.subscription.update({ where: { customerId }, data: { status: "active" } });
          return Response.json({ ok: true });
        }
      `;
      expect(detect({ name: "unmapped-webhook", path: "src/app/api/webhook/stripe/route.ts", content }).length).toBeGreaterThan(0);
    });

    it("does not flag an internal field name that appears only in a type declaration", () => {
      const content = `
        type Row = { owner: string; installation_id: string; default_branch: string };
        export async function POST() {
          const { userId } = await auth();
          const rows = await sql<Row[]>\`select owner, installation_id from repos where user_id = \${userId}\`;
          return Response.json({ ok: true, repo: rows[0].owner });
        }
      `;
      expect(detect({ name: "type-decl-field", path: "src/app/api/dashboard/hooks/enable/route.ts", content })).toEqual([]);
    });

    it("still flags a real internal field returned in the response body", () => {
      const content = `
        export async function GET() {
          const { userId } = await auth();
          const repo = await db.repo.findFirst({ where: { userId } });
          return Response.json({ installation_id: repo.installation_id, access_token: repo.access_token });
        }
      `;
      expect(detect({ name: "real-internal-field", path: "src/app/api/dashboard/repo/route.ts", content }).length).toBeGreaterThan(0);
    });

    it("does not flag a sensitive action when the resource is resolved by a user-scoped helper defined later", () => {
      const content = `
        async function runScan(input) {
          const token = await createInstallationToken(input.repository.installation_id);
          await runProcliEngineScan(input.repository.full_name, token);
        }
        export async function POST(req: Request) {
          const { userId } = await auth();
          const { projectId } = await req.json();
          const repository = await getConnectedRepositoryById({ userId, projectId });
          if (!repository) return Response.json({ error: "not found" }, { status: 404 });
          await runScan({ userId, repository });
          return Response.json({ ok: true });
        }
      `;
      expect(detect({ name: "scoped-resolve-later", path: "src/app/api/dashboard/scans/[scanType]/route.ts", content })).toEqual([]);
    });

    it("still flags a sensitive action on a client id with no user-scoped resolve", () => {
      const content = `
        export async function POST(req: Request) {
          const { userId } = await auth();
          const { projectId } = await req.json();
          const repo = await db.repo.findUnique({ where: { id: projectId } });
          const token = await createInstallationToken(repo.installation_id);
          await runProcliEngineScan({ repoUrl: repo.full_name, githubToken: token });
          return Response.json({ ok: true });
        }
      `;
      expect(detect({ name: "unscoped-scan", path: "src/app/api/scan/route.ts", content }).length).toBeGreaterThan(0);
    });

    it("does not flag an OAuth install callback that proves installation ownership via signed state", () => {
      const content = `
        async function syncInstallation(input: { userId: string; installationId: string }) {
          const repos = await listInstallationRepositories(input.installationId);
          await replaceConnectedRepositoriesForInstallation({ userId: input.userId, installationId: input.installationId, repositories: repos });
        }
        export async function GET(req: Request) {
          const { userId } = await auth();
          const state = new URL(req.url).searchParams.get("state");
          if (!consumeGitHubAuthorizeState({ state, userId })) return Response.json({ error: "bad state" }, { status: 403 });
          const canAccess = await userCanAccessGitHubInstallation({ userAccessToken, installationId: parsedState.installationId });
          if (!canAccess) return Response.json({ error: "no access" }, { status: 403 });
          await syncInstallation({ userId, installationId: parsedState.installationId });
          return Response.json({ ok: true });
        }
      `;
      expect(detect({ name: "oauth-callback", path: "src/app/api/github/installations/authorize/callback/route.ts", content })).toEqual([]);
    });
  });

  it("keeps P21 registered without missing detector coverage", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P21-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P21-V2");
  });
});
