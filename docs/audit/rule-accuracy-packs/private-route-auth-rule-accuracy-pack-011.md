# Rule Accuracy Pack 011: Private Route Authentication Detector

Internal detector ID: `P04-V2`
External rule ID: `SEC-AUTH-PRIVATE-ROUTE-001`

## Purpose

P04 reports only when a private, authenticated-only, or protected request surface reaches private data, a private page render, or a protected server action without proven server-side authentication before that access or action. It must not become a generic "every route needs auth" rule.

## Reportable Sources

- Next.js private pages and API routes under dashboard, account, settings, profile, billing, projects, repositories, scans, findings, reports, integrations, notifications, private files, workflows, organizations, teams, members, and private API paths.
- Server actions and form actions that read or mutate protected account, project, profile, billing, repository, integration, scan, report, file, notification, workflow, organization, or member state.
- tRPC public procedures, GraphQL resolvers, and Express, Fastify, Koa, Hono, or Nest handlers that expose private data or protected actions.
- Private route groups, private path conventions, and protected service helpers called by request-reachable surfaces.

## Reportable Sinks

- Private page rendering.
- Private API, RPC, GraphQL, or framework route responses.
- Database reads, private service reads, and protected business-data fetches.
- Database mutations, protected server actions, job triggers, scans, exports, notifications, provider actions, repository actions, integration actions, and workflow changes.
- Private file downloads, streams, uploads metadata, artifacts, reports, and signed/private URLs.

## Valid Protections

- Server-side `requireAuth`, `requireUser`, `requireSession`, `requireAuthenticatedUser`, `assertAuth`, `assertUser`, `assertSession`, or equivalent blocking guards before protected access.
- `auth().protect`, `auth.protect`, Clerk `auth` or `currentUser` with a blocking check, NextAuth `getServerSession` with a blocking check, Auth0 `withApiAuthRequired`, Supabase/Firebase/provider verification, JWT verification, or trusted API key/session-cookie verification before protected access.
- `requireAdmin`, `requireRole`, `requirePermission`, policy, or authorization checks when they also prove authentication before protected data access or mutation.
- Authenticated wrappers or resolved helpers that enforce server-side authentication before invoking the handler.
- Auth-derived user identity passed into a scoped `get...ForUser`-style service before private data is returned, with a not-found or return path for missing data.
- Middleware only when the matcher actually covers the private route.
- Layout protection only when the layout actually wraps child private pages.
- `protectedProcedure`, GraphQL context guards, framework middleware, Nest `AuthGuard`, and server actions guarded before mutation.
- Internal machine signatures, cron secrets, verified share tokens, or trusted delegated tokens only for routes designed for those boundaries.

## Invalid Protections

- Client-only auth checks, `useUser`, `useSession`, client redirects, hidden buttons, hidden sidebars, route group names, `localStorage`, `sessionStorage`, or `window` checks.
- Unused auth imports, ignored auth results, missing `await`, auth helpers called after protected access, or auth wrappers that do not enforce authentication.
- Request body, query, header, cookie, form, or unverified JWT identity claims used as authentication.
- JWT decode without verification, cookie existence checks, header existence checks, comments, TODOs, logging, monitoring, CORS, CSRF, input validation, or rate limiting.
- Middleware matchers that miss the route, layout guards that do not wrap the child page, page-only auth while a private API/server action remains open, or API/page cross-surface assumptions without direct protection.

## Duplicate Boundaries

- P04 owns missing server-side authentication on private/authenticated-only request surfaces and protected data/actions.
- P08 owns missing admin or privileged authorization after authentication.
- P06 owns object ownership and IDOR.
- P07 owns unsafe writes and write validation.
- P10 owns trust of client-supplied roles, permissions, scopes, tenants, owners, plans, or capabilities.
- P12 owns abuse throttling and resource/provider-cost controls.
- P17 owns prompt-injection exposure.
- P02 owns public/client data exposure.
- P18 owns unsafe redirects.
- P09 owns webhook authenticity.
- P01 owns hardcoded secrets.

## Pack 011 Corpus

`tests/audit/unit/audit-v2/private-route-auth-v2.test.ts` includes:

- 60 positive fixtures for private Next.js pages and API routes, server actions, tRPC public procedures, GraphQL resolvers, Express/Fastify/Koa/Hono/Nest handlers, middleware/layout misses, invalid client-only checks, ignored or late auth, cookie/header/body identity checks, cross-surface gaps, private downloads, jobs, notifications, workflow actions, organization/member data, and API key metadata.
- 50 negative fixtures for public/auth routes, health/sitemap/robots/static/docs/tests/fixtures/generated files, public catalog/config routes, server-side guards, protected wrappers, matching middleware, layout protection, `protectedProcedure`, GraphQL context guards, framework middleware, AuthGuard, verified delegated tokens, public optional-auth fallback, and server-only helpers.
- 10 manual-review fixtures for unresolved helpers, ambiguous middleware/proxy coverage, private paths without proven private sinks, internal-only status routes, unclear framework wrapper behavior, and custom session helpers.

Findings include `ruleId`, `surface`, `surfaceType`, `privateSignal`, `sink`, `missingControl`, `problem`, evidence, severity, confidence, and recommendation.
