# Rule Accuracy Pack 021: Webhook Signature Verification Detector

Internal detector ID: `P09-V2`

External rule ID: `SEC-WEBHOOK-SIGNATURE-VERIFY-001`

Contract status after this pack: full

## Scope

P09 reports public/provider webhook or signed callback endpoints that process provider event payloads or perform side effects before proving provider authenticity with the correct signature, header, and raw-body verification.

The detector requires both a webhook/provider callback surface and meaningful downstream work. It must not become a generic "every POST route needs a signature" rule.

## Reportable Sources

- Webhook and provider callback routes such as `/api/webhook`, `/api/webhooks`, `/api/stripe/webhook`, `/api/github/webhook`, `/api/clerk/webhook`, `/api/svix/webhook`, `/api/slack/events`, `/api/discord/interactions`, `/api/twilio/webhook`, `/api/sendgrid/webhook`, `/api/mailgun/webhook`, `/api/postmark/webhook`, `/api/vercel/webhook`, `/api/netlify/webhook`, `/api/linear/webhook`, `/api/stripe/connect/webhook`, `/api/payment/webhook`, `/api/billing/webhook`, and `/api/provider/callback`.
- Route or handler names such as `webhook`, `webhooks`, `events`, `callback`, `providerEvent`, `handleWebhook`, and `receiveWebhook`.
- Provider/public event payload reads from `request.json()`, `request.text()`, `request.arrayBuffer()`, `req.body`, `req.rawBody`, framework body-parser state, raw payload variables, and provider signature headers.
- Provider signature/header families including Stripe, GitHub, Svix/Clerk, Slack, Twilio, SendGrid, Mailgun, Shopify, Paddle, PayPal, Razorpay, Discord, and generic HMAC webhook signatures.

## Reportable Sinks

- Database create, update, upsert, delete, insert, patch, or set operations.
- Billing, payment, subscription, invoice, refund, checkout, customer, connected account, account, user, membership, organization, project, repository, installation, issue, workflow, provider, integration, API key, session, or token mutation.
- Queue, worker, job, scan, report, export, notification, email, SMS, cache, CDN, deploy, storage, signed URL, provider API, or internal API actions.
- Event routing or provider callback processing helpers that perform downstream side effects.

## Valid Protections

- Official provider signature verification before parsing or processing, such as Stripe `constructEvent` with raw body and `Stripe-Signature`, GitHub `Webhooks.verify` or HMAC SHA-256 with timing-safe compare, Svix/Clerk `Webhook.verify`, Slack timestamped HMAC, Twilio `validateRequest`, SendGrid/Mailgun/Shopify/PayPal/Discord/Paddle/Razorpay provider verification, or validated internal HMAC/JWT/mTLS callbacks.
- Raw request body preserved for providers that require raw-body verification.
- Verification failure returns or throws 400/401/403 before any side effect.
- Timestamp or replay freshness checks where the provider protocol requires them.
- Event ID idempotency/dedupe before duplicate side effects for retryable provider webhooks.
- Provider object IDs mapped to server-owned tenant, customer, organization, repository, or project records before mutation when boundary risk exists.
- Routes that only acknowledge with 200/204 and perform no side effect.
- Docs, tests, fixtures, examples, generated files, migrations, seeds, local development webhook fixtures, and utility-only verifier modules.

## Invalid Protections

- Checking only `event.type`, provider fields, user agent, IP allowlist, `Referer`, `Origin`, CORS, CSRF, rate limits, request schemas, comments, TODOs, logging, or monitoring.
- Shared secret query/body/header values, API key headers, `requireAuth`, user sessions, or normal user authentication for public provider webhooks when provider signature verification is absent.
- `request.json()`, `JSON.parse`, `express.json`, or body-parser mutation before raw-body verification for providers that require the raw request body.
- Verification after database writes, queue jobs, provider calls, cache invalidation, billing/account updates, storage actions, or internal workflow work.
- Signature header read but not verified, imported verifier unused, ignored verification result, missing `await`, catch-and-continue, non-timing-safe HMAC comparison, SHA1-only GitHub verification, hardcoded webhook secret, public env webhook secret, wrong secret/header, middleware matcher misses, or unresolved helper treated as high-confidence proof.
- Idempotency/dedupe without signature verification, or signature verification without idempotency before duplicate side effects where provider retries are expected.

## Corpus

- 60 positive fixtures.
- 35 negative fixtures.
- 15 manual-review fixtures.

The corpus lives in `tests/audit/unit/audit-v2/webhook-signature-detector-v2.test.ts` and covers Stripe, GitHub, Svix/Clerk, Slack, Twilio, SendGrid, Mailgun, Shopify, PayPal, Discord, generic HMAC/internal callbacks, body-parser ordering, ignored and late verification, replay/idempotency, middleware misses, hardcoded/public webhook secrets, provider callbacks, safe files, no-side-effect acknowledgements, and unresolved helper manual-review cases.

## Evidence

Findings include `ruleId`, `surface`, `surfaceType`, `provider`, `webhookSignal`, `sideEffect`, `missingControl`, `problem`, `evidence`, `severity`, `confidence`, `file`, `line`, and `recommendation`.

Evidence must not include raw webhook secret values, signature values, or full webhook payload contents.

## Duplicate Boundary

P09 owns provider/internal webhook endpoint authenticity, raw-body signature verification, verification ordering, timing-safe comparison, replay/timestamp checks where required, and idempotency before duplicate side effects.

P04 owns normal user/private route authentication. P05 owns server action authentication. P06 owns object ownership after identity/auth context. P08 owns admin authorization. P10 owns trusting client-supplied privilege or scope claims. P12 owns abuse throttling and resource caps. P13 owns raw error responses. P14 owns logging webhook payloads, signatures, or secrets. P15 owns Supabase service-role misuse. P16 owns response headers. P17 owns prompt-injection exposure. P18 owns unsafe redirects. P19 owns raw SQL construction. P21 owns tenant, customer, provider, repository, and installation mapping after authenticity. P01, P02, P03, and P11 own secrets, public exposure, env hygiene, and upload issues.
