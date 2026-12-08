# Rule Accuracy Pack 016: Security Headers Misconfiguration Detector

Internal detector ID: `P16-V2`
External rule ID: `SEC-WEB-SECURITY-HEADERS-001`

## Purpose

P16 reports missing, weak, late, unused, or incorrectly scoped browser security
headers only on browser-facing, sensitive, download, or global web response
surfaces. It must not become an "every route needs headers" detector.

## Core Finding Condition

Report only when both are true:

1. A browser-facing page, HTML response, private/sensitive web surface,
   download/export/upload preview, SharedArrayBuffer surface, session-cookie
   response, cache-sensitive private response, middleware, Next.js header
   configuration, hosting/CDN/reverse-proxy policy, or global web response
   surface is reachable.
2. Effective server-side security header protection is missing, weak, applied
   too late, unused, or scoped by a matcher/source rule that does not actually
   cover that surface.

## Reportable Signals

- Missing baseline browser security headers in `next.config`, middleware,
  hosting config, reverse-proxy config, or protected browser responses.
- Weak CSP values such as wildcard sources, `unsafe-eval`, `unsafe-inline`
  without nonce/hash, static nonces, report-only-only CSP, insecure `http:`
  sources, request-controlled CSP, or CSP missing baseline isolation directives.
- Unsafe `X-Frame-Options`, missing/weak `X-Content-Type-Options`, unsafe
  `Referrer-Policy`, weak HSTS, broad `Permissions-Policy`, deprecated
  HPKP/Expect-CT/X-XSS-Protection, server/framework banners, or wildcard CORS
  with credentials.
- Session cookies without `HttpOnly`, `Secure`, and `SameSite`.
- Private browser responses with public/cacheable/no-cache-only cache policy.
- Download/export/upload preview responses missing `nosniff` or safe
  `Content-Disposition`.
- SharedArrayBuffer surfaces missing COOP/COEP.
- Header helpers whose result is ignored, imported but unused, or applied after
  response construction.
- Middleware, `headers()` sources, hosting rules, CDN policies, or proxy
  locations that miss the protected route.

## Suppressions

P16 must stay quiet for:

- Health checks, static assets, sitemap, robots, favicon, manifests, docs,
  tests, fixtures, examples, generated files, migrations, seed data, detector
  payload corpora, UI-only display, and comments.
- Generic JSON APIs, low-risk bounded CRUD, framework redirects, server actions
  returning data objects, private JSON routes, and framework throws without
  manual client-visible header serialization.
- Complete route, middleware, Next.js, hosting, CDN, reverse-proxy, or framework
  helper coverage that applies before the response and covers the surface.
- Strict CSP, safe cookie/cache/download/COOP/COEP headers, safe Helmet defaults,
  and header helper results that are actually attached to the response.

## Invalid Protections

`requireAuth`, `requireAdmin`, role checks, CSRF, CORS, input validation, rate
limits, hidden UI, client redirects, comments, TODOs, logging, monitoring, and
assumed platform defaults do not suppress P16 findings unless effective security
headers are proven before the browser response.

## Duplicate Boundaries

- P16 owns browser security header presence, strength, ordering, application,
  and route/global coverage.
- P01 owns actual hardcoded secrets.
- P02 owns public/static/client data exposure.
- P04 owns missing authentication.
- P06 owns object ownership/IDOR.
- P07 owns write validation.
- P08 owns admin authorization.
- P09 owns webhook authenticity.
- P10 owns client-trusted privilege/tenant claims.
- P11 owns upload validation.
- P12 owns abuse throttling.
- P13 owns raw error disclosure.
- P14 owns sensitive logs.
- P15 owns Supabase service-role client exposure.
- P17 owns prompt injection.
- P18 owns open redirects.
- P19 owns raw SQL interpolation.
- P21 owns SaaS access-boundary continuity.

## Pack 016 Corpus

`tests/audit/unit/audit-v2/security-config-v2.test.ts` includes:

- 60 positive fixtures for missing Next.js/global headers, incomplete hosting
  headers, weak CSP, unsafe frame/nosniff/referrer/HSTS/permissions/server
  banner/deprecated/CORS headers, insecure cookies/cache, downloads, COOP/COEP,
  late headers, ignored helpers, matcher misses, and protected browser pages.
- 50 negative fixtures for complete local coverage, hosting and middleware
  coverage, safe cookies/cache/downloads/CSP/helpers, docs/tests/fixtures,
  generated/migration/seed files, static assets, generic JSON APIs, low-risk
  CRUD, redirects, framework throws, server actions, and duplicate-boundary bait.
- 15 manual-review fixtures for unresolved CDN, gateway, reverse-proxy,
  platform, and custom security-header helper coverage.

## Evidence Rules

Findings include `ruleId`, `surface`, `surfaceType`, `header`, `headerIssue`,
`missingControl`, `problem`, evidence, severity, confidence, and
recommendation.

Evidence must not include user-specific paths, emails, organizations,
repository names, account IDs, installation IDs, domains, or allowlist
exceptions.
