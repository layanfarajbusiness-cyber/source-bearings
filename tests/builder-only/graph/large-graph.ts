/**
 * A synthetic graph at the scale this phase has to stay usable at.
 *
 * 2,000 routes, 10,000 subjects and 30,000 relationships, generated rather than
 * extracted, because the point is the shape and the size — not the fidelity of
 * any one node. What matters is that the awkward shapes are all present at scale,
 * since a bound that holds on a tidy graph and falls over on a cyclic one has not
 * been tested:
 *
 *  - deep nesting, so a tree walk has somewhere to go wrong;
 *  - orphans, which must survive rather than be tidied away;
 *  - cycles, including one long enough to defeat a naive visited-set;
 *  - references that cannot be followed, carrying their literal;
 *  - references that are genuinely broken;
 *  - dynamic route parameters, so identity normalisation is exercised.
 *
 * Deterministic: no clock, no randomness, no `Math.random`. A performance
 * fixture whose contents differ between runs turns a regression into folklore.
 */
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
  SystemRelationshipType,
  SystemSubjectType,
} from '@procli/contracts';

export interface LargeGraphShape {
  readonly routes: number;
  readonly componentsPerRoute: number;
  readonly applications: number;
  /** Every nth route gets an unfollowable destination. */
  readonly unresolvedEvery: number;
  /** Every nth route gets a destination that does not exist. */
  readonly brokenEvery: number;
  /** Every nth route is left connected to nothing at all. */
  readonly orphanEvery: number;
  /** How long the navigation cycle is. */
  readonly cycleLength: number;
}

export const DEFAULT_LARGE_SHAPE: LargeGraphShape = {
  routes: 2_000,
  componentsPerRoute: 4,
  applications: 4,
  unresolvedEvery: 17,
  brokenEvery: 29,
  orphanEvery: 53,
  cycleLength: 500,
};

/** Fixed-width ids, so lexical order and numeric order agree. */
function id(prefix: string, index: number): string {
  return `${prefix}_${String(index).padStart(6, '0')}`;
}

function evidence(path: string, line: number) {
  return {
    id: `ev_${path}_${line}`,
    origin: 'REPOSITORY' as const,
    label: 'Generated fixture evidence',
    path,
    startLine: line,
    endLine: line,
    confidence: 'HIGH' as const,
  };
}

function subject(input: {
  id: string;
  type: SystemSubjectType;
  humanName: string;
  technicalName?: string;
  path: string;
  line: number;
  derivation?: KnowledgeDerivationState;
  limitationCodes?: readonly string[];
}): KnowledgeSubjectDto {
  return {
    id: input.id,
    type: input.type,
    humanName: input.humanName,
    technicalName: input.technicalName,
    derivation: input.derivation ?? 'PROVEN',
    evidence: [evidence(input.path, input.line)],
    limitationCodes: input.limitationCodes ?? [],
  };
}

function relationship(input: {
  id: string;
  type: SystemRelationshipType;
  sourceId: string;
  targetId?: string;
  unresolvedTarget?: string;
  derivation?: KnowledgeDerivationState;
  limitationCodes?: readonly string[];
  path: string;
  line: number;
}): KnowledgeRelationshipDto {
  return {
    id: input.id,
    type: input.type,
    sourceId: input.sourceId,
    targetId: input.targetId,
    unresolvedTarget: input.unresolvedTarget,
    derivation: input.derivation ?? 'PROVEN',
    evidence: [evidence(input.path, input.line)],
    limitationCodes: input.limitationCodes ?? [],
  };
}

/**
 * Builds the graph.
 *
 * Sorted by canonical id at the end, because that is what the invariants require
 * and what makes the fixture a fair test of the read path: a projection that
 * relied on arrival order would pass over a fixture built in the order it wanted.
 */
