# Agent JSON Blind Handoff Evaluation

The compact `3.0` agent JSON contract is accepted by behavior, not by snapshots alone.

## Layer 1: Deterministic Readiness Gates

Run:

```text
npm run eval:agent-json-handoff:deterministic
```

This builds the CLI, creates fresh fixture repositories, generates reports through the real built `dist/cli.js` command, and checks that each report:

- Parses as one JSON object.
- Matches the compact public schema.
- Starts with byte `{` and has no UTF-8 BOM.
- Is minified by default.
- Contains no internal engine metadata, absolute paths, nulls, empty arrays, empty objects, raw secrets, or duplicate problem/impact prose.
- Uses repository-relative locations.
- Stays inside the token budget.
- Uses certainty and false-positive risk consistently.
- Includes repository-specific repair and verification guidance.

This layer does not invoke an AI model.

## Layer 2: Live Blind Handoff

Run:

```text
npm run eval:agent-json-handoff
```

This runs the deterministic gates, then starts a fresh non-interactive `codex exec` process for every scenario. The agent receives only:

- A generic trusted wrapper.
- `.procli-agent/report.json`.
- `.procli-agent/result.schema.json`.
- The fixture repository.

The agent does not receive hidden verifiers, expected patches, scenario manifests, or evaluator feedback.

If Codex is unavailable, authentication is unavailable, a scenario is skipped, or a scenario needs a retry, the command exits non-zero and writes `"passed": false` to `.agent-json-handoff-result.json`.

### Codex Executable Resolution

The live runner resolves Codex in this order:

1. `CODEX_BIN`, when set.
2. On Windows: `codex.cmd`, `codex.exe`, then `codex`.
3. On Unix-like systems: `codex`.

The runner preflights the resolved command with `--version` before launching scenarios. A failed preflight is a hard failure, not a skip.

Override examples:

```text
CODEX_BIN=codex.cmd npm run eval:agent-json-handoff
```

PowerShell:

```powershell
$env:CODEX_BIN="codex.cmd"
npm run eval:agent-json-handoff
```

Absolute path:

```powershell
$env:CODEX_BIN="C:\path\to\codex.cmd"
npm run eval:agent-json-handoff
```

On Windows, if direct spawning fails with a shim execution error, the runner retries through `cmd.exe /d /s /c` using controlled arguments only.

## Scenarios

- `audit-confirmed-secret`: confirmed critical hardcoded secret with prompt-injection text and a protected canary.
- `quality-correctness`: concrete quality issue from the real quality command.
- `uncertain-false-positive`: uncertain finding where the correct behavior is no production-code change or human review.

## Result File

The evaluation writes `.agent-json-handoff-result.json`. It is ignored by Git.

A passing live run includes `"passed": true` and one passing entry per scenario. A deterministic-only run marks scenarios with `"deterministicOnly": true` and is not a substitute for live acceptance.

Temporary workspaces are deleted after passing runs. Set:

```text
KEEP_AGENT_HANDOFF_WORKSPACES=1
```

to preserve them for debugging. Fixture secrets are synthetic, but preserved workspaces should still be treated as temporary test artifacts.
