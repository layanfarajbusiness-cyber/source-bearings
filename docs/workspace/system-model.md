# How is the system built? — backend and frontend

The second question in the builder navigation. One canonical model, thirteen
projections of it: system overview, architecture map, user journeys, route
structure, services, APIs and server actions, data stores, external
integrations, authentication and authorization, shared components,
dependencies, background jobs and webhooks, and system evidence.

## Layout

| Path | Holds |
| --- | --- |
| `packages/domain/src/system-model/` | Every rule as a pure function: claim resolution, canonical identity, relationship eligibility, graph construction, journey assembly, per-page inventory rules, model freshness and role projections. |
| `packages/domain/src/system-model/ports.ts` | The model gateway and read-model store interfaces. |
| `packages/projections/src/system/` | Turns one canonical bundle into the thirteen payloads. Deterministic: same bundle, same bytes. |
| `packages/application/src/system/` | Query service (with version-checked caching) and the pure read-only router. |
| `packages/persistence/src/system/` | In-memory and Postgres read-model stores, plus the gateway over the collaboration store. |
| `packages/persistence/src/database/migrations/016_system_model_projections.sql` | Projection storage, row-level-security scoped. |
| `apps/api/src/http/controllers/system-api.ts` | The node:http adapter. |
| `apps/worker/src/projection-jobs/` | `rebuildProjectSystemModel` — every route, every role. |
| `apps/web/src/features/system-model/` | Route registry, copy registry, reader, screens and components. |
| `packages/domain/src/system-model/experience.ts` | The experience model: screens, screen states, user actions and navigation, derived from canonical subjects and relationships. |
| `packages/projections/src/system/experience-projection.ts` | The experience payload, under the same role-visibility rules as every other system read. |
| `packages/domain/src/system-model/impact.ts` | What a change to one subject is connected to, as separate dimensions — connectedness, never a claim about consequence. |
| `packages/domain/src/system-model/canvas-views.ts` | Saved views: notes, manual groups, hypothesis links, positions — human-authored, kept structurally apart from canonical facts. |
| `apps/web/src/features/system-model/canvas/` | The interactive system canvas: projection, layout, view state, viewport arithmetic, links, and the components that draw them. |
| `tests/system-model/` | 58 tests over the rules, the payloads, the router and the job. |

## The rules that shape everything

Each of these exists because the opposite behaviour would mislead somebody
reading the page.

- **An import is not execution.** A file importing a payments client proves a
  build-time reference. Claiming `CALLS`, `WRITES`, `AUTHORIZES` or
  `RECEIVES_WEBHOOK` needs its own evidence; where it is missing the edge is
  downgraded and carries a code saying what was not proven, rather than
  disappearing or being promoted.
- **Unresolved stays unresolved.** Dynamic imports, string route targets and
  environment-selected providers keep their unresolved literal and stay on the
  map. A graph that drops them looks more complete than the system is.
- **No origin overwrites another.** A builder declaration sits beside what the
  extractor found; a runtime observation proves the scenario it ran, and is labelled scenario
  bound. Where two origins genuinely disagree the claim is `CONTRADICTED` and
  both sides are shown.
- **Identity survives a rename.** Routes, services, entry points, stores,
  integrations, dependencies and async work all key on stable identity —
  normalized paths, transport plus operation, provider plus configuration — so
  a moved file does not read as a deletion and an addition.
- **Authentication is not authorization.** A path that requires a session but
  checks no permission gets its own section: it is open to every signed-in
  user, which is exactly the gap the distinction exists to surface.
- **A declared range is not a version.** Where no lockfile entry resolved a
  package, the installed version is `Unknown`.
- **Shared means used twice.** Two or more evidenced consumers — not a folder
  named `shared`.
- **Counts degrade with their source.** A domain that could not be read reports
  `Unavailable`, never `0`, and the page says so rather than showing an empty
  inventory.
- **Orphans and cycles are reported, not tidied.** Both are findings about the
  model.
- **Findings are an overlay.** The map shows architecture by default; Audit and
  Quality stay canonical for severity, and the graph never re-derives one.

## Shape of a request

```
GET /api/projects/:projectId/system/<route>
  → controller resolves the actor from membership (never from a header)
  → router builds a read context (project, snapshot, role)
  → query service returns a stored projection, or projects a fresh bundle
  → gateway reads the extracted model, naming every domain it could not read
  → projection builds the payload through the domain rules
```

