# Audit V2 Detector Contracts

Detector contracts are the testable specification for each Audit V2 detector.
They sit beside the detector code and pattern registry so rule intent is not
hidden in implementation details or test names.

## Why They Exist

Contracts make accuracy expectations explicit:

- when a detector should report
- when it should stay silent
- which signals and sinks are required
- which protections suppress findings
- which mitigations are not sufficient
- how severity and confidence are assigned
- what evidence and output fields must be present
- how overlapping detectors avoid duplicate reporting
- where fixture coverage and regression policy live

The contract harness is metadata and validation only. It is not a vulnerability
detector and should not change detector behavior by itself.

## Required Fields

Every active detector needs either a full contract or an honest partial, legacy,
or deprecated contract with a reason. Required fields include:

- `externalRuleId`
- `internalDetectorId`
- `detectorVersion`
- `name`
- `category` and `subcategory`
- `defaultSeverity` and `defaultConfidence`
- `summary`
- `coreFindingCondition`
- `requiredSignals`
- `reportableSources`
- `reportableSinks`
- `validProtections`
- `invalidProtections`
- `nonFindingExamples`
- `severityRules`
- `confidenceRules`
- `evidenceFieldsRequired`
- `outputFieldsRequired`
- `safeFileExclusions`
- `fixtureCategoriesRequired`
- `relatedDetectors`
- `duplicateBoundary`
- `stableFindingIdStrategy`
- `regressionPolicy`
- `docsPath`
- `testPath` or an explicit test-path exemption

Status values are:

- `full`: contract, docs, tests, fixture categories, and regression expectations
  are complete.
- `partial`: contract exists but a dedicated accuracy pack has not yet completed.
- `legacy`: older detector still needs migration.
- `deprecated`: detector should not run or has been replaced.

Do not mark a detector `full` unless its contract is specific, documented, and
covered by positive, negative, and regression fixtures.

## Fixture Categories

Full contracts must cover:

- `positive`: examples that must report
- `negative`: examples that must stay silent
- `manualReview`: ambiguous cases that should produce low-confidence/manual
  review findings when applicable
- `regression`: real or synthetic false-positive and false-negative cases that
  preserve the bug scenario

Regression fixtures must avoid user-specific emails, account IDs, organization
IDs, repository IDs, installation IDs, and similar real identifiers.

## Severity And Confidence

Severity rules describe impact. Confidence rules describe proof quality.

Common expectations:

- `critical`: direct exposure of privileged action, secret, ownership boundary,
  tenant boundary, or credential-like capability.
- `high`: strong evidence of a security bug with meaningful impact.
- `warning`: risky behavior with lower direct exploitability.
- `info`: manual-review or documentation-level signal.

Confidence should stay low when the detector cannot prove reachability,
authorization ordering, source trust, or sink behavior locally.

## Overlapping Detectors

Contracts must name related detectors and state a duplicate boundary whenever
overlap is likely. Examples:

- P08 Admin Role Detector reports reachable admin or privileged surfaces missing
  server-side authorization.
- P10 Client-Trusted Roles Detector reports server-side trust of client-supplied
  role, permission, scope, tenant, ownership, plan, or capability values.
- P17 AI Prompt Injection Exposure Detector reports untrusted content influencing
  privileged LLM workflows without deterministic controls.

When adding or changing a detector, update its related-detector boundary before
adding fixtures that might be owned by another rule.

## Safe-File Exclusions

Contracts declare whether the detector normally ignores docs, README files,
tests, fixtures, examples, generated files, migrations, seed scripts, lock files,
storybook files, mock files, and generated clients.

Match existing scanner behavior. Do not weaken legitimate scanning just to make
a contract pass.

## Regression Policy

For every full contract:

- a new false positive becomes a negative regression fixture
- a new false negative becomes a positive regression fixture
- an ambiguous real-world case becomes a manual-review fixture
- each regression must assert expected finding or no-finding behavior
- each regression must preserve the bug scenario without hardcoded user-specific
  data

Partial and legacy contracts should still document this policy so future
accuracy packs know where to add coverage.

## Adding A New Detector Contract

1. Add the detector to the normal Audit V2 detector registry.
2. Add a detector accuracy contract with an honest status.
3. Define the core finding condition in concrete source-to-sink terms.
4. List valid and invalid protections.
5. Define evidence and output fields.
6. Declare safe-file exclusions.
7. Add related detectors and duplicate boundaries.
8. Add or reference fixture coverage.
9. Run contract validation and the full check.

The validator should fail loudly for missing fields, duplicate external or
internal IDs, missing docs/tests, missing fixture categories, invalid severity or
confidence values, missing duplicate boundaries, and hardcoded user-specific
identifiers in contracts.
