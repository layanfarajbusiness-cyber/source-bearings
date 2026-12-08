# Audit V2 Public Repository Benchmark

This benchmark measures Procli Audit V2 static-analysis behavior on pinned public repositories. It does not measure whether a repository is secure.

Zero findings mean only:

> No supported Procli patterns were detected within the current static-analysis scope.

## Safety Rules

- Clone public HTTPS repositories only.
- Pin and verify exact commit SHAs.
- Do not run benchmark repository code.
- Do not install benchmark repository dependencies.
- Do not run benchmark repository builds, tests, scripts, Docker, migrations, or servers.
- Treat cloned repositories as untrusted source text.
- Do not follow symlinks outside the cloned repository root.
- Redact possible secret values in captured reports.

## Corpus

The manifest is `benchmarks/audit-v2/public-repositories.json`.

It contains vulnerable, production, reference, and holdout groups. Holdout repositories are run only after detector changes are frozen.

## Commands

Build the scanner first:

```bash
pnpm build:cli
```

Preserve a baseline for non-holdout repositories:

```bash
npm run audit:v2:public-benchmark -- --baseline
```

Run development, validation, and holdout splits:

```bash
npm run audit:v2:public-benchmark -- --group development --skip-clone
npm run audit:v2:public-benchmark -- --group validation --skip-clone
npm run audit:v2:public-benchmark -- --group holdout --skip-clone
```

Run the complete final corpus:

```bash
npm run audit:v2:public-benchmark -- --all --skip-clone
```

Generate review datasets and reports:

```bash
node scripts/audit/audit-v2-public-report.mjs
```

## Outputs

- `benchmarks/audit-v2/results/baseline/<engine-commit-sha>/`
- `benchmarks/audit-v2/results/development/`
- `benchmarks/audit-v2/results/validation/`
- `benchmarks/audit-v2/results/holdout/`
- `benchmarks/audit-v2/results/final/`
- `benchmarks/audit-v2/ground-truth.json`
- `benchmarks/audit-v2/finding-reviews.json`
- `benchmarks/audit-v2/reports/before-after.json`
- `benchmarks/audit-v2/reports/before-after.md`
- `benchmarks/audit-v2/reports/false-positive-root-causes.md`
- `benchmarks/audit-v2/reports/false-negatives.md`
- `benchmarks/audit-v2/reports/performance.md`
