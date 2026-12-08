# Rule Accuracy Pack 019: Supabase Service Role Client Misuse

Detector: `P15-V2`

External rule ID: `SEC-SUPABASE-SERVICE-ROLE-MISUSE-001`

Contract status after this pack: full

## Scope

P15 reports Supabase service-role credentials, service-role clients, or RLS-bypassing Supabase operations that cross a public/client boundary or run on a request, server action, webhook, worker, job, storage, admin, or delegated repository surface without proven server-only isolation and prior server-side authorization.

The detector is Supabase-specific. It is not a generic secret scanner, generic public exposure detector, private route auth detector, IDOR detector, admin authorization detector, client-trusted role detector, rate-limit detector, raw error detector, logging detector, SQL injection detector, or SaaS boundary detector.

## Reportable Signals

- Public service-role environment values such as `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_SERVICE_ROLE_KEY`, `REACT_APP_SUPABASE_SERVICE_ROLE_KEY`, `PUBLIC_SUPABASE_SERVICE_ROLE_KEY`, `EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`, or `NUXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`.
- Service-role credentials passed to Supabase `createClient`, including `SUPABASE_SERVICE_ROLE_KEY`, service-role-like aliases, `sb_secret` values, and legacy `service_role` JWT-like values.
- Client components or browser code that create, import, or expose a Supabase service-role client.
- API routes, server actions, RPC/resolver routes, Express/Fastify/Hono routes, edge functions, webhooks, workers, or jobs that use service-role Supabase authority before authorization.
- `auth.admin`, private storage signed URL/object operations, elevated `from`/`rpc` reads or mutations, and delegated repository/service calls using a service-role client.
- Client-visible responses, headers, runtime config, URL parameters, browser globals, logging, analytics, or telemetry that include service-role material.

## Valid Suppression

- Server-only service-role helper modules that are not client, public, request, webhook, worker, or job reachable.
- Explicit admin, permission, membership, tenant/org/project/object ownership, storage ownership, policy, or authorization checks before the elevated Supabase operation.
- Verified webhook signatures plus provider-to-tenant/org/customer mapping before service-role mutation.
- Signed scoped job payloads or worker-side access revalidation before service-role work.
- Anon, publishable, or user-session Supabase clients relying on RLS for normal user operations.
- Docs, tests, fixtures, examples, generated files, migrations, seeds, type-only imports, schema-only env references, and placeholder `.env.example`, `.env.sample`, `.env.template`, or `.env.schema` files.

## Invalid Suppression

- `requireAuth`, session presence, client hooks, redirects, hidden fields, disabled buttons, comments, TODOs, or UI-only checks.
- Imported but unused guards, ignored guard results, missing `await` on async guards, or guards after Supabase work.
- Public environment prefixes, runtime config, response headers/bodies, logs, telemetry, or browser globals containing service-role material.
- Webhook signature verification without provider-to-tenant mapping.
- Worker/job payload trust without signed scope or worker-side access revalidation.
- Server-only comments or unresolved wrapper names without proof.

## Corpus

- 50 positive fixtures.
- 35 negative fixtures.
- 15 manual-review fixtures.

The corpus lives in `tests/audit/unit/audit-v2/supabase-service-role-client-detector-v2.test.ts` and covers public env exposure, client imports, request-reachable service-role use, server actions, tRPC/GraphQL/framework routes, edge functions, webhooks, storage, auth.admin, worker/job flows, delegated repository usage, safe anon clients, server-only helpers, signed jobs, verified webhooks, safe files, and unresolved helper/manual-review cases.

## Evidence

Findings include `ruleId`, `surface`, `surfaceType`, `supabaseSignal`, `sensitiveOperation`, `missingControl`, `problem`, `evidence`, `severity`, `confidence`, `file`, `line`, and `recommendation`. Evidence is redacted and must not include full service-role key values.

## Duplicate Boundary

P15 owns Supabase service-role misuse. P01 owns generic hardcoded secrets. P02 owns generic public asset/client exposure. P03 owns env ignore hygiene. P04 owns simple missing authentication. P05 owns server action auth without Supabase service-role authority. P06 owns object ownership. P08 owns general admin authorization. P10 owns direct trust of client-supplied privilege/scope claims. P12 owns abuse throttling. P13 owns raw error disclosure. P14 owns sensitive logs. P16 owns security headers. P17 owns prompt injection. P18 owns redirects. P19 owns raw SQL construction. P21 owns broader SaaS boundary continuity.
