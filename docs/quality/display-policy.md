# Quality signal pruning and route overlays

How Procli Quality findings are selected, grouped, scored and rendered inside
route flowcharts, and why each decision is what it is.

The rule-by-rule audit is in [`quality-rule-catalog.md`](./quality-rule-catalog.md),
generated from the code. This document is the reasoning; that one is the data.

## The problem

A route chart is supposed to answer one question: *what does this route do, and
what is wrong with it?* It did not. The chart bucketed findings by which engine
produced them —

```ts
function bucketFor(attachment) {
  if (attachment.isSecurityRisk) return "security";
  if (attachment.isCriticalQuality) return "quality";
  return attachment.producer === "audit" ? "security" : "quality";
}
```

— so `overlay=quality` meant *every Quality finding attached anywhere on this
route*. Two consequences followed.

**Findings that are not about the route were drawn on it.** 55 of the 165
rules are repository-scoped: a missing README, a loose `tsconfig`, no test
files. These are true of the project. They are not facts about a route, and
attaching them to one made every route look equally bad — which is the same as
telling a reader nothing.

**Consequential and cosmetic findings rendered identically.** A database call
on a render path and a hardcoded hex colour arrived with the same weight.

Both are rendering defects. Neither is fixed by detecting less.

## What was measured

Two things were built before anything was decided: a labelled corpus
(`tests/quality/display-policy/display-policy-cases.ts`) with a stated rationale
per case, and a harness that runs one real scan over all of it
(`display-policy-corpus.ts`). Precision is scored on **visible** findings only —
a shadowed finding is never shown to anyone, so counting it as a false positive
for a policy that governs display would condemn rules the noise calibrator has
already handled.

The measurement found four things worth stating plainly.

**Seven rules detected correctly and reported nothing.** C-001 through C-005,
C-009 and C-011 matched their patterns, produced a finding, and had it silently
discarded. The rule-module helper emits `message` and `line`; the report
normalizer requires `problem` and reads `startLine`/`endLine`. A finding without
`problem` is dropped on the floor. Four more rules — C-006, C-007, C-012, C-013
— reported with no line number at all, which no chart-visible finding can
tolerate. Fixed in the helper, so all eleven callers were repaired at once.

**Rules promoted to a chart or to a buyer had to earn it.** C-004 (debugger
statement) was an obvious chart candidate on its description and measured zero
recall — because it was one of the seven dead rules. After the fix it measures
1.00/1.00. R-020 (multiple sources of truth) produced no finding on a component
holding one value in local state, a context and `localStorage` simultaneously,
so it is not buyer-visible: there is nothing measured to justify it.

**Two plausible buyer rules fire on correct code.** B-007 and U-014 each fired
on a component with explicit loading, empty *and* error branches — precision
0.50 and 0.67. They remain detected, enabled and visible in the route detail.
They are not shown to buyers, because a false positive shown to a non-engineer
is a false claim they cannot check against the code.

**The noise is measurable and large.** One 18-line, idiomatic, correct
component in the corpus produced **12 visible findings from 12 different rules**.
A single oversized component produced **15**. That is the number the redesign
exists to bring down, and it is recorded as a watched measurement rather than a
threshold to defend.

## The model

`QualityDisplayPolicy` separates five things that were previously one:

| | What it is |
| --- | --- |
| Detection | Everything the engine finds. Unchanged by this work — and now more complete than before it. |
| Repository health | Project-wide engineering posture. 55 rules. |
| Route detail | Findings on a route, in its finding list. 96 rules. |
| Chart-visible | Findings that change how a route behaves. 8 rules. |
| Buyer consequence | What a non-engineer needs to decide. 4 rules. |

Policy is **derived** from what the rule already declares — scope, impact,
confidence, maturity — rather than hand-listed per rule, with explicit
overrides that carry their reason. A new rule gets a defensible policy without
anyone remembering to write one, and the policy for 165 rules is reviewable by
reading a page of predicates instead of 165 table rows.

### The chart bar

```
behavioural  AND  stable maturity  AND  confidence ≠ possible
             AND  impact ∈ {high, blocker}       →  chart
```

*Behavioural* means the finding describes something the running application
does differently, as opposed to something a maintainer would rather read
differently. A route chart shows behaviour; a naming convention is not
behaviour, however strongly one feels about it.

Eight rules clear it: B-012, B-013, C-004, D-006, D-008, R-016, X-006, X-901.
Every one measures precision 1.00 and recall 1.00 on the corpus, and the
precision gate fails the build if that stops being true.

Eight of 165 sounds severe until you notice that Audit findings still render on
the chart unchanged — Procli Audit remains authoritative for security findings —
and that the other 157 rules are all still on the chart object, on the surface
they belong to.

