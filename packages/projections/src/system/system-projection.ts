/**
 * The system-model read models.
 *
 * One canonical bundle in, thirteen payloads out, by pure functions. A route
 * shown on the routes page and drawn on the architecture map is the same
 * subject with the same id in both — connected navigation depends on that, and
 * so does not contradicting ourselves between two screens.
 */
import type {
  ArchitectureEdge,
  ArchitectureGraph,
  ArchitectureNode,
  EvidenceRef,
  Journey,
  SystemClaim,
  SystemContext,
  SystemOverviewResponse,
  SystemRouteKey,
  SystemRouteResponse,
  SystemSection,
  SystemSubjectRow,
} from '@procli/contracts';
import { toKnowledgeEvidenceRef } from '@procli/domain/application-knowledge';
import {
  PAGE_SUBJECT_TYPES,
  SOURCE_DERIVED_PREVIEW_LABEL,
  SYSTEM_MODEL_LOGIC_VERSION,
  assessDependency,
  assessModelFreshness,
  assessSharedComponent,
  buildAccessPath,
  buildGraph,
  buildJourneys,
  groupAsyncWork,
  groupRoutesByKind,
  integrationUsage,
  normalizeRelationships,
  projectRelationships,
  projectSubjects,
  resolveClaim,
  subjectsOfType,
  unresolvedRelationships,
  type CanonicalSystemSubject,
  type RoleProjection,
  type SourceEvidenceRef,
  type SystemDomainStatus,
  type SystemLens,
  type SystemModelBundle,
  type SystemSubjectType,
} from '@procli/domain/system-model';

export const SYSTEM_PROJECTION_VERSION = `system-${SYSTEM_MODEL_LOGIC_VERSION}`;

export { SOURCE_DERIVED_PREVIEW_LABEL };

export interface SystemProjectionOptions {
  readonly role: RoleProjection;
  readonly now?: Date;
  readonly overlay?: ArchitectureGraph['overlay'];
  readonly focusSubjectId?: string;
  /** How far a focused neighbourhood is expanded. Ignored without a focus. */
  readonly neighbourDepth?: number;
  /**
   * Which lens the graph is drawn for.
   *
   * Filtering happens on the server so the node budget and the truncation
   * notice describe what the reader is actually looking at: a client that
   * filtered afterwards would report "showing 400 of 400" while drawing forty.
   */
  readonly lens?: SystemLens;
}

/** Route purposes. One sentence each, stating exactly what the page answers. */
export const ROUTE_PURPOSE: Readonly<Record<SystemRouteKey, string>> = {
  overview: 'What this system is, who uses it, and what the extracted model does and does not cover.',
  architecture: 'How the parts of the system connect, drawn only from evidenced relationships.',
  journeys: 'The paths a user takes to an outcome, and where the evidence for them runs out.',
  routes: 'Every page and endpoint in the delivered system, with its kind and purpose.',
  services: 'The service boundaries found in the repository and what each one owns.',
  'server-entry-points': 'Every way a client can reach server code: endpoints, actions and procedures.',
  'data-stores': 'Where the system keeps data, and which operations reach each store.',
  integrations: 'External providers the system talks to, and whether each is used or only configured.',
  access: 'Who can reach what — authentication, authorization, and the paths that enforce neither.',
  'shared-components': 'Components used in more than one place, and what a change to each would reach.',
  dependencies: 'Third-party and workspace packages, with the versions actually resolved.',
  'async-work': 'Background jobs, queues, schedules and webhooks, including their direction.',
  evidence: 'The source evidence behind every claim in this workspace.',
};

/* ------------------------------------------------------------------ context */

