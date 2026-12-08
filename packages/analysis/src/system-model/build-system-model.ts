/**
 * Building the canonical system model for one snapshot.
 *
 * The pipeline is: repository files → assurance graph (the existing fact layer,
 * which refuses to hold anything without a provenance range) → canonical
 * subjects and relationships → a persisted model bound to that snapshot.
 *
 * Two properties are load-bearing.
 *
 * Partial failure never looks like a clean zero. Each extractor runs inside its
 * own boundary. When one throws, its subject types are marked unavailable with
 * the reason attached and the others still complete — because a data-store
 * extractor that crashed and a system with no data stores produce the same
 * empty list, and the difference between them is the difference between "no
 * data leaves this system" and "we have no idea whether data leaves this
 * system".
 *
 * The build is deterministic. Same snapshot, same extractor versions, same
 * model: identical ids, identical ordering. That is what makes comparing two
 * builds meaningful — a diff that shows churn from nondeterministic ids cannot
 * show anything else.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  ExtractorRun,
  PersistedSystemModel,
  SystemDomain,
  SystemDomainStatus,
  SystemModelBuildState,
  SystemSubjectType,
} from '@procli/domain/system-model';
import { SYSTEM_MODEL_LOGIC_VERSION } from '@procli/domain/system-model';
import { stableHash } from '@procli/shared/stable-hash';

import type { ScanMeta } from '../workspace/substrate/graph.types';
import type { GEdge } from '../workspace/substrate/edge.types';
import type { RawConnection } from '../workspace/pipeline.types';
import type { SourceFile } from '../workspace/extract/shared';
import { extractWorkspaceInput } from '../workspace/extract/select-extractor';
import { normalizeSourcePath, relationshipId } from './identity';
import { mergeRelationships, toCanonicalRelationship } from './relationship-mapping';
import { subjectTypeForNode, toCanonicalSubject } from './subject-mapping';
import {
  DEPENDENCY_EXTRACTOR_ID,
  DEPENDENCY_EXTRACTOR_VERSION,
  extractDependencies,
} from './extractors/dependency-extractor';
import {
  INTEGRATION_EXTRACTOR_ID,
  INTEGRATION_EXTRACTOR_VERSION,
  extractIntegrations,
} from './extractors/integration-extractor';
import {
  JOURNEY_EXTRACTOR_ID,
  JOURNEY_EXTRACTOR_VERSION,
  extractJourneys,
} from './extractors/journey-extractor';
import {
  STRUCTURE_EXTRACTOR_ID,
  STRUCTURE_EXTRACTOR_VERSION,
  extractStructure,
} from './extractors/structure-extractor';

export const GRAPH_EXTRACTOR_ID = 'system-model.assurance-graph';
export const GRAPH_EXTRACTOR_VERSION = '1.0.0';

export interface BuildSystemModelInput {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly files: readonly SourceFile[];
  readonly repositoryId?: string;
  readonly repositoryName?: string;
  readonly branch?: string;
  readonly commitSha?: string;
  readonly now?: () => Date;
}

/**
 * Builds the model.
 *
 * Never throws for a repository it cannot understand. An unsupported stack, an
 * unparseable manifest and a crashing extractor all resolve to a model that
 * says what it does not know — throwing would leave the workspace with no model
 * at all and no explanation, which is strictly less useful than a model that is
 * honest about being incomplete.
 */
