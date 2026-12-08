# Gaps, Reconciliation and Duplication

Where the implementation chain is incomplete: references that lead nowhere,
screens nothing reaches, journeys that stop before their destination, a front
end and a back end that disagree, and things the application defines more than
once.

This is static analysis. Nothing here executes repository code, calls a
customer's API, connects to a customer's database, or claims runtime
behaviour. Every sentence the interface shows is composed from something read
out of source, or says that it could not be.

It is also the only Builder Only phase whose output is an **accusation**. The
other five describe what a repository contains; this one says something is
wrong with it. That difference sets every rule below.

## The four things a finding can be

The distinction the whole phase exists to hold open. A reader who cannot tell
these apart cannot act on any of them.

| | What it means | Example |
|---|---|---|
| **Confirmed defect** | The source references something missing, contradictory or structurally invalid, and the evidence proves it. | A link to `/chekout/review`, a route that does not exist. |
| **Probable concern** | The evidence suggests a problem. Static analysis cannot prove the intent or the runtime effect. | A page nothing was found linking to, in an application where one destination is computed at run time. |
| **Informational** | A fact worth knowing that may well be deliberate. | No frontend in this snapshot was found calling an endpoint. |
| **Analysis limitation** | Procli could not finish. **Not** a property of the application. | Reachability could not be computed because route extraction did not complete. |

**An unknown never becomes a defect.** "I followed this and it goes nowhere"
and "I could not follow this" are different claims, and only the first is
somebody's bug. The classification ceiling in
`packages/domain/src/application-knowledge/gaps/gap-classification.ts` is what
enforces it: an analyzer may report something weaker than its subcategory
allows and never something stronger, so a misbehaving analyzer degrades into
over-caution rather than into a false accusation.

**Coverage demotes.** A confirmed defect rests on having read the whole domain
it concerns. A snapshot that read three quarters of the routes cannot prove a
route is missing — it can only say it did not find one — so the same finding
arrives as a probable concern with the reason attached.

**Duplication is never a defect**, including an exact one. "Confirmed defect"
means missing, contradictory or structurally invalid; two identical validation
schemas are none of the three. The certainty lives on the duplication
comparison, which says `Exact duplicate`, rather than in a claim that something
is wrong.

## What it answers

| Question | Where the answer comes from |
|---|---|
| Which parts of the experience are demonstrably broken? | `BROKEN_REFERENCE` and `BROKEN_EXPERIENCE` findings, every one of them derived from a reference the extractor followed to nothing. |
| Which routes have no evidenced way to reach them? | `REACHABILITY`, with five verdicts rather than two. |
| Which buttons or links lead nowhere? | `ACTION_WITH_BROKEN_TARGET`, read from the experience model's own `BROKEN` target kind. |
| Which journeys stop before their destination? | `JOURNEY_ENDS_AT_BROKEN_TRANSITION` and `SUCCESS_SCREEN_UNREACHABLE`. |
| Which frontend features expect backend behaviour that does not exist? | `FRONTEND_EXPECTATION`, from the reconciliation records. |
| Which backend capabilities have no evidenced frontend usage? | `BACKEND_OBSERVATION` — informational, never a defect. |
| Where do the two sides disagree about fields, types or rules? | `CONTRACT_MISMATCH`, with both sides and both evidence locations. |
| What appears to be defined twice? | `DUPLICATION`, in five classifications including `INTENTIONAL_REUSE`. |
| Is this a defect, a concern or a limit of the analysis? | `classification`, on every finding. |
| How many routes, journeys and flows share one cause? | `rootCauseFingerprint`, and the group built from it. |
| Which lines prove it? | `evidence`, on every finding, through the same source reader every other Builder Only surface uses. |
| What should I look at first? | The priority groups, ordered by evidenced impact. |

## Where the code is

