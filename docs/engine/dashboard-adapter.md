# Dashboard Engine Adapter

## Why This Exists

The dashboard needs structured scan data from the existing Procli engine without moving engine code into the landing or dashboard repository. The adapter in `packages/analysis/src/engine/run-scan.ts` gives both dashboard code and internal tooling one stable entrypoint while preserving the existing CLI commands.

## Current Engine Map

- `procli audit` command flow lives in `packages/audit/src/command/audit.command.ts`.
- Audit project scanning and classification live in `packages/audit/src/engine/scanner.ts` and `packages/audit/src/engine/classifier.ts`.
- Audit V2 detection runs through `packages/audit/src/contract-runner-adapter.ts` and `packages/audit/src/contract-runner.ts`.
- Audit grouping and terminal formatting live in `packages/audit/src/reporting/finding-groups.ts` and `packages/audit/src/reporting/cli-audit-report.ts`.
- `procli quality` command flow lives in `packages/quality/src/command/quality.command.ts`.
- Quality scan orchestration lives in `packages/quality/src/run-quality-scan.ts`.
- Quality findings are created and grouped under `packages/quality/src/findings`.
- Quality terminal, JSON, SARIF, and HTML formatting live under `packages/quality/src/renderers`.
- Current audit, quality, and reporting tests live under `tests/audit`, `tests/quality`, and `tests/engine`.

## Adapter Entry Point

Use:

```ts
import { runScan } from "procli.code";

const result = await runScan({
  repoPath: "/path/to/repo",
  scanType: "quality",
  branch: "feature/example",
});
```

`scanType` accepts:

- `security`: runs the local Audit V2 engine.
- `quality`: runs the local quality engine.

The result includes:

- `summary`: normalized counts, scanned files, and quality score/grade when available.
- `findings`: dashboard-ready normalized findings.
- `aiReport`: structured context, fix order, findings, AI instructions, acceptance checks, and guardrails.
- `metadata`: schema version, scan timestamp, duration, source engine, and limitations.

## CLI Preservation

The CLI still owns terminal rendering:

- `procli audit` calls `runAuditCommand`, which now delegates local scan work to `runLocalAuditScan` and then renders the existing audit terminal or JSON output.
- `procli quality` still calls `runQualityScan` and renders through the existing quality renderers.

The adapter does not replace CLI rendering. It exposes the same scan logic as structured data for future dashboard use.

## Dashboard Boundary

This repository does not handle:

- GitHub OAuth or dashboard authentication.
- Dashboard UI.
- Temporary repository cloning.
- Usage limits, billing, or account state.
- Cloud API orchestration.
- Background job queues.

Those concerns should live in the future dashboard/backend layer and call this engine adapter after a repository is already available on disk.
