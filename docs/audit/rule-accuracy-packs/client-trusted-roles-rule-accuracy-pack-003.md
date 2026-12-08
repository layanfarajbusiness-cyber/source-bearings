# Client-Trusted Roles Detector - Rule Accuracy Pack 003

External rule ID: `SEC-AUTH-CLIENT-TRUSTED-ROLES-001`
Internal detector: `P10-V2`

## Contract

`P10-V2` reports server-side code that trusts role, permission, admin, ownership, tenant, plan, or privilege claims supplied by the client. A finding requires both a client-controlled source and a meaningful server-side sink: authorization branch, privileged persistence, token/session/API key claim minting, tenant/org/project scope selection, sensitive feature enablement, or role/permission assignment.

The detector must stay distinct from the admin-surface detector. Admin Role Detector finds privileged surfaces missing authorization. Client-Trusted Roles finds code that makes authorization or privilege changes based on client-supplied claims, even on non-admin routes such as signup, profile update, membership invite, billing, or project operations.

## Suppressions

No finding is emitted for harmless role strings in docs, tests, fixtures, generated files, Prisma enums, migrations, seed scripts, UI-only display logic, logging-only use, or safe DTO allowlists. Findings are also suppressed when code proves server-side authorization before the sensitive sink, including `requireAdmin()`, `requirePermission()`, policy/ability checks, role hierarchy checks, membership validation, safe-field omission, verified JWT/session middleware, trusted billing/database lookups, and self-promotion blocking.

Invalid mitigations do not suppress findings by themselves: `requireAuth()` only, frontend-hidden controls, localStorage/sessionStorage role checks, unsigned role cookies, manually decoded JWTs, Zod enum validation without authorization, CSRF/CORS/input validation only, comments/TODOs, or model output used as a role decision.

## Severity

- `critical`: client can become/grant admin or owner, mutate role/permission/scope fields, select another tenant/user scope, mint privileged credentials, self-promote, or alter public signup/profile privilege fields.
- `high`: client body/query/header/cookie/JWT role controls access to sensitive server behavior or unverified JWT claims are trusted.
- `warning`: client privilege field influences non-critical server behavior or partial checks are visible.
- `info` / `low_confidence`: manual review when a privilege-bearing field passes into an unresolved helper or a trusted internal signal is unclear.

## Corpus

The Pack 003 corpus covers Next.js route handlers, server actions, middleware, Express, Fastify, Nest controllers, GraphQL, tRPC, Prisma, Mongoose/Sequelize/TypeORM-style updates, JWT decoding, cookies, headers, query params, route params, form data, body spreading, token/API key generation, membership/tenant scope checks, and safe negative cases for docs, tests, generated files, migrations, seed data, UI-only display, verified auth, server-loaded roles, allowlists, role hierarchy, and membership validation.