### Two floors, doing different jobs

The rule-level bar decides which surface a rule's findings *may* appear on. The
per-finding floors (`minimumConfidence`, `minimumImpact`) decide whether a
*specific* finding clears the bar there. The confidence floor for chart tier is
`medium`, not `high`, deliberately: the rule-level bar already demands stable
maturity and non-`possible` confidence, so requiring `high` per finding would
mean only the two `confirmed` rules could ever reach a flowchart. The floor
exists to catch a finding whose confidence was *degraded* below its rule's
default, not to re-run the rule-level gate.

### Family collapse

Fifteen families of genuine duplication, found by reading detectors rather than
comparing names. Six are confirmed by observed co-firing; the rest are declared
on the detector reading, and the catalog says which is which — the honest form
of "these are duplicates" is "here is where we saw it happen".

Collapse is resolved **per element**. Two members of one family firing on two
different components are two problems; only findings on the same element are the
same problem counted twice. A collapsed finding is not deleted — it appears in
`familyDuplicateFindings` naming the rule it lost to.

### Off by default

Derived, not listed: every rule the registry declares at `possible` confidence
is off by default. That is the engine's own statement that it is guessing, and
a guess should not cost a person's attention until someone asks for guesses.
Six rules today. They still run behind `--include-heuristic`, still reach the
JSON report, and do not move the score while off.

## The rendering fix

`buildRouteChart` now decides a surface per finding, in this order:

1. **Audit** → chart, untouched.
2. **Unknown rule id** → route detail. Engine history holds findings from rules
   since renamed or removed; an unknown rule stays off the flowchart without
   being deleted from anything.
3. **Off by default** → route detail, recorded.
4. **Repository-scoped** → repository health. Severity cannot promote a
   project-wide fact onto a flowchart, which is why scope is settled first.
5. **Family duplicate on this element** → collapsed, naming the winner.
6. **Not chart tier** → route detail.
7. **Below the confidence or impact floor** → route detail.
8. Otherwise → chart.

Every finding carries `surface` and a one-sentence `surfaceReason`. A policy
that cannot answer "why is this not on the chart?" is indistinguishable from a
bug.

### Nothing is hidden

`RouteChart.allFindings` holds every finding attached to the route across every
surface. `ChartNode` carries `findings` (drawn) and `otherFindings` (everything
else, with reasons). The JSON report, the technical views and engine history are
untouched. `displayTier` governs attention, not existence.

Every chart-visible finding retains its file, start line, end line, rule id,
confidence, evidence tier, commit and every cited source range — asserted in
`tests/workspace/route-chart.test.ts`.

## What is deliberately not done

- **No severity or score was changed to make a number look better.** The only
  scoring change is that a rule which is off by default does not move the score,
  which is a consequence of it being off rather than a re-weighting.
- **No rule was deleted.** The recommendation column says `keep`, `merge into
  <family> primary` — kept and still detecting, its finding collapsed before
  rendering — or `optional (off by default)`.
- **No Quality rule can block acceptance.** `acceptanceBlocking` is `false` for
  all 165, asserted as a contract rather than left implicit, so a future change
  to it has to be argued for.
- **No contextual auto-fix.** Architecture, cross-file, state, TypeScript and
  performance are `never`, by category. Four mechanical code-quality rules are
  `suggest-only`. Nothing is `preview`.

## Known gaps

- **The entire 165-rule catalog is regex or heuristic matching.** `requiresAst`
  is `false` for every rule, despite `ts-morph` being a direct dependency. This
  is the ceiling on precision for the whole engine, and it is the reason several
  policy decisions rest on the corpus rather than on the detector.
- **Nine of the fifteen families are `declared` rather than `co-fired`.** Their
  corpus cases did not trip every member's threshold, so collapse there is a
  no-op rather than a proven deduplication.
- **R-020, M-001 and U-010 have measured zero recall** on cases written to
  trigger them. Either the cases are too weak or the detectors are; both are
  worth a look, and neither is silently papered over.
- **The corpus covers 25 of 165 rules.** It covers every rule whose policy makes
  a claim about a person's attention, which is the set that needed evidence, but
  the other 140 rest on their declared confidence and the catalog says so.

## Regenerating

```
npm run build:cli
node scripts/quality/generate-rule-descriptors.mjs   # registry → descriptor table
PROCLI_CORPUS_JSON=$PWD/docs/quality/rule-corpus-measurement.json \
  npx vitest run tests/quality/display-policy/measure-manual.test.ts
node scripts/quality/generate-rule-catalog.mjs       # → docs/quality/rule-catalog.md
```

`tests/quality/display-policy/rule-catalog-freshness.test.ts` fails if the
catalog stops agreeing with the code.
