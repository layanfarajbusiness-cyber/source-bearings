# Rule Accuracy Pack 009: Open Redirect / Unsafe Redirect Target Detector

Internal detector ID: `P18-V2`
External rule ID: `SEC-WEB-OPEN-REDIRECT-001`

## Purpose

P18 reports only when a user-controlled redirect destination reaches a redirect, navigation, Location, callback, rewrite, or forward sink without safe destination validation before the sink. It must not become a generic "redirect exists" rule.

## Reportable Sources

- Redirect-like query, body, form, route, cookie, header, OAuth/OIDC/SAML, or state fields such as `next`, `returnTo`, `returnUrl`, `redirect`, `redirectUrl`, `redirect_uri`, `callbackUrl`, `continueUrl`, `destination`, `url`, `target`, `goto`, `path`, `state`, `RelayState`, and `fwd`.
- `Referer`, `Origin`, `Host`, `X-Forwarded-Host`, and `X-Return-To` when used to build or choose a redirect target.
- Magic-link, password-reset, signup, login, invite, checkout, and post-auth return targets.
- Client-side URL/query values used for automatic browser navigation.
- Stored profile, tenant, branding, shortlink, or user-managed redirect URLs used automatically.

## Reportable Sinks

- Next.js `redirect`, `permanentRedirect`, `NextResponse.redirect`, `NextResponse.rewrite`, and `Response.redirect`.
- Express, Fastify, Koa, Hono, Nest, Remix, and common framework redirect helpers.
- 3xx `Location` headers.
- `window.location`, `location.href`, `location.assign`, `location.replace`, `router.push`, `router.replace`, `navigate`, and `history.pushState`.
- OAuth/provider redirect URL construction and post-login redirect helpers.
- Server forwards or rewrites that can route users to arbitrary internal/admin paths.

## Valid Protections

- Constant internal routes and fixed framework redirect config.
- Server-side route-token maps or enum route IDs that resolve only to safe destinations.
- Enforced helpers such as `safeRedirect`, `validateRedirectUrl`, `isSafeRedirectTarget`, `isAllowedRedirect`, and `assertSafeReturnTo`.
- Strict relative-path validation that allows one leading slash and rejects `//`, backslashes, encoded slash/backslash variants, control characters, and schemes.
- URL resolution against trusted app origin with origin equality before redirect.
- Exact trusted origin/hostname allowlists from server config.
- Registered/server-configured OAuth redirect URI and signed/encrypted state mapped to server-stored destinations.
- Interstitial confirmation for external redirects.
- Middleware/helper validation only when it actually covers the route before the sink.

## Invalid Protections

- `requireAuth`, CSRF, CORS, generic input validation, string checks, trimming, encoding/decoding, parser-only `new URL`, or Zod URL-only validation.
- `startsWith("/")` without rejecting protocol-relative, encoded, backslash, control-character, and scheme bypasses.
- Substring, unanchored regex, unsafe suffix, arbitrary subdomain, or denylist-only validation.
- Comparing against request `Host` or `X-Forwarded-Host` without trusted server/proxy configuration.
- Redirecting to `Referer` without validation.
- Imported safe helpers that are unused, ignored, or applied after the sink.
- Default fallback routes when untrusted input is still preferred.
- Client-only validation before server redirect and middleware matchers that miss the route.

## Duplicate Boundaries

- P18 owns unsafe redirect destinations.
- P08 owns missing admin authorization.
- P10 owns client-supplied privilege or tenant claims.
- P06/P07 own object ownership and write validation.
- P12 owns missing throttling/resource controls.
- P17 owns prompt-injection exposure.
- P02 owns public/client data exposure.
- P01 owns actual secret leakage.
- P21 owns broader SaaS boundary workflows.

## Pack 009 Corpus

`tests/audit/unit/audit-v2/open-redirect-detector-v2.test.ts` includes:

- 50 positive fixtures for Next.js, Express, Fastify, Koa, Nest, Location headers, client navigation, auth/OAuth/SAML/invite/checkout flows, cookie/header targets, weak validation, middleware misses, shortlinks, rewrites, dangerous schemes, encoded/protocol-relative URLs, and stored redirect fields.
- 35 negative fixtures for constants, route maps, same-origin validation, exact allowlists, strict relative validation, enforced safe helpers, signed state, safe auth callbacks, interstitials, anchors, fixed route navigation, docs/tests/generated files, and safe helper implementation files.
- 10 manual-review fixtures for unresolved helpers, imported allowlists, framework auth behavior, signed cookies, internal-only services, click-only navigation, gateway/provider constraints, and tenant allowlist ambiguity.

Findings include `ruleId`, `surface`, `surfaceType`, `source`, `sink`, `redirectTarget`, `missingControl`, `problem`, evidence, severity, confidence, and recommendation.