`/system/experience` serves the experience model. `/system` with no segment
serves the overview. The architecture route accepts
`?overlay=`, `?focus=&depth=1|2`, and `/architecture/neighborhood?subject=`.
An unparseable depth falls back to one hop rather than expanding without a
bound. Every route is a read:
declarations and confirmations are commands owned by their own domains, not by
the page that displays them.

## The system canvas

The architecture route draws an interactive canvas over the same canonical
graph the API already served. It pans, zooms, fits, searches, selects, filters
and traces one hop upstream or downstream — and it adds nothing to the model.

The layering is one-way:

```text
canonical graph (API)
  → canvas projection   (ids, types, unresolved, inferred, limitations)
  → canvas layout       (x/y, curves, group boxes)
  → view state          (selection, filters, hidden ids, search)
  → viewport            (pan, zoom, fit)
```

Nothing below writes to anything above. Filters and hidden nodes belong to the
drawing; the model behind it is untouched, which is why `visibleNodeIds`
returns a new set rather than removing nodes.

What the canvas is not allowed to do:

- **Invent a neighbour.** Emphasis follows only edges present in the payload.
  Focusing a subject, or expanding to two hops, is a link to the same page with
  `?focus=&depth=`, so the server decides what the graph contains.
- **Resolve a target.** An unresolved relationship is drawn to a dashed,
  labelled stub carrying its literal. It is never omitted to tidy the picture.
- **Promote a claim.** Inferred edges are dashed and say "inferred"; the
  strength of a claim is stated in the inspector, in words.
- **Invent a boundary.** A group box is drawn only from an evidenced `CONTAINS`
  relationship, only around members in the same column, and only where two or
  more of them sit there — a box that enclosed subjects it does not own would
  be a claim the model never made.
- **Hide truncation.** A budgeted graph reports how many of how many subjects
  are shown, in the toolbar and in the text view.

Accessibility is not a fallback path. Every subject is a focusable control with
a spoken name; every relationship is selectable; the toolbar and search are
ordinary controls; arrow keys pan, `+`/`-` zoom, `0` fits, `Escape` clears; and
the whole graph is stated as text below the map, rendered on the server so it
is present before any JavaScript runs.

### Lenses

The canvas hosts three projections of the same model, switched with `?lens=`
on the architecture route:

| Lens | Draws | Reads |
| --- | --- | --- |
| `architecture` (default) | Subjects and evidenced relationships. | The route payload already on the page. |
| `experience` | Screens as cards, evidenced movement between them, and a focus panel answering "what happens on this screen". | `/system/experience`, only when open. |
| `journey` | One journey as a path, with lanes per actor. | `/system/journeys`, only when open. |
| `runtime` | What happens when the system runs: calls, triggers, queues, jobs, providers. | The route payload, filtered server-side by `?lens=RUNTIME`. |
| `data` | Who reads, writes and deletes each store. | `?lens=DATA`. |
| `access` | Where authentication and authorization are evidenced. | `?lens=ACCESS`. |

The last three are the canonical graph under a filter, applied **on the
server** so the node budget and the truncation notice describe the graph the
reader is actually looking at. A lens narrows what is drawn and never changes
what an edge means: a runtime graph and an architecture graph agree about every
edge they both contain. `IMPORTS` is absent from the runtime lens because an
import is not behaviour — not because imports stopped existing.

**Scale is handled per lens.** On the architecture lens, above forty drawn
subjects an overview strip shows the whole layout with the emphasised subjects
marked, so a zoomed-in reader knows where they are; it is an overview and not a
control, labelled as an image. On the experience lens each evidenced container
can be collapsed to one placeholder saying how many screens it folded away —
nothing is deleted, and the folded screens stay in the text listing below the
map. On the journey lens a step's branches are drawn as stubs off the step, and
a branch whose destination the extractor could not resolve is drawn and labelled
as unresolved instead of being pointed at a step that was never established.

### Tracing

`GET /system/trace?subject=&intent=&depth=` walks the model from one subject
and returns the path with an explanation of every hop: both ends, the
relationship, its origin, its confidence, whether it was inferred, and the
evidence entries behind it. The canvas emphasises the returned path; it never
walks the graph itself.

