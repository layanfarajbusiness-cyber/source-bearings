# Procli Quality Architecture Map

This document defines the internal architecture contract for `procli quality`.

The goal is to make the engine maintainable as it grows. Contributors should be able to tell which modules are canonical, which modules are compatibility layers, and which modules are deprecated or migration-only.

## 1. Product Boundary

`procli quality` is an offline engineering quality analyzer.

It should detect and explain maintainability, TypeScript safety, testing, configuration, performance, UI quality, API/data boundary, state, and cross-file architecture issues.

It must not become `procli audit`.

Security-only checks belong to `procli audit`, not `procli quality`.

Allowed overlap:
- Quality may report missing validation boundaries as an engineering/data-contract quality issue.
- Quality may report unclear API response contracts.
- Quality may report unsafe typing around runtime data.

Not allowed:
- Secret scanning.
- Auth bypass detection.
- Payment risk detection.
- Vulnerability claims.
- Compliance/security posture scoring.
- Exploit guidance.

## 2. Canonical Runtime Flow

The canonical scan flow is:

1. CLI parses command options.
2. `packages/analysis/src/commands/quality.command.ts` handles command execution.
3. `packages/quality/src/run-quality-scan.ts` orchestrates discovery, parsing, profiling, rule execution, scoring, grouping, recommendations, and rendering preparation.
4. `packages/quality/src/quality-result.ts` defines the scan result contract.
5. Renderers convert the result into terminal, JSON, SARIF, HTML, or summary output.

Canonical entrypoints:

- `packages/analysis/src/commands/quality.command.ts` (moved out of `packages/quality` to break a package cycle; it depends on the cloud client, which `packages/quality` must not)
- `packages/quality/src/command/quality-command-options.ts`
- `packages/quality/src/run-quality-scan.ts`
- `packages/quality/src/quality-result.ts`
- `packages/quality/src/renderers/render-quality-report.ts`

No new command-level scan entrypoint should be added without updating this document and the architecture contract test.

## 3. Canonical Module Areas

### Discovery

Canonical area:

- `packages/quality/src/discovery`

Purpose:

Find project files, skip ignored/generated/binary files, and produce scan candidates.

### Parser

Canonical area:

- `packages/quality/src/parser`

Purpose:

Parse source files safely and return normalized parse results. Parser failures must not crash the scan.

### Profiler

Canonical area:

- `packages/quality/src/profiler`

Purpose:

Detect project traits such as framework, TypeScript profile, architecture style, and monorepo shape.

There is no parallel `packages/quality/src/profile` area. One existed as a deprecated
compatibility copy and was removed; do not reintroduce it.

### Project Model

Canonical area:

- `packages/quality/src/project-model`
- `packages/quality/src/rules/cross-file/project-model` where rule-specific adapters are still needed

Purpose:

Build cross-file understanding such as import graphs, route maps, API caller maps, type-shape maps, monorepo boundaries, and barrel relationships.

Long-term direction:

Rule-specific project-model helpers should gradually move toward canonical reusable project-model modules when stable.

### Rules

Canonical area:

- `packages/quality/src/rules`

Purpose:

Own rule definitions, rule metadata, rule maturity, and detection logic.

Rule categories should remain quality-focused and must not duplicate audit/security concerns.

### Scoring

Canonical area:

- `packages/quality/src/scoring`

Purpose:

Calculate believable project health scores, subscores, grade, score caps, and calibration behavior.

### Findings

Canonical area:

- `packages/quality/src/findings`

Purpose:

Create, normalize, fingerprint, dedupe, sort, and group findings.

### Recommendations

Canonical area:

- `packages/quality/src/recommendations`

Purpose:

Turn findings and groups into a senior-engineer repair order.

Recommendations must not simply sort by severity. They should consider severity, confidence, category, affected files, grouping/root cause, and repair leverage.

### Renderers

Canonical area:

- `packages/quality/src/renderers`

Purpose:

Render stable public output.

Terminal output should be action-first and bounded.

JSON output should be parseable, schema-stable, and suitable for automation.

### Baseline

Canonical area:

- `packages/quality/src/baseline`

Purpose:

Support adoption-safe baseline workflows: fingerprint a project, record its
findings, and compare a later scan against that record.

Status: implemented and integration-tested, but not exposed. The public cloud
CLI has no baseline flag, so only `baseline.types.ts` is reachable from a real
entry point today. This is an unshipped feature, not a superseded one — it has
no canonical rival. Keep it whole; wire it to a command or retire it as a
product decision, not as cleanup.

### Config

Canonical area:

- `packages/quality/src/config`

Purpose:

Load, validate, and resolve quality configuration.

## 4. Compatibility Layers

Compatibility layers are allowed only when they protect existing tests, old imports, or migration paths.

Compatibility modules must follow these rules:

1. They should re-export or adapt canonical modules.
2. They should not contain new business logic.
3. They should include a comment explaining what they wrap.
4. They should have a planned removal or stabilization decision.
5. They should not become a second source of truth.

Patterns that have already gone wrong here, and must not come back:

- `legacy-compat` rule folders holding a second generation of rules. These
  existed for typescript and structure and were removed; the surviving rule
  for each concern is the one in the category folder.
- A second `runQualityScan`. One lived at
  `packages/quality/src/runtime/engine/run-quality-scan.ts` with its own regex
  detectors and its own result types. It was deleted.
