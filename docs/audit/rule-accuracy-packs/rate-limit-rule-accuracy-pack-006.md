# Rule Accuracy Pack 006: Rate Limit / Abuse Throttling Detector

Pack 006 completes the full detector contract for `P12-V2` / `SEC-API-RATE-LIMIT-001`.

## Rule Boundary

P12 reports only when both conditions are present:

- A user-controllable request surface reaches an abuse-prone, provider-cost, auth-sensitive, or resource-intensive operation.
- No effective server-side rate limit, quota, cooldown, attempt cap, idempotency/dedupe, concurrency control, or request/resource cap is proven before that operation.

It is not a generic rule that every route needs rate limiting.

## Reportable Surfaces

Reportable surfaces include API routes, server actions, Express/Fastify/Nest/Hono/Koa handlers, tRPC procedures, GraphQL resolvers, public webhooks, job triggers, upload/import/export endpoints, and other request-triggered handlers.

Reportable operations include login, signup, password reset, magic link, OTP/MFA send and verify, invites, contact/newsletter email, LLM calls, embeddings, image generation, scans, audits, repository analysis, imports, exports, reports, uploads, PDF parsing, archive extraction, search/autocomplete, payments/refunds, and webhook-triggered jobs or provider effects.

## Valid Protections

Valid protections must run before the expensive or abuse-prone operation. Examples include:

- Covered middleware or route-level limiters returning 429 before work.
- Redis, Upstash, Vercel KV, token bucket, sliding window, fixed window, Express, Fastify, Nest, tRPC, or GraphQL rate controls.
- Per-IP, per-user, per-tenant, per-organization, per-phone, per-email, API-key, token, or trusted-principal quotas and cooldowns.
- OTP/MFA attempt counters and lockouts before verification.
- AI quotas and token budgets before provider calls.
- Upload byte/file-count caps, PDF page caps, archive entry/expansion caps, search page-size/query caps, export date ranges, and import/job concurrency caps before processing.
- Webhook provider signature verification plus event idempotency/dedupe before work.
- Payment idempotency, fraud, abuse, or allowed-payment checks before provider actions or business-state mutations.

## Invalid Protections

Invalid protections do not suppress findings:

- Client debounce, disabled submit buttons, hidden UI, frontend cooldowns, frontend CAPTCHA only, or client redirects.
- `requireAuth`, CORS, CSRF, input validation, logging, monitoring, comments, TODOs, docs, or provider quota references without server-side enforcement.
- `Retry-After` headers without a real limiter.
- Imported but unused limiters, ignored limiter results, missing `await`, or checks placed after the operation.
- In-memory process-local limiters for critical serverless or multi-instance auth/provider routes.
- Limiters keyed by client-supplied user/account/tenant/org IDs or arbitrary identity headers.
- Middleware matchers that do not cover the route, method-only mismatches, page-only protection for an API/server action, or unclear external gateway coverage.
- Webhook signature verification without idempotency/dedupe when duplicate events can create duplicate side effects.

## Non-Findings

P12 stays quiet for docs, tests, fixtures, generated files, migrations, seed data, static assets, health checks, sitemap/robots handlers, limiter utility implementation files, cached read-only routes, and low-risk bounded CRUD that has no provider-cost or meaningful abuse sink.

It also stays quiet when effective server-side limits, quotas, cooldowns, idempotency/dedupe, concurrency controls, or request/resource caps are proven before the operation.

## Duplicate Boundaries

P12 owns abuse throttling and resource/cost controls. It does not duplicate:

- P08 admin authorization gaps.
- P10 trust of client-supplied roles, permissions, tenant, org, or owner scopes.
- P17 prompt-injection exposure.
- P01 committed secrets.
- P09 webhook authenticity by itself.
- P11 generic upload type/size validation when there is no abuse/resource-processing context.

## Evidence Contract

P12 findings must include the external rule ID plus the concrete surface, surface type, operation, missing control, problem, evidence, and recommendation. Existing legacy provider-call evidence is augmented with these Pack 006 fields.

## Fixture Coverage

The Pack 006 test corpus adds 98 contract fixtures:

- 52 positive fixtures for auth, provider-cost, job, upload, search, GraphQL, tRPC, framework, middleware-miss, invalid limiter, and payment cases.
- 36 negative fixtures for effective server-side controls, safe files, static/read-only routes, bounded CRUD, webhook signature plus dedupe, and utility-only files.
- 10 manual-review fixtures for unresolved helpers, wrapper/gateway uncertainty, unclear internal-only endpoints, imported-but-unapplied plugins, and ambiguous queue/global limit coverage.

Regression coverage includes client-only debounce not suppressing findings, `requireAuth` not suppressing expensive endpoints, limiter-after-operation findings, unused or ignored limiter findings, middleware matcher misses, docs/tests staying quiet, health checks staying quiet, route-level limiters suppressing findings, signed webhook plus idempotency suppressing findings, and in-memory critical serverless OTP limiters remaining findings.
