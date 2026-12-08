# Audit Real Repo Evaluation Batch 001 Review Template

Use this template to label findings from a locally generated report under `.audit-review/`.

This batch is for measurement and labeling only. Do not use it to claim `<2%` false positives, recall, or launch precision.

## Allowed Dispositions

| Disposition | Meaning |
| --- | --- |
| `true_positive` | The finding describes a real launch-relevant security issue in the audited repo. |
| `false_positive` | The finding is not a real issue after reviewing code and context. |
| `accepted_risk` | The finding is real, but the team intentionally accepts or defers it with context. |
| `needs_investigation` | The reviewer cannot decide without deeper runtime, deployment, owner, or product context. |
| `duplicate` | The finding duplicates another finding with the same root cause and fix. |
| `scanner_limitation` | The result is primarily explained by parser, scan, framework, or static-analysis limits. |

## Lane Definitions

| Lane | Meaning |
| --- | --- |
| `hard` | Findings that are launch-blocking or intended to participate in hard TP/FP measurement. |
| `warning` | Non-launch-blocking warning findings that may still represent useful security guidance. |
| `advisory` | Review-only, informational, low-confidence, or non-hard findings. |

Hard-FP metric inclusion is reviewer-labeled. Use `yes` only for hard-lane rows that should count in hard TP/FP measurement after disposition is decided. Use `no` for out-of-scope hard rows, and `n/a` for warning/advisory rows.

## Finding Review Rows

Copy one row per generated finding and fill the review columns.

| Review ID | Repo ID | Commit | Pattern ID | Rule name | Lane | Severity | Confidence | Launch-blocking flag | File path | Fingerprint | Disposition | Reason codes | Counts in hard-FP metric? | Follow-up fixture needed? | Follow-up fixture type | Reviewer notes | Follow-up issue |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `<repo-id>:<fingerprint>` | `<repo-id>` | `<commit>` | `P07-V2` | `Input validation missing before write` | `hard` | `high` | `high` | `yes` | `src/app/api/example/route.ts` | `audit-...` | `needs_investigation` | `LIMITATION_REQUIRES_RUNTIME_CONTEXT` | `yes/no/n/a` | `yes/no` | `TP/TN/FP-regression/FN-regression` |  |  |

## False Negative Review Log

Use this section for manually discovered missed issues that did not appear in the generated findings.

| Repo ID | Commit | Missed issue description | Expected Pattern ID | File/path | Why it matters | FN reason code | Evidence reviewed | Follow-up fixture needed? | Follow-up issue |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `<repo-id>` | `<commit>` |  | `P06-V2` | `src/app/api/example/route.ts` |  | `FN_CROSS_FILE_FLOW_NOT_FOLLOWED` |  | `yes/no` |  |

## Scorecard Calculation

Fill this only after review labels are complete.

| Metric | Calculation | Value |
| --- | --- | --- |
| Hard TP count | Count hard-lane rows with `Disposition=true_positive` and `Counts in hard-FP metric?=yes`. |  |
| Hard FP count | Count hard-lane rows with `Disposition=false_positive` and `Counts in hard-FP metric?=yes`. |  |
| Hard false discovery rate | `hard FP / (hard TP + hard FP)` |  |
| Warning FP count | Count warning-lane rows with `Disposition=false_positive`. |  |
| Advisory FP count | Count advisory-lane rows with `Disposition=false_positive`. |  |
| Needs investigation count | Count rows with `Disposition=needs_investigation`. |  |
| Duplicate count | Count rows with `Disposition=duplicate`. |  |
| Scanner limitation count | Count rows with `Disposition=scanner_limitation`. |  |
| False negative count | Count rows in the false-negative review log. |  |

## Review Checklist

- Confirm the repo commit matches the manifest.
- Read the finding file and surrounding helper/wrapper code.
- Check whether safety is in middleware, layout, route wrapper, service helper, database policy, provider config, auth provider config, deployment config, or response DTO mapping.
- Label hard launch-blocking findings before warnings and advisories.
- Use `FP_WRONG_LAUNCH_BLOCKING_STATUS` or `FP_WRONG_CONFIDENCE_TOO_HIGH` when the issue exists but was reported too strongly.
- Add false-negative rows when manual review finds a launch-relevant issue not emitted by Audit V2.
- Create a fixture request for each high-value TP, TN, FP-regression, or FN-regression case.
- Do not change detector logic from this review directly; open a calibration task with evidence.