- Old rule IDs without the public dash format.
- Parallel `profile`/`profiler` naming.

Documented compatibility surface, in full:

- `packages/quality/src/quality.ts`
  - Status: compatibility/public facade.
  - Rule: may re-export or adapt canonical quality modules only.
  - Must not become a second scan orchestrator.

- `packages/quality/src/quality-compat-gate.ts`, `packages/quality/src/quality-compat-reports.ts`
  - Status: output-contract adapters for the CI gate and SARIF/HTML reports.
  - Rule: may shape a scan result into an external format only.

- `packages/quality/src/rules/code-quality/code-quality-legacy-helpers.ts`
- `packages/quality/src/rules/cross-file/cross-file-legacy-helpers.ts`
  - Status: deprecated helpers that live rules still call.
  - Rule: no new rules, rule IDs, scoring, or output behaviour here. Move
    each caller onto a canonical helper and delete the file when empty.

Anything else matching `legacy` or `compat` under `packages/quality/src` is
undocumented drift, and the architecture contract test fails on it.

Canonical scan orchestration remains only:

- `packages/quality/src/run-quality-scan.ts`

## 5. Deprecated or Migration-Only Areas

A deprecated area means:

- Do not add new logic there.
- Do not add new public contracts there.
- Do not import it from new code unless no alternative exists.
- Prefer moving callers to the canonical module.

Any deprecated path must be listed in the architecture inventory or in this document.

### Areas that were resolved, and must not return

There is no `packages/quality/src/detectors` folder. It held the signal-extraction
generation that predates the rule catalog. Nine of its modules emitted rule
IDs a shipping rule already owned (`M-002`, `M-003`, `M-008`, `M-010`,
`X-003`, `X-004`, `X-007`, `X-012`), forty-one were signal extractors no rule
consumed, and one emitted `X-009` under a title belonging to a different
rule. Its one unmigrated capability became `X-014`. The six modules the rules
actually used now live in `packages/quality/src/rules/shared/detectors`, next to
`wave3-detection-support.ts`, which is their only consumer.

There is no `packages/quality/src/graphs` folder. It duplicated
`packages/quality/src/project-model/import-graph`, down to a second `ImportGraph`,
`ImportGraphNode` and `ImportGraphEdge`. The project model is canonical:
`findImportCycles` replaces `detectCycles`, `getOrphanCandidates` replaces
`detectOrphans`, and `import-graph-resolution.ts` replaces both resolvers.

There is no `packages/quality/src/noise` folder. `noise-calibration.ts` was reached
only by the deleted runtime scanner. Noise control in the shipping pipeline
is `filterShadowFindings` plus `applyFindingQualityGate` and the display
policy — finding visibility and detection score, not post-hoc suppression.

Rule of thumb for all three: a second module that computes what a canonical
one already computes is a defect, whatever it is named.

## 6. Rule ID Direction

The preferred public rule ID format is:

`<CATEGORY>-<NUMBER>`

Examples:

- `A-001`
- `B-015`
- `D-006`
- `E-001`
- `G-004`
- `M-001`
- `P-007`
- `T-001`
- `X-004`

Legacy IDs may remain internally during migration, but public output should move toward stable documented IDs.

Rule ID normalization is a separate migration. Do not rename IDs casually because baselines, suppressions, tests, and reports depend on them.

## 7. Category Direction

Quality categories should remain stable and understandable.

Allowed category families:

- architecture / crossFile
- api / data boundary
- codeQuality
- configuration
- maintainability
- performance
- state
- structure
- testing
- typescript
- ui

Avoid creating duplicate category families unless there is a documented reason.

If old categories such as `C-*` and newer state/runtime categories overlap, document the mapping before changing IDs or behavior.

## 8. Change Rules

Before adding a new quality module area, ask:

1. Is there already a canonical area for this?
2. Is this new file an entrypoint, a helper, or a compatibility wrapper?
3. Will contributors know where the source of truth is?
4. Does this overlap with `procli audit`?
5. Does this require a public output contract update?
6. Does this require a baseline/fingerprint migration note?

## 9. Current Decision

The Phase 14 hold — document first, delete nothing — has been lifted. The
superseded generation it was protecting is gone: the `legacy-compat` rule
folders, the `r0xx` state rules, the `rules/entrypoints` barrel, the
deprecated `profile` folder, and the second `runQualityScan`. Rule IDs were
not renamed, because baselines, suppressions and reports depend on them.

What still holds:

- Do not rename rule IDs.
- One canonical area per concern; a second one is a bug, not a migration.
- Any compatibility file must be named in section 4 or section 5 of this
  document. The architecture contract test enforces that.
- Delete old code in the same change that supersedes it, rather than
  leaving both and writing the cleanup down for later. Both generations
  alive is the state this document exists to prevent.

The duplicate generations are now gone: `detectors`, `graphs` and `noise` no
longer exist, and their one piece of unmigrated capability shipped as
`X-014`. Every module under `packages/quality/src` is reachable from a production
entry point or from a test that covers a shipping rule.

Remaining known work, in the order it is worth doing:

1. Retire the two `*-legacy-helpers.ts` files by moving their callers onto
   canonical helpers.
2. Decide `packages/quality/src/baseline`: wire it to a command or retire it. It is a
   whole unshipped feature, so that is a product call, not cleanup.
