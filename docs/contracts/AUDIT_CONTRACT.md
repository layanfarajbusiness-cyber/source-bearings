
⸻

Procli Audit V2 Contract

From Zero to Hero

1. What Audit V2 Is

Procli Audit V2 is a scoped static-analysis audit engine for modern SaaS and web applications.

Its job is not to behave like a generic linter. Its job is to answer a much more practical question:

“Which supported Procli risk patterns were detected, how strong is the evidence, and which findings need review or remediation before launch?”

Audit V2 focuses on the mistakes that commonly appear in early SaaS products, vibe-coded apps, AI-generated codebases, fast MVPs, and projects built with Next.js, Supabase, Prisma, Stripe, AI providers, email providers, file uploads, server actions, API routes, and environment-based configuration.

The engine must be practical, strict, and hard to fake. It should not only say that a risk exists. It must explain what is wrong, why it happened, what to fix first, and what the detector’s limitations are.

The audit command should help a builder prioritize supported static-analysis findings while stating what remains outside scope.

It should tell them:

“These are detected issues within Procli’s current scope. Review and fix them in this order.”

⸻

2. Core Promise

Audit V2 must always run the full contracted pattern registry.

It must never claim “Audit V2” if it only runs some detectors, a legacy runner, or a disconnected internal path.

The real command must prove that it ran the contract.

The CLI command is:

npm run dev -- audit --path <project-path>

When findings exist, the output should clearly show:

Procli Audit V2
Scanned X file(s).
Found Y finding(s) across Z file(s).
N launch-blocking finding(s).
Contract coverage: 20 pattern(s) checked.
Top launch blockers
...
Run with --json for full machine-readable evidence.

When no findings exist, the output should clearly show:

Procli Audit V2
Scanned X file(s).
Found 0 finding(s) across 0 file(s).
0 launch-blocking finding(s).
Contract coverage: 20 pattern(s) checked.
No supported Procli patterns were detected within the current static-analysis scope.

This is important. A zero-finding audit must be explicit about scope and must not imply that the repository is secure.

⸻

3. The 20 Contracted Patterns

Audit V2 must check exactly these contracted launch-risk patterns.

P01-V2 detects hardcoded secrets in source code.

P02-V2 detects public environment secret leaks, especially secrets exposed through NEXT_PUBLIC_ or similar public variables.

P03-V2 detects environment files that are not protected by .gitignore.

P04-V2 detects private routes or pages that appear accessible without authentication.

P05-V2 detects server actions that can run without server-side authentication.

P06-V2 detects IDOR risks, where a request-controlled object ID is used without ownership, tenant, organization, account, or workspace scoping.

P07-V2 detects writes to storage without runtime input validation.

P08-V2 detects admin routes without a trusted admin role check.

P09-V2 detects payment or provider webhooks that process request bodies without signature verification.

P10-V2 detects server logic that trusts role, plan, subscription, or entitlement values coming from the client.

P11-V2 detects file uploads without type, size, MIME, extension, or storage validation.

P12-V2 detects expensive provider actions without rate limits, quotas, abuse controls, or idempotency where relevant.

P13-V2 detects raw internal errors returned to the client.

P14-V2 detects sensitive console logs that may expose secrets, tokens, broad request objects, user data, payment data, or auth data.

P15-V2 detects Supabase service role or admin clients reachable from client-side code.

P16-V2 detects missing security headers in Next/Vercel-style configuration.

P17-V2 detects AI prompt-injection risk, especially when untrusted user content is mixed with system behavior without separation or guardrails.

P18-V2 detects unsafe user-controlled redirects.

P19-V2 detects raw SQL interpolation or unsafe raw SQL construction.

P21-V2 detects SaaS access-control boundary gaps, including unsafe installation binding, scan execution, server filesystem scan input, internal response data, same-origin gaps, or admin/beta boundary mistakes.

These 20 patterns are the Audit V2 contract. Adding more patterns later is allowed, but silently reducing or bypassing contracted patterns is not allowed.

⸻

4. Severity and Launch-Blocking Logic

Audit V2 must be launch-oriented.