| Layer | Path | What it owns |
|---|---|---|
| Contract | `packages/contracts/src/builder-only/gaps.types.ts` | The one shape everything reads. Version 1.0.0. |
| Identity & grading | `packages/domain/src/application-knowledge/gaps/` | Fingerprints, the classification ceiling, lifecycle, grouping, annotations, the store port. |
| Analysis | `packages/analysis/src/builder-only/gaps/` | Six analyzers, the orchestrator, the bounded catalogue window. |
| Accuracy | `packages/analysis/src/builder-only/accuracy/gaps-accuracy.ts` | Precision, recall and four counts gated at zero. |
| Projection | `packages/projections/src/builder-only/gaps-projection.ts` | What each role may see. |
| Reads & the one write | `packages/application/src/builder-only/` | The query service and the router. |
| Storage | `packages/persistence/src/builder-only/gap-store.ts` | One document per snapshot; annotations keyed by fingerprint. |
| Interface | `apps/web/src/features/builder-only/gaps/` | Five sections, all of them server-rendered. |

## How it runs

The analysis runs **during the workspace run**, after the canonical model,
the reconstructed pages and the traced data flows, and before anything is
stored. That is the only point at which all four inputs describe the same
commit by construction, and it makes the Gaps page a bounded projection of a
stored answer rather than six analyzers firing on every request.

It reads nothing but already-canonical artefacts. It never opens a source
file, and that is the design rather than an omission: page reconstruction,
journey extraction and data-flow tracing have each already turned source into
evidence-backed structure, and a seventh pass over the repository would be a
seventh opinion about what the repository contains.

```text
canonical model + reconstructed pages + experience model + traced flows
  → broken references        (a reference followed to nothing)
  → reachability             (a forward walk from evidenced entry points)
  → broken experiences       (controls, journeys, states, cycles)
  → reconciliation           (frontend requirements ↔ backend capabilities)
  → missing states           (an evidenced outcome with nowhere to land)
  → duplication              (normalized structure, blocked and capped)
  → identity, classification, bounding
  → stored per snapshot
```

## Reachability: when "unreachable" may be said

The single most dangerous word this product can print, because it sends
somebody to delete a page. Saying it needs four things at once:

1. Every route in the application was inventoried.
2. Interactions and navigation were fully analysed.
3. At least one entry point was established — and `NO_INBOUND_NAVIGATION` does
   not count as one. The experience model lists a screen nothing links to as an
   entry point, which is the right answer to its question and the wrong answer
   to this one.
4. No **unresolved** destination anywhere in the graph. One
   `router.push(computed)` genuinely can reach anything.

Miss any one and the answer is "no inbound path was established", which is
true, checkable, and does not tell anybody to delete a page.

A reference established as **broken** is excluded from the fourth condition. A
destination that does not exist reaches no screen, so it cannot be the hidden
path into one — and counting it would mean a single broken link permanently
downgraded every reachability answer in the application.

Folder nesting is never evidence. A route under `app/admin/` is not reachable
because of where its file is.

## Reconciliation: nothing is matched by name

Two things called `email` are not evidence that one reaches the other. A
pairing needs a path that was actually followed, and the interface shows which:

- `CALL_RELATIONSHIP` — the extractor followed the call to the function.
- `SERVER_ACTION_BINDING` — the framework binds this control to it.
- `RESOLVED_ROUTE_TARGET` — a route literal resolved to the route it answers.
- `METHOD_AND_PATH` — both sides state the same method and normalized address.
- `SCHEMA_IDENTITY` — both read the same declared shape. Never alone.
- `FIELD_LINEAGE` — a traced flow carries the value across.
- `DECLARED` — somebody wrote the binding down.

There is no `SIMILAR_NAME`, and its absence is the promise this table makes.
Field names are used for one thing only: comparing two sides a real path has
*already* paired.

Where several capabilities could be meant, all are kept and the record is
`AMBIGUOUS`. Choosing would present a coin toss with the same confidence as a
resolved binding.

**The backend contract comes from the validation step, not the input list.** A
handler's inputs say "a JSON body arrives", because that is what the request
object is. Parsing that body against a declared schema produces one named,
typed value per field the schema declares, and those are the contract.

**Types are compared in one vocabulary.** A form says `type="email"` and a
schema says `string`. Comparing them directly reports every email field in
every application as a conflict, so control types are mapped to the value type
the platform produces before anything is compared.