export function buildSystemModel(input: BuildSystemModelInput): PersistedSystemModel {
  const now = input.now ?? (() => new Date());
  const startedAt = now().toISOString();

  const sources = new Map(
    input.files.map((file) => [normalizeSourcePath(file.path), file.content]),
  );

  const runs: ExtractorRun[] = [];
  const subjects: CanonicalSystemSubject[] = [];
  const relationships: CanonicalSystemRelationship[] = [];
  const limitations = new Set<string>();

  /* ------------------------------------------------------------- structure */

  const structure = runExtractor({
    runs,
    extractorId: STRUCTURE_EXTRACTOR_ID,
    extractorVersion: STRUCTURE_EXTRACTOR_VERSION,
    subjectTypes: ['SYSTEM', 'APPLICATION'],
    run: () =>
      extractStructure({
        snapshotId: input.snapshotId,
        files: input.files,
        repositoryId: input.repositoryId,
        repositoryName: input.repositoryName,
        commitSha: input.commitSha,
      }),
    countSubjects: (result) => 1 + result.applications.length,
  });

  if (structure.value) {
    subjects.push(structure.value.systemSubject, ...structure.value.applications);
    relationships.push(...structure.value.relationships);
    for (const code of structure.value.limitationCodes) limitations.add(code);
  }

  /* ----------------------------------------------------------------- graph */

  const graph = runExtractor({
    runs,
    extractorId: GRAPH_EXTRACTOR_ID,
    extractorVersion: GRAPH_EXTRACTOR_VERSION,
    subjectTypes: [
      'ROUTE',
      'API_ENDPOINT',
      'SERVER_ACTION',
      'SERVICE',
      'COMPONENT',
      'DATA_STORE',
      'DATA_ENTITY',
      'EXTERNAL_INTEGRATION',
      'ACCESS_CONTROL',
      'BACKGROUND_JOB',
      'SCHEDULE',
      'WEBHOOK',
      'EVENT_PRODUCER',
      'EVENT_CONSUMER',
    ],
    run: () => {
      const scan: ScanMeta = {
        id: input.snapshotId,
        repo: input.repositoryName ?? input.repositoryId ?? input.projectId,
        branch: input.branch ?? 'unknown',
        commit: input.commitSha ?? input.snapshotId,
        repoHash: stableHash(input.snapshotId),
        stack: 'unknown',
        coverage: 0,
      };

      const { input: workspaceInput, stack } = extractWorkspaceInput({
        scan,
        files: [...input.files],
      });

      const subjectIdByNodeId = new Map<string, string>();
      // Every node's label, whether or not it became a subject. An edge
      // pointing at a node that is not a subject can then still say what it was
      // pointing at, instead of arriving with no target and no explanation.
      const nodeLabelById = new Map<string, string>();
      const graphSubjects: CanonicalSystemSubject[] = [];

      for (const node of workspaceInput.nodes) {
        nodeLabelById.set(node.id, node.label);

        const subject = toCanonicalSubject({
          snapshotId: input.snapshotId,
          node,
          repositoryId: input.repositoryId,
          sources,
        });

        if (!subject) continue;

        subjectIdByNodeId.set(node.id, subject.id);
        graphSubjects.push(subject);
      }

      // A component instance is not a canonical subject — it is a *usage* of a
      // component, and making it one would count every button in the shared
      // component inventory twice. But dropping it left every edge that pointed
      // at one with nothing at the far end, so a page's rendered components all
      // arrived unresolved and Builder Only could not answer the most basic
      // question it asks: which pages render which components. Resolving an
      // instance to the component it instantiates fixes that without
      // reintroducing the double count.
      const standIn = standInSubjects(workspaceInput.edges, subjectIdByNodeId);

      // Frontend-to-backend connections travel beside the structural edges
      // rather than among them, and nothing here read them — so every `fetch` a
      // page makes to one of the application's own endpoints was absent from the
      // canonical model. The extractor had found them, matched them to the route
      // handler and checked the request shape, and the result reached the
      // verification pipeline and stopped. Builder Only could not answer where a
      // screen gets its data, and showed no gap where the answer should be.
      const connectionEdges = (workspaceInput.connections ?? []).map((connection) =>
        connectionAsEdge(connection),
      );

      const graphRelationships = [...workspaceInput.edges, ...connectionEdges]
        .map((edge) =>
          toCanonicalRelationship({
            snapshotId: input.snapshotId,
            edge,
            subjectIdByNodeId,
            standInSubjectIdByNodeId: standIn,
            nodeLabelById,
            repositoryId: input.repositoryId,
            sources,
          }),
        )
        .filter((relationship): relationship is CanonicalSystemRelationship => relationship !== undefined);

      return {
        stack,
        coverage: workspaceInput.scan.coverage,
        subjects: graphSubjects,
        relationships: graphRelationships,
        // The denominator for completeness: nodes whose type belongs in the
        // system model. Counting every node would include component instances
        // and assurance nodes that were never meant to become subjects, and
        // would report a complete extraction as a third finished.
        expectedSubjects: workspaceInput.nodes.filter((node) => subjectTypeForNode(node) !== null)
          .length,
      };
    },
    countSubjects: (result) => result.subjects.length,
    countExpected: (result) => result.expectedSubjects,
    countRelationships: (result) => result.relationships.length,
  });

  if (graph.value) {
    subjects.push(...mergeSubjects(graph.value.subjects));
    relationships.push(...graph.value.relationships);

    if (graph.value.stack === 'universal') {
      // The universal extractor reads files and imports only. It cannot see
      // routes, services or data access, and a model built from it must say so
      // rather than report a system with no backend.
      limitations.add('FRAMEWORK_NOT_RECOGNISED_STRUCTURAL_EXTRACTION_LIMITED');
    }
  }

  /* ---------------------------------------------------------- dependencies */

  const dependencies = runExtractor({
    runs,
    extractorId: DEPENDENCY_EXTRACTOR_ID,
    extractorVersion: DEPENDENCY_EXTRACTOR_VERSION,
    subjectTypes: ['DEPENDENCY', 'WORKSPACE_PACKAGE'],
    run: () =>
      extractDependencies({
        snapshotId: input.snapshotId,
        files: input.files,
        repositoryId: input.repositoryId,
        commitSha: input.commitSha,
      }),
    countSubjects: (result) => result.subjects.length,
  });

  if (dependencies.value) {
    subjects.push(...dependencies.value.subjects);
    for (const code of dependencies.value.limitationCodes) limitations.add(code);
  }

  /* ----------------------------------------------------------- integrations */

  const integrations = runExtractor({
    runs,
    extractorId: INTEGRATION_EXTRACTOR_ID,
    extractorVersion: INTEGRATION_EXTRACTOR_VERSION,
    subjectTypes: ['EXTERNAL_INTEGRATION'],
    run: () =>
      extractIntegrations({
        snapshotId: input.snapshotId,
        files: input.files,
        repositoryId: input.repositoryId,
        commitSha: input.commitSha,
      }),
    countSubjects: (result) => result.subjects.length,
  });

  if (integrations.value) {
    // Merged rather than appended: the graph may already have found a provider
    // through an outbound call, and two cards for one Stripe integration is
    // exactly the disconnected duplicate the architecture forbids.
    subjects.push(...integrations.value.subjects);
    for (const code of integrations.value.limitationCodes) limitations.add(code);
  }

  /* ------------------------------------------------------------ containment */

  const merged = mergeSubjects(subjects);
  const containment = structure.value
    ? buildContainment({
        snapshotId: input.snapshotId,
        subjects: merged,
        applicationIdByRoot: structure.value.applicationIdByRoot,
      })
    : [];

  relationships.push(...containment);

  /* -------------------------------------------------------------- journeys */

  const journeys = runExtractor({
    runs,
    extractorId: JOURNEY_EXTRACTOR_ID,
    extractorVersion: JOURNEY_EXTRACTOR_VERSION,
    subjectTypes: ['JOURNEY', 'JOURNEY_STEP'],
    run: () =>
      extractJourneys({
        snapshotId: input.snapshotId,
        subjects: merged,
        relationships: mergeRelationships(relationships),
      }),
    countSubjects: (result) => result.subjects.filter((s) => s.subjectType === 'JOURNEY').length,
  });

  const allSubjects = mergeSubjects([...merged, ...(journeys.value?.subjects ?? [])]);
  const allRelationships = mergeRelationships([
    ...relationships,
    ...(journeys.value?.relationships ?? []),
  ]);

  for (const code of journeys.value?.limitationCodes ?? []) limitations.add(code);

  /* ----------------------------------------------------------------- build */

  // An edge whose source or target did not survive merging cannot be drawn, and
  // would be a dangling reference the write rejects. Dropping it here rather
  // than at the database keeps the failure a modelling decision instead of a
  // constraint violation nobody can read.
  const subjectIds = new Set(allSubjects.map((subject) => subject.id));
  const referentialRelationships = allRelationships.filter(
    (relationship) =>
      subjectIds.has(relationship.sourceSubjectId) &&
      (!relationship.targetSubjectId || subjectIds.has(relationship.targetSubjectId)),
  );

  const completedAt = now().toISOString();
  const domains = assessDomains({ runs, subjects: allSubjects, limitations });
  const state = buildStateFrom(runs);

  const unresolved =
    allSubjects.filter((subject) => subject.lifecycleState === 'UNRESOLVED').length +
    referentialRelationships.filter(
      (relationship) => !relationship.targetSubjectId && relationship.unresolvedTargetRef,
    ).length;

  return {
    build: {
      tenantId: input.tenantId,
      projectId: input.projectId,
      snapshotId: input.snapshotId,
      // Derived from what went into the build, so an identical rebuild produces
      // an identical version and a real change produces a different one.
      modelVersion: stableHash(
        [
          input.snapshotId,
          SYSTEM_MODEL_LOGIC_VERSION,
          ...runs.map((run) => `${run.extractorId}@${run.extractorVersion}:${run.outcome}`),
        ].join('|'),
      ),
      logicVersion: SYSTEM_MODEL_LOGIC_VERSION,
      state,
      domains,
      limitationCodes: [...limitations].sort(),
      subjectCount: allSubjects.length,
      relationshipCount: referentialRelationships.length,
      unresolvedCount: unresolved,
      startedAt,
      completedAt,
    },
    extractionRuns: runs,
    subjects: sortSubjects(allSubjects),
    relationships: sortRelationships(referentialRelationships),
  };
}

