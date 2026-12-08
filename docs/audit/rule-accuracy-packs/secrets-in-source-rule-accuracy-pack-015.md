# Rule Accuracy Pack 015: Secrets in Source / Hardcoded Credential Detector

Detector: P01-V2
External rule ID: SEC-SECRETS-SOURCE-001

P01 reports credible literal secrets committed in source, configuration, CI/CD,
IaC, Docker, scripts, manifests, and similar repository artifacts. It must not
be a noisy "variable name contains key/secret/token" rule.

## Core Finding Condition

Report only when both are true:

1. A repository artifact contains a literal value that credibly looks like a
   secret, credential, token, password, private key, signing secret, connection
   string, service account credential, registry token, cloud credential, or
   provider credential.
2. The value is not clearly a placeholder, documentation-only fake, public
   identifier, safe generated fixture, test-only dummy value, or reference to an
   environment variable or secret manager.

## Reportable Signals

- Provider-specific formats such as Stripe secret keys, GitHub tokens, Slack
  tokens, SendGrid keys, AWS access keys, npm tokens, OpenAI-compatible keys,
  Anthropic keys, and Supabase service-role JWT-like values.
- Private key and service account material, including PEM/OpenSSH/PGP private
  key blocks and service account JSON private keys.
- Credential-bearing URIs such as database, Redis, MongoDB, Postgres, MySQL, and
  Basic Auth URLs with passwords.
- Authorization Bearer or Basic headers with literal credential values.
- Sensitive assignments whose names and values together indicate a real secret,
  including signing, JWT, session, cookie, CSRF, webhook, encryption, OAuth,
  SMTP, registry, cloud, and API provider secrets.
- CI/CD, Docker, Terraform, Kubernetes, Helm, and package-manager files that
  assign literal secret values.

## Suppressions

P01 must stay quiet for:

- Environment-variable references such as `process.env.SECRET`,
  `import.meta.env.SECRET`, `env("SECRET")`, `os.environ["SECRET"]`,
  `System.getenv("SECRET")`, and CI expressions like `${{ secrets.SECRET }}`.
- Secret-manager references such as AWS Secrets Manager, Vault, SSM Parameter
  Store, GCP Secret Manager, Azure Key Vault, Doppler, and 1Password.
- Placeholders, masked values, empty/null/undefined values, and obvious example
  strings.
- Public identifiers such as publishable Stripe keys, public Firebase client
  config, OAuth client IDs, analytics IDs, public URLs, site keys, Sentry DSNs
  without secret auth, UUIDs, checksums, hashes, and lockfile integrity values.
- Docs, tests, fixtures, examples, generated files, migrations, and seeds when
  the values are clearly fake or only define field names/patterns.

## Duplicate Boundaries

- P03 Env Ignore owns committed or insufficiently ignored env-file hygiene. P01
  owns actual secret values in source/config/env-like files.
- P02 Public Exposure owns public/static/client-reachable exposure. P01 owns the
  hardcoded secret value when that distinct risk is useful and non-duplicative.
- P13 Raw Error Returned owns runtime error/debug disclosure.
- P14 Sensitive Logs owns secrets written to server logs.
- P17 Prompt Injection owns untrusted content influencing privileged LLM
  workflows.
- P19 Raw SQL owns unsafe query construction.
- P04, P06, P08, P10, P12, P18, and P21 own authentication, authorization,
  abuse-throttling, redirect, and SaaS boundary issues.

## Evidence Rules

Findings must include `ruleId`, `secretType`, `secretSignal`,
`exposedValuePreview`, `context`, `problem`, `evidence`, `severity`,
`confidence`, and `recommendation`.

Findings must never include a full secret. Evidence may include only a redacted
preview, provider/type, or safe fingerprint.