export function buildLargeGraph(
  shape: LargeGraphShape = DEFAULT_LARGE_SHAPE,
): ApplicationKnowledgeGraphDto {
  const subjects: KnowledgeSubjectDto[] = [];
  const relationships: KnowledgeRelationshipDto[] = [];

  const repositoryId = id('sub_repo', 0);
  subjects.push(
    subject({
      id: repositoryId,
      type: 'REPOSITORY',
      humanName: 'Large repository',
      path: 'package.json',
      line: 1,
    }),
  );

  const applicationIds: string[] = [];
  for (let index = 0; index < shape.applications; index += 1) {
    const applicationId = id('sub_app', index);
    applicationIds.push(applicationId);

    subjects.push(
      subject({
        id: applicationId,
        type: 'APPLICATION',
        humanName: `Application ${index + 1}`,
        technicalName: `apps/app-${index + 1}`,
        path: `apps/app-${index + 1}/package.json`,
        line: 1,
      }),
    );

    relationships.push(
      relationship({
        id: id('rel_repo_app', index),
        type: 'CONTAINS',
        sourceId: repositoryId,
        targetId: applicationId,
        path: 'package.json',
        line: 1,
      }),
    );
  }

  const routeIds: string[] = [];

  for (let index = 0; index < shape.routes; index += 1) {
    const routeId = id('sub_route', index);
    routeIds.push(routeId);

    const applicationIndex = index % shape.applications;
    const application = applicationIds[applicationIndex]!;

    // Depth grows with the index and is capped, so the tree is genuinely deep in
    // places without becoming absurd everywhere.
    const depth = 1 + (index % 6);
    const segments = Array.from({ length: depth }, (_, level) => `level${level}`);
    // Every third route is dynamic, so parameter normalisation is exercised at
    // scale rather than only in a unit test.
    const pattern =
      index % 3 === 0 ? `/${segments.join('/')}/:id` : `/${segments.join('/')}/page-${index}`;
    const path = `apps/app-${applicationIndex + 1}/app/${segments.join('/')}/page.tsx`;

    subjects.push(
      subject({
        id: routeId,
        type: 'ROUTE',
        humanName: `Route ${index}`,
        technicalName: pattern,
        path,
        line: 1,
      }),
    );

    const orphan = index % shape.orphanEvery === 0;

    // An orphan gets no containment edge either, which is what makes it an
    // orphan. It must survive the read path rather than being quietly attached to
    // the application whose directory it happens to sit in.
    if (!orphan) {
      relationships.push(
        relationship({
          id: id('rel_app_route', index),
          type: 'CONTAINS',
          sourceId: application,
          targetId: routeId,
          path,
          line: 1,
        }),
      );
    }

    for (let component = 0; component < shape.componentsPerRoute; component += 1) {
      const componentId = id('sub_comp', index * shape.componentsPerRoute + component);
      const componentPath = `apps/app-${applicationIndex + 1}/components/C${index}_${component}.tsx`;

      subjects.push(
        subject({
          id: componentId,
          type: 'COMPONENT',
          humanName: `Component ${index}-${component}`,
          technicalName: `${componentPath}#C${index}_${component}`,
          path: componentPath,
          line: 1,
        }),
      );

      if (orphan) continue;

      const ordinal = index * shape.componentsPerRoute + component;

      // Three edges per component, which is what the real extractor produces and
      // what gets the fixture to the specified relationship count: the page
      // imports the component, contains it in its tree, and shows it.
      relationships.push(
        relationship({
          id: id('rel_imports', ordinal),
          type: 'IMPORTS',
          sourceId: routeId,
          targetId: componentId,
          path,
          line: 1 + component,
        }),
        relationship({
          id: id('rel_contains_comp', ordinal),
          type: 'CONTAINS',
          sourceId: routeId,
          targetId: componentId,
          path,
          line: 4 + component,
        }),
        // Every fourth component is shown only under a condition, so the honest
        // distinction between "shown" and "sometimes shown" exists at scale.
        relationship({
          id: id('rel_renders', ordinal),
          type: component % 4 === 3 ? 'CONDITIONALLY_DISPLAYS' : 'RENDERS',
          sourceId: routeId,
          targetId: componentId,
          derivation: 'PROVEN',
          limitationCodes: component % 4 === 3 ? ['SHOWN_ONLY_WHEN_CONDITION_HOLDS'] : [],
          path,
          line: 4 + component,
        }),
      );

      // A component importing its sibling, so the graph has structure below the
      // route level rather than a flat fan-out from every page.
      if (component > 0) {
        relationships.push(
          relationship({
            id: id('rel_comp_comp', ordinal),
            type: 'IMPORTS',
            sourceId: componentId,
            targetId: id('sub_comp', index * shape.componentsPerRoute + component - 1),
            path: componentPath,
            line: 1,
          }),
        );
      }
    }

    if (index % shape.unresolvedEvery === 0) {
      relationships.push(
        relationship({
          id: id('rel_unresolved', index),
          type: 'NAVIGATES',
          sourceId: routeId,
          unresolvedTarget: '/${section}/next',
          derivation: 'UNKNOWN',
          limitationCodes: ['RESOLUTION_UNKNOWN'],
          path,
          line: 12,
        }),
      );
    }

    if (index % shape.brokenEvery === 0) {
      relationships.push(
        relationship({
          id: id('rel_broken', index),
          type: 'NAVIGATES',
          sourceId: routeId,
          unresolvedTarget: `/removed-${index}`,
          derivation: 'BROKEN',
          limitationCodes: ['TARGET_NOT_FOUND'],
          path,
          line: 13,
        }),
      );
    }
  }

  // A navigation chain across every route, closed into one long cycle. A cycle
  // detector that recursed would blow the stack here, which is the point: this is
  // the read path, on the largest repositories.
  for (let index = 0; index < routeIds.length; index += 1) {
    const from = routeIds[index]!;
    const to = routeIds[(index + 1) % shape.cycleLength]!;
    if (from === to) continue;

    relationships.push(
      relationship({
        id: id('rel_nav', index),
        type: 'NAVIGATES',
        sourceId: from,
        targetId: to,
        path: `apps/app-1/app/page-${index}.tsx`,
        line: 20,
      }),
    );
  }

  return {
    version: '1.0.0',
    projectId: 'prj_large',
    snapshotId: 'snp_large',
    subjects: subjects.sort((left, right) => (left.id < right.id ? -1 : 1)),
    relationships: relationships.sort((left, right) => (left.id < right.id ? -1 : 1)),
    coverage: [
      { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'ACTIONS', state: 'PARTIAL', limitationCodes: ['ACTIONS_NOT_COVERED'] },
      {
        domain: 'DATA_FLOW',
        state: 'UNAVAILABLE',
        limitationCodes: ['NOT_IMPLEMENTED_IN_MODEL_VERSION_1_0_0'],
      },
    ],
  };
}