/* --------------------------------------------------------------- helpers */

interface ExtractorBoundary<T> {
  readonly runs: ExtractorRun[];
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly subjectTypes: readonly SystemSubjectType[];
  readonly run: () => T;
  readonly countSubjects: (result: T) => number;
  readonly countExpected?: (result: T) => number;
  readonly countRelationships?: (result: T) => number;
}

/**
 * Runs one extractor and records its outcome.
 *
 * A throw is caught and recorded as a failure against that extractor's subject
 * types. The message is not carried into the model: an exception message is
 * written for a developer reading a stack trace and can contain a path, a
 * fragment of source, or a configuration value. The reader gets the fact that
 * this area could not be extracted, which is the part they can act on.
 */
function runExtractor<T>(boundary: ExtractorBoundary<T>): { value?: T } {
  try {
    const value = boundary.run();

    boundary.runs.push({
      extractorId: boundary.extractorId,
      extractorVersion: boundary.extractorVersion,
      subjectTypes: [...boundary.subjectTypes],
      outcome: 'SUCCEEDED',
      expectedSubjects: boundary.countExpected?.(value),
      extractedSubjects: boundary.countSubjects(value),
    });

    return { value };
  } catch {
    boundary.runs.push({
      extractorId: boundary.extractorId,
      extractorVersion: boundary.extractorVersion,
      subjectTypes: [...boundary.subjectTypes],
      outcome: 'FAILED',
      limitation: `The ${boundary.extractorId} extractor failed, so this part of the system is not represented.`,
      extractedSubjects: 0,
    });

    return {};
  }
}

