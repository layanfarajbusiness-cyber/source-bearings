# Procli target architecture

This is the north-star design the monorepo in this repository is being built
toward: a TypeScript monorepo with a modular backend, a web application,
asynchronous analysis workers, and shared contracts, organized around bounded
business capabilities rather than route pages.

> **Note.** The Builder + Buyer delivery-acceptance modules this proposal
> describes (buyer review, sharing, acceptance, change control, notifications,
> attention and risk workspaces) were removed. Read the sections about them as
> history; `docs/ARCHITECTURE.md` describes the one product that remains.

`docs/ARCHITECTURE.md` is the as-built map — what exists today and where to
put new code. This document is the target it is converging on. When the two
disagree, `docs/ARCHITECTURE.md` describes reality and this file describes the
plan; update the as-built doc as each piece of the plan lands.

## 1. Top-level repository structure

```
procli/
├── apps/
│   ├── web/                       # Builder and buyer frontend
│   ├── api/                       # Public/internal HTTP API
│   ├── worker/                    # Analysis and projection workers
│   └── cli/                       # Local Procli CLI
│
├── packages/
│   ├── domain/                    # Business rules and domain models
│   ├── application/               # Commands, queries and workflows
│   ├── contracts/                 # Shared API/event schemas
│   ├── persistence/                # PostgreSQL repositories and migrations
│   ├── analysis/                  # Repository understanding and evidence
│   ├── audit/                     # Procli Audit engine and adapters
│   ├── quality/                   # Procli Quality engine and adapters
│   ├── projections/               # Read models for frontend workspaces
│   ├── authorization/             # Tenant, project and visibility policy
│   ├── events/                    # Domain-event contracts and event bus
│   ├── observability/             # Logs, metrics, tracing and audit trail
│   ├── ui/                        # Shared design system
│   ├── api-client/                # Typed frontend API client
│   └── testing/                   # Shared fixtures and test utilities
│
├── infrastructure/
│   ├── docker/
│   ├── deployment/
│   ├── database/
│   └── monitoring/
│
├── docs/
├── scripts/
├── pnpm-workspace.yaml
├── turbo.json
└── package.json
```

The architectural unit is no longer "the route page." It is a bounded
business capability. Pages consume those capabilities through queries and
commands.

## 2. Backend architecture

The backend is a modular monolith with asynchronous workers, not an early
microservice system.

```
HTTP API
   ↓
Application commands and queries
   ↓
Domain modules
   ↓
Repositories and external adapters
   ↓
PostgreSQL / object storage / GitHub
```

Asynchronous work follows a separate path:

```
Domain or analysis event
   ↓
Queue
   ↓
Worker
   ↓
Projection update
   ↓
Frontend notification
```

### 2.1 API application

```
apps/api/
└── src/
    ├── bootstrap/
    ├── http/
    │   ├── middleware/
    │   ├── controllers/
    │   ├── errors/
    │   └── routes/
    ├── auth/
    ├── realtime/
    └── main.ts
```

The API application contains only:

- Authentication and request identity.
- Tenant and project context resolution.
- Request validation.
- Authorization enforcement.
- Command and query dispatch.
- Response serialization.
- HTTP error translation.
- Real-time update endpoints.

It must not contain core business decisions. Each domain exposes its own
router or controller registration instead of one handler manually dispatching
every path.

### 2.2 Domain modules

```
packages/domain/src/
├── identity/
├── tenants/
├── projects/
├── repositories/
├── snapshots/
├── system-model/
├── route-exploration/
├── risks/
├── buyer-needs/
├── collaboration/
├── evidence/
├── verification/
├── acceptance/
├── activity/
└── reporting/
```

**identity** — users, organizations, memberships, roles, invitations,
sessions, service identities.

**projects** — project lifecycle, builder and buyer organizations, connected
repositories, active delivery scope, environments, project settings.

**repositories** — repository connections, branches, commits, synchronization,
immutable source snapshots, repository access state.

**system-model** — the repository-derived understanding of the system: routes,
components, services, APIs, server actions, data stores, integrations,
authentication boundaries, jobs, webhooks, user journeys, behaviour flows,
data flows, dependency graph, provenance.

**risks** — canonical normalized risk records: delivery blockers, security
findings, critical quality findings, reliability risks, data risks,
access-control risks, user-experience risks, missing test evidence, broken
connections, unresolved behaviour, accepted risks, reconsiderations,
technical observations. Audit and Quality findings remain canonical in their
engines; the risk domain references and projects them rather than rewriting
raw reports.