export function buildSystemContext(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions,
): SystemContext {
  const freshness = assessModelFreshness(bundle);

  return {
    projectId: bundle.projectId,
    projectName: bundle.projectName,
    snapshotId: bundle.snapshot?.snapshotId,
    commitSha: bundle.snapshot?.commitSha,
    branch: bundle.snapshot?.branch,
    repository: bundle.snapshot?.repository,
    latestCommitSha: bundle.latestSnapshot?.commitSha,
    newerCommitAvailable:
      Boolean(bundle.snapshot && bundle.latestSnapshot) &&
      bundle.snapshot?.snapshotId !== bundle.latestSnapshot?.snapshotId,
    modelVersion: bundle.modelVersion,
    modelState: freshness.state,
    modelStateExplanation: freshness.explanation,
    extractionCompleteness: freshness.completeness,
    unresolvedCount: freshness.unresolvedCount,
    roleProjection: options.role,
    lastExtractedAt: bundle.extractedAt,
  };
}

/* ------------------------------------------------------------------- counts */

type CountState = SystemSection['countState'];

function countStateFor(...domains: readonly (SystemDomainStatus | undefined)[]): CountState {
  let state: CountState = 'KNOWN';

  for (const domain of domains) {
    if (!domain) continue;
    if (domain.availability === 'UNAVAILABLE') return 'UNAVAILABLE';
    if (domain.availability === 'PARTIAL') state = 'PARTIAL';
  }

  return state;
}

/** A count that carries a number only when it can be trusted. */
function countOf(rows: readonly unknown[], state: CountState): { count: number | null; countState: CountState } {
  return state === 'KNOWN' ? { count: rows.length, countState: state } : { count: null, countState: state };
}

/* -------------------------------------------------------------------- rows */

function toRow(
  subject: CanonicalSystemSubject,
  bundle: SystemModelBundle,
  extra?: {
    readonly purpose?: string;
    readonly detail?: Record<string, string | number | boolean | null>;
    readonly related?: SystemSubjectRow['related'];
  },
): SystemSubjectRow {
  const resolution = resolveClaim(subject.evidence, bundle.snapshot?.snapshotId);

  return {
    id: subject.id,
    subjectType: subject.subjectType,
    humanName: subject.humanName,
    technicalName: subject.technicalName,
    purpose: extra?.purpose ?? subject.purpose,
    claimState: resolution.state,
    origin: resolution.origin,
    confidence: resolution.confidence,
    evidenceCount: subject.evidence.length,
    limitations: [...new Set([...subject.limitationCodes, ...resolution.limitations])],
    related: extra?.related,
    unresolved: subject.lifecycleState === 'UNRESOLVED',
    detail: { ...subject.detail, ...extra?.detail },
  };
}

function section(
  key: string,
  title: string,
  rows: SystemSubjectRow[],
  state: CountState,
  description?: string,
  unresolvedCount?: number,
): SystemSection {
  return {
    key,
    title,
    description,
    rows,
    ...countOf(rows, state),
    unresolvedCount,
    emptyMessage:
      state === 'UNAVAILABLE'
        ? 'This part of the model could not be read, so nothing here is established.'
        : undefined,
  };
}

/* ----------------------------------------------------------------- overview */

export function buildSystemOverview(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions,
): SystemOverviewResponse {
  const visible = projectSubjects(bundle.subjects, options.role);
  const snapshotId = bundle.snapshot?.snapshotId;

  const brief: SystemClaim[] = visible
    .filter((subject) => subject.subjectType === 'SYSTEM' || subject.subjectType === 'APPLICATION')
    .map((subject) => toClaim(subject, snapshotId));

  // Declarations become their own claims rather than overwriting extraction, so
  // a builder's correction sits beside what the extractor found.
  for (const declaration of bundle.declarations) {
    brief.push({
      id: declaration.id,
      statement: declaration.statement,
      state: 'DECLARED',
      origin: 'DECLARATION',
      confidence: 'LOW',
      evidence: [],
      limitations: declaration.correctsStatementId
        ? ['CORRECTS_GENERATED_STATEMENT']
        : undefined,
    });
  }

  const capabilities = subjectsOfType(visible, 'CAPABILITY').map((subject) => toRow(subject, bundle));

  return {
    context: buildSystemContext(bundle, options),
    brief,
    inventory: inventoryCounts(bundle, options),
    unknowns: buildUnknowns(bundle),
    capabilities,
  };
}

