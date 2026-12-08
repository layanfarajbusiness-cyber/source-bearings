# System Canvas — release readiness

The canvas as a production feature, audited against the areas that decide
whether it is safe to ship: accuracy, UX, accessibility, performance, security,
persistence and snapshot integrity.

The bar throughout is not "does it render". It is whether the feature can
mislead somebody — by claiming more than the model knows, by showing somebody
something they may not see, or by losing work — because a repository map that
is confidently wrong is worse than no map.

## Status

| Area | Status | Evidence | Remaining risk |
| --- | --- | --- | --- |
| Accuracy | PASS | `tests/system-model/canvas-hardening.test.ts` (overclaiming), `trace.test.ts`, `questions-and-explanation.test.ts`, `experience-model.test.ts` | Accuracy is bounded by the extractors. The canvas cannot show a relationship the extraction never found, and says so through limitation codes rather than implying completeness. |
| UX | PASS | `canvas-render.test.ts`, `canvas-lenses.test.ts` | No usability testing with real repository owners has been done. The flows are present and reachable; whether they are the right flows is unproven. |
| Accessibility | PASS | `canvas-hardening.test.ts` ("reading the canvas without seeing it"), `canvas-render.test.ts` | No audit with an actual screen reader or against a contrast checker. Structural requirements are met and tested; perceptual ones are asserted by construction. |
| Performance | PASS | `canvas-hardening.test.ts` ("scale") | Measured on a 400-node, 1200-edge graph — the node budget. Behaviour beyond the budget is truncation, which is stated, not degradation. |
| Security | PASS | `canvas-hardening.test.ts` ("leaking"), `canvas-views.test.ts` | Every read is projected server-side by role; withheld data is absent from payloads rather than hidden by the interface. |
| Persistence | PASS | `canvas-views.test.ts` (conflict, permissions, malformed view) | Optimistic revision, not locking: a conflict is refused and shown, never merged. |
| Snapshot integrity | PASS | `canvas-views.test.ts` (orphaning), `impact.test.ts` (comparison) | A follow-latest view can orphan annotations. That is reported, never repaired by guessing. |

No unresolved P0 or P1 issues.

## What the audit found and fixed

**A private saved view was readable by anyone in the project who had its id.**
The visibility rule was enforced when saving and not when reading, so an id in
a URL was enough to open somebody else's notes. Reads are now filtered by
visibility and author in the query service, and a view the reader may not see
is reported as absent rather than forbidden — a distinct status would confirm
it exists. Regression test: "a private saved view is not readable by another
person through its id".

**A malformed stored view could take the whole map down.** A row written by an
older shape, or damaged, would throw while resolving. It now resolves to an
empty annotation layer with the rest of the view intact: a broken annotation
costs its own note, not the canvas. Regression test: "a malformed stored view
costs its own annotations and not the map".

**A refused save disappeared into a query string.** The action redirected with
an error code that nothing rendered, so a save that did not happen looked like
one that did — with the arrangement still on screen and unsaved. The code is
now surfaced above the view list, in words, saying the work is still unsaved.

## The claims that are tested rather than intended

These are the assertions that would have to fail for the canvas to start
misleading somebody. Each has a test that fails if the behaviour regresses.

- **An import is never execution.** Not in the runtime, data or access lens,
  not in a trace, not in impact counts, not as an answer to "what does this
  call".
- **Missing access evidence is never "public".** The wording is checked
  literally: the empty answer must say that finding nothing is not the same as
  the subject being open, and must not contain "public" or "unprotected".
- **An empty result is never an absence.** Every question carries the sentence
  saying what empty means for that question, plus
  `NOT_ESTABLISHED_FROM_AVAILABLE_EVIDENCE`.
- **A truncated graph says how much is missing**, in the payload and on screen.
- **An unresolved target is drawn as a labelled stub**, never as an edge that
  reaches something.
- **An observer never receives a technical path** — trace, question and
  impact omit it from the bytes rather than hiding it with CSS.
- **An annotation on a withheld subject does not name it.**
- **Hand-drawn links are not relationships.** Structurally: no relationship
  type, no evidence, no confidence, so nothing that consumes a canonical
  relationship can accept one.
- **Layout is deterministic at scale**, so refreshing a large map does not
  reshuffle it.
- **Every lens states its content in text**, every subject is a focusable
  control with a spoken name, and states are named in words rather than carried
  by colour.

## Performance

Measured against the node budget (400 nodes, 1200 edges), which is the largest
graph the API will send:

| Step | Budget | Measured |
| --- | --- | --- |
| Projection + layout | < 2000 ms (test threshold) | single-digit milliseconds |

The threshold is deliberately loose — two orders of magnitude above what the
work actually costs — so it fails on a real regression rather than on a busy
machine.

Structural guarantees behind that number: layout is memoized on the model, the
visible set and the hand-placed positions, so pointer movement does not
recompute it; hidden nodes are filtered before layout rather than drawn and
hidden; and lens filtering happens on the server so the client never receives a
graph it will not draw.

## Known limitations

- **No usability or screen-reader testing with people.** The accessibility work
  is structural and tested as such.
- **Annotations are authored from a form, not drawn freehand.** Notes, manual
  groups and hypothesis links are created in the annotation editor beside the
  canvas: a note is written against the selected subject, groups and links are
  built from subjects marked in the inspector. Placed notes can then be dragged
  while arranging. Unsaved annotations are labelled as unsaved until the view is
  saved, because a draft lives only in the open tab.
- **The minimap is an overview, not a control.** Above forty drawn subjects an
  overview strip shows where the emphasised subjects sit; panning is done with
  the canvas itself, the keyboard or Fit all.
- **Comparison mode marks changed subjects and lists changed relationships**;
  it does not yet re-draw removed edges in place. Removed subjects appear in a
  labelled historical band.
- **The experience model supports the Next.js App and Pages Router**, which is
  what the extraction substrate recognises. Any other stack produces no screens
  and says so.