A finding is launch-blocking when it can directly expose secrets, bypass authentication, bypass authorization, expose another user’s data, corrupt production data, abuse expensive providers, process forged webhooks, or leak sensitive internal details.

Critical findings should almost always block launch. Examples include hardcoded secrets, public secret leaks, webhook signature failures, service role exposure, and IDOR.

High findings usually block launch. Examples include missing auth, missing admin authorization, unvalidated writes, and provider calls without abuse controls.

Warnings are important but may not block launch alone. Examples include sensitive console logs or configuration weaknesses depending on context.

Low-confidence findings are review-required. They should not pretend to be certain. If the detector suspects a private route but auth might be in middleware or layout, it should mark the confidence honestly.

The engine must be strict, but it must not exaggerate. False certainty damages trust.

⸻

5. Finding Contract

Every finding must be useful by itself.

A finding must include the pattern ID, pattern name, status, severity, confidence, file path, line number, title, explanation, cause, fix guidance, limitations, launch-blocking status, and supporting evidence where available.

A bad finding says:

Potential security issue detected.

A good finding says:

The route writes request body data to storage without runtime validation.
This likely happened because the endpoint was built around the happy path and trusted req.json() directly.
Validate the request body with a runtime schema before calling the database write.
Limitations: This pattern may miss validation hidden inside deeply wrapped helper functions.

Every finding must answer four questions:

What is wrong?

Why did this happen?

What should I do?

What are the limitations of this detection?

If a finding does not include actionable fix guidance, it is not good enough.

If a finding does not include limitations, the report is incomplete.

If a finding prints raw secrets, the report is unsafe.

⸻

6. Reporting Contract

The report must help the user act.

The CLI report should not dump a chaotic list of issues. It should prioritize launch blockers and group them by file.

The report should show the scan summary first. Then it should show the highest-risk files. For each file, it should explain the risk, list the problems, show the fix order, and show the related pattern IDs.

The report should be written for a real builder under pressure. It should not sound academic.

Good report style:

Top launch blockers
1. src/app/api/admin/users/route.ts
   Risk: Admin API route has 3 launch-blocking risks: missing auth guard, missing admin role check, unvalidated input before write.
   Problems: missing auth guard, missing admin role check, unvalidated input before write.
   Fix order:
   1) Add server-side authentication before reading data or executing the action.
   2) Add admin role authorization from a trusted server-side source.
   3) Validate request input with a runtime schema before writing to storage.
   Patterns: P04-V2, P07-V2, P08-V2

The CLI report must clearly separate launch-blocking findings from non-blocking findings and low-confidence review items.

The command must also support JSON output for automation, CI, future dashboards, HTML reports, and audit history.

⸻

7. JSON Output Contract

The JSON output must be stable enough for machines to use.

It should include the root directory, scanned file count, finding count, launch-blocking count, grouped findings, raw findings, and the Audit V2 contract summary.

The contract summary must include how many patterns ran, which pattern IDs ran, and how many findings were produced.

This is essential because future Procli features will depend on it, such as CI gates, saved audit history, HTML export, fix planning, dashboards, quality scoring, and trend analysis.

The JSON output should not expose raw secrets. If evidence includes secrets, they must be redacted.

⸻

8. Engine Architecture

Audit V2 should be built in layers.

The scanner reads project files and ignores irrelevant output such as node_modules, .next, dist, and build artifacts. It must preserve relative paths and file content so detectors can produce useful evidence.

The classifier assigns file roles such as API route, page, server action, client component, service file, middleware, config file, environment file, auth config, and upload route. Detectors should use these roles instead of blindly scanning every file.

The pattern registry is the canonical source of truth. It must contain the contracted detectors. The real command must use this registry. There must not be a hidden legacy path that claims Audit V2 while running something else.

The detector layer contains the individual pattern detectors. Each detector should focus on one risk. It should return clear evidence and avoid broad matching where deeper analysis is required.

The deep analysis layer is used for high-risk patterns. This includes AST analysis, taint analysis, control-flow analysis, import graph analysis, client reachability checks, and service-layer ownership reasoning.

