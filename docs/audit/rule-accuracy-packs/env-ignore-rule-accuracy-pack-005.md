# Rule Accuracy Pack 005: Environment File Ignore Detector

## Scope

P03-V2 detects unsafe environment-file repository hygiene. It reports real env
files that are committed, trackable, insufficiently ignored, or accidentally
re-included by `.gitignore` rules.

This is not a generic secret scanner. Secret-value detection remains owned by
the secret leakage detectors. P03 focuses on whether real env files can enter
source control.

External rule ID: `SEC-SECRETS-ENV-IGNORE-001`

## Finding Condition

Report when a sensitive env file or env-file reference is not effectively
protected by `.gitignore`, including:

- repository-visible `.env`, `.env.local`, `.env.production`, `.env.prod`, or
  `.env.secrets`
- `.envrc` exporting secrets or loading real env material without ignore
  coverage
- tooling references such as Docker Compose `env_file`, package scripts,
  `dotenv`, or deployment commands that point at real env files
- `.gitignore` patterns that only cover some env files
- unsafe unignore rules such as `!.env`, `!.env.local`, or `!.env.production`
- `.dockerignore`, `.npmignore`, or `.vercelignore` rules without matching
  `.gitignore` source-control protection
- nested app/package env files not covered by root or local ignore rules

## Non-Findings

Do not report:

- placeholder-only `.env.example`, `.env.sample`, `.env.template`, or
  `.env.schema`
- docs, README text, tests, fixtures, and generated examples that only mention
  env filenames
- `.gitignore` using `.env*` or `**/.env*` with safe template unignore rules
- package scripts that copy `.env.example` to `.env` when `.env` is ignored
- Docker Compose references to `.env` when `.env` is ignored
- CI secret expressions such as `${{ secrets.API_KEY }}`

## Valid Protections

Valid protection must be source-control protection:

- `.env*`
- `**/.env*`
- package-local `.gitignore` rules that cover nested env files
- safe exceptions only for templates, such as `!.env.example`,
  `!.env.sample`, `!.env.template`, or `!.env.schema`

`.dockerignore`, `.npmignore`, `.vercelignore`, README warnings, comments, CI
secret configuration, and the existence of a secret scanner do not suppress P03
when real env files remain git-trackable.

## Severity

- Critical: repository-visible real env file appears to contain production
  credentials, database URLs, private keys, API keys, tokens, payment keys, or
  admin credentials.
- High: sensitive env file is trackable, sensitive env file is explicitly
  unignored, production/staging env file is referenced without ignore coverage,
  or monorepo env files are uncovered.
- Medium: ignore rules appear intended but incomplete or ineffective, such as
  `.env` only, `env`, `*.env`, or `.env/`.
- Low/manual review: unusual env-like file names, `.envrc` loader behavior,
  parent-directory env references, or sample/template app paths are ambiguous.

## Evidence

Findings should include:

- external rule ID
- env file path
- ignore/reference evidence
- problem
- recommendation
- file and line from the detector result

The evidence should explain why `.gitignore` does or does not protect the real
env file. It should not include real user-specific emails, account IDs,
repository IDs, organization IDs, installation IDs, or local absolute paths.

## Duplicate Boundary

P03 owns env-file source-control hygiene. P01 owns actual hardcoded secret
values regardless of file type. P02 owns public browser environment exposure.
P15 owns proven Supabase service-role client reachability.

If `.env.example` contains a real-looking API key but the file is otherwise a
safe template, P03 should produce only low-confidence manual review or stay
silent when a more specific secret detector owns the confirmed value finding.

## Regression Policy

- false positives become negative regression fixtures
- false negatives become positive regression fixtures
- ambiguous real-world cases become manual-review fixtures
- fixture scenarios should preserve the bug shape without user-specific data
- regressions must assert expected finding/no-finding behavior