/**
 * A frontend-to-backend connection, as a structural edge.
 *
 * A connection carries a candidate rather than a verdict, because the
 * verification pipeline is what normally decides its status. Reading them here
 * means deciding that status, and the rule is the same one navigation uses —
 * because a call to an endpoint that does not exist and a link to a route that
 * does not exist are the same kind of defect, and a reader should not have to
 * learn two vocabularies for it.
 *
 * A matched endpoint is verified. An endpoint on another origin is external. A
 * target assembled at run time is unknown, since it was never followable. A
 * concrete local path with no endpoint behind it is broken: the application
 * calls something it does not serve.
 */
function connectionAsEdge(connection: RawConnection): GEdge {
  const { edge, candidate } = connection;

  const status: GEdge['status'] = edge.to
    ? 'structurally-verified'
    : candidate.routeExternal
      ? 'external'
      : candidate.callerTargetDynamic
        ? 'unknown'
        : 'broken';

  const provenance = edge.provenance;
  const id = edge.id ?? `conn:${edge.from}:${edge.to ?? 'unresolved'}:${edge.type}`;

  return {
    id,
    from: edge.from,
    to: edge.to,
    type: edge.type,
    status,
    // A request read from source is structural evidence. Only a target nobody
    // could follow is weaker than that, and it is weaker because of the target
    // rather than because of how the call was found.
    evidence: status === 'unknown' ? 'inferred' : 'structural',
    provenance,
    directness: 'direct',
    sourceRange: provenance,
    targetRange: edge.targetRange ?? null,
    evidenceIds: [`ev:${id}`],
    reason:
      status === 'broken'
        ? 'The request names a path this application does not serve.'
        : status === 'unknown'
          ? 'The request target is assembled at run time, so the endpoint it reaches cannot be established from source.'
          : null,
    candidateTargetIds: edge.candidateTargetIds ?? [],
    resolutionPath: edge.resolutionPath,
    attributes: edge.attributes,
    findings: [],
    meta: edge.meta ?? {},
  };
}

