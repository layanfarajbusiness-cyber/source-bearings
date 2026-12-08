# Repository structure

Source Bearings is a pnpm/Turborepo monorepo: a modular backend (`apps/api` +
`apps/worker`), a web application (`apps/web`), the CLI
(`apps/cli`), and shared packages under `packages/`. It ships two analysis
engines — `procli quality` (maintainability, typing, testing, architecture)
and `procli audit` (security-sensitive implementation risks) — and one web
product that reads how an application is built. The packaged CLI in `apps/cli` sends requests to a configured API.

## Product entry points

| Path | Purpose |
| --- | --- |
| `/` | Product landing page. |
| `/demo` | Bundled route and source browser in local demo mode. |
| `/understand/repositories` | Connected GitHub repositories and the status of their analysis runs. |
| `/understand/workspace/:projectId` | Overview, Routes, Journeys, Data Flow, and Gaps for a connected repository. |
| `/understand/workspace/:projectId/settings` | Refresh analysis, inspect run history, or disconnect a repository. |

The full workspace begins at the repository list. The local demo uses the
same source model and a bundled sample without the API, worker, or database.

Builder Only reads the application through the **Application Knowledge Graph**
(`packages/domain/src/application-knowledge/`), a projection of the canonical
System Model into the product's vocabulary — five derivation states and
per-domain coverage. It is a facade, not a second model: subject ids,
relationship ids, evidence and snapshot identity pass straight through. Its
contracts live in `packages/contracts/src/builder-only/`.

Page View renders a `StaticPageModel`: inert data with a closed set of safe
primitives and no field able to carry a component, a handler or raw markup.
Repository code is never executed and never rendered as markup.

### How a page reaches the screen

The chain from repository to rendered element is one path with no branches,
and it is worth stating in full because the product's whole promise is that a
builder can walk it in reverse — click a thing, see the code that made it.

1. A workspace run parses the repository and builds the canonical System
   Model. Immediately afterwards, in the same unit of work,
   `extractPageModelsForSnapshot` derives a `StaticPageModel` for each page
   route, while the source files are still in memory.
2. Only the derived model is persisted, through `PageModelStore`, together
   with bounded redacted source excerpts keyed by evidence id. Repository
   source itself is never stored.
3. `BuilderOnlyQueryService` reads it back and `buildPageModelView` projects
   it for the reader's role, dropping paths, line numbers and excerpts for
   anyone without source visibility.
4. The GET-only Builder Only router serves it, and the web tier reads it as an
   `AttentionResult` — so a page that could not be reconstructed arrives as a
   named unavailability rather than as an empty page.

Extraction is bounded rather than best-effort: page routes are sorted by
canonical key and capped by `PAGE_MODEL_ROUTE_BUDGET`, and routes past the cap
get a named limitation and no model. A run never fails because page extraction
did, and a partial extraction reports `PAGE_STRUCTURE` coverage as `PARTIAL`
rather than presenting a fragment as a complete page set.

Source excerpts are captured at extraction time rather than fetched on demand
because the GitHub provider reads whole repository archives only — there is no
single-file read — so fetching on click would download an entire repository per
element. The excerpts are bounded (60 lines, 4,000 characters) and pass through
the same `safeExcerpt` redaction the System Model already uses.

### How a journey reaches the screen

Journeys are a projection, not a second extraction. The chain is:

1. `buildBuilderOnlyExperience`
   (`packages/domain/src/application-knowledge/experience/`) turns the
   canonical System Model and the reconstructed pages into the **Experience
   Model**: screens (canonical route subjects), the states each screen can be
   found in, the interactions on it, and the transitions between them. It
   resolves a control's destination by matching the URL it was written with
   against the route patterns — never by a similar name, a folder or a label.
2. `buildBuilderOnlyExperienceModel` projects it for the reader's role, under
   the same visibility rules as every other read: a reader without source
   visibility keeps every screen, state and step and loses the paths, the line
   numbers and the branch expressions.
3. The GET-only Builder Only router serves it at `/builder-only/experience`,
   as one model for the whole snapshot — a journey crosses screens, so a
   per-screen read would be a round trip per screen.
4. `packages/analysis/src/builder-only/journeys/` computes the views: bounded
   path discovery from evidenced entry points, the catalogue, the storyboard
   layout and its text alternative, and the path explorer. All of it is pure
   functions over the already-projected contract.

Discovery is bounded rather than best-effort: breadth-first from evidenced
entry points, with caps on depth, fan-out, paths per entry and paths overall,
and every cap reported rather than applied silently. Paths are ranked before
the cap is applied — endings that reach somewhere first, then the shorter path
— because a screen with several unfollowable destinations emits a stub for
each of them, and a cap applied in emission order spends itself on stubs and
drops the path that reaches the outcome.