function toClaim(subject: CanonicalSystemSubject, snapshotId: string | undefined): SystemClaim {
  const resolution = resolveClaim(subject.evidence, snapshotId);

  return {
    id: subject.id,
    statement: subject.purpose ?? subject.humanName,
    state: resolution.state,
    origin: resolution.origin,
    confidence: resolution.confidence,
    evidence: subject.evidence.map(toEvidenceRef),
    limitations: resolution.limitations.length > 0 ? [...resolution.limitations] : undefined,
    contradiction:
      resolution.state === 'CONTRADICTED'
        ? {
            summary: 'Two sources describe this differently. Both are shown.',
            sides: subject.evidence.map((item) => ({
              origin: item.origin,
              statement: item.label,
              evidenceIds: [item.id],
            })),
          }
        : undefined,
  };
}

/**
 * Canonical evidence narrowed to a reference.
 *
 * One implementation, owned by the domain, because both products' projections
 * need the same narrowing and two copies of it would drift on the next field
 * added to `SourceEvidenceRef`.
 */
export const toEvidenceRef: (evidence: SourceEvidenceRef) => EvidenceRef =
  toKnowledgeEvidenceRef;

/**
 * What the model could not establish.
 *
 * Rendered as first-class content. An unsupported area with no entry here would
 * simply look like an area with nothing in it.
 */
function buildUnknowns(bundle: SystemModelBundle): SystemClaim[] {
  const unknowns: SystemClaim[] = [];

  for (const run of bundle.extractors) {
    if (run.outcome === 'SUCCEEDED') continue;

    unknowns.push({
      id: `extractor:${run.extractorId}`,
      statement:
        run.limitation ??
        `The ${run.extractorId} extractor ${run.outcome.toLowerCase().replace(/_/g, ' ')}.`,
      state: run.outcome === 'UNSUPPORTED' ? 'UNAVAILABLE' : 'UNRESOLVED',
      origin: 'UNKNOWN',
      confidence: 'UNKNOWN',
      evidence: [],
      limitations: [`SUBJECT_TYPES:${run.subjectTypes.join(',')}`],
    });
  }

  for (const relationship of unresolvedRelationships(bundle.relationships)) {
    unknowns.push({
      id: `unresolved:${relationship.id}`,
      statement: `A ${relationship.relationshipType.toLowerCase()} relationship points at "${relationship.unresolvedTargetRef}", which could not be resolved to anything in this snapshot.`,
      state: 'UNRESOLVED',
      origin: relationship.origin,
      confidence: relationship.confidence,
      evidence: relationship.evidence.map(toEvidenceRef),
    });
  }

  for (const [domain, status] of Object.entries(bundle.domains)) {
    if (status.availability === 'AVAILABLE') continue;
    unknowns.push({
      id: `domain:${domain}`,
      statement: status.limitation ?? `${domain} could not be read.`,
      state: 'UNAVAILABLE',
      origin: 'UNKNOWN',
      confidence: 'UNKNOWN',
      evidence: [],
    });
  }

  return unknowns;
}