Six questions, each a named set of walking rules: `DOWNSTREAM`, `UPSTREAM`,
`TO_DATA`, `TO_INTEGRATION`, `ASYNC_WORK`, `ACCESS`.

None of them follow `IMPORTS`, `CONTAINS` or `DEPENDS_ON`. A trace that walked
imports would produce a confident chain from a page to a database that nobody
executes, which is the most damaging wrong answer this workspace can give.

Three endings, all stated rather than implied:

- an unresolved target ends the branch and reports the literal it was reaching
  for (`TRACE_ENDED_AT_UNRESOLVED_TARGET`);
- a depth or hop budget says it stopped early (`TRACE_TRUNCATED_AT_LIMIT`), so
  a short chain is never read as a complete one;
- an empty result says no evidenced path was found (`NO_EVIDENCED_PATH_FOUND`)
  — never that nothing depends on the subject.

They share a snapshot, a URL and one canvas shell (`CanvasSurface` holds pan,
zoom, fit and the keyboard equivalents once). Three separate pages would drift
into three separate accounts of the same repository, and a reader would have to
learn each one's controls separately.

What the lenses may not soften:

- A **redirect** is drawn differently from a link, because the user did not
  choose it.
- A **journey stops where its evidence stops** — no link is drawn out of a step
  whose next step could not be established, and the break is labelled in place.
- A **handoff** between actors is a lane change, not a continuous line.
- An **asynchronous step** is marked as leaving the user's session: accepted is
  not finished.
- Journeys are assembled from static navigation evidence, and the lens says so
  on screen: nobody watched one run, and following one path is not enumerating
  every path.
- Every section of the screen focus panel says **"none found"** in words. An
  empty list would read as "there are none", which is a different claim.

### Explaining the map

Two reads turn the drawing into something a reader can check rather than
trust.

**`GET /system/explain?relationship=`** answers *why are these connected?* with
the relationship's own evidence: the label, the file, the line range, the
commit, the extractor and version, and the limitation codes — humanised, with
the exact code kept beside them for an expert chasing a wrong edge. Where the
evidence did not support the stronger claim, it names it: a `CALLS` with no
call expression is stored as `IMPORTS` and the panel says so rather than
showing a weaker edge as if that is what was found. A relationship resting on
no evidence at all says that too.

**`GET /system/questions?subject=&question=`** answers nine questions that
compile to graph queries — what calls this, what does this call, what leads
here, what does it use, how does it reach data, what does it write, what
depends on it, where is access enforced, what could not be resolved around it.

Two rules make these answers worth reading:

- **An import is never an answer to "what calls this".** The question asks
  about calls, and imports are a separate fact with a separate answer.
- **An empty answer carries a sentence.** "No evidenced call into this subject
  was found in this snapshot. That does not establish that nothing calls it."
  A bare empty list would state something the model never established.

Nothing in either read is generated prose. If an explanation layer is ever
added on top, it takes these structured facts as input; it does not get to
invent a relationship.

### Saved views, notes and hand-drawn links

The canvas can be used as a planning board: arrange the nodes, write notes,
draw a boundary around a few subjects, sketch an arrow you suspect exists, and
save the whole thing as a named view (`?view=<id>`).

All of it is human-authored, and the separation from repository evidence is
structural rather than a convention to remember:

- It lives in its own table (`procli_system_canvas_views`, migration `029`) and
  its own domain module. A canonical read cannot pick it up: it is not in the
  subject table and not in the relationship table.
- A **hypothesis link** is its own type. It has no relationship type, no
  evidence and no confidence, so it cannot be passed to a trace, a graph, an
  overlay or an export — it would not typecheck, let alone validate.
- A **manual group** creates no `CONTAINS`. A **position** is never written
  into a subject; a subject does not have a position.
- Every annotation carries **who wrote it and when**, set server-side from the
  actor. A note whose author is unknown is indistinguishable from something the
  system concluded.
- The canvas shows a **legend** whenever a view is open, naming each mark in
  words: evidenced, inferred, unresolved, hypothesis, user note, manual group,
  evidenced boundary. Nothing depends on noticing a dash pattern.

