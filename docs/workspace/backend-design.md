# Procli Assurance Graph — Backend Design & Implementation Status

The "Procli manifest" is the **Assurance Graph**: a deterministic, AI-free fact
layer where the same repo + same structured inputs produce an identical graph
and identical verdicts. One graph is the product; every other subsystem is a
producer of, or a projection over, that graph.

This document is the design spec **plus** a status map to the implementation in
[`packages/analysis/src/workspace/`](../../packages/analysis/src/workspace). The fact-layer engines are pure functions
and fully unit-tested (`tests/workspace/`).

## Design commitments (non-negotiable invariants)

1. **User code is never executed** — static parse + ingested CI only.
2. **No node/edge/finding without provenance** (repo·commit·file·lines).
3. **Fact layer is deterministic and AI-free**; verdicts reproduce exactly from
   the same inputs.
4. **Evidence level is always recorded**; inferred is never rendered as fact and
   is never upgraded without real resolution.
5. **Client projection cannot leak internal fields** — redaction enforced
   server-side.
6. **Existing Audit & Quality are producers on the shared graph**, not separate
   dashboards.

## The pipeline

```
verify connections → synthesize assurance controls → build graph
  → overlay findings → ingest runtime → invariants → group journeys
  → reconcile → verify claims → roll up → detect flags
  → project (internal | client)
```

Entry point: [`runManifestPipeline`](../packages/analysis/src/workspace/pipeline.ts) — a single
pure function over `ManifestInput`.

The **assurance-control synthesis** stage
([`engines/assurance-synthesis.ts`](../packages/analysis/src/workspace/engines/assurance-synthesis.ts))
bridges the Connection Verification Engine (which records auth/ownership/
validation/test as candidate facts) to the consumers that key off dedicated
relationship edges (reconciliation, claim verification, projection): a *positive*
candidate fact becomes a first-class `authenticatesThrough`/`authorizes`/
`validates`/`testedBy` edge plus a control/test node. It is additive,
deterministic, and never overrides a control a producer already emitted.

A repo snapshot reaches the pipeline through
[`extractManifestInput`](../packages/analysis/src/workspace/extract/select-extractor.ts) (stack
detection → extractor → `ManifestInput`), which the scan API invokes when a
source-file snapshot is posted.

## Implementation status

| § | Capability | Module | State |
|---|---|---|---|
| 1 | Graph substrate (node/edge taxonomy, provenance, evidence) | `substrate/*` | Implemented |
| 2 | Pipeline orchestrator | `pipeline.ts` | Implemented |
| 3–4 | Stack extractors → `ManifestInput` (Next.js App Router, Node backend, universal fallback + dispatcher) | `extract/*` | Implemented |
| 5 | Connection Verification Engine (12 checks → status) | `engines/connection-verification.ts` | Implemented |
| 6 | Evidence Engine (levels + stronger-evidence merge) | `substrate/provenance.types.ts`, verification | Implemented |
| 7 | Overlay integration (finding contract + attachment + path propagation) | `engines/overlay-integration.ts` | Implemented |
| 8 | Runtime evidence ingestion (normalized CI report → runtime stamps) | `engines/runtime-evidence.ts` | Implemented |
| 9 | Intended-vs-Actual reconciliation | `engines/reconciliation.ts` | Implemented |
| 10 | Claim verification + template catalog | `engines/claim-verification.ts`, `engines/claim-templates.ts` | Implemented |
| 11 | Capability & journey grouping | `engines/grouping.ts` | Implemented |
| 12 | Assurance roll-up (worst-of + hard gates) | `engines/rollup.ts` | Implemented |
| 13 | Projection & redaction (internal vs client) | `projection/projection.ts` | Implemented |
| 15 | Persistence schema + serialization + Postgres store | `migrations/002+003`, `persistence/serialize.ts`, `packages/persistence/src/workspace/postgres-workspace-store.ts` | Implemented |
| 16 | Scan-lifecycle API (scan/graph/journeys/reconciliation/claims/client-map/acceptance/diff) | `apps/api/src/http/controllers/workspace-api.ts`, `packages/application/src/workspace/workspace-router.ts`, `engines/diff.ts` | Implemented |
| 17 | Structural invariants (pre-persist) | `invariants.ts` | Implemented |
| 18 | Highest-value flag catalog | `engines/flag-catalog.ts` | Implemented |
| F/G | Assurance-control synthesis (candidate facts → control/test edges) | `engines/assurance-synthesis.ts` | Implemented |