function inventoryCounts(
  bundle: SystemModelBundle,
  options: SystemProjectionOptions,
): SystemOverviewResponse['inventory'] {
  const visible = projectSubjects(bundle.subjects, options.role);

  const entries: { key: SystemRouteKey; label: string; types: readonly SystemSubjectType[] }[] = [
    { key: 'routes', label: 'Route structure', types: PAGE_SUBJECT_TYPES.routes! },
    { key: 'services', label: 'Services', types: PAGE_SUBJECT_TYPES.services! },
    { key: 'server-entry-points', label: 'APIs and server actions', types: PAGE_SUBJECT_TYPES['server-entry-points']! },
    { key: 'data-stores', label: 'Data stores', types: PAGE_SUBJECT_TYPES['data-stores']! },
    { key: 'integrations', label: 'External integrations', types: PAGE_SUBJECT_TYPES.integrations! },
    { key: 'access', label: 'Authentication and authorization', types: PAGE_SUBJECT_TYPES.access! },
    { key: 'shared-components', label: 'Shared components', types: PAGE_SUBJECT_TYPES['shared-components']! },
    { key: 'dependencies', label: 'Dependencies', types: PAGE_SUBJECT_TYPES.dependencies! },
    { key: 'async-work', label: 'Background jobs and webhooks', types: PAGE_SUBJECT_TYPES['async-work']! },
  ];

  return entries.map((entry) => {
    const rows = subjectsOfType(visible, ...entry.types);
    const state = countStateFor(bundle.domains.SUBJECTS, domainFor(entry.key, bundle));

    return {
      key: entry.key,
      label: entry.label,
      ...countOf(rows, state),
      unresolvedCount: rows.filter((row) => row.lifecycleState === 'UNRESOLVED').length,
    };
  });
}

function domainFor(key: SystemRouteKey, bundle: SystemModelBundle): SystemDomainStatus | undefined {
  switch (key) {
    case 'journeys':
      return bundle.domains.JOURNEYS;
    case 'access':
      return bundle.domains.ACCESS;
    case 'dependencies':
      return bundle.domains.DEPENDENCIES;
    case 'async-work':
      return bundle.domains.ASYNC_WORK;
    case 'evidence':
      return bundle.domains.EVIDENCE;
    case 'architecture':
      return bundle.domains.RELATIONSHIPS;
    default:
      return bundle.domains.EXTRACTION;
  }
}

/* -------------------------------------------------------------- child routes */

