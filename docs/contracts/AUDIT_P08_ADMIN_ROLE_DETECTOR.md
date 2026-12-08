# P08 Admin Role Detector Contract

P08 reports request-reachable admin or privileged surfaces that reach protected data or actions before a reliable server-side role or permission guard runs. The rule is generic: it must not special-case a user, email, organization, repository, installation, or account.

## Admin or Privileged Surfaces

- `/admin`, `/api/admin`, and dashboard admin routes.
- User, role, permission, organization, billing, impersonation, audit-log, API-key, secret, GitHub installation, and repository management.
- Dangerous actions such as `createUser`, `deleteUser`, `updateUserRole`, `grantRole`, `revokeRole`, `impersonateUser`, `deleteOrganization`, `updateBilling`, `rotateSecret`, `createApiKey`, `deleteRepository`, `changeOwner`, `updatePermissions`, and `manageInstallation`.
- Request-reachable frameworks include Next.js pages/routes/server actions, Express/Fastify/router handlers, GraphQL mutations, and tRPC procedures.

## Valid Protection

- `requireAdmin()`, `requireRole()`, `requirePermission()`, policy/ability checks, or equivalent server-side guards before the protected read or mutation.
- Org/workspace/tenant-scoped owner or admin membership checks for organization-scoped admin routes.
- `withAdminAuth()`, `withAdmin()`, `adminProcedure`, GraphQL/tRPC permission middleware, and Express/Fastify/router middleware before the handler.
- Parent server layout guards for page children.
- Route middleware whose matcher actually covers the protected route.

## Invalid Protection

- Frontend-only role checks, hidden buttons/sidebar links, or client-side redirects.
- `requireAuth()` or session lookup without role/permission enforcement.
- Comments, TODOs, hardcoded admin email allowlists, or request body/search param `role` and `isAdmin` values.
- `isAdmin` variables with no blocking return/throw/redirect.
- Guards after a database mutation or privileged action.
- 403 responses that are constructed but not returned or thrown.
- Page/layout protection for an API route, or middleware whose matcher misses the route.

## Fixture Categories

- Positive fixtures prove unprotected admin pages, APIs, server actions, procedures, resolvers, and route handlers emit findings with surface type, detected privilege, missing guard reason, severity, confidence, and recommendation evidence.
- Negative fixtures prove real server-side guards, matching middleware, parent layouts, admin procedures, and org-scoped membership checks suppress findings.
- Ambiguous fixtures should be reported as low-confidence/manual-review instead of high-severity findings.
- Regression fixtures prevent harmless admin wording from being flagged in test fixtures, README examples, Prisma enums, seed scripts, generated clients, navigation-only components, and `AdminAvatar`/`AdminCard` UI components.
