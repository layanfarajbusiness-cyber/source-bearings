# Admin Role Detector Rule Contract

Rule Accuracy Pack 001 hardens `P08-V2` so it reports admin or privileged request surfaces only when protected data or actions are reachable without proven server-side role or permission enforcement.

## Reportable Surfaces

- Admin routes such as `/admin` and `/api/admin`.
- Dashboard admin pages.
- Role, permission, user, organization, billing, impersonation, audit-log, API-key, secret, GitHub installation, and repository management surfaces.
- Dangerous actions such as `createUser`, `deleteUser`, `updateUserRole`, `grantRole`, `revokeRole`, `impersonateUser`, `deleteOrganization`, `updateBilling`, `rotateSecret`, `createApiKey`, `deleteRepository`, `changeOwner`, `updatePermissions`, and `manageInstallation`.

## Valid Protection

- Server-side `requireAdmin()`, `requireRole()`, or `requirePermission()` before the read or mutation.
- Policy, ability, role, permission, or org-scoped owner/admin membership checks that block with `return`, `throw`, redirect, or equivalent before the protected action.
- `withAdminAuth()`, `withAdmin`, `adminProcedure`, or equivalent admin route/procedure wrappers.
- Server layouts that protect child admin pages.
- Middleware/proxy matchers that actually cover the admin route and enforce role/permission checks.
- Express, Fastify, GraphQL, or tRPC admin middleware before the handler or resolver.

## Invalid Protection

- Frontend-only role checks, redirects, hidden sidebar links, or hidden buttons.
- `requireAuth()` or login checks without role/permission enforcement.
- Comments, TODOs, and README/test/example snippets.
- Hardcoded admin email/user allowlists.
- `isAdmin` variables that do not block execution.
- Guards after a database read, write, mutation, handler, or resolver.
- Middleware whose matcher does not cover the route.
- A protected page while the corresponding API route remains unprotected, or the reverse.
- Request body, query string, or form fields such as `role` or `isAdmin`.

## Fixture Categories

- Positive fixtures prove missing admin authorization is reported for routes, pages, actions, tRPC, GraphQL, Express, middleware misses, guard-order mistakes, hardcoded emails, and client-trusted roles.
- Negative fixtures prove real server-side guards suppress findings for inline guards, wrappers, layouts, matching middleware, org-scoped checks, admin procedures, GraphQL permission middleware, and Express middleware before handlers.
- Ambiguous fixtures are downgraded to low-confidence manual review when an admin route shell is exposed but the protected data/action is not proven.
- Regression fixtures keep harmless admin wording quiet in docs, tests, seeds, Prisma enums, generated clients, and presentational components.