export function buildSystemRoute(
  bundle: SystemModelBundle,
  route: SystemRouteKey,
  options: SystemProjectionOptions,
): SystemRouteResponse {
  const context = buildSystemContext(bundle, options);
  const visible = projectSubjects(bundle.subjects, options.role);
  const visibleIds = new Set(visible.map((subject) => subject.id));
  const relationships = projectRelationships(
    normalizeRelationships(bundle.relationships),
    visibleIds,
    options.role,
  );
  const subjectState = countStateFor(bundle.domains.SUBJECTS, bundle.domains.EXTRACTION);
  const base = { context, route, purpose: ROUTE_PURPOSE[route] };

  switch (route) {
    case 'architecture': {
      const graph = buildGraph(visible, relationships, bundle.findings, {
        overlay: options.overlay ?? 'ARCHITECTURE',
        focusSubjectId: options.focusSubjectId,
        neighbourDepth: options.neighbourDepth,
        lens: options.lens,
      });

      return {
        ...base,
        sections: [
          section(
            'unresolved',
            'Unresolved targets',
            unresolvedRelationships(relationships).map((relationship) => ({
              id: relationship.id,
              subjectType: 'SYSTEM' as const,
              humanName: relationship.unresolvedTargetRef ?? 'Unresolved target',
              claimState: 'UNRESOLVED' as const,
              origin: relationship.origin,
              confidence: relationship.confidence,
              evidenceCount: relationship.evidence.length,
              unresolved: true,
              detail: { relationship: relationship.relationshipType },
            })),
            countStateFor(bundle.domains.RELATIONSHIPS),
            'Edges whose target could not be resolved. They stay visible rather than being dropped to make the map look complete.',
          ),
        ],
        graph: toGraphPayload(graph),
      };
    }

    case 'journeys': {
      const journeys = buildJourneys(visible, relationships, bundle.snapshot?.snapshotId);

      return {
        ...base,
        sections: [],
        journeys: journeys.map<Journey>((journey) => ({
          id: journey.id,
          humanName: journey.humanName,
          actor: journey.actor,
          outcome: journey.outcome,
          completeness: journey.completeness,
          origin: journey.origin,
          confidence: journey.confidence,
          limitations: journey.limitations.length > 0 ? [...journey.limitations] : undefined,
          steps: journey.steps.map((step) => ({
            id: step.id,
            order: step.order,
            humanName: step.humanName,
            actor: step.actor,
            routeId: step.routeSubjectId,
            claimState: step.claimState,
            origin: step.origin,
            confidence: step.confidence,
            gapReason: step.gapReason,
            asynchronous: step.asynchronous,
            branches: step.branches.map((branch) => ({
              condition: branch.condition,
              nextStepId: branch.nextStepId,
              unresolved: branch.unresolved,
            })),
          })),
        })),
      };
    }

    case 'routes': {
      const groups = groupRoutesByKind(visible);

      return {
        ...base,
        sections: (Object.keys(groups) as (keyof typeof groups)[])
          .filter((kind) => groups[kind].length > 0 || kind === 'PAGE')
          .map((kind) =>
            section(
              kind.toLowerCase(),
              routeKindLabel(kind),
              groups[kind].map((subject) => toRow(subject, bundle)),
              subjectState,
            ),
          ),
      };
    }

    case 'services':
      return {
        ...base,
        sections: [
          section(
            'services',
            'Service boundaries',
            subjectsOfType(visible, 'SERVICE').map((subject) => toRow(subject, bundle)),
            subjectState,
            'Boundaries found in the repository, not folders that happen to be named after services.',
          ),
        ],
      };

    case 'server-entry-points':
      return {
        ...base,
        sections: [
          entrySection('http', 'HTTP endpoints', visible, bundle, subjectState, 'API_ENDPOINT'),
          entrySection('actions', 'Server actions', visible, bundle, subjectState, 'SERVER_ACTION'),
          entrySection('rpc', 'RPC procedures', visible, bundle, subjectState, 'RPC_PROCEDURE'),
          entrySection('graphql', 'GraphQL operations', visible, bundle, subjectState, 'GRAPHQL_OPERATION'),
        ],
      };

    case 'data-stores':
      return {
        ...base,
        sections: [
          section(
            'stores',
            'Data stores',
            subjectsOfType(visible, 'DATA_STORE').map((subject) => {
              const operations = relationships.filter(
                (relationship) => relationship.targetSubjectId === subject.id,
              );

              return toRow(subject, bundle, {
                detail: {
                  reads: operations.filter((op) => op.relationshipType === 'READS').length,
                  writes: operations.filter((op) => op.relationshipType === 'WRITES').length,
                  deletes: operations.filter((op) => op.relationshipType === 'DELETES').length,
                },
              });
            }),
            subjectState,
          ),
          section(
            'entities',
            'Data entities',
            subjectsOfType(visible, 'DATA_ENTITY').map((subject) => toRow(subject, bundle)),
            subjectState,
          ),
        ],
      };

    case 'integrations':
      return {
        ...base,
        sections: [
          section(
            'integrations',
            'External providers',
            subjectsOfType(visible, 'EXTERNAL_INTEGRATION').map((subject) => {
              const usage = integrationUsage(subject, relationships);
              return toRow(subject, bundle, {
                purpose: usage.reason,
                detail: { used: usage.used, configured: usage.configured },
              });
            }),
            subjectState,
            'Configured and used are different claims, and both are shown.',
          ),
        ],
      };

    case 'access': {
      const paths = subjectsOfType(visible, 'ROUTE', 'API_ENDPOINT', 'SERVER_ACTION').map((subject) =>
        buildAccessPath(subject, relationships),
      );

      return {
        ...base,
        sections: [
          section(
            'unprotected',
            'Paths with no access evidence',
            paths
              .filter((path) => path.unprotected)
              .map((path) => accessRow(path, visible, bundle)),
            countStateFor(bundle.domains.ACCESS),
            'No authentication or authorization evidence was found on these paths.',
          ),
          section(
            'authenticated-only',
            'Authenticated, but no permission check',
            paths
              .filter((path) => path.authenticatedButUnauthorized)
              .map((path) => accessRow(path, visible, bundle)),
            countStateFor(bundle.domains.ACCESS),
            'A session is required, but nothing on the path checks what the user may do.',
          ),
          section(
            'model',
            'Roles and permissions',
            subjectsOfType(visible, 'ROLE', 'PERMISSION', 'AUTH_PROVIDER', 'ACCESS_CONTROL').map(
              (subject) => toRow(subject, bundle),
            ),
            countStateFor(bundle.domains.ACCESS),
          ),
        ],
      };
    }

    case 'shared-components': {
      const components = subjectsOfType(visible, 'SHARED_COMPONENT', 'COMPONENT');
      const assessed = components.map((subject) => ({
        subject,
        assessment: assessSharedComponent(subject, relationships),
      }));

      return {
        ...base,
        sections: [
          section(
            'shared',
            'Shared components',
            assessed
              .filter((entry) => entry.assessment.shared)
              .map((entry) =>
                toRow(entry.subject, bundle, {
                  purpose: entry.assessment.reason,
                  detail: { consumers: entry.assessment.consumerCount },
                }),
              ),
            subjectState,
            'Shared because more than one evidenced consumer uses them.',
          ),
          section(
            'unused',
            'No evidenced consumer',
            assessed
              .filter((entry) => entry.assessment.consumerCount === 0)
              .map((entry) => toRow(entry.subject, bundle, { purpose: entry.assessment.reason })),
            subjectState,
          ),
        ],
      };
    }

    case 'dependencies': {
      const dependencies = subjectsOfType(visible, 'DEPENDENCY', 'WORKSPACE_PACKAGE').map((subject) => ({
        subject,
        assessment: assessDependency(subject),
      }));

      const state = countStateFor(bundle.domains.DEPENDENCIES);

      return {
        ...base,
        sections: [
          section(
            'direct',
            'Direct dependencies',
            dependencies
              .filter((entry) => entry.assessment.state === 'DIRECT')
              .map((entry) => dependencyRow(entry, bundle)),
            state,
          ),
          section(
            'workspace',
            'Workspace packages',
            dependencies
              .filter((entry) => entry.assessment.state === 'WORKSPACE')
              .map((entry) => dependencyRow(entry, bundle)),
            state,
          ),
          section(
            'unresolved',
            'Unresolved versions',
            dependencies
              .filter((entry) => entry.assessment.resolvedVersion === null)
              .map((entry) => dependencyRow(entry, bundle)),
            state,
            'No lockfile entry resolved these, so the installed version is unknown. A declared range is not a version.',
          ),
        ],
      };
    }

    case 'async-work': {
      const grouped = groupAsyncWork(visible, relationships);
      const state = countStateFor(bundle.domains.ASYNC_WORK);

      return {
        ...base,
        sections: [
          section('jobs', 'Background jobs', grouped.jobs.map((s) => toRow(s, bundle)), state),
          section('queues', 'Queues', grouped.queues.map((s) => toRow(s, bundle)), state),
          section('schedules', 'Schedules', grouped.schedules.map((s) => toRow(s, bundle)), state),
          section(
            'webhooks',
            'Webhooks',
            grouped.webhooks.map((s) => toRow(s, bundle, { detail: { direction: String(s.detail?.direction ?? 'UNKNOWN') } })),
            state,
            'Direction is part of the claim: receiving a webhook and sending one are different things.',
          ),
          section(
            'orphan-queues',
            'Queues with no evidenced consumer',
            grouped.queuesWithoutConsumer.map((s) => toRow(s, bundle)),
            state,
            'Work enqueued here has no consumer in this snapshot.',
          ),
        ],
      };
    }

    case 'evidence': {
      const evidence = visible.flatMap((subject) => subject.evidence);

      return {
        ...base,
        sections: [
          section(
            'artifacts',
            'Evidence artifacts',
            subjectsOfType(visible, 'EVIDENCE_ARTIFACT').map((subject) => toRow(subject, bundle)),
            countStateFor(bundle.domains.EVIDENCE),
          ),
        ],
        evidence: evidence.map(toEvidenceRef),
      };
    }

    default:
      return { ...base, sections: [] };
  }
}

