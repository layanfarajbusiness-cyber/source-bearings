# Rule Accuracy Pack 008: Public Asset / Client Exposure Detector

Internal detector ID: `P02-V2`
External rule ID: `SEC-DATA-PUBLIC-EXPOSURE-001`

## Purpose

P02 reports sensitive, internal, private, or server-only material that crosses a public or client-reachable boundary. It must not become a generic secret scanner: a finding requires both a public/client surface and exposed sensitive material.

## Reportable Surfaces

- Public/static output roots: `public`, `static`, `assets`, `www`, `dist`, `build`, and `out`, including app/package roots in monorepos.
- Browser-public env prefixes: `NEXT_PUBLIC_`, `VITE_`, `REACT_APP_`, `PUBLIC_`, `NUXT_PUBLIC_`, `ASTRO_PUBLIC_`, `GATSBY_`, and `EXPO_PUBLIC_`.
- Browser runtime config and bundles: `window.__ENV__`, `window.__CONFIG__`, `window.__APP_CONFIG__`, `__NEXT_DATA__`, inline scripts, and client bundles.
- Public source maps and source-map build configuration.
- Public debug/config/env/status/diagnostics/download/share/report/export routes.
- Build/copy/deploy scripts that move sensitive files into public/client output.
- Client-reachable imports of server-only, secret, admin, private, or internal modules.

## Valid Protections

- Safe public assets, catalogs, and metadata without sensitive/internal content.
- Placeholder-only `.env.example`, `.env.sample`, `.env.template`, and `.env.schema`.
- Strict safe-field allowlists for public config and intentionally public browser env values.
- Server-side auth/admin/internal/policy/ownership checks before sensitive route responses.
- Middleware protection only when the matcher covers the exposed route.
- Verified share tokens, ownership checks, or public flags before private download/share/report responses.
- Disabled, private, hidden/upload-only, or no-`sourcesContent` source maps when no sensitive/internal references are public.
- Build exclusions that keep env, credential, database, backup, and internal config files out of public output.

## Invalid Protections

- `robots.txt`, obscure filenames, comments, TODOs, README warnings, logging, or monitoring.
- `.gitignore` when a file is already inside public/static/client output.
- CORS, CSRF, client redirects, hidden UI, or page/layout auth for already-public static files.
- Public production source maps with source content, secret references, or internal/server paths.
- Browser-public env names carrying server-only secrets, tokens, database URLs, private keys, or provider secret values.
- Partial redaction while returning full `process.env`, config spreads, headers, cookies, sessions, or server config.
- Debug query parameters, unverified share tokens, middleware matchers that miss the route, or unused safe helpers.

## Duplicate Boundaries

- P01 reports generic hardcoded source secrets.
- P03 reports env-file source-control and ignore hygiene.
- P06 reports object ownership authorization.
- P07 reports write validation.
- P08 reports admin authorization.
- P09 reports webhook authenticity.
- P10 reports trust of client-supplied privilege claims.
- P11 reports upload validation.
- P12 reports abuse throttling.
- P15 reports Supabase service-role execution in client-reachable code.
- P17 reports prompt-injection exposure.
- P21 reports broader SaaS boundary flows.

## Pack 008 Corpus

`tests/audit/unit/audit-v2/next-public-leak-v2.test.ts` includes:

- 60 positive fixtures for public files, public env prefixes, source maps, runtime config, public routes, build-copy leaks, middleware misses, and client imports.
- 40 negative fixtures for safe assets, placeholder templates, docs/tests/examples/generated/migrations/seeds, safe public config, protected routes, verified share flows, and disabled/private source maps.
- 10 manual-review fixtures for suspicious but inconclusive source maps, artifacts, placeholder values, unresolved guards, and ambiguous copy scripts.

Every positive/manual finding asserts evidence for `ruleId`, `surface`, `surfaceType`, `exposureType`, `sensitiveSignal`, `problem`, `evidence`, `severity`, `confidence`, and `recommendation`.