A journey is `COMPLETE` only when its start is established, every step
resolved, and its ending an outcome the source draws. A path that simply ran
out of traced interactions is `PARTIAL`: "no interaction is evidenced as
available from this state" is this analysis saying what it found, not proof
the screen is a dead end. A destination Procli could not follow is `PARTIAL`
too, because that is a limit of the analysis rather than a defect in the
application. `BROKEN` is reserved for a destination that was followed and
found missing — a canonical relationship carrying a broken-reference code.

Where a path stops is read from the transition's own limitation code rather
than from the destination literal. The literal is source text and is withheld
from readers without source entitlement, so deciding from it would make "this
path leaves the application" change with who is looking at it.

Journey subjects the workspace engine chains out of route names are not
presented as declared journeys. `Home → Orders` is a sentence about a
directory listing, and showing it beside a journey a person wrote down would
make the one claim on that page that is genuinely about intent
indistinguishable from a guess at it.

Ownership of the workspace feature areas is described in
[Module boundaries](builder-only/module-boundaries.md) and enforced by
`tests/contract/builder-only-module-boundaries.test.ts`.

`packages/analysis/src/builder-only/` and
`packages/domain/src/application-knowledge/` were once allowlisted in
`tests/contract/no-unreachable-modules-contract.test.ts`, on the grounds that
only Next.js routes read them and file-based routing is invisible to a graph
walk. That exemption has been removed. Page extraction runs inside the
workspace run and the knowledge facade is read by the query service, so both
trees are now reachable from a real entry point and are checked like anything
else. If they ever stop being reachable, that is the spine above coming apart,
and it should fail that test rather than be allowlisted back.

This document says where each kind of code lives. If you are moving code in
from another repository, read this first and place it accordingly — do not
create a new top-level area. For the full target architecture — domain
modules, application layer, projections, events, authorization, deployment —
see the architecture proposal this repository is being built toward; the
tables below are the current, as-built map.

## Top level

| Path | Holds |
| --- | --- |
| `apps/api/` | The HTTP API: auth, request context, validation, command/query dispatch, response serialization. No business decisions. |
| `apps/worker/` | Asynchronous analysis, projection, verification, export and notification jobs. |
| `apps/web/` | The Next.js landing page, demo, and repository workspace. |
| `apps/cli/` | The API-backed CLI and the local development CLI. |
| `packages/` | Everything shared between apps — domain rules, application logic, the analysis engines, persistence, contracts, and more. See below. |
| `infrastructure/` | Dockerfiles, deployment manifests, database and monitoring infra. |
| `tests/` | Vitest suites, mirroring `packages/`/`apps/`. |
| `scripts/` | Node scripts, grouped by what they serve. |
| `docs/` | Design notes and contracts, grouped by subsystem. |
| `benchmarks/` | Benchmark manifests, ground truth, run summaries, evaluations. |

## `packages/`

| Package | Owns |
| --- | --- |
| `packages/shared/` | Cross-cutting primitives: scan targets, errors, hashing, server config. Keep it small. |
| `packages/contracts/` | Shared API/command/query/event schemas and DTOs between backend and web. |
| `packages/quality/` | The quality engine. See `docs/quality/quality-architecture-map.md`. |
| `packages/audit/` | The audit engine: patterns, flow analysis, findings, reporting. |
| `packages/api-client/` | The typed cloud-request client used by `apps/cli` and (via `@procli/ui`-adjacent server code) `apps/web`. |
| `packages/analysis/` | Repository understanding: snapshot extraction, the workspace/system-model pipeline, engine orchestration (`run-scan`), and the CLI command handlers for quality/audit. |
| `packages/domain/` | Business rules and domain models: `collaboration/` (tenancy, projects, memberships, repositories and snapshots), `system-model/`, `application-knowledge/` and `billing/`. |
| `packages/application/` | Commands, queries, workflows, policies and ports that sit between HTTP controllers and the domain layer. |
| `packages/persistence/` | PostgreSQL repositories, migrations, stores, and (as adopted) object storage/queue/cache adapters. |
| `packages/authorization/` | Resolving the caller's project membership. |
| `packages/projections/` | Read models the frontend renders: the System Model and Builder Only projections. |
| `packages/observability/` | Logging, metrics, tracing and the audit trail. |
| `packages/testing/` | Shared fixtures, builders and test doubles. |
| `packages/github/` | The GitHub App adapter: installations, repository listing, and reading source at a commit. Implements the application's provider port, so it is the only package that knows GitHub exists. |
| `packages/ui/` | Shared design system for the web app. |