**Authoring happens beside the canvas, and a draft says it is a draft.** The
annotation editor writes a note against the selected subject, and builds groups
and hypothesis links from subjects marked in the inspector — so an annotation
always names what it is attached to rather than depending on where a pointer
was released. Placed notes can be dragged while arranging. Until the view is
saved, every draft annotation is drawn and listed as **unsaved**: it exists only
in the open tab, and the interface never lets that read as stored.

**Snapshot policy is explicit.** A view is either pinned to one snapshot or
follows the latest analysis. A follow-latest view opened against a newer
snapshot can lose what its annotations point at, and the tempting repair —
reattach the note to the subject with the same name — is exactly what puts
somebody's words against the wrong thing. So an annotation whose anchor is gone
comes back marked orphaned, with its text intact, attached to nothing. Saved
positions for departed subjects are kept rather than discarded, and reported.

**Concurrency**: a save states the revision it was editing, and the store
matches on it. Two people arranging the same shared view do not overwrite each
other — the second save is refused with `409` and the stored version, so the
person can see what they would have replaced.

**Permissions** follow the project's roles. A private view belongs to whoever
made it; a shared view can be edited by the project; an observer may read views
and not save one. A shared view never widens visibility: an annotation
referencing a subject a reader may not see resolves as orphaned rather than
naming it.

### Comparing snapshots, and what a change reaches

`?compareSnapshot=<id>` puts the canvas in comparison mode over the existing
comparison engine (`comparison.ts`) — no second diff. Changed subjects are
marked on the map *and labelled* "changed"; removed subjects are drawn in a
band above it, headed "In the compared snapshot and not in this one", because a
node placed among the others says it still exists.

Subjects are matched by canonical identity, never by name. Where identity
itself changed, the comparison reports a removal and an addition rather than
guessing a rename nobody can prove.

`GET /system/impact?subject=&depth=` answers what a change to one subject is
connected to. The word is deliberate: this is **connectedness, not
consequence**. The model knows a screen reaches a service that writes to a
store; it does not know whether changing the service breaks the screen, and
counting edges does not turn the first into the second. Every response carries
`IMPACT_IS_CONNECTEDNESS_NOT_CONSEQUENCE`, and the interface says "potentially
affected" throughout.

There is **no impact score**. Seven kinds of exposure compressed into one
figure is a figure nobody can reconstruct, and it gets quoted in decisions as
though it were measured. The dimensions are reported separately:

| Dimension | Counts |
| --- | --- |
| Screens | Routes that reach this subject. |
| Runtime dependents | Endpoints, actions and services that reach it. |
| Data | Stores and entities it reaches. |
| Integrations | External providers it reaches. |
| Access controls | Authentication and authorization on connected paths. |
| Async work | Queues, jobs and schedules it reaches. |
| Unresolved paths | Connected paths ending at a target that could not be resolved. |

The last one is the counterweight to the others: whatever lies past those paths
is in none of the counts above, and the panel says so. Nothing follows
`IMPORTS` — an import is not a path anything travels at run time, and counting
it would inflate every number here.

### Deep links

Everything a reader might send to a colleague is in the URL: `snapshot`,
`lens`, `overlay`, `focus`/`depth`, `trace`/`intent`, `explain`, `ask`/
`askSubject`, `select`, `view`,
`compareSnapshot` and `impact`. The viewport is not — where somebody happened to
scroll is not part of what they are showing you.

### Release readiness

The canvas was audited as a production feature — accuracy, UX, accessibility,
performance, security, persistence and snapshot integrity — with the findings,
the fixes and the tested claims recorded in
[`system-canvas-release-readiness.md`](./system-canvas-release-readiness.md).

Three defects came out of that audit and are fixed: a private saved view was
readable by anyone with its id, a malformed stored view could take the whole
map down, and a refused save disappeared into a query string nothing rendered.

### Why no graph library

`react-flow`, `cytoscape`, `elkjs` and `dagre` were considered. The canvas is
built from first-party SVG and a deterministic layered layout instead:

- **Bundle.** The system routes grow ~10 kB over the rest of the app. The
  smallest of those libraries is several times that, and `elkjs` an order of
  magnitude more.
- **Determinism.** Force-directed and worker-based layouts redraw differently
  between refreshes. A map two people describe to each other has to be the same
  map twice.