**Rules are compared in one vocabulary too, and in one direction.** HTML writes
`maxlength="80"`; a schema writes `.max(40)`. The two languages share words
without sharing meanings — `.min(10)` is ten characters on a string and the
value ten on a number — so each rule is first read as a dimension (*a longest
length*, *a smallest value*) using the type the source states, and a rule that
does not map onto one of those is never compared at all.

Only one direction is reported: a form looser than its server. Somebody fills a
field in, presses the button, and is refused by a server they cannot see. A
form *stricter* than its server rejects early, which somebody may have meant,
and is not a finding. A rule one side states and the other does not is also not
a finding — HTML validation is not where a check has to live, and reading its
absence as a missing rule would turn every server-side check into a frontend
defect.

Accepted values are read from where each side writes them down: a `<select>`'s
options on the page, `z.enum([...])` in the schema. A list holding one option
the reconstruction could not read is abandoned rather than reported short,
because a partial set compared against a full one calls a valid value
unaccepted.

**The rules a page states and the fields a walk followed are two readings of
one control**, joined on the control's name within a single route, and only
where that route has exactly one control by that name. This is not the name
matching the product forbids: that rule is about pairing a front end with a
back end, where a shared word is all there is. Here both readings are of the
same form on the same page.

## Duplication: the four things that are not duplication

| Looks like duplication | Is actually | What Procli does |
|---|---|---|
| Two pages rendering one component | Reuse | `INTENTIONAL_REUSE`, shown and never filed |
| Every App Router page exporting a default function | Framework shape | Never compared — page outlines exclude the inherited layout chain and need twelve nodes of their own |
| Two forms that both have labels, fields and a button | The shape a form has | Page structure is reported only on an identical outline, never on a score |
| A migrations folder, a lockfile, `__generated__` | Generated output | Excluded by path before anything enters a comparison block |
| Two schemas with the same field names and different rules | Coincidence | Compared on the rules they state, so they never pair |

Comparison is over normalized structure derived from the canonical model — an
operation sequence, a schema's rule set, a component tree, a route pattern, a
condition — never raw text. Raw text similarity finds two functions that share
a comment header and misses two that do the same thing with different variable
names.

Nothing on this surface can change the repository. There is no merge action and
there will not be one in this phase: a page that rewrites a repository from a
structural similarity is a page that will eventually rewrite it wrongly, and
the person who pressed the button will have had no way to check the claim
first.

## Root causes, not symptoms

One missing server action breaks a button, stops a journey, strands a data flow
and affects four routes. That is **one** finding with four impacts, not four
findings — and the answer to "how many problems do I have?" is one.

```text
A destination that does not exist
├── breaks the "Review your order" control on Checkout
├── stops the journey through Checkout
└── affects 1 route
```

Grouping is by `rootCauseFingerprint`, built from a cause family and the one
thing that is wrong — never from the affected route, because folding an impact
into the cause key is exactly how one problem becomes four. Two analyzers
reaching the same conclusion from opposite ends converge on one row.

## Lifecycle: what changed, and what merely stopped being visible

The expensive error has a direction. Reporting a fixed problem as still open
wastes an afternoon; reporting an open problem as fixed sends somebody to
production with it.

| State | When |
|---|---|
| `NEW` | Not in the previous analysed commit. |
| `CONTINUING` | In both, unchanged. |
| `CHANGED` | In both, and its classification, impacts or limitations differ. |
| `RESOLVED` | In the previous one and not this one, with coverage at least as strong. |
| `UNAVAILABLE_FOR_COMPARISON` | There is no earlier commit, the analyzer changed, or this analysis covered less. |

Findings are matched by **fingerprint**, never by title — a title-matched
comparison reports a rewording as one finding resolved and another found. A
finding that vanished under weaker coverage stays on screen with the reason
attached. Nothing ever disappears silently.

On a first analysis every count is unavailable rather than zero. Marking
everything `NEW` would be a claim that each of them appeared with this commit,
made entirely out of the absence of history.

## Annotations: kept apart from the facts

A builder can mark a finding acknowledged, intentional, a false positive,
needing investigation, or resolved elsewhere, with a note and a reason.