`packages/quality` and `packages/audit` do not import each other. Anything
both need belongs in `packages/shared`. `packages/domain` and
`packages/application` do not import `packages/persistence` internals
directly outside their designated port/adapter seams — see each package's
`src/index.ts` for its current state; several of the packages above still
carry pre-monorepo code organized by storage/HTTP concern rather than by
domain module, with a note in their barrel file pointing at the follow-up
decomposition.

## `packages/quality` layout

The root of `packages/quality/src` holds orchestration only:

- `run-quality-scan.ts` — the one canonical scan orchestrator
- `quality-scan-discovery-stage.ts`, `quality-scan-rule-stage.ts` — its stages
- `quality-result.ts` — the result contract
- `quality.ts`, `quality-compat-*.ts` — the public facade and output adapters

Everything else sits in a named area: `discovery`, `parser`, `profiler`,
`classifier`, `classification`, `context`, `project-model`, `rules`, `scoring`,
`findings`, `recommendations`, `renderers`, `reporting`, `output`, `baseline`,
`command`, `config`, `ignore`, `files`, `modes`, `performance`, `utils`.

Import-graph work belongs to `project-model`. Finding visibility and noise
control belong to the rule quality gate and the display policy in
`rules/registry`. Neither gets a second home.

Rules live under `packages/quality/src/rules/<category>/`, one file per rule,
named for its public ID: `e001-explicit-any.ts`,
`c004-direct-state-mutation.ts`. Each category folder has an `index.ts`
exporting the rule list and a `runXRules` entry point. `rules/core` holds the
rule type and executor; `rules/registry` holds the manifest, descriptors,
governance and display policy.

## `apps/web` layout

`apps/web/src/app/` holds two route groups: `(public)` (sign-in, sign-up) and
`(builder-only)/understand/...` — the repository list at `repositories/` and
each workspace at `workspace/[projectId]/...`. The repository list renders in
`RepositoriesShell`; a workspace renders in `BuilderOnlyWorkspaceShell` with two
navigation rows and no sidebar: `BuilderOnlyTopBar` (home to Overview, the
workspace and route choosers, Settings, and an account menu with All
repositories) and `BuilderOnlyTabs` (Routes, Journeys, Data Flow, Gaps).

`apps/web/src/features/` holds `builder-only` (the workspace destinations and
settings) and `repository-context` (connecting, scanning and disconnecting
repositories); `widgets/` holds the shells and navigation.

## Tests

`tests/` mirrors the package tree: `tests/quality/rules/e001-*.test.ts`
covers `packages/quality/src/rules/typescript/e001-*.ts`. Cross-subsystem
contract tests go in `tests/contract/`. Fixtures — small synthetic projects
the engines scan — live in `tests/fixtures/`.

Contract tests under `tests/quality/contract/` enforce structure rather than
behaviour: no second scan entry point, no undocumented compatibility file, no
new unsafe cast outside a known list. They fail on drift on purpose. When one
fails, fix the structure or update the contract deliberately — do not widen the
allowlist to make it quiet.

## Scripts

| Path | Purpose |
| --- | --- |
| `scripts/audit/` | Audit benchmarks, gates, external-repo runs, evaluations. |
| `scripts/quality/` | Quality gates, rule catalog and descriptor generation. |
| `scripts/build/` | Build-time asset copying (e.g. copying `packages/persistence`'s SQL migrations into `dist/`). |
| `scripts/release/` | Published-package (`apps/cli`) security checks. |
| `scripts/eval/` | Agent JSON handoff evaluation. |
| `scripts/shared/` | Helpers the other script folders import. |

Scripts resolve the repository root relative to their own file. A script that
moves between folders must have that resolution updated.

## Benchmarks

The `benchmarks/` directories contain input manifests and instructions.
Run outputs and local evaluation manifests are ignored. They can contain source
excerpts, machine-specific paths, and findings that have not been reviewed.

## Where new code goes

1. Does a canonical package or domain module already own this concern? Put it
   there.
2. Is it a rule? `packages/quality/src/rules/<category>/<id>-<slug>.ts`, plus
   a test.
3. Is it a command, query or workflow? `packages/application/src/{commands,
   queries,workflows}/`, following `docs/ARCHITECTURE-monorepo-proposal.md` §2.3.
4. Is it a compatibility shim? Prefer not to. If you must, document it in
   `docs/quality/quality-architecture-map.md` — the contract test requires it —
   and give it a removal plan in the same change.
5. Does it duplicate something that already exists? Delete the old one in the
   same commit. Two live generations of the same logic is the failure mode this
   repository has already paid for once.
6. Does a frontend page need a combination of several canonical entities? That
   is a read projection in `packages/projections/`, populated by an
   `apps/worker` job — never a duplicate record owned by the page.