**buyer-needs** — buyer requirements, questions, requested changes, behaviour
clarifications, acceptance conditions, evidence requests, builder responses.
Related modules inside one bounded context, not seven disconnected systems.

**evidence** — source evidence, runtime artifacts, test evidence, external
attestations, manual reviews, evidence integrity, evidence visibility,
evidence manifests, evidence-to-claim relationships.

**verification** — verification requests, verification plans, test
requirements, evidence sufficiency, current-snapshot validation, passed,
failed, partial and stale verification.

**acceptance** — route readiness, project readiness, acceptance criteria,
acceptance submissions, route decisions, project decisions, conditional
acceptance, acceptance history, invalidation after material changes.

### 2.3 Application layer

Domain entities are not called directly from HTTP controllers.

```
packages/application/src/
├── commands/
├── queries/
├── workflows/
├── policies/
└── ports/
```

**Commands** change state: `CreateBuyerRequirement`, `SubmitBuilderResponse`,
`RequestEvidence`, `AssignRequest`, `RecordBuyerDecision`,
`AcceptResidualRisk`, `RequestReconsideration`, `SubmitAcceptance`,
`VerifyCondition`, `ConnectRepository`, `StartAnalysis`.

**Queries** return frontend-ready data: `GetDeliveryStatus`,
`ListBuyerRequirements`, `GetRouteOverview`, `GetRiskRegister`,
`ListAssignedRequests`, `GetAcceptanceReadiness`, `GetEvidenceManifest`,
`CompareSnapshots`.

**Workflows** are explicit orchestrations for longer business processes:
`RepositoryConnectedWorkflow`, `SnapshotAnalysisWorkflow`,
`BuyerRequirementAgreementWorkflow`, `RequestedChangeWorkflow`,
`RiskVerificationWorkflow`, `AcceptanceSubmissionWorkflow`,
`AcceptanceInvalidationWorkflow`. A workflow coordinates modules but must not
merge their ownership. Example:

```
Requested change approved
   ↓
Create requirement revision
   ↓
Create implementation work
   ↓
Mark affected evidence stale
   ↓
Recalculate route readiness
   ↓
Create required verification
   ↓
Notify builder and buyer
```

### 2.4 Canonical write models and read projections

The most important architectural distinction:

> Canonical write model ≠ frontend page model

The backend stores authoritative entities — requirement, question, risk,
evidence request, acceptance condition, response, acceptance decision.
Frontend pages often need derived combinations of many entities; those
combinations are read projections, never a page's own duplicate record.

```
Canonical entities
   ↓ domain events
Projection workers
   ↓
Frontend read models
```

Examples: `DeliveryStatusProjection`, `AssignedRequestProjection`,
`RouteReadinessProjection`, `BuyerRequirementRegisterProjection`,
`RiskPostureProjection`, `AcceptanceReadinessProjection`,
`EvidenceCoverageProjection`, `ProjectActivityProjection`.

The Assigned Requests page is the clearest example: it must not own duplicate
request records. It projects actionable items from requirements, questions,
changes, conditions, evidence requests, responses, reconsiderations and
acceptance items. The same principle applies to: what needs attention,
delivery blockers, next recommended actions, buyer overview, acceptance
readiness, project activity, evidence completeness.

### 2.5 Analysis architecture

Repository analysis stays a separate technical subsystem:

```
packages/analysis/src/
├── ingestion/
├── checkout/
├── framework-adapters/
├── extraction/
├── provenance/
├── graph/
├── route-discovery/
├── behaviour/
├── data-flow/
├── access-model/
├── runtime/
├── evidence/
└── normalization/
```

Pipeline:

```
Repository connection
   ↓
Immutable snapshot
   ↓
Framework detection
   ↓
Files and symbols
   ↓
Routes and entry points
   ↓
Components, services and data
   ↓
Graph relationships
   ↓
Audit and Quality
   ↓
Runtime and test evidence
   ↓
Canonical system model
   ↓
Risk and readiness projections
```

Every repository-derived relationship retains provenance: repository, branch,
commit SHA, tree SHA, file, content hash, symbol, source range, extractor,
extractor version, derivation method, confidence, limitations.