/**
 * Edge types whose target *is* the source, named differently.
 *
 * `instance-of` is the one that matters: `<Button />` in a page is not a thing
 * beside `Button`, it is `Button` used in a place, and the place is the
 * evidence. Following it is therefore not an inference — the two nodes denote
 * the same component — which is why the resulting relationship keeps the
 * evidence and confidence it already had rather than being downgraded.
 */
const IDENTITY_EDGE_TYPES: ReadonlySet<string> = new Set(['instance-of']);

/** How far to follow identity edges. An instance of an instance is already odd. */
const MAX_STAND_IN_HOPS = 4;

/**
 * The subject each non-subject node stands for.
 *
 * Built once over the edge list, iteratively. A node that is not a subject but
 * is an instance of one resolves to that one; anything else is absent from the
 * map, and an edge pointing at it stays unresolved with the node's own label —
 * which is the honest answer, rather than a guess at what it might have meant.
 */
function standInSubjects(
  edges: readonly { from: string; to: string | null; type: string }[],
  subjectIdByNodeId: ReadonlyMap<string, string>,
): Map<string, string> {
  const identityTarget = new Map<string, string>();

  for (const edge of edges) {
    if (!IDENTITY_EDGE_TYPES.has(edge.type)) continue;
    if (edge.to === null) continue;
    if (subjectIdByNodeId.has(edge.from)) continue;

    // Lowest-sorting wins where a node somehow has two, so the map does not
    // depend on the order the edges were emitted in.
    const existing = identityTarget.get(edge.from);
    if (existing === undefined || edge.to < existing) identityTarget.set(edge.from, edge.to);
  }

  const standIn = new Map<string, string>();

  for (const [nodeId] of identityTarget) {
    let current = nodeId;

    for (let hop = 0; hop < MAX_STAND_IN_HOPS; hop += 1) {
      const next = identityTarget.get(current);
      if (next === undefined) break;
      current = next;

      const subjectId = subjectIdByNodeId.get(current);
      if (subjectId !== undefined) {
        standIn.set(nodeId, subjectId);
        break;
      }
    }
  }

  return standIn;
}