### API surface (§16)

Mounted at `/v1/manifest` in `apps/api/src/http/controllers/dev-server.ts`, routed by the pure
`routeManifest` (testable without a socket):

| Method | Path | Role | Returns |
|---|---|---|---|
| POST | `/v1/manifest/scan` | engineering | extracts a source-file snapshot **or** accepts a pre-built graph, runs the pipeline, content-addressed dedupe by all inputs |
| GET | `/v1/manifest/scan/:id/graph` | engineering | full internal graph; `?overlay=critical-quality\|security\|critical-quality-and-security` adds `overlayView` (the filtered chart for the two buttons) |
| GET | `/v1/manifest/scan/:id/overlay?mode=` | engineering | the two chart-override buttons: only critical-quality / security shapes + issues with exact locations |
| GET | `/v1/manifest/scan/:id/node/:id/hover` | engineering | shape click: node family/type, exact source range, and every issue on it with its exact file:line |
| GET | `/v1/manifest/scan/:id/edge/:id/hover` | engineering | edge click: source/target endpoints + ranges, broken/unlinked reason, candidate targets, resolver trace, exact-line issues |
| GET | `/v1/manifest/scan/:id/routes` | engineering | route index: every entry point with health, auth, caller/downstream counts, security/quality finding roll-ups |
| GET | `/v1/manifest/scan/:id/route/:sel[/chart]` | engineering | one route: summary row, or (`/chart?overlay=all\|security\|quality`) the full connected chart — callers, controls, downstream, broken connections, on-path findings |
| GET | `/v1/manifest/scan/:id/journeys` | engineering | capability/journey roll-up |
| GET | `/v1/manifest/scan/:id/journey/:jid` | engineering | one journey's flow + evidence |
| GET | `/v1/manifest/scan/:id/node|edge/:eid` | engineering | element + provenance + findings |
| GET | `/v1/manifest/scan/:id/reconciliation` | engineering | intended-vs-actual matrix |
| GET | `/v1/manifest/scan/:id/claims` | engineering | claim verdicts |
| GET | `/v1/manifest/scan/:id/flags` | engineering | flag catalog + path risks |
| GET | `/v1/manifest/scan/:id/diff?since=` | engineering | changed nodes / newly broken/fixed / status changes |
| GET | `/v1/manifest/scan/:id/client-map` | client | **redacted** projection (guarded by `assertClientSafe`) |
| POST | `/v1/manifest/scan/:id/acceptance` | client | approve / approve-after-fixes / request-changes |

The backend is complete end-to-end: deterministic fact layer, three stack
extractors + a stack-detecting dispatcher (`extractManifestInput`), the full
scan-lifecycle API, and both in-memory and Postgres-backed stores (selected by
`PROCLI_STORE_MODE`). The Postgres store persists the canonical scan document
for exact retrieval alongside the structured rows for SQL analytics.

Remaining work is incremental breadth: more `extract/*` seams for other stacks
(Django, Rails, Spring, GraphQL), a job queue for async/cancelable scans (§11),
and the semantic parse depth of §3–§4 (swapping regex signals for `ts-morph`
resolution, reusing the existing audit engine). All of it feeds the same
`ManifestInput` contract. Tests: `tests/workspace/`, 53 cases.

## Route-centric CLI (`procli workspace`)

