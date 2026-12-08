# Rule Accuracy Pack 012: Raw Error Returned / Verbose Error Disclosure Detector

Internal detector ID: `P13-V2`
External rule ID: `SEC-ERROR-RAW-RETURN-001`

## Purpose

P13 reports only when raw exception, error, debug, request/runtime, provider, database, validation, GraphQL, tRPC, or internal failure details reach a client-visible response or output without a proven safe public mapping or sanitizer. It must not become a generic catch-block detector.

## Reportable Sources

- Catch variables such as `error`, `err`, `e`, `exception`, and `ex`.
- Error fields such as `name`, `message`, `stack`, `cause`, `errors`, `issues`, `code`, `errno`, `syscall`, `path`, `digest`, `meta`, `details`, `response`, `config`, `request`, `headers`, `query`, `input`, and `value`.
- Prisma, SQL, Postgres, MySQL, MongoDB, Mongoose, Sequelize, TypeORM, Stripe, GitHub, OpenAI, Anthropic, AWS, Azure, GCP, Supabase, Clerk/Auth0, email/SMS, Axios, fetch, GraphQL, tRPC, Zod/Yup/Joi, and framework error objects.
- Request/runtime debug objects such as `req`, `request`, headers, cookies, session, `process.env`, full config, internal URLs, filesystem paths, framework versions, and public debug/status/diagnostics state.

## Reportable Sinks

- `NextResponse.json`, `Response.json`, `new Response`, `throw new Response`, redirect/error responses, and HTML/error page renders.
- Express `res.json`, `res.send`, `res.end`; Fastify `reply.send`; Koa `ctx.body`; Hono `c.json` and `c.text`; Nest exception filters; and generic framework response helpers.
- Server action return values, route action returns, webhook responses, public debug/status/diagnostics/health endpoints, and error-page props rendered to users.
- GraphQL error extensions, Apollo/Yoga formatted errors, tRPC `errorFormatter` output, `TRPCError`/`DubApiError` construction, and raw `cause`, `stack`, `originalError`, or exception extensions.

## Valid Protections

- Detailed error logged server-side while the client receives a generic public response.
- Safe public helpers such as `toPublicError`, `sanitizeError`, `safeErrorResponse`, `createErrorResponse`, `formatPublicError`, `redactError`, `publicErrorResponse`, `toProblemJson`, or equivalent, when the sanitized result is the returned result.
- `AppError`/`PublicError` `publicMessage`, `safeMessage`, `publicCode`, or `safeCode` values that avoid raw internals.
- Known business, validation, Prisma/database, provider, GraphQL, tRPC, and global error-handler mappings to reviewed public fields.
- Development-only raw stack/detail branches only when gated out of production and followed by a production-safe generic response.
- Safe `problem+json`, correlation/error IDs, `notFound`, `unauthorized`, `forbidden`, generic health/status responses, and docs/tests/fixtures/examples/generated/migration/seed files.

## Invalid Protections

- Status code 500, try/catch, `instanceof Error`, CORS, CSRF, auth, rate limits, comments, TODOs, logging, Sentry capture, or monitoring before returning raw details.
- Returning `String(error)`, `error.toString()`, `JSON.stringify(error)`, unknown `error.message`, `error.stack`, `error.cause`, `error.meta`, `error.details`, `error.response`, `error.config`, `error.request`, or `error.headers`.
- Wrapping raw errors in `error`, `err`, `details`, `debug`, `cause`, `stack`, `message`, or spreading the raw Error object.
- Deleting or redacting one field while returning remaining raw stack, query, config, path, meta, debug, provider, or request fields.
- Imported sanitizer/helper that is unused, sanitizer result computed but ignored, sanitization after response construction, or global error handler bypassed by a manual raw response.
- `process.env.NODE_ENV !== "production"` raw branches without a visible production-safe fallback, or production branches that still return raw details.

## Duplicate Boundaries

- P13 owns runtime raw error, exception, verbose debug, provider, database, validation, request/runtime, GraphQL, and tRPC details returned to clients.
- P01 owns actual secret values in source/config/files.
- P02 owns sensitive material placed in public/static/client-reachable surfaces.
- P04 owns missing authentication.
- P06/P07 own object ownership and write validation.
- P08 owns missing admin authorization.
- P10 owns client-trusted privilege or tenant claims.
- P12 owns abuse throttling and resource/provider-cost controls.
- P14 owns sensitive server logs.
- P17 owns prompt-injection exposure.
- P18 owns unsafe redirect targets.
- P21 owns broader SaaS access-control boundary workflows.

## Pack 012 Corpus

`tests/audit/unit/audit-v2/raw-error-returned-detector-v2.test.ts` includes:

- 60 positive fixtures for Next.js, Express, Fastify, Koa, Hono, Nest, GraphQL, Apollo, tRPC, server actions, webhooks, error pages, debug/status/diagnostics endpoints, raw Error objects, message/stack/cause/details/meta/config/request/header/session/env exposure, provider/database/validation errors, sanitizer ordering failures, ignored sanitizers, logging/Sentry before raw returns, and development-gating misses.
- 45 negative fixtures for logging-only flows, generic responses, safe public helpers, AppError/PublicError safe fields, known business/database/provider mappings, safe validation mappings, GraphQL/tRPC sanitization, production-safe development branches, docs/tests/fixtures/generated files, framework throws without manual raw serialization, safe helpers, correlation IDs, safe problem+json, and generic health/status responses.
- 15 manual-review fixtures for unresolved helpers, imported formatters, framework/global handler ambiguity, unclear feature flags, internal-only debug reachability, provider field allowlists, custom AppError boundaries, and admin-only raw error output where sanitization is unclear.

Findings include `ruleId`, `surface`, `surfaceType`, `errorSource`, `sink`, `exposedDetail`, `missingControl`, `problem`, evidence, severity, confidence, and recommendation.