/**
 * Merges subjects sharing a canonical key.
 *
 * Two extractors finding the same route is one route with two pieces of
 * evidence. The merge keeps the higher confidence and the union of evidence and
 * limitations — never dropping a limitation, because a limitation one extractor
 * recorded stays true when another was more confident.
 */
export function mergeSubjects(
  subjects: readonly CanonicalSystemSubject[],
): CanonicalSystemSubject[] {
  const byId = new Map<string, CanonicalSystemSubject>();

  for (const subject of subjects) {
    const existing = byId.get(subject.id);

    if (!existing) {
      byId.set(subject.id, subject);
      continue;
    }

    const evidence = [...existing.evidence];
    const seen = new Set(evidence.map((item) => item.id));
    for (const item of subject.evidence) {
      if (!seen.has(item.id)) {
        evidence.push(item);
        seen.add(item.id);
      }
    }

    byId.set(subject.id, {
      ...existing,
      evidence,
      confidence:
        CONFIDENCE_RANK[subject.confidence] > CONFIDENCE_RANK[existing.confidence]
          ? subject.confidence
          : existing.confidence,
      limitationCodes: [...new Set([...existing.limitationCodes, ...subject.limitationCodes])],
      detail: { ...existing.detail, ...subject.detail },
      purpose: existing.purpose ?? subject.purpose,
    });
  }

  return [...byId.values()];
}

const CONFIDENCE_RANK: Readonly<Record<string, number>> = {
  UNKNOWN: 0,
  LOW: 1,
  MEDIUM: 2,
  HIGH: 3,
};

/**
 * Links each subject to the application whose directory holds its source.
 *
 * Containment is what makes the architecture map navigable: without it every
 * route floats free of the application that serves it, and grouping the graph
 * by application becomes impossible.
 */
function buildContainment(input: {
  snapshotId: string;
  subjects: readonly CanonicalSystemSubject[];
  applicationIdByRoot: ReadonlyMap<string, string>;
}): CanonicalSystemRelationship[] {
  const relationships: CanonicalSystemRelationship[] = [];

  const roots = [...input.applicationIdByRoot.keys()]
    .filter((root) => root !== '.')
    .sort((left, right) => right.length - left.length);

  const fallback = input.applicationIdByRoot.get('.');

  for (const subject of input.subjects) {
    if (subject.subjectType === 'SYSTEM' || subject.subjectType === 'APPLICATION') continue;

    const path = typeof subject.detail?.sourcePath === 'string' ? subject.detail.sourcePath : undefined;
    if (!path) continue;

    const normalized = normalizeSourcePath(path);
    // Longest matching root wins, so `apps/web/features` belongs to `apps/web`
    // and not to a shorter prefix that happens to match first.
    const root = roots.find((candidate) => normalized.startsWith(`${candidate}/`));
    const applicationId = root ? input.applicationIdByRoot.get(root) : fallback;

    if (!applicationId) continue;

    relationships.push({
      id: relationshipId({
        snapshotId: input.snapshotId,
        sourceSubjectId: applicationId,
        targetSubjectId: subject.id,
        relationshipType: 'CONTAINS',
      }),
      sourceSubjectId: applicationId,
      targetSubjectId: subject.id,
      relationshipType: 'CONTAINS',
      origin: 'REPOSITORY',
      confidence: 'HIGH',
      evidence: subject.evidence.slice(0, 1),
      direction: 'DIRECTED',
      runtimeObserved: false,
      inferred: false,
      limitationCodes: [],
    });
  }

  return relationships;
}

/**
 * Per-domain availability.
 *
 * A domain is unavailable when the extractor that owns it failed, and available
 * when it ran — including when it ran and found nothing, which is a result. The
 * distinction is what stops a count rendering as a confident zero.
 */
