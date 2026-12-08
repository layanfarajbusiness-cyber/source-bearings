# Procli Audit Public Repository Benchmark

This benchmark measures Procli Audit static-analysis behavior on pinned public repositories. It does not measure whether a repository is secure.

Allowed claims:

- Procli detected supported static-analysis findings.
- Manual review classified reported findings as true positive, false positive, uncertain, out of scope, duplicate, or scanner error.
- Documented-vulnerability recall is measured only for credible public evidence that exists in the pinned commit and falls inside a currently supported Procli pattern.

Disallowed claims:

- A repository is secure because Procli found nothing.
- Unsupported vulnerability classes are false negatives.
- False discoveries are a statistical false-positive rate unless a complete negative population was enumerated.

## Reproduction

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm build:cli
node scripts/audit/benchmark-audit-public-repos.mjs --phase baseline --set all
```

The runner clones only public HTTPS repositories into `.audit-lab/public-repos`, which is ignored by git. It does not run benchmark repository package managers, scripts, tests, dev servers, migrations, Docker files, or post-install code.

Run a split:

```sh
node scripts/audit/benchmark-audit-public-repos.mjs --phase development --set development
node scripts/audit/benchmark-audit-public-repos.mjs --phase validation --set validation
node scripts/audit/benchmark-audit-public-repos.mjs --phase holdout --set holdout
```

Each run writes raw command output, parsed JSON, per-repository metadata, review templates, and a summary under `benchmarks/audit/results/<phase>/`.

## Output Contract

Important generated paths:

- `benchmarks/audit/results/<phase>/run-summary.json`
- `benchmarks/audit/results/<phase>/run-summary.md`
- `benchmarks/audit/results/<phase>/finding-review-template.json`
- `benchmarks/audit/results/<phase>/vulnerability-matrix-template.json`
- `benchmarks/audit/results/<phase>/repos/<repo-id>/stdout.txt`
- `benchmarks/audit/results/<phase>/repos/<repo-id>/stderr.txt`
- `benchmarks/audit/results/<phase>/repos/<repo-id>/security-report.json`
- `benchmarks/audit/results/<phase>/repos/<repo-id>/security-report.md`, when the Audit command generated one

No generated report should describe zero findings as proof of security. Use: "No supported Procli patterns were detected within the current static-analysis scope."
