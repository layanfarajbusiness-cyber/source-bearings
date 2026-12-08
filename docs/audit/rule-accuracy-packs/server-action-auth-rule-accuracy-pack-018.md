# Rule Accuracy Pack 018: Server Action Auth Detector

Internal detector ID: `P05-V2`
External rule ID: `SEC-AUTH-SERVER-ACTION-001`
Status: full detector contract

## Scope

P05 detects reachable Next.js and React Server Actions or Server Functions that perform sensitive private work without proven action-level server-side authentication and authorization before that work.

The rule is risk-based. It must not report every server action. A finding requires both:

1. a callable or reachable server action surface; and
2. a sensitive/private operation or private return before a proven server-side auth/authz control.

## Server Action Signals

Reportable action surfaces include:

- file-level or inline `"use server"` actions
- exported async functions from action-named files
- actions imported into Client Components and used via `form action`, `formAction`, `useActionState`, `startTransition`, or event handlers
- actions passed to client components
- protected action wrappers and safe-action clients such as `protectedAction`, `authAction`, `withAuthAction`, `actionClient`, `safeAction`, `serverAction`, and zsa-style clients

Server-only helpers without action reachability stay quiet unless called by a reportable action surface.

## Sensitive Operations

P05 reports unguarded action-level access to:

- private database reads returned to clients
- database create, update, upsert, delete, updateMany, and deleteMany calls
- user, account, profile, project, repository, workflow, scan, finding, report, artifact, organization, membership, invitation, billing, subscription, invoice, payment, refund, role, permission, admin, support, or impersonation changes
- provider calls, GitHub installation/repository actions, queue/job/scan/export/report generation, email/SMS/notification sending tied to private data, storage signed URLs, file upload/delete/download work, cache revalidation after private work, and redirects after mutation
- action flows that trust FormData, hidden fields, bound arguments, client props, route/search params, or other client-controlled IDs as identity or scope

## Valid Protections

Suppress only when the protection is proven before the sensitive operation or return:

- `requireAuth`, `requireUser`, `requireSession`, `assertAuthenticated`, `ensureAuthenticated`, `getAuthenticatedUser`, or equivalent blocking guards
- `auth`, `currentUser`, `getUser`, or `getServerSession` when the result is checked and failure blocks work
- `requirePermission`, `requireRole`, `requireAdmin`, `authorize`, `policy`, `can`, `ability`, `requireProjectAccess`, `requireOrgAccess`, `requireRepositoryAccess`, `requireScanAccess`, `requireObjectAccess`, membership, ownership, hierarchy, or provider mapping checks
- resolved protected action wrappers or safe-action middleware that reject before handler execution
- resolved DAL or service helpers that require trusted server-derived context and authorize before mutation/read
- public signup, login, password reset, magic link, contact, newsletter, validation-only, safe public DTO, and public catalog actions that perform no private work requiring existing authentication

## Invalid Protections

Do not suppress for:

- page, layout, or route group auth only
- client-only `useUser`, `useSession`, redirects, hidden controls, disabled buttons, localStorage, sessionStorage, comments, TODOs, logging, monitoring, CORS, CSRF, rate limits, frontend debounce, CAPTCHA, or input validation only
- trusting `formData.get("userId")`, `formData.get("orgId")`, roles, permissions, tokens, hidden fields, action parameters, unverified client claims, or model output as authorization
- auth imports that are unused, ignored auth results, missing `await`, auth after sensitive work, unauthorized catches that continue, fallback anonymous/system users, wrappers imported but not used, or protected wrappers declared while a raw action is exported

## Duplicate Boundaries

P05 owns missing action-level auth/authz for callable Server Actions. It stays distinct from:

- P04 private route auth: private pages/API/RPC routes without auth when no server action surface exists
- P06 object ownership: actions with auth but missing object-level ownership
- P08 admin role: admin/role authorization gaps on admin surfaces
- P10 client-trusted roles: direct trust of client-supplied role, user, org, tenant, scope, or privilege claims
- P12 rate limiting, P13 raw errors, P14 sensitive logs, P16 headers, P17 prompt injection, P18 redirects, P19 SQL, P21 SaaS boundary, P01 secrets, P02 public exposure, and P03 env ignore hygiene

## Fixture Corpus

Pack 018 adds:

- 60 positive fixtures
- 40 negative fixtures
- 15 manual-review fixtures

The corpus covers action reachability, file-level and inline `"use server"`, Client Component action use, sensitive reads and writes, provider/job/storage/cache/redirect operations, invalid protections, safe public flows, resolved guards/wrappers/DAL helpers, safe files, duplicate detector boundaries, and evidence shape.

## Evidence Contract

Findings must include:

- `ruleId`
- `surface`
- `surfaceType`
- `actionSignal`
- `sensitiveOperation`
- `missingControl`
- `problem`
- `evidence`
- `severity`
- `confidence`
- `file`
- `line`
- `recommendation`

Evidence must describe the action signal, sensitive operation, and missing action-level control without leaking sensitive form values.

## Regression Policy

False positives become negative fixtures, false negatives become positive fixtures, and ambiguous real-world cases become manual-review fixtures. Regressions must preserve the security-relevant shape while avoiding user-specific paths, emails, domains, organizations, repository names, account IDs, installation IDs, and hardcoded exceptions.
