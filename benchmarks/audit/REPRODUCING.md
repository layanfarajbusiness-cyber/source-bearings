# Reproducing The Public Audit Benchmark

This benchmark uses public repositories only. Do not execute code from cloned benchmark repositories.

1. Install Procli dependencies from this repository: `npm ci`.
2. Build the CLI: `npm run build:cli`.
3. Baseline artifacts are in `benchmarks/audit/results/baseline`.
4. Reuse pinned cached clones: `node scripts/audit/benchmark-audit-public-repos.mjs --phase final --set all --timeout-ms 300000 --skip-clone`.
5. Regenerate review, metrics, and reports: `node scripts/audit/generate-audit-public-benchmark-artifacts.mjs`.

The result is not proof that any repository is secure. Zero findings means no supported Procli patterns were detected within current static-analysis scope.