- **A note never edits the finding.** The next run cannot be constrained by it
  and cannot overwrite it.
- **A dismissal does not hide the row.** It stays in the catalogue with the
  decision beside it, and the filters let a reader look past it. A dismissal
  that removed the row would leave the summary disagreeing with the list.
- **A note whose finding no longer exists is orphaned, never reattached.**
  Moving somebody's "this is intentional" onto the nearest similar finding is
  how a decision about one problem comes to excuse another.
- **Every change is audited**, in the same call that writes it.

Only a builder may annotate. Anyone else gets a 404 rather than a 403 — the
alternative confirms that somebody else's project has findings worth
annotating.

## What each role sees

| | Builder / reviewer | Observer |
|---|---|---|
| The finding, its classification and its plain explanation | Yes | Yes |
| The technical explanation | Yes | Replaced by a stand-in |
| Evidence paths and line ranges | Yes | Withheld |
| Field names, declared types, validation rules | Yes | Replaced by "a field" |
| The unresolved literal the source wrote | Yes | Withheld |
| The normalized structure a duplication compared | Yes | Withheld; the classification remains |

Redaction removes provenance, never the finding. Blanking it would hide a fact
about somebody's application behind a rule about their permissions. Nothing is
filtered in the browser.

## Bounds

| What | Default | What happens at the bound |
|---|---|---|
| Findings | 5,000 | Cut in fingerprint order; the analysis says it was truncated |
| Reconciliation records | 5,000 | Same |
| Members per duplication block | 30 | The block compares a prefix; coverage drops to `PARTIAL` |
| Duplication candidates | 2,000 | Cut; `DUPLICATION_COMPARISON_BOUNDED` |
| Screens visited by reachability | 50,000 | Bounded by **nodes**, never by depth |

Duplication never compares every pair in a repository: candidates are blocked
by category and by a coarse shape key, and each block is capped. A truncated
run always says so — a truncated analysis reporting itself as complete would
let a reader conclude the rest of the application is clean.

## Accuracy

`npm run builder-only:accuracy-gate`

Both precision and recall are gated, per dimension, over a golden fixture
application whose seventeen planted cases are each labelled in
`tests/builder-only/gaps/corpus.ts`. Recall is gated because **an analyzer
that finds nothing has perfect precision** — and an empty Gaps page reads as an
application with nothing wrong with it, which is the most flattering wrong
answer a diagnostic product can give.

Four counts are gated at zero and reported as raw numbers rather than folded
into a ratio:

- **False positives** — something the corpus says must not exist.
- **Unknowns reported as defects** — the failure this phase exists to prevent,
  checked against the findings themselves rather than against a corpus entry,
  so it catches an analyzer nobody wrote an expectation for.
- **Duplicated findings** — two rows for one cause.
- **False negatives** — something the corpus says is there and is not.

Roughly half the corpus is an `absent` list. Finding a broken link is easy; not
reporting the four things in the same application that look like broken links
and are not is the part that needs a gate.

## Known limits at model version 1.0.0

- Requiredness is recorded only where a schema marks a field *optional*, so a
  required field the front end never sends cannot be reported as a confirmed
  absence.
- A form whose submit handler is defined in the same file is not traced as a
  flow; its request fields are read from the reconstructed page instead, which
  is weaker evidence and says so.
- Schema subjects are not extracted, so duplicated validation is detected
  through the operation sequence and the field mapping rather than through the
  declaration.
- Backend-only observations cover route handlers, server actions and endpoints.
  Webhooks, background jobs and external integrations are excluded because a
  frontend caller is not expected for them.
- Page structure is compared in a vocabulary of seven node kinds, which is too
  small for a partial score to mean anything: any two forms of a similar size
  resemble each other. So two pages are reported only where their outlines are
  identical node for node, and a copy-paste that was then edited is missed.
- Rule comparison covers length and value bounds. A pattern written as an HTML
  `pattern` attribute and one written as a schema `regex` are not compared,
  because the two are different languages and a textual difference between them
  is not a disagreement about what is accepted.
- A rule is compared only where the schema states the field's type, since the
  same method means a length on a string and a value on a number.
