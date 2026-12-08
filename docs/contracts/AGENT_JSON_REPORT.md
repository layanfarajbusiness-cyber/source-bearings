# ProCLI Compact Agent JSON

`procli quality --json` and `procli audit --json` emit schema `3.0`.

This JSON is a compact remediation payload. It is intentionally not a full report, debug dump, or engine introspection document.

## Shape

```json
{
  "schemaVersion": "3.0",
  "scan": {
    "type": "audit",
    "complete": true,
    "filesAnalyzed": 2
  },
  "repository": {
    "name": "example-repository",
    "commit": "optional-commit-sha"
  },
  "summary": {
    "score": 18,
    "grade": "F",
    "risk": "critical",
    "release": "blocked",
    "findingCount": 1
  },
  "findings": []
}
```

Omit unknown, empty, null, and non-applicable fields.

## Finding Fields

- `id`: public opaque issue id such as `SEC-001` or `QUAL-001`.
- `name`: concise user-facing problem name.
- `category`: user-facing category, omitted when it repeats `name`.
- `severity`: `critical`, `high`, `medium`, or `low`.
- `priority`: `0..100`, higher means fix sooner.
- `certainty`: `confirmed`, `likely`, or `needs_review`.
- `estimatedFalsePositiveRiskPercent`: evidence-based estimate that the finding is not a real defect.
- `falsePositiveReason`: included only when useful.
- `file`, `line`, `column`, `endLine`, `symbol`: exact location fields; omit guessed fields.
- `problem`: at most two concise sentences.
- `evidence`: redacted source evidence, at most five lines and 500 characters.
- `impact`: one concrete consequence sentence.
- `recommendation`: up to four repository-specific repair steps.
- `verification`: up to three checks.

## Scoring Invariants

- Confirmed critical finding: risk `critical`, grade `F`, release `blocked`, score no higher than `39`.
- Confirmed high finding: risk at least `high`, grade no better than `D`, score no higher than `59`.
- Partial scan: `complete: false`, `provisional: true`, and a short limitation.

Internal scoring formulas remain private.

## Completeness

Complete scans omit `limitations`. Partial scans include only useful limitation sentences:

```json
{
  "scan": {
    "type": "quality",
    "complete": false,
    "filesAnalyzed": 42,
    "filesSkipped": 3,
    "limitations": [
      "Three TypeScript files could not be parsed, so findings may be missing from those files."
    ]
  }
}
```

## Redaction And Encoding

Secrets in evidence are replaced with `[REDACTED]`. JSON output is minified by default and must begin with byte `{` without a UTF-8 BOM.

## Not Public

The payload must not expose private rule ids, detector ids, rule-set versions, raw CLI options, feature flags, branch or dirty state, frameworks on complete scans, score formulas, score weights, debug metadata, stack traces, fingerprints, or compatibility data.