function assessDomains(input: {
  runs: readonly ExtractorRun[];
  subjects: readonly CanonicalSystemSubject[];
  limitations: ReadonlySet<string>;
}): Record<SystemDomain, SystemDomainStatus> {
  const outcomeFor = (extractorId: string): ExtractorRun | undefined =>
    input.runs.find((run) => run.extractorId === extractorId);

  const statusFor = (extractorId: string, whenMissing: string): SystemDomainStatus => {
    const run = outcomeFor(extractorId);
    if (!run) return { availability: 'UNAVAILABLE', limitation: whenMissing };
    if (run.outcome === 'FAILED') {
      return { availability: 'UNAVAILABLE', limitation: run.limitation ?? whenMissing };
    }
    if (run.outcome === 'SUCCEEDED_WITH_LIMITATIONS' || run.outcome === 'UNSUPPORTED') {
      return { availability: 'PARTIAL', limitation: run.limitation };
    }
    return { availability: 'AVAILABLE' };
  };

  const graphStatus = statusFor(GRAPH_EXTRACTOR_ID, 'Structural extraction did not run.');

  // A recognised framework is what makes routes, services and data access
  // visible. Without one the structural domains are partial at best, however
  // cleanly the extractor exited.
  const limitedByStack = input.limitations.has(
    'FRAMEWORK_NOT_RECOGNISED_STRUCTURAL_EXTRACTION_LIMITED',
  );

  const structural: SystemDomainStatus =
    graphStatus.availability === 'AVAILABLE' && limitedByStack
      ? {
          availability: 'PARTIAL',
          limitation:
            'The framework was not recognised, so routes, services and data access were extracted from imports alone.',
        }
      : graphStatus;

  return {
    SNAPSHOT: { availability: 'AVAILABLE' },
    EXTRACTION: statusFor(STRUCTURE_EXTRACTOR_ID, 'The model build did not run.'),
    SUBJECTS: structural,
    RELATIONSHIPS: structural,
    JOURNEYS: statusFor(JOURNEY_EXTRACTOR_ID, 'Journey discovery did not run.'),
    ACCESS: structural,
    DEPENDENCIES: statusFor(DEPENDENCY_EXTRACTOR_ID, 'Manifests were not read.'),
    ASYNC_WORK: structural,
    EVIDENCE: structural,
    // Findings belong to Audit and Quality. This model links to them; it does
    // not produce them, so their availability is not its to claim.
    FINDINGS: {
      availability: 'UNAVAILABLE',
      limitation: 'Findings are supplied by Procli Audit and Procli Quality, and are not part of this build.',
    },
  };
}

function buildStateFrom(runs: readonly ExtractorRun[]): SystemModelBuildState {
  const failed = runs.filter((run) => run.outcome === 'FAILED');

  if (failed.length === runs.length && runs.length > 0) return 'FAILED';
  if (failed.length > 0) return 'PARTIAL';

  const limited = runs.filter(
    (run) => run.outcome === 'SUCCEEDED_WITH_LIMITATIONS' || run.outcome === 'UNSUPPORTED',
  );

  return limited.length > 0 ? 'COMPLETE_WITH_LIMITATIONS' : 'COMPLETE';
}

/** Stable ordering, so two builds of one snapshot are byte-identical. */
function sortSubjects(subjects: readonly CanonicalSystemSubject[]): CanonicalSystemSubject[] {
  return [...subjects].sort(
    (left, right) =>
      left.subjectType.localeCompare(right.subjectType) ||
      left.canonicalKey.localeCompare(right.canonicalKey),
  );
}

function sortRelationships(
  relationships: readonly CanonicalSystemRelationship[],
): CanonicalSystemRelationship[] {
  return [...relationships].sort(
    (left, right) =>
      left.sourceSubjectId.localeCompare(right.sourceSubjectId) ||
      left.relationshipType.localeCompare(right.relationshipType) ||
      (left.targetSubjectId ?? '').localeCompare(right.targetSubjectId ?? ''),
  );
}