The reporting layer transforms raw detection results into human-readable findings with what, why, fix, limitations, severity, confidence, and launch-blocking status.

The quality layer scores the engine. It must not reward fake quality. It must check registry coverage, benchmark coverage, false positives, report completeness, runner integration, deep analysis usage, and redaction.

⸻

9. High-Risk Detector Rules

High-risk detectors must not be built only with naive regex.

P06, IDOR, must understand the difference between authentication and ownership. A user being logged in is not enough. The lookup must be scoped by user, owner, tenant, organization, workspace, account, or another trusted ownership condition.

This is unsafe:

const user = await requireUser();
const document = await prisma.document.findUnique({
  where: { id: params.id },
});

This is safer:

const user = await requireUser();
const document = await prisma.document.findFirst({
  where: {
    id: params.id,
    userId: user.id,
  },
});

P07, write validation, must detect request body data flowing into a database write without schema validation. It should recognize validation in helper functions, but it must not assume validation exists just because the file imports something from a validation folder.

P10, client-trusted role or plan, must detect when server logic trusts role, plan, subscription, entitlement, or admin values from request body, query parameters, headers, cookies, or client-submitted input.

P12, expensive provider action, must detect provider calls before rate limits, quotas, abuse controls, or idempotency checks. This includes AI calls, email sends, SMS sends, payment actions, refunds, transfers, and checkout sessions.

P15, Supabase service role client boundary, must detect whether a service role or admin client is reachable from client-side code. It should not simply search for the words “service role.” It must reason about client reachability and imports.

P09, webhook signature verification, must only fire when a webhook-like route processes payment or provider event data without signature verification. It must not punish generic non-payment webhooks unless the pattern is intentionally expanded later.

⸻

10. False-Positive Protection

Audit V2 must be strict, but it must not punish code that uses supported safety controls.

The engine must not flag a public Supabase anon key as a secret. The anon key is designed to be public when protected by RLS and correct backend rules.

The engine must not flag a Stripe publishable key as a secret. pk_ keys are meant for the client. sk_ keys are not.

The engine must not flag a server-only OpenAI wrapper as client exposure if it is not reachable from client code.

The engine must not flag private pages when middleware clearly protects those paths.

The engine must not flag validation when validation is correctly performed in a helper before the write.

The engine must not flag ownership checks when the service layer scopes records by user, owner, tenant, organization, workspace, or account.

The engine must not flag rate limits when they are performed through an imported utility before the expensive provider call.

The engine must not flag internal error logging when the client receives a generic error response.

The engine must not flag AI routes when system and user messages are clearly separated and user content is treated as data.

False positives are not minor. In an audit tool, false positives destroy trust. Negative-control fixtures with supported safety controls must stay at zero findings.

⸻

11. Quality Score Contract

The quality score must be impossible to fake.

Audit V2 must not receive a 9+ score just because detectors exist. It must only receive 9+ when the whole system proves it is working.

The score must depend on registry coverage, positive benchmark coverage, secure false positives, report completeness, runner integration, deep analysis usage, and redaction.

The engine cannot receive 9+ if the registry does not run every contracted detector.

It cannot receive 9+ if the realistic vulnerable benchmark does not detect all contracted patterns.

It cannot receive 9+ if negative-control benchmarks produce false positives.

It cannot receive 9+ if reports do not include limitations.

It cannot receive 9+ if findings do not include actionable fix guidance.

It cannot receive 9+ if the real command does not run the canonical contracted registry.

It cannot receive 9+ if high-risk detectors do not prove AST, taint, control-flow, import-boundary, ownership, or client-reachability analysis.

It cannot receive 9+ if reports print unredacted secrets.

An 8.9 is not “basically 9.” If a hard gate fails, the score must stay below 9.

⸻

12. Benchmark Contract

Audit V2 must be tested against several kinds of fixtures.

The synthetic contract benchmark proves that every pattern can fire and that the negative-control version produces no supported findings. Its file path still contains `all-17` for compatibility.

The realistic SaaS benchmark proves that the engine works against a more believable project shape, not just isolated snippets.

The false-positive hardening fixture proves that code with supported safety controls does not get punished.