function entrySection(
  key: string,
  title: string,
  visible: readonly CanonicalSystemSubject[],
  bundle: SystemModelBundle,
  state: CountState,
  type: SystemSubjectType,
): SystemSection {
  return section(key, title, subjectsOfType(visible, type).map((s) => toRow(s, bundle)), state);
}

function accessRow(
  path: ReturnType<typeof buildAccessPath>,
  visible: readonly CanonicalSystemSubject[],
  bundle: SystemModelBundle,
): SystemSubjectRow {
  const subject = visible.find((candidate) => candidate.id === path.subjectId)!;

  return toRow(subject, bundle, {
    purpose: path.reason,
    detail: { layers: path.layers.join(', ') || 'none' },
  });
}

function dependencyRow(
  entry: { subject: CanonicalSystemSubject; assessment: ReturnType<typeof assessDependency> },
  bundle: SystemModelBundle,
): SystemSubjectRow {
  return toRow(entry.subject, bundle, {
    purpose: entry.assessment.reason,
    detail: {
      resolvedVersion: entry.assessment.resolvedVersion,
      declaredRange: entry.assessment.declaredRange ?? null,
      state: entry.assessment.state,
    },
  });
}

function routeKindLabel(kind: string): string {
  switch (kind) {
    case 'PAGE':
      return 'Pages';
    case 'LAYOUT':
      return 'Layouts';
    case 'API':
      return 'API routes';
    case 'REDIRECT':
      return 'Redirects';
    case 'MIDDLEWARE':
      return 'Middleware';
    case 'DYNAMIC':
      return 'Dynamic routes';
    default:
      return 'Kind not determined';
  }
}