Analysis never writes directly into buyer-facing objects. It emits system
facts and observations; domain services decide how these affect risks,
evidence, requirements and acceptance.

### 2.6 Worker architecture

```
apps/worker/src/
├── consumers/
├── analysis-jobs/
├── projection-jobs/
├── verification-jobs/
├── export-jobs/
├── notification-jobs/
└── scheduler/
```

Workers handle repository cloning and snapshot creation, static analysis,
Audit execution, Quality execution, runtime capture, test ingestion, graph
projection, risk projection, readiness calculation, stale-evidence detection,
acceptance invalidation, report generation, notifications.

HTTP requests never wait for full repository analysis:

```
POST /analysis-runs
   → 202 Accepted
   → queued job
   → progress events
   → projections updated
   → frontend refresh
```

### 2.7 Persistence architecture

```
packages/persistence/src/
├── postgres/
│   ├── repositories/
│   ├── queries/
│   ├── transactions/
│   ├── migrations/
│   └── row-level-security/
├── object-storage/
├── queue/
└── cache/
```

**PostgreSQL** stores tenants, users, projects, snapshots, system graph
metadata, findings, risks, buyer requirements, requests, responses, evidence
metadata, acceptance records, read projections, audit history.

**Object storage** stores raw analysis reports, screenshots, runtime
captures, test reports, exports, large evidence artifacts, generated handover
packs.

**Queue** handles analysis, projections, verification, exports,
notifications.

**Cache** is used for read projections, route summaries, readiness
dashboards, temporary analysis progress.

PostgreSQL row-level security can remain a defence-in-depth layer, but
application authorization must still enforce tenant, project, role and
visibility rules.

## 3. Frontend architecture

One Next.js application serves both builder and buyer workspaces.

```
apps/web/
└── src/
    ├── app/
    ├── features/
    ├── entities/
    ├── widgets/
    ├── shared/
    └── server/
```

### 3.1 Route structure

```
apps/web/src/app/
├── (public)/
│   ├── sign-in/
│   └── invitations/
│
├── (builder)/
│   └── projects/[projectId]/
│       ├── attention/
│       ├── system/
│       ├── routes/
│       ├── risks/
│       ├── buyer/
│       ├── changes/
│       ├── readiness/
│       ├── acceptance/
│       ├── evidence/
│       └── settings/
│
└── (buyer)/
    └── review/[projectId]/
        ├── overview/
        ├── system-map/
        ├── routes/
        ├── requests/
        ├── changes/
        ├── acceptance/
        ├── reports/
        └── activity/
```

Builder and buyer views use the same backend entities but different
server-authorized projections. They must not be implemented as one page that
hides technical elements in the browser:

```
Builder query
   → technical projection

Buyer query
   → buyer-safe projection
```

### 3.2 Feature modules

```
apps/web/src/features/
├── project-selection/
├── repository-context/
├── analysis-status/
├── attention/
├── system-structure/
├── route-exploration/
├── risk-management/
├── buyer-needs/
├── change-review/
├── readiness/
├── acceptance/
├── evidence/
├── activity/
└── project-settings/
```

Inside `buyer-needs/`:

```
buyer-needs/
├── requirements/
├── questions/
├── requested-changes/
├── behaviour-clarifications/
├── acceptance-conditions/
├── evidence-requests/
├── assigned-requests/
└── builder-responses/
```

Each feature contains `api/`, `components/`, `hooks/`, `models/`, `queries/`,
`commands/`, `forms/`, `validation/`, `permissions/`. It does not contain
duplicate domain rules.

### 3.3 Entity components

```
apps/web/src/entities/
├── requirement/
├── question/
├── requested-change/
├── condition/
├── evidence/
├── finding/
├── risk/
├── route/
├── snapshot/
├── response/
└── acceptance/
```

Examples: `RequirementCard`, `RiskStatusBadge`, `EvidenceState`,
`SnapshotReference`, `AcceptanceEffect`, `AssignmentIndicator`,
`SourceEvidenceLink`, `VerificationStatus`, `BuyerDecisionBadge`.

### 3.4 Workspace widgets

```
apps/web/src/widgets/
├── project-header/
├── builder-navigation/
├── buyer-navigation/
├── delivery-posture/
├── route-readiness/
├── risk-summary/
├── evidence-coverage/
├── assigned-action-queue/
├── acceptance-panel/
└── activity-timeline/
```

Widgets can combine multiple read models but do not own canonical state.

