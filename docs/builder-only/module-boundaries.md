# Workspace module boundaries

The web workspace reads a single application model. Shared DTOs are defined in
`packages/contracts/src/builder-only`; canonical identity and evidence live
in `packages/domain/src/system-model`. Import those contracts rather than
defining a second version in a feature.

| Area | Source |
| --- | --- |
| `route-hierarchy` | `packages/analysis/src/builder-only/routes`, `apps/web/src/features/builder-only/routes` |
| `static-page-model` | `packages/analysis/src/builder-only/page-model`, `packages/domain/src/application-knowledge/page` |
| `page-renderer` | `apps/web/src/features/builder-only/page-view` |
| `inspector-source` | `apps/web/src/features/builder-only/inspector` |
| `states-journeys` | `packages/domain/src/application-knowledge/experience`, `packages/analysis/src/builder-only/journeys`, `apps/web/src/features/builder-only/journeys` |
| `data-flow` | `packages/domain/src/application-knowledge/data-flow`, `packages/analysis/src/builder-only/data-flow`, `apps/web/src/features/builder-only/data-flow` |
| `gaps-duplication` | `packages/analysis/src/builder-only/reconciliation`, `apps/web/src/features/builder-only/gaps` |
| `accuracy-scale` | `tests/builder-only/accuracy` |

The [module boundary tests](../../tests/contract/builder-only-module-boundaries.test.ts)
check the paths and shared contract declarations. Imported repositories are
data, not executable modules. When an extractor can't establish a result, show
that limitation instead of displaying an empty or zero result as fact.
