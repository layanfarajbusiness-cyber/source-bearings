# Source Bearings

Source Bearings is a developer tool for understanding an application from its
source code. It maps routes, user journeys, and data flows, then lets you inspect
the files and lines behind the relationships it finds.

![Source Bearings landing page with three views from the sample workspace](docs/images/landing-page.png)

## What it helps you answer

| When you need to… | Start here |
| --- | --- |
| Get oriented in an unfamiliar codebase | Open the route map to find pages, API handlers, and the links between them. |
| Understand what a change could affect | Follow an evidenced connection from a page or action to another route, a request handler, or a supported data operation. |
| Explain how a feature works in a review | Open the source excerpt behind a finding and inspect the same commit the workspace analyzed. |
| Decide where to investigate next | Review unresolved references, partial analysis, and source-backed gaps. |

## Try it in three commands

Use Node.js 22.12 or later in the 22 series, or Node.js 24, with pnpm 10.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo
```

Open [localhost:3000](http://127.0.0.1:3000) or the address shown in your
terminal. Choose **Open sample workspace**. In **/tickets**, click **Line 9**
beside the request to `/api/tickets` to highlight the call. Click the
**/tickets/[id]** destination to inspect the ticket detail route.

The demo runs entirely on localhost using a bundled Next.js sample. It
includes the route chooser, connection table, and source inspector.

![The sample workspace with the request to /api/tickets highlighted in its source file](docs/images/source-evidence.png)

## What the repository workspace can do

Connect a GitHub repository to build a workspace for an analyzed commit.

| View | What it shows |
| --- | --- |
| **Overview** | The repository and snapshot being inspected, what analysis covered, and where coverage is incomplete. |
| **Routes** | Discovered pages and handlers, their route patterns, and the links, redirects, or requests the extractor can resolve. |
| **Page view** | A static reconstruction of supported Next.js App Router pages with source references for the elements it can identify. |
| **Journeys** | Source-derived paths through screens, actions, and states, with partial or unresolved steps marked. |
| **Data flow** | Supported paths from inputs through requests, server handlers, or data operations. |
| **Gaps** | Unresolved connections and evidence-backed findings that warrant a closer look. |

For a terminal workflow, the separate CLI sends selected source and configuration
files to the API you configure. `quality` reviews maintainability, typing, and
test coverage. `audit` flags security-sensitive code for manual review.
[CLI setup](apps/cli/README.md) · [Data handling](PRIVACY.md)

## How the analysis works

1. **Import.** The GitHub App gives the deployment access to the repositories
   selected during installation. A workspace run reads a source snapshot tied
   to a commit.
2. **Analyze.** The worker parses supported source patterns and builds a shared
   model of routes, handlers, relationships, and evidence.
3. **Store.** PostgreSQL stores the derived model and bounded, redacted source
   excerpts. The API applies workspace access rules when serving results.
4. **Inspect.** The web app reads the model through the API. Routes, journeys,
   data flow, and gaps are different views of the same snapshot.

Source Bearings uses static analysis, reading repository files as text.
Coverage varies by view. Runtime configuration, dynamic targets, and unsupported
framework conventions can leave parts unresolved.
Page View is a reconstruction from source, and findings are a starting point for
review. See [page reconstruction support](docs/builder-only/static-page-reconstruction.md)
and [data-flow coverage](docs/builder-only/data-flow.md) for concrete limits.

## Repository layout

The code is a TypeScript monorepo managed with pnpm and Turborepo.

| Location | Responsibility |
| --- | --- |
| `apps/web` | Next.js landing page, bundled demo, and repository workspace. |
| `apps/api` | HTTP endpoints, authentication, and workspace queries and commands. |
| `apps/worker` | Background repository analysis and snapshot processing. |
| `apps/cli` | API-backed terminal client and local development entry point. |
| `packages/analysis` | Source extraction and analysis pipeline. |
| `packages/domain`, `packages/contracts` | Shared application model, projections, and API types. |
| `packages/application`, `packages/persistence` | Workspace workflows, storage, and PostgreSQL migrations. |
| `tests`, `benchmarks` | Fixtures, integration and regression tests, and analysis accuracy cases. |

The [architecture guide](docs/ARCHITECTURE.md) traces the code across services.
The [contribution guide](CONTRIBUTING.md) covers development checks.

## Run it with your own repositories

The full deployment uses the web app, API, worker, PostgreSQL, Clerk, and a
GitHub App you configure. Follow the [deployment guide](docs/deployment.md) for
environment variables and database setup. Existing `PROCLI_*` environment
variables and internal `@procli` package names are retained for compatibility.

The bundled demo runs on your machine with sample data. A connected
installation uses the database, Clerk instance, and GitHub App its operator
configures. The template includes no payment integration or automatic
deployment. GitHub Actions checks run when started manually. See
[Data handling](PRIVACY.md) for what the workspace stores and what the CLI sends.

Run `pnpm check` from a Git checkout to validate changes. If you extracted
the source ZIP, run `git init` and `git add .` before running the checks so
the repository checks can read the file index. The project is distributed
under the [MIT license](LICENSE).
