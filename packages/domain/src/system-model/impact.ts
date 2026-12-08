/**
 * What a change to one subject could reach.
 *
 * "Impact" here means one thing and says so: graph reachability along evidenced
 * behaviour relationships. It is *exposure*, not consequence. The model knows
 * that a screen reaches a service that writes to a store; it does not know
 * whether changing the service breaks the screen, and no amount of counting
 * edges turns the first into the second.
 *
 * So the vocabulary is deliberate throughout — potentially affected, connected,
 * downstream, exposure — and there is no single number. A score would compress
 * seven different kinds of exposure into one figure whose meaning nobody could
 * reconstruct, and it would be quoted in decisions as though it were measured.
 * The dimensions are reported separately and counted honestly, including the
 * one that says how much could not be established.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SystemSubjectType,
} from './source.types';
import { DEFAULT_TRACE_DEPTH, traceSubject } from './trace';

export interface ImpactDimension {
  readonly key:
    | 'SCREENS'
    | 'RUNTIME_DEPENDENTS'
    | 'DATA'
    | 'INTEGRATIONS'
    | 'ACCESS_CONTROLS'
    | 'ASYNC_WORK'
    | 'UNRESOLVED_PATHS';
  /** What this dimension counts, in words a reader can check. */
  readonly label: string;
  readonly count: number;
  readonly subjectIds: readonly string[];
}

export interface ChangeImpact {
  readonly subjectId: string;
  /** How far the walk was allowed to go. */
  readonly depth: number;
  /** Subjects that reach this one along evidenced behaviour. */
  readonly upstreamSubjectIds: readonly string[];
  /** Subjects this one reaches. */
  readonly downstreamSubjectIds: readonly string[];
  readonly dimensions: readonly ImpactDimension[];
  /** True when a depth or hop budget stopped either walk. */
  readonly truncated: boolean;
  readonly limitationCodes: readonly string[];
}

const SCREEN_TYPES: readonly SystemSubjectType[] = ['ROUTE'];
const DATA_TYPES: readonly SystemSubjectType[] = ['DATA_STORE', 'DATA_ENTITY'];
const INTEGRATION_TYPES: readonly SystemSubjectType[] = ['EXTERNAL_INTEGRATION', 'WEBHOOK'];
const ACCESS_TYPES: readonly SystemSubjectType[] = [
  'AUTH_PROVIDER',
  'ACCESS_CONTROL',
  'ROLE',
  'PERMISSION',
];
const ASYNC_TYPES: readonly SystemSubjectType[] = [
  'QUEUE',
  'BACKGROUND_JOB',
  'SCHEDULE',
  'EVENT_PRODUCER',
  'EVENT_CONSUMER',
];
const RUNTIME_TYPES: readonly SystemSubjectType[] = [
  'API_ENDPOINT',
  'SERVER_ACTION',
  'RPC_PROCEDURE',
  'GRAPHQL_OPERATION',
  'SERVICE',
];

/**
 * Assesses what a change to one subject is connected to.
 *
 * Both directions are walked, because the two questions a person asks about a
 * change are different: what would notice if this changed (upstream), and what
 * this change could reach (downstream). Neither walk follows an import — an
 * import made a symbol available and is not a path anything travels at run
 * time, so counting it as exposure would inflate every number here.
 */
export function assessChangeImpact(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
  input: { readonly subjectId: string; readonly maxDepth?: number },
): ChangeImpact {
  const depth = Math.max(1, input.maxDepth ?? DEFAULT_TRACE_DEPTH);

  const downstream = traceSubject(subjects, relationships, {
    startSubjectId: input.subjectId,
    intent: 'DOWNSTREAM',
    maxDepth: depth,
  });

  const upstream = traceSubject(subjects, relationships, {
    startSubjectId: input.subjectId,
    intent: 'UPSTREAM',
    maxDepth: depth,
  });

  // Access is its own walk: authentication and authorization are not runtime
  // behaviour relationships, so a downstream trace never reaches them and a
  // dimension built from one would report zero guards on every subject.
  const access = traceSubject(subjects, relationships, {
    startSubjectId: input.subjectId,
    intent: 'ACCESS',
    maxDepth: depth,
  });

  const byId = new Map(subjects.map((subject) => [subject.id, subject]));

  // The subject being assessed is not part of its own exposure.
  const without = (ids: readonly string[]): string[] =>
    ids.filter((id) => id !== input.subjectId);

  const downstreamIds = without(downstream.subjectIds);
  const upstreamIds = without(upstream.subjectIds);
  const accessIds = without(access.subjectIds);

  const ofTypes = (types: readonly SystemSubjectType[], from: Iterable<string>): string[] =>
    [...from].filter((id) => {
      const subject = byId.get(id);
      return subject !== undefined && types.includes(subject.subjectType);
    });

  const unresolvedPaths = [
    ...downstream.unresolvedTerminations,
    ...upstream.unresolvedTerminations,
  ];

  const dimensions: ImpactDimension[] = [
    {
      key: 'SCREENS',
      // Upstream only: a screen that reaches this subject is a screen somebody
      // could notice a change on. A screen this subject reaches is not.
      label: 'Screens connected to this subject',
      ...collect(ofTypes(SCREEN_TYPES, upstreamIds)),
    },
    {
      key: 'RUNTIME_DEPENDENTS',
      label: 'Endpoints, actions and services that reach this subject',
      ...collect(ofTypes(RUNTIME_TYPES, upstreamIds)),
    },
    {
      key: 'DATA',
      label: 'Data stores and entities this subject reaches',
      ...collect(ofTypes(DATA_TYPES, downstreamIds)),
    },
    {
      key: 'INTEGRATIONS',
      label: 'External providers this subject reaches',
      ...collect(ofTypes(INTEGRATION_TYPES, downstreamIds)),
    },
    {
      key: 'ACCESS_CONTROLS',
      label: 'Authentication and authorization on connected paths',
      ...collect(ofTypes(ACCESS_TYPES, [...accessIds, ...upstreamIds, ...downstreamIds])),
    },
    {
      key: 'ASYNC_WORK',
      label: 'Background work this subject reaches',
      ...collect(ofTypes(ASYNC_TYPES, downstreamIds)),
    },
    {
      key: 'UNRESOLVED_PATHS',
      // The honest counterweight to every count above: paths that exist and
      // end somewhere the extractor could not resolve. Whatever is past them
      // is not in any of these numbers.
      label: 'Connected paths that end at an unresolved target',
      count: unresolvedPaths.length,
      subjectIds: [...new Set(unresolvedPaths.map((path) => path.sourceSubjectId))],
    },
  ];

  const limitations = new Set<string>([
    ...downstream.limitationCodes,
    ...upstream.limitationCodes,
    ...access.limitationCodes,
    // Said on every assessment, not only when something looks uncertain.
    'IMPACT_IS_CONNECTEDNESS_NOT_CONSEQUENCE',
  ]);

  if (unresolvedPaths.length > 0) limitations.add('SOME_CONNECTED_PATHS_ARE_UNRESOLVED');

  return {
    subjectId: input.subjectId,
    depth,
    upstreamSubjectIds: upstreamIds,
    downstreamSubjectIds: downstreamIds,
    dimensions,
    truncated: downstream.truncated || upstream.truncated || access.truncated,
    limitationCodes: [...limitations].sort(),
  };
}

function collect(subjectIds: readonly string[]): { count: number; subjectIds: string[] } {
  const unique = [...new Set(subjectIds)];
  return { count: unique.length, subjectIds: unique };
}
