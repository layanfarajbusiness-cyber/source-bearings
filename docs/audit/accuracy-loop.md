# Audit accuracy loop — running the engine on real AI repos

This is the repeatable process for auditing real, AI-generated repositories,
finding where the engine is wrong (false positives and false negatives), fixing
it, and making sure it can **never make that mistake (or a similar one) again**.

## The mechanism

The "never again" guarantee is not a promise in the detector — it is a
regression fixture plus a release gate:

1. **Find** a disagreement between the engine and reality on a real repo.
2. **Fix** the detector with the narrowest rule that matches the true shape.
3. **Add a recall check** — a paired vulnerable case that must still fire, so the
   fix cannot silently over-suppress a real vulnerability.
4. **Lock it in** as a labeled corpus fixture under
   `tests/fixtures/ai-generated-repos/<name>/` with a `manifest.json`
   (`expectedFindings` / `expectedSuppressions`).
5. The `audit:v2:quality` CI gate replays the whole corpus on every change and
   **blocks the release** if any fixed case regresses.

So the corpus only grows, and each real-world miss becomes a permanent guardrail.

## Running the loop on external repos

`scripts/audit/external-repo-audit.mjs` drives the loop over a list of real
repositories. It runs the **real local engine** (`procli audit --json`) on each,
and — where you provide ground-truth labels — diffs findings against them.

```bash
# 1. Build the local engine.
npm run build:cli

# 2. Point the harness at a list of repos (see external-repos.example.json).
cp scripts/audit/external-repos.example.json scripts/audit/external-repos.json
# edit external-repos.json: add repo urls (or local dirs) and, once triaged, labels

# 3. Run it. Non-zero exit if the engine disagrees with any label (CI-gateable).
npm run audit:external
# or, to just see what fires without failing:
node scripts/audit/external-repo-audit.mjs --report-only
```

Config entries are `{ name, url | dir, ref?, labels? }`. `labels` is optional:

- `expectedFindings: [{ ruleId, file }]` — a miss here is a **false negative**.
- `forbiddenFindings: [{ ruleId, file }]` — a hit here is a **false positive**.

With no labels the harness just reports what fired so you can triage by hand.

## Turning a real repo into a permanent fixture

Once you have triaged a repo and know the correct answer, capture it so it is
gated forever:

```bash
node scripts/audit/external-repo-audit.mjs --add-fixture <name> <path-to-repo>
```

This copies the repo's source (excluding `node_modules`/build output) into
`tests/fixtures/ai-generated-repos/<name>/` and scaffolds a `manifest.json`.
Fill in `intendedSafetyProfile` and the `expectedFindings` /
`expectedSuppressions`, and the case is now part of the accuracy gate.

## Triage rubric — is a finding correct?

For each finding, decide before changing anything:

- **True positive** — the control the rule names really is missing on a reachable
  path. Leave it.
- **False positive** — the control is present but in a shape the detector did not
  model (auth deeper in the handler, a resolve-and-authorize lookup, a sanitizer,
  a fail-closed signature check, an env-name read vs a literal secret, a keyword
  inside a string/type). Fix by recognizing that specific safe shape — never by
  broadening a suppression to a whole class, which risks hiding real bugs.
- **False negative** — a real, reachable missing control the detector did not see.
  Fix by extending detection, then confirm the safe variant still does *not* fire.

Every fix must ship with both directions covered: the FP case suppressed **and** a
vulnerable variant still firing. That discipline is what keeps precision and
recall moving together instead of trading one for the other.

## Sandbox note

The engine parses with `ts-morph` and clones over the network, so this loop
requires an environment where `npm install` and `git clone` work. It cannot run
in a restricted sandbox that blocks the npm registry or GitHub.
