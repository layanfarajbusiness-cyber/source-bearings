# Rule Accuracy Pack 014: SaaS Access Control Boundary Detector

Detector: P21-V2
Rule ID: SEC-SAAS-ACCESS-BOUNDARY-001

## Scope

P21-V2 detects broken SaaS access-boundary continuity. It reports when a workflow handles tenant, organization, user, project, repository, installation, scan, finding, report, artifact, workflow, integration, API-key, billing, cache, storage, webhook, job, internal-service, support, or impersonation scoped data/actions, but the trusted boundary is not proven before downstream work.

This is not a generic "every route needs authorization" rule. It focuses on cases where authentication or a partial guard exists, but the trusted boundary is lost, widened, ignored, delayed, or replaced by request-controlled IDs before a query, mutation, provider call, job, cache read/write, storage action, export, report, webhook side effect, or internal API call.

## Findings

Findings require both:

- A SaaS workflow or request handles tenant/user/org/project/repository/integration/job-scoped data or actions.
- The trusted access boundary is not consistently enforced and propagated before a downstream sink.

Required evidence includes:

- `ruleId`
- `surface`
- `surfaceType`
- `boundary`
- `trustedContext`
- `downstreamSink`
- `missingControl`
- `problem`
- `evidence`
- `severity`
- `confidence`
- `recommendation`

## Valid Protections

- User, membership, tenant, organization, workspace, project, repository, scan, finding, report, artifact, workflow, integration, API-key, or billing scope is enforced in the downstream query/action.
- Parent-child chains are proven before child resource access.
- Provider IDs are mapped to server-owned tenant/org/project/customer records.
- Jobs use signed scoped payloads or workers revalidate access before work.
- Cache keys include tenant/org/user/project scope for tenant-specific data.
- Storage keys are derived from trusted context or checked before signed URL/read/delete.
- Webhooks verify provider signatures and map external IDs before mutation.
- Support/admin/impersonation requires explicit permission, scoped tenant/customer selection, and audit logging.

## Invalid Protections

- `requireAuth()` only.
- `requireAdmin()` only for tenant/customer support access without scope and audit.
- Membership checks that do not constrain downstream child resources.
- Raw body/query/header/user/org/tenant/project/repository/installation/provider IDs.
- UUID/CUID/ULID validation, Zod validation, CSRF/CORS/rate limits, comments, TODOs, route group names, or helper names without actual boundary propagation.
- Boundary checks after provider calls, job creation, export/report generation, cache/storage access, or mutations.

## Duplicate Boundary

- P04 owns missing authentication when no server-side auth exists.
- P06 owns simple single-object IDOR without broader workflow propagation.
- P08 owns admin or privileged authorization.
- P10 owns direct trust of client-supplied role, permission, tenant, org, owner, or scope claims.
- P12 owns rate limiting and abuse throttling.
- P13 owns raw error disclosure.
- P17 owns prompt injection exposure.
- P18 owns unsafe redirects.
- P19 owns unsafe raw SQL construction.
- P02 owns public/client exposure.
- P01 owns actual secret leakage.

P21 owns the broader continuity failure where a trusted SaaS boundary is established or implied and then lost across services, jobs, providers, caches, exports, reports, webhooks, storage, internal APIs, or support workflows.

## Pack 014 Corpus

The unit corpus covers:

- 75 positive fixtures.
- 45 negative fixtures.
- 15 ambiguous/manual-review fixtures.

The corpus exercises Next.js handlers, server actions, services, GraphQL, tRPC, workers, webhooks, provider calls, cache/storage helpers, internal API calls, billing, GitHub installation/repository flows, reports/exports, support/impersonation, and duplicate boundaries with neighboring detectors.