### 3.5 Frontend data flow

```
Server component or query hook
   ↓
Typed API client
   ↓
Backend query
   ↓
Authorized projection
   ↓
View model
   ↓
UI component
```

Mutations:

```
User action
   ↓
Typed command
   ↓
API command endpoint
   ↓
Application service
   ↓
Domain event
   ↓
Projection refresh
   ↓
UI update
```

The frontend does not manually coordinate multiple state changes (update
requirement, update blocker, update acceptance, update activity). It sends
one domain command — e.g. `ApproveRequestedChange` — and the backend performs
the transaction and emits events; projections update afterward.

## 4. Shared contracts

```
packages/contracts/src/
├── api/
├── commands/
├── queries/
├── events/
├── enums/
├── errors/
└── schemas/
```

Contracts contain request schemas, response schemas, command payloads, query
parameters, event versions, pagination, error codes, visibility-safe DTOs.

```ts
type BuilderRequirementDetailDto = {
  requirement: BuyerRequirementDto;
  technicalRelationships: TechnicalRelationshipDto[];
  evidence: TechnicalEvidenceDto[];
  implementationStatus: ImplementationStatusDto;
};

type BuyerRequirementDetailDto = {
  requirement: BuyerRequirementDto;
  affectedCapabilities: BuyerSafeCapabilityDto[];
  evidenceSummary: BuyerSafeEvidenceSummaryDto;
  satisfaction: RequirementSatisfactionDto;
};
```

These are separate DTOs. The buyer DTO is not produced by taking the builder
DTO and removing fields in the browser.

## 5. Authorization architecture

Authorization is centralized but domain-aware.

```
Request identity
   ↓
Tenant membership
   ↓
Project membership
   ↓
Workspace role
   ↓
Subject visibility
   ↓
Action policy
   ↓
Field-level projection
```

Core policy questions: can this user access the project? See this route? See
this source evidence? See technical findings? Assign this request? Approve
this requirement? Accept this risk? Make the acceptance decision?

Visibility profiles: builder technical, builder restricted, buyer owner,
buyer reviewer, independent reviewer, external evidence provider, observer.

Authorization is enforced before queries, before commands, during projection
construction, during artifact retrieval, during exports, and during
real-time events.

## 6. Event architecture

All meaningful state transitions emit domain events: `BuyerRequirementAgreed`,
`QuestionAnswered`, `RequestedChangeApproved`,
`BehaviourClarificationDecided`, `AcceptanceConditionVerified`,
`EvidenceSubmitted`, `EvidenceAccepted`, `BuilderResponseSubmitted`,
`FindingVerified`, `RiskAccepted`, `SnapshotChanged`,
`AcceptanceInvalidated`.

Consumers update assigned requests, activity, notifications, readiness,
blockers, evidence coverage, acceptance status, reports.

Events use an outbox pattern so a state change and its event are never split
across two commits:

```
Database transaction
   ├── update canonical entity
   └── insert outbox event

Worker
   ↓
publish event
   ↓
update projections
```

## 7. Deployment architecture

Initially, four runtime units from the same repository: web application, API
application, worker application, PostgreSQL. Supporting infrastructure:
object storage, queue, cache, observability.

```
Browser
   ↓
Web
   ↓
API
   ↓
PostgreSQL
   ├── Outbox
   └── Read projections

API / Worker
   ↓
Queue
   ↓
Analysis workers
   ├── GitHub
   ├── Procli Audit
   ├── Procli Quality
   ├── Test ingestion
   └── Runtime sandbox

Artifacts
   ↓
Object storage
```

The API and worker can initially share the same domain and application
packages — this preserves modularity without prematurely creating
distributed microservices.

## 8. The core architectural rule

```
Repository facts
        │
        ▼
System model
        │
        ▼
Findings and risks
        │
        ▼
Buyer requirements and requests
        │
        ▼
Evidence and verification
        │
        ▼
Readiness and acceptance
```

None of these layers overwrites the layer before it:

- A buyer requirement does not change repository truth.
- A builder response does not prove implementation.
- Evidence does not automatically produce acceptance.
- Risk acceptance does not remove a finding.
- A reconsideration does not mutate raw engine output.
- A frontend page does not own its own duplicate backend record.
- A projection does not become the source of truth.

This is the architecture that lets Procli operate as a real builder–buyer
delivery acceptance system, rather than a scanner with many dashboard pages.
