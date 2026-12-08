# Rule Accuracy Pack 017: Sensitive Console Log / Sensitive Log Disclosure Detector

Internal detector ID: `P14-V2`
External rule ID: `SEC-LOG-SENSITIVE-DATA-001`

## Purpose

P14 reports sensitive, secret, credential, private runtime, provider, request,
session, customer, tenant, debug, LLM, report, file-content, or browser
auth/session data written to log-like sinks without proven redaction,
minimization, hashing, field allowlisting, or a safe logging wrapper.

It must not become a generic `console.log` detector.

## Core Finding Condition

Report only when both are true:

1. Sensitive data is available, such as env/config objects, credentials, tokens,
   headers, cookies, sessions, request bodies, webhook payloads, provider
   responses, raw error request/config context, private customer or tenant data,
   payment data, uploaded content, LLM prompts/responses, reports/findings, or
   browser auth/session values.
2. That value or object reaches a console, structured logger, monitoring,
   telemetry, analytics, audit-log, morgan, debug, or file-log sink without a
   proven redaction, masking, hashing, filtering, field allowlist, structured
   logger redaction policy, or safe logging wrapper before the sink.

## Reportable Sources

- `process.env`, full config objects, database URLs, connection strings,
  private keys, signing secrets, webhook secrets, API keys, bearer/basic
  authorization headers, cookies, sessions, JWTs, access/refresh tokens, OAuth
  codes, magic links, reset tokens, OTP/MFA codes, passwords, and password
  hashes.
- Request headers, cookies, bodies, form data, raw webhook payloads, sessions,
  user/account/customer/tenant/profile/billing/payment objects, private
  reports, scan findings, audit/security reports, API key metadata, storage
  keys, signed URLs, raw database records, ORM results, and support or
  impersonation context.
- Raw provider responses or errors from auth, token, payment, billing,
  repository, LLM, cloud, storage, email/SMS, and webhook integrations.
- Raw errors with request, provider, config, headers, cookies, body, session, or
  token context.
- Uploaded file content, parsed document text, LLM prompts/messages/responses,
  and browser auth tokens or sessions.

## Reportable Sinks

- `console.log`, `console.debug`, `console.info`, `console.warn`,
  `console.error`, `debug()`, Nest Logger, Fastify request loggers, and
  structured logger debug/info/warn/error/fatal/trace/log calls.
- Pino, Winston, Bunyan, log4js, consola, custom logger helpers,
  `auditLog`/`eventLog`, and request logger configurations that serialize
  sensitive objects.
- Sentry context, user, breadcrumb, message, exception extra, or exception
  context payloads.
- Datadog, New Relic, OpenTelemetry logs/events/spans/attributes.
- Analytics track, identify, page, group, or capture calls.
- Morgan custom tokens and file writes/appends to log, debug, trace, or dump
  files.

## Valid Protections

P14 suppresses findings when the exact logged value is proven safe before the
sink:

- Redaction, masking, hashing, tokenization, pseudonymization, summarization, or
  safe log wrappers are applied to the value that is logged.
- Field allowlists log only safe metadata such as operation names, route/method,
  status, counts, durations, correlation/request IDs, hashes, fingerprints,
  payment brand, or last4 values.
- Structured logger redaction configuration visibly covers passwords, tokens,
  authorization, cookies, secrets, API keys, access/refresh tokens, private
  keys, headers, bodies, and sessions before logging full objects.
- Provider, error, request, user, payment, LLM, report, scan, and file-content
  summaries remove secrets, private text, raw request/config details, and
  private customer data before logging.
- Docs, README, tests, fixtures, examples, generated files, migrations, seeds,
  detector corpora, logger utilities that only define redaction, and clearly
  local-dev safe files stay quiet.

## Invalid Protections

P14 does not suppress for:

- Debug log level, TODOs, comments, private log destinations, observability
  secure transport, authentication, authorization, CSRF, CORS, input
  validation, rate limits, or secret-scanner disable comments.
- Redaction helpers imported but unused, sanitizer results computed but ignored,
  logging before redaction, sanitization after logging, `JSON.stringify` before
  logging, object spread of sensitive objects, or logging rest objects after
  destructuring safe fields.
- Masking one field while logging the full request/session/header/body/config
  object, deleting only `password` while tokens/cookies/headers/config remain,
  or logger redaction config that does not cover the logged fields.
- Treating Sentry, telemetry, analytics, audit logs, morgan, file logs, or
  browser console logs as safe because the destination is internal or
  third-party managed.

## Duplicate Boundaries

- P14 owns sensitive data written to logs.
- P01 owns actual hardcoded secret values in source/config/files.
- P02 owns public/static/client data exposure.
- P03 owns env-file hygiene.
- P04 owns missing authentication.
- P06/P07 own object ownership and write validation.
- P08 owns admin authorization.
- P10 owns client-trusted privilege or tenant claims.
- P12 owns abuse throttling.
- P13 owns raw error details returned to clients.
- P16 owns security headers.
- P17 owns prompt injection.
- P18 owns open redirects.
- P19 owns unsafe SQL construction.
- P21 owns SaaS access-boundary continuity.

Important examples:

- `return Response.json({ error })` is P13.
- `console.error(error)` is P14 only when sensitive request, config, provider,
  session, token, or private data context is proven.
- A committed secret literal is P01; logging the runtime secret value is P14.
- `logger.info({ userId })` is usually safe metadata.
- `logger.info({ user })` is risky when the object may include private fields.

## Pack 017 Corpus

`tests/audit/unit/audit-v2/sensitive-console-log-detector-v2.test.ts` includes:

- 75 positive fixtures covering env/config, credentials, headers, cookies,
  sessions, auth/body/form data, provider/webhook payloads, Sentry, telemetry,
  analytics, structured loggers, morgan, file logs, JSON serialization, object
  spread, ignored redaction, partial redaction, private reports, raw database
  records, uploads, LLM prompts, server actions, GraphQL, tRPC, background jobs,
  CI/build scripts, and browser token/session logs.
- 40 negative fixtures covering constant messages, safe metadata, correlation
  IDs, safe hashes, redaction/masking/safe log helpers, covered logger redaction
  config, generic error logging without sensitive context, safe public error
  codes, audit metadata, analytics event names, docs/tests/fixtures/generated
  files, logger utilities, comments, and local-dev safe files.
- 15 manual-review fixtures covering unresolved object shapes, imported
  redaction helpers, dynamic logger config, Sentry `beforeSend`, custom logger
  wrappers, unclear development gating, ambiguous policy, provider wrappers, LLM
  prompt sensitivity, and file-content sensitivity.

## Evidence Rules

Findings include `ruleId`, `sink`, `sensitiveSource`, `sensitiveType`,
`missingControl`, `problem`, evidence, severity, confidence, and
recommendation.

Evidence must never include full sensitive values. Use sensitive type, field
name, source/sink evidence, or a safe redacted preview only.