- **SSR.** The text view and the first paint are server-rendered. A library
  that requires a measured DOM before it can place anything cannot do that.
- **Accessibility.** These libraries render to canvas or to their own DOM, and
  keyboard access and accessible names would have to be rebuilt on top anyway.
- **Cost of leaving.** The domain graph, the projection and the layout are
  independent of any rendering library, so adopting one later is a change to
  the components, not to the model.

Revisit this if graphs routinely exceed a few hundred drawn nodes, where
incremental rendering and worker layout start to earn their weight.

## The experience model

The thirteen inventories describe what was built. The experience model
describes what a person using it meets: **screens**, the **states** a screen can
be in, the **actions** on it, and the **navigation** between them.

It is a projection, not a second model. There are no experience subjects, no
second scan and no separate identity: a screen points at its canonical route
subject, an action at the component subject and the relationship that evidenced
it, and every entry carries the same origin, confidence, evidence and limitation
codes the canonical model already had. `GET /api/projects/:id/system/experience`
serves it.

What may become what:

| Concept | Built from | Never built from |
| --- | --- | --- |
| Screen | A `ROUTE` subject that is not a layout. | A directory, a folder name, an empty segment. |
| Layout | An evidenced `CONTAINS`/`RENDERS` from a layout route. | Path nesting on its own. |
| State | An App Router `loading` / `error` / `not-found` file — a framework convention with one meaning. | A boolean, a name containing "modal", a conditional. |
| Action | A form with an evidenced target, a control with a resolved handler, a link, a redirect. | A component name, an icon, a CSS class, a label. |
| Navigation | A canonical `ROUTES_TO` relationship. | Two routes sharing a parent. |

Actions follow the render chain one hop by default: a screen renders a
component, that component holds the button. Following it further would put
every button in a shared component on every screen that uses it.

A relationship type is not always specific enough to describe what a person
experiences — `ROUTES_TO` covers a link, a router push, a redirect and a route
handler binding, and a link is a choice while a redirect is not. The extractor
reads which one it is, and canonical relationships carry it in `detail`
(migration `028`) rather than dropping it or splitting the type.

The gaps are stated rather than left to be inferred from a short list:

- `RUNTIME_ONLY_UI_STATES_NOT_PROVABLE_FROM_SOURCE` — a spinner toggled by a
  hook is real and unprovable from source.
- `CONTROLS_WITH_UNRESOLVED_HANDLERS_ARE_NOT_LISTED` — a control whose handler
  resolves to nothing in the repository leaves no relationship to list.
- `STATE_CONTENT_NOT_ESTABLISHED_FROM_SOURCE` — the convention proves the state
  is reachable, not what the user sees in it.
- `ACTION_TARGET_UNRESOLVED`, `NAVIGATION_TARGET_UNRESOLVED` — the binding was
  found and the destination was not.

Framework support is Next.js App and Pages Router, which is what the extraction
substrate recognises. A repository it does not recognise produces no screens and
says so; it never produces a plausible-looking few.

## Role projections

Observer payloads are built, not filtered. An observer sees every subject
without its technical name, and its evidence arrives without paths, ranges,
symbols or excerpts — so there is nothing in the payload for the browser to
hide. Where a structural preview is shown it carries the exact
label `Source-derived structural preview – not a runtime screenshot`.

## What is connected, and what is not

The gateway reads the project and its snapshots. Every extraction domain —
subjects, relationships, journeys, access, dependencies, async work, evidence
and finding links — is marked `UNAVAILABLE` with its reason, because the
extraction pipeline is not connected to this workspace yet.

That is deliberate. A gateway returning empty subject lists would render a
system with no routes, no data stores and no integrations, which reads as "we
looked and there is nothing there". As each extractor lands, its branch starts
returning real subjects and its `UNAVAILABLE` marker goes away; nothing
downstream changes.

Still to build: the extraction pipeline itself, incremental re-analysis,
compare-between-snapshots, exports, and the outbox subscription that triggers
reprojection (the job and its trigger predicate exist; the subscription does
not).

## Running it

```bash
pnpm dev:api    # serves /api/projects/:projectId/system/...
pnpm dev:web    # set PROCLI_API_URL to point at it

PROCLI_WEB_FIXTURES=1 pnpm dev:web   # sample model, marked on every page
```