The graph is the product, but people reason about an app one **route** at a
time. `procli workspace` is the terminal front door to the fact layer that makes
that the primary interaction:

```
procli workspace [route] [--path <dir>] [--audit] [--quality] [--no-overlay] [--json]
```

Flow (all local, nothing executed):

1. `command/collect-files.ts` reads the repo snapshot from disk (same exclusion
   posture as the rest of the engine).
2. `command/overlay-adapters.ts` optionally drives the existing **Audit**
   (security) and **Quality** (maintainability) engines at the contract-runner
   level — no CLI printing, no cloud — and maps their findings onto the shared
   `Finding` contract (§7), so they attach to the graph as evidence producers.
3. `extractManifestInput` + `runManifestPipeline` build the deterministic graph.
4. `engines/route-catalog.ts` (`buildRouteCatalog`) projects a **route index**:
   every API route, server action, webhook, background job, and navigable page,
   each with derived health (`healthy`/`broken`/`orphan`/`external`), auth
   presence, caller/downstream counts, and rolled-up security/quality finding
   counts. `selectRoute` resolves a user selector (id, `METHOD PATTERN`, pattern,
   or unique substring) to one route.
5. `engines/route-chart.ts` (`buildRouteChart`) assembles the **detail chart**
   for a chosen route: upstream callers → controls → the route → downstream
   services/data/external/tests, every edge's status/reason, broken connections,
   and every finding on that exact path. The `overlay` argument (`all` /
   `security` / `quality`) filters which findings surface — this is the
   "override" `--audit` / `--quality` expose.

With no route argument the command lists the catalog; with a route it renders the
chart. `--json` emits the structured catalog/chart for tooling. Both route-index
and route-chart modules are pure read-models over a `ManifestResult`, so they
inherit the determinism and provenance guarantees of the fact layer. Tests:
`tests/workspace/route-catalog.test.ts`, `route-chart.test.ts`,
`manifest-command.test.ts`.

## Status taxonomies

**Connection status (§5.2):** `connected` · `runtime-verified` · `inferred` ·
`broken` · `unresolved` · `external`. Only checks provable from static facts set
`connected`/`broken`; anything dynamic resolves to `inferred`/`unresolved`.

**Evidence level (§6):** `observed` · `structural` · `runtime` · `inferred`.

**Reconciliation state (§9.2):** intended-and-implemented ·
implemented-and-verified · intended-but-absent · implemented-but-disconnected ·
implemented-but-untested · present-but-not-intended · contradictory · unknown.

**Journey roll-up (§12):** ready · partial · exception · blocked · incomplete ·
provisional (worst-of aggregation with critical/high security hard-gates).

## Two projections, one graph (§13)

- **Internal Engineering Map** — everything: files, line numbers, evidence,
  findings, exact operations.
- **Client Assurance Map** — a redacted projection keyed to capabilities. Built
  by *whitelisting* client-safe fields (never by stripping an internal object),
  and guarded by `assertClientSafe()` so an internal field can never leak by
  omission.

### Overlay buttons + shape inspection (engineering)

Two chart-override buttons filter the internal map to **only critical-quality**
or **only security** issues (`projectOverlayView`, `GET …/overlay?mode=`): the
response lists the exact shapes to show (`inScopeNodeIds`/`inScopeEdgeIds`), the
propagated at-risk path (`atRiskNodeIds`), and every selected finding with its
precise `file`/`startLine`/`endLine`.

Clicking any shape (`…/node/:id/hover`, `…/edge/:id/hover`) returns its family
(frontend/backend/data/assurance) and type, the exact declaration source range,
and a `findings[]` list where each issue carries its `ruleId`, severity, overlay
`bucket`, and exact `location` — so a broken/unlinked edge or a flagged node
points straight at the line that produced it. Source *content* is never stored
(privacy §), so these expose the precise range + commit + content hash the
client reads the code from, not the code itself.