The reference real-world batch proves that the engine handles multiple real safety-control styles, including middleware auth, service-layer ownership, helper validation, server-only AI wrappers, public anon keys, publishable Stripe keys, webhook verification, and generic client error responses.

The adversarial vulnerable batch proves that weak regex is not enough. It should include disguised vulnerabilities such as service-layer IDOR, raw body webhooks without signature verification, hidden unvalidated writes, client-trusted plans, expensive provider calls without rate limits, service role leakage through client imports, and hardcoded secrets hidden inside config objects.

Each fixture has a purpose. Do not add fixtures randomly. Every fixture must expose a specific weakness or protect a specific behavior.

⸻

13. Regression Gate

Before every commit that touches Audit V2, run:

npm run audit:v2:quality
npm run test

The audit quality command must run typecheck, Audit V2 unit tests, the synthetic contract benchmark, realistic SaaS benchmark, false-positive hardening fixture, reference real-world batch, and the quality score gate.

The package script should include:

{
  "scripts": {
    "audit:v2:quality": "npm run typecheck && npm run test -- tests/unit/audit-v2 && npm run test -- tests/benchmarks/audit-v2/all-17-contract-detectors-benchmark.test.ts && npm run test -- tests/benchmarks/audit-v2/realistic-saas-17-pattern-benchmark.test.ts && npm run test -- tests/quality/audit-v2/audit-v2-false-positive-hardening-fixture.test.ts && npm run test -- tests/quality/audit-v2/audit-v2-secure-realworld-batch-1.test.ts && npm run test -- tests/quality/audit-v2/audit-v2-quality-score-gate.test.ts"
  }
}

When adversarial vulnerable batches become stable, they should also be included in this command.

A change is not done because one targeted test passed. A change is done when targeted tests, Audit V2 quality gates, and the full test suite pass.

⸻

14. Continual Improvement Model for the Audit Command

The audit command should improve through a controlled, evidence-based cycle. It should not improve through random detector edits.

The improvement process starts with a real weakness. A weakness can be a missed vulnerability, a false positive, unclear reporting, weak evidence, poor fix guidance, bad grouping, poor confidence, missing redaction, or a quality score that can be tricked.

Every improvement should begin by asking:

What did the engine get wrong?

There are only a few valid answers.

It missed a real vulnerability.

It flagged secure code.

It gave unclear guidance.

It gave the wrong severity.

It gave the wrong confidence.

It grouped findings poorly.

It leaked sensitive evidence.

It passed quality score without real proof.

It failed to run the real registry.

It broke an existing fixture.

Once the weakness is identified, create a failing test first. Do not fix first. The test proves the weakness exists and prevents it from coming back.

If the issue is a false negative, add a vulnerable fixture or unit test that should be detected.

If the issue is a false positive, add a secure fixture or unit test that must return zero findings.

If the issue is report quality, add a test that checks what, why, fix, limitations, and evidence.

If the issue is command integration, add a test that runs the real runAuditCommand, not only the detector.

If the issue is quality scoring, add or update the quality score gate.

After the failing test exists, improve the smallest layer that owns the problem.

Do not fix a detector in the reporter.

Do not fix a registry issue in a fixture.

Do not fix a false positive by silencing the whole pattern.

Do not fix a benchmark by weakening the expected results.

Improve the scanner only when files are not being read correctly.

Improve the classifier only when file roles are wrong.

Improve the detector only when detection logic is wrong.

Improve the deep analysis layer only when regex cannot reason safely.

Improve the reporter only when output is unclear or incomplete.

Improve the quality score only when the scoring model itself is weak.

Improve the fixtures only when the fixture is unrealistic, broken, or no longer represents the intended risk.

After the fix, run the smallest relevant test first. Then run the blast-radius tests. Then run the full Audit V2 quality gate. Then run the full test suite.

The continual improvement loop is:

Find weakness
Write failing test
Fix smallest responsible layer
Run targeted test
Run Audit V2 quality gate
Run full test suite
Commit
Add the lesson to future benchmark design

⸻

15. What to Improve Continually

The first continual improvement area is detector accuracy.

