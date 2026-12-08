# Rule Accuracy Pack 007: IDOR / Object Ownership

## Detector

- Internal detector: `P06-V2`
- External rule: `SEC-AUTH-IDOR-OWNERSHIP-001`
- Contract status after this pack: full

## Core Rule

Report only when both are true:

1. A user-controllable object or resource identifier reaches a reachable request surface.
2. That identifier is used for protected object read, mutation, download, export, signed URL, sharing, job, provider, storage, raw SQL, GraphQL, tRPC, Express, Fastify, or server action work without object-level authorization before the sink.

P06 must not become a generic `params.id` detector. Harmless object IDs, docs, tests, generated files, migrations, seed data, Prisma enums, UI-only display, logging-only code, and low-risk public/static surfaces stay quiet.

## Valid Protections

- Trusted server-side scope in the sink, such as session user, owner, tenant, organization, account, workspace, repository, project, or membership identifiers.
- Parent-child authorization chain proving the protected child object belongs to the authorized parent.
- `requireOwnership`, `requireProjectAccess`, `requireOrgAccess`, `requireRepositoryAccess`, `requireScanAccess`, `requireFindingAccess`, `requireMembership`, `requireTenantAccess`, `assertCanAccessResource`, `authorizeObject`, policy, or equivalent guard before the sink.
- Object loaded first and rejected before return, mutation, download, signed URL, export, sharing, job, or provider action.
- Verified admin/system authorization before the target object action.
- Storage key derived from trusted scope.
- Public/share token verification before object access.
- Raw SQL trusted predicates, composite where clauses, or transaction ordering that enforces object ownership before protected work.
- GraphQL/tRPC middleware or route middleware whose coverage actually reaches the protected object surface.

## Invalid Protections

- `requireAuth()`, login checks, `protectedProcedure`, auth middleware only, CSRF, CORS, input validation, UUID/CUID/ULID/Hashid/Zod/type validation, comments, TODOs, logging, monitoring, or client UI guards.
- User existence checks without object relationship.
- Organization membership checks that do not constrain the object.
- Parent checks that do not prove child ownership.
- Object authorization after the protected sink.
- Trusting `body.userId`, `body.orgId`, `body.ownerId`, `body.tenantId`, `x-user-id`, `x-org-id`, `x-tenant-id`, client role/admin values, or unverified decoded JWT claims.

## Duplicate Boundaries

- P06 owns object-level authorization and ownership.
- P08 owns admin authorization gaps.
- P10 owns client-trusted role, privilege, and scope claims.
- P17 owns prompt injection exposure.
- P03 owns environment ignore hygiene.
- P12 owns rate limiting and abuse throttling.
- P11 owns upload validation.
- P01 owns committed secrets.
- P09 owns webhook authenticity.
- P21 owns broader SaaS tenant, repository, and installation workflows.

## Fixture Coverage

The Pack 007 corpus in `tests/audit/unit/audit-v2/idor-ownership-detector-v2.test.ts` includes:

- 60 positive fixtures for unscoped request-controlled object reads, mutations, downloads, signed URLs, exports, jobs, provider actions, raw SQL, GraphQL, tRPC, Express, Fastify, and server action cases.
- 40 negative fixtures covering safe files, trusted scope, object guards, public/share tokens, admin/system guards, parent-child authorization, middleware coverage, authorization lookups before guard decisions, and safe public/static routes.
- 10 manual-review fixtures for unresolved service, wrapper, middleware, transaction, gateway, and deployment boundary cases.

Regression policy: false positives become negative fixtures, false negatives become positive fixtures, and unresolved real-world authorization boundaries become manual-review fixtures without user-specific emails, account IDs, organization IDs, repository IDs, installation IDs, or hardcoded exceptions.