function toGraphPayload(graph: ReturnType<typeof buildGraph>): ArchitectureGraph {
  const nodes: ArchitectureNode[] = graph.nodes.map((node) => ({
    id: node.id,
    humanName: node.subject.humanName,
    // Carried so the canvas can be searched by path or symbol without a second
    // read, and so the inspector can show the exact technical identity behind a
    // human name. Role projection has already removed it for a reader without
    // source visibility, so this adds no visibility the row itself did not have.
    technicalName: node.subject.technicalName,
    subjectType: node.subject.subjectType,
    origin: node.subject.origin,
    confidence: node.subject.confidence,
    overlays: node.overlays.length > 0 ? node.overlays.map((o) => ({ kind: o.kind === 'QUALITY' ? 'CRITICAL_QUALITY' : o.kind, count: o.count })) : undefined,
    unresolved: node.unresolved,
    group: node.groupId,
  }));

  const edges: ArchitectureEdge[] = graph.edges.map((edge) => ({
    id: edge.id,
    source: edge.sourceSubjectId,
    target: edge.targetSubjectId,
    unresolvedTargetRef: edge.unresolvedTargetRef,
    relationshipType: edge.relationshipType,
    origin: edge.origin,
    confidence: edge.confidence,
    runtimeObserved: edge.runtimeObserved,
    inferred: edge.inferred,
    limitations: edge.limitationCodes.length > 0 ? [...edge.limitationCodes] : undefined,
  }));

  return {
    nodes,
    edges,
    orphanNodeIds: [...graph.orphanNodeIds],
    cycles: graph.cycles.map((cycle) => [...cycle]),
    overlay: graph.overlay,
    truncated: graph.truncated,
    eligibleNodeCount: graph.eligibleNodeCount,
    lens: graph.lens,
    focusSubjectId: graph.focusSubjectId,
    neighbourDepth: graph.neighbourDepth,
  };
}