Each detector should become better at separating real risks from safe patterns. The goal is not more findings. The goal is better findings.

A detector improves when it catches a real hidden risk without increasing false positives.

A detector gets worse when it catches more things but starts punishing code that uses supported safety controls.

For P06, improvement means better request-ID-to-query ownership tracking, better service-layer analysis, better tenant scoping recognition, and better support for ORMs beyond Prisma and Supabase.

For P07, improvement means better tracking of request body data into writes across helper functions and validation wrappers.

For P09, improvement means better webhook sequence modeling: raw body, signature header, provider verification, then event processing.

For P10, improvement means better taint tracking from client-submitted role, plan, subscription, or entitlement data into server decisions.

For P12, improvement means better control-flow proof that rate limits or quotas happen before expensive provider calls.

For P15, improvement means stronger client reachability analysis across imports, barrels, shared utilities, and monorepo packages.

The second continual improvement area is fixture realism.

The engine should gradually be tested against more realistic app shapes. Add fixtures for multi-tenant SaaS, marketplace apps, admin dashboards, AI tools, upload-heavy apps, Stripe customer portals, Supabase RLS projects, Prisma service-layer projects, monorepos, and apps with middleware-based auth.

The third continual improvement area is reporting.

The audit report should become more useful over time. Improve risk summaries, fix order, evidence clarity, confidence explanation, grouping, JSON structure, and future HTML/Markdown exports.

The fourth continual improvement area is quality scoring.

The score should become harder to fake over time. If the engine finds a way to look good while missing real risks, add a new hard gate. The quality score must follow the engine’s maturity, not flatter it.

The fifth continual improvement area is CI readiness.

The command should eventually support CI mode with proper exit codes. A launch-blocking finding should fail CI. A zero-finding audit should pass CI for Procli’s supported scope only and must not be read as proof that the repository is secure. Internal audit errors should return a separate exit code.

The sixth continual improvement area is baseline management.

Eventually, teams should be able to accept known findings temporarily while preventing new launch blockers. Baselines should expire and should never become a way to permanently hide risk.

⸻

16. What Must Not Change During Improvement

Do not reduce the contracted pattern registry.

Do not bypass the canonical registry.

Do not remove negative-control fixtures because they are hard to satisfy.

Do not lower the quality score gate to make the engine look better.

Do not mark false positives as acceptable if they are in negative-control benchmark fixtures.

Do not remove limitations from findings.

Do not remove fix guidance.

Do not print raw secrets.

Do not treat authentication as ownership.

Do not treat public keys as private secrets.

Do not treat middleware auth as valid unless the route is actually covered.

Do not treat client-submitted role or plan as trusted.

Do not treat expensive provider calls as safe without rate limits, quotas, abuse controls, or idempotency where relevant.

Do not make detectors pass only because a fixture has a specific file name.

The engine must improve by becoming more correct, not by making the tests easier.

⸻

17. Definition of Done

An Audit V2 change is done only when all relevant targeted tests pass, the Audit V2 quality gate passes, and the full test suite passes.

The minimum final commands are:

npm run typecheck
npm run audit:v2:quality
npm run test

Before commit, review:

git status --short

Then commit with a specific message:

git add package.json src tests
git commit -m "Harden Audit V2 <specific area>"

Good commit messages are specific:

Harden Audit V2 webhook signature detection
Harden Audit V2 IDOR service-layer detection
Add Audit V2 reference real-world batch
Add Audit V2 quality score gate

Bad commit messages are vague:

fix stuff
update audit
changes

⸻

18. Honest Product Standard

Audit V2 is not a replacement for a full manual penetration test.

It is not a guarantee that the app is secure.

It is a scoped launch-risk audit engine designed to catch supported common and dangerous mistakes before a product goes public.

Zero findings mean only that no supported Procli patterns were detected within the current static-analysis scope. That result is not proof that the repository or product is secure.

The best version of Audit V2 is not the one that produces the most findings.

The best version is the one that finds real supported risks, avoids punishing code that uses supported safety controls, explains the risk clearly, gives practical fix order, protects secrets, works in CI, and cannot fake its quality score.

That is the contract.
