/**
 * One pass over the Application Knowledge Graph, into a compact route index.
 *
 * This is the only structure in the catalogue whose size grows with the
 * repository, so what it does *not* do matters as much as what it does. It
 * builds no nested tree, copies no `KnowledgeSubjectDto`, and expands no
 * relationship per route — relationships are indexed once by source and once
 * by target, and every later question is answered from those two maps.
 *
 * The search haystack is built here rather than at query time for the same
 * reason. A catalogue that concatenated a route's name, path, file and handler
 * on every keystroke does 2,000 string builds per character typed; doing it
 * once at index time is the difference between a usable page and a hanging one.
 *
 * Nothing here reads a repository. The input is already-extracted data, and
 * the paths in it — the route pattern and the evidence file — are parsed as
 * text.
 */
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeDerivationState,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
  SystemRelationshipType,
  SystemSubjectType,
} from '@procli/contracts';

import {
  normalizeForComparison,
  parseRoutePath,
  parseRouteSource,
  publicUrlOf,
  routeFamilyOf,
  routeSegmentKind,
  urlGroupingLabel,
} from './hierarchy';
import type {
  RouteApplication,
  RouteAuthenticationReading,
  RouteIndex,
  RouteKind,
  RouteReachabilityReading,
  RouteRecord,
  RouteSearchable,
  RouteSearchField,
  RouteSourceStructure,
  RouteSpecialFile,
} from './types';

/**
 * Typed against the vocabulary rather than held as bare strings.
 *
 * An untyped set keeps compiling when the vocabulary changes under it and then
 * matches nothing, which here would silently turn every route's reachability
 * reading into "no inbound evidence" — a statement about the application made
 * by a bug in the analysis.
 */

/** Relationship types that establish an authentication or authorization gate. */
const AUTH_RELATIONSHIPS = new Set<SystemRelationshipType>([
  'AUTHENTICATES_WITH',
  'AUTHORIZES',
  'ENFORCES',
]);

/** Relationship types that count as somebody reaching this route. */
const INBOUND_RELATIONSHIPS = new Set<SystemRelationshipType>([
  'NAVIGATES',
  'REDIRECTS',
  'SUBMITS',
  'INVOKES',
  'HANDLES',
  'CALLS',
  'TRIGGERS',
  'SENDS_WEBHOOK',
]);

/** Subject types that own routes: an application, a package, a workspace. */
const CONTAINER_TYPES = new Set<SystemSubjectType>([
  'REPOSITORY',
  'APPLICATION',
  'PACKAGE',
  'WORKSPACE_PACKAGE',
  'SYSTEM',
]);

/**
 * What a route is filed under when nothing says which application owns it.
 *
 * Not "Unknown application" and not an empty string: the honest sentence is
 * that the containment was never established, and it has to read that way in a
 * group header where a reader will see it without any surrounding explanation.
 */
export const UNATTRIBUTED_CONTAINER = 'Application not established';

/** How far from fully established a route is, for the incompleteness sort. */
const DERIVATION_COST: Readonly<Record<KnowledgeDerivationState, number>> = {
  PROVEN: 0,
  RESOLVED: 1,
  INFERRED: 3,
  UNKNOWN: 5,
  BROKEN: 8,
};

/**
 * The framework's special files, each in the product's words.
 *
 * `route` is the App Router's request handler, which is an API route however
 * its subject type arrived; `global-error` and `error` are the same state to a
 * reader and differ only in where they sit.
 */
const KIND_BY_SPECIAL_FILE: Readonly<Record<RouteSpecialFile, RouteKind>> = {
  page: 'PAGE',
  route: 'API',
  layout: 'LAYOUT',
  template: 'TEMPLATE',
  loading: 'LOADING',
  error: 'ERROR',
  'global-error': 'ERROR',
  'not-found': 'NOT_FOUND',
  default: 'DEFAULT',
};

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

function detailString(
  subject: KnowledgeSubjectDto | undefined,
  key: string,
): string | undefined {
  const value = subject?.detail?.[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * The path as the framework states it.
 *
 * `technicalName` is where an extractor puts the literal route path;
 * `humanName` is the fallback for an extractor that supplied only one name, so
 * a route always has a path to show rather than a blank cell.
 */
function routePathOf(subject: KnowledgeSubjectDto): string {
  return detailString(subject, 'routePattern') ?? subject.technicalName ?? subject.humanName;
}

/**
 * The source file behind a route.
 *
 * Read from `detail.sourcePath` first, because that is where the extractor
 * records the file it read, and from the first located evidence otherwise. A
 * reader who cannot see source receives neither, and the structure then reads
 * unrecognised — which is correct: without the file there is nothing to parse.
 */
function sourcePathOf(subject: KnowledgeSubjectDto): string | undefined {
  return (
    detailString(subject, 'sourcePath') ??
    subject.evidence.find((evidence) => evidence.path)?.path
  );
}

/**
 * What kind of thing this route is.
 *
 * The source file convention decides first, because it is the framework's own
 * statement and it is the only thing that can tell a `loading` file from the
 * page it covers. `detail.routeKind` decides next, for an extractor that
 * classified a route without a readable path. Failing both, a `ROUTE` subject
 * is a page — the canonical model's own meaning for the type — and anything
 * else falls back to its family.
 */
function routeKindOf(
  subject: KnowledgeSubjectDto,
  source: RouteSourceStructure,
  family: RouteRecord['family'],
  redirects: boolean,
): RouteKind {
  const structural =
    source.specialFile !== undefined ? KIND_BY_SPECIAL_FILE[source.specialFile] : undefined;

  const declared = detailString(subject, 'routeKind');
  const fromDetail: RouteKind | undefined =
    declared === 'LAYOUT'
      ? 'LAYOUT'
      : declared === 'API'
        ? 'API'
        : declared === 'PAGE' || declared === 'DYNAMIC'
          ? 'PAGE'
          : undefined;

  const base: RouteKind =
    structural ??
    fromDetail ??
    (family === 'PAGE'
      ? 'PAGE'
      : family === 'API'
        ? 'API'
        : family === 'SERVER_ACTION'
          ? 'SERVER_ACTION'
          : family === 'WEBHOOK'
            ? 'WEBHOOK'
            : 'JOB');

  // A page whose only job is to send the visitor elsewhere is a redirect, and
  // the canonical model says so on the edge rather than on the subject. Only a
  // page or handler is reclassified: a layout that contains a redirect is
  // still a layout.
  if (redirects && (base === 'PAGE' || base === 'API')) return 'REDIRECT';

  return base;
}

function searchableOf(
  field: RouteSearchField,
  value: string | undefined,
): RouteSearchable | undefined {
  if (!value || value.length === 0) return undefined;
  return { field, value, folded: value.toLowerCase() };
}

/**
 * Build the index.
 *
 * Ordering is settled here, once: routes come out sorted by their canonical
 * subject id, so every later pass starts from the same sequence whatever order
 * the extractor emitted subjects in. Without that, two runs over the same
 * repository could differ purely because the graph arrays were built
 * differently, which is the failure the determinism gate exists to catch.
 */
export function buildRouteIndex(graph: ApplicationKnowledgeGraphDto): RouteIndex {
  const subjects = new Map<string, KnowledgeSubjectDto>();
  for (const subject of graph.subjects) subjects.set(subject.id, subject);

  const outgoing = new Map<string, KnowledgeRelationshipDto[]>();
  const incoming = new Map<string, KnowledgeRelationshipDto[]>();

  for (const relationship of graph.relationships) {
    push(outgoing, relationship.sourceId, relationship);
    if (relationship.targetId) push(incoming, relationship.targetId, relationship);
  }

  // Layout files, by the directory they govern. Built before the routes so
  // inheritance can be read without a second pass over the graph.
  const layoutByDirectory = new Map<string, string>();

  for (const subject of graph.subjects) {
    if (!routeFamilyOf(subject.type)) continue;
    const source = parseRouteSource(sourcePathOf(subject));
    if (source.specialFile !== 'layout' || !source.directory) continue;

    // Lowest-sorting id wins, so a repository with two layout subjects for one
    // directory inherits the same one on every run.
    const existing = layoutByDirectory.get(source.directory);
    if (!existing || subject.id < existing) layoutByDirectory.set(source.directory, subject.id);
  }

  const layoutDirectories = [...layoutByDirectory.keys()].sort();

  const routes: RouteRecord[] = [];

  for (const subject of graph.subjects) {
    const family = routeFamilyOf(subject.type);
    if (!family) continue;

    const path = routePathOf(subject);
    const filePath = sourcePathOf(subject);
    const source = parseRouteSource(filePath);
    const patternSegments = parseRoutePath(path);
    const segments = source.recognised ? source.urlSegments : patternSegments;
    const inbound = incoming.get(subject.id) ?? [];
    const outbound = outgoing.get(subject.id) ?? [];

    let applicationId: string | undefined;
    let applicationName = UNATTRIBUTED_CONTAINER;
    const routeGroupIds: string[] = [];

    for (const relationship of inbound) {
      if (relationship.type !== 'CONTAINS') continue;
      const owner = subjects.get(relationship.sourceId);
      if (!owner) continue;

      if (CONTAINER_TYPES.has(owner.type)) {
        // The lowest-sorting container wins rather than whichever was seen
        // first, so a reordered graph files the route the same way.
        if (!applicationId || owner.id < applicationId) {
          applicationId = owner.id;
          applicationName = owner.humanName;
        }
      } else if (owner.type === 'ROUTE_GROUP') {
        routeGroupIds.push(owner.id);
      }
    }

    routeGroupIds.sort();

    const authentication: RouteAuthenticationReading = outbound.some((relationship) =>
      AUTH_RELATIONSHIPS.has(relationship.type),
    )
      ? 'REQUIRED'
      : 'NOT_ESTABLISHED';

    const inboundEvidenced = inbound.filter((relationship) =>
      INBOUND_RELATIONSHIPS.has(relationship.type),
    );

    const reachability: RouteReachabilityReading =
      inboundEvidenced.length > 0 ? 'INBOUND_EVIDENCED' : 'NO_INBOUND_EVIDENCE';

    const unresolvedOutbound = outbound.filter(
      (relationship) => relationship.unresolvedTarget !== undefined,
    ).length;

    // A redirect is its own relationship in the canonical vocabulary now, so
    // it is read from the type rather than from the detail that used to
    // qualify one overloaded edge. The detail is still accepted, because an
    // extractor that records the kind without the dedicated type is saying
    // the same thing and should not be ignored for saying it the old way.
    const redirects = outbound.some(
      (relationship) =>
        relationship.type === 'REDIRECTS' ||
        relationship.detail?.navigationKind === 'REDIRECT',
    );

    // Layouts on this route's own ancestor path, outermost first — including
    // the one in its own folder, which is the closest boundary around it and
    // the one a reader is most likely to be looking for. A layout in a sibling
    // branch governs nothing here and is not claimed.
    //
    // Excluded by identity rather than by folder: a layout does not inherit
    // itself, but it does inherit every layout above it.
    const inheritedLayoutIds = source.directory
      ? layoutDirectories
          .filter((directory) => `${source.directory}/`.startsWith(`${directory}/`))
          .map((directory) => layoutByDirectory.get(directory)!)
          .filter((layoutId) => layoutId !== subject.id)
      : [];

    const neighbourNames = outbound
      .map((relationship) =>
        relationship.targetId
          ? subjects.get(relationship.targetId)?.humanName
          : relationship.unresolvedTarget,
      )
      .filter((name): name is string => typeof name === 'string');

    const urlPath = publicUrlOf(source);

    // Two spellings of one route, kept side by side. Reported only when they
    // describe genuinely different URLs — `/p/[id]` and `/p/:id` are the same
    // route in two notations, and flagging those would flag every dynamic
    // route in the repository.
    const pathConflict =
      urlPath && normalizeForComparison(urlPath) !== normalizeForComparison(path)
        ? path
        : undefined;

    const kind = routeKindOf(subject, source, family, redirects);

    const inheritedLayoutNames = inheritedLayoutIds
      .map((id) => subjects.get(id)?.humanName)
      .filter((name): name is string => typeof name === 'string');

    const searchable = [
      searchableOf('NAME', subject.humanName),
      searchableOf('URL', urlPath && urlPath !== path ? `${path} ${urlPath}` : path),
      searchableOf('SOURCE_FILE', filePath),
      searchableOf(
        'LAYOUT',
        [...source.routeGroups, ...inheritedLayoutNames].join(' ') || undefined,
      ),
      searchableOf(
        'COMPONENT',
        subject.evidence
          .map((evidence) => evidence.symbolName)
          .filter((name): name is string => typeof name === 'string')
          .join(' ') || undefined,
      ),
      searchableOf('HANDLER', neighbourNames.join(' ') || undefined),
      searchableOf('IDENTITY', subject.id),
    ].filter((entry): entry is RouteSearchable => entry !== undefined);

    const applicationKey = applicationId ?? applicationName;

    const branchKeys = source.recognised
      ? [applicationKey, ...source.sourceSegments.map((segment) => segment.text)]
      : [applicationKey, ...patternSegments.slice(0, -1).map((segment) => segment.text)];

    routes.push({
      subjectId: subject.id,
      humanName: subject.humanName,
      path,
      urlPath,
      pathConflict,
      family,
      kind,
      applicationId,
      applicationName,
      groupingLabel:
        inheritedLayoutNames[inheritedLayoutNames.length - 1] ??
        (routeGroupIds.length > 0
          ? (subjects.get(routeGroupIds[0]!)?.humanName ?? urlGroupingLabel(segments))
          : urlGroupingLabel(segments)),
      routeGroupIds,
      inheritedLayoutIds,
      routeGroups: source.routeGroups,
      parallelSlots: source.parallelSlots,
      intercepting: source.intercepting,
      segmentKind: routeSegmentKind(segments),
      segments,
      source,
      branchKeys,
      derivation: subject.derivation,
      authentication,
      reachability,
      inboundCount: inboundEvidenced.length,
      unresolvedOutbound,
      filePath,
      directory: source.directory,
      limitationCodes: subject.limitationCodes,
      incompleteness:
        DERIVATION_COST[subject.derivation] +
        subject.limitationCodes.length +
        unresolvedOutbound +
        (reachability === 'NO_INBOUND_EVIDENCE' ? 1 : 0) +
        (kind === 'UNKNOWN' ? 2 : 0),
      haystack: searchable.map((entry) => entry.folded).join(' | '),
      searchable,
    });
  }

  routes.sort((left, right) => (left.subjectId < right.subjectId ? -1 : 1));

  return {
    routes,
    bySubjectId: new Map(routes.map((route) => [route.subjectId, route])),
    outgoing,
    incoming,
    subjects,
    applications: applicationsOf(routes, subjects),
  };
}

/**
 * The applications routes were filed under, in a stable order.
 *
 * Built from the routes rather than from every `APPLICATION` subject on
 * purpose: an application with no routes has nothing for this destination to
 * show, and listing it would invite a reader to select an empty tree and read
 * it as an application with no entry points.
 */
function applicationsOf(
  routes: readonly RouteRecord[],
  subjects: ReadonlyMap<string, KnowledgeSubjectDto>,
): RouteApplication[] {
  const counts = new Map<string, { routes: RouteRecord[]; name: string; id?: string }>();

  for (const route of routes) {
    const key = route.applicationId ?? route.applicationName;
    const existing = counts.get(key);
    if (existing) existing.routes.push(route);
    else counts.set(key, { routes: [route], name: route.applicationName, id: route.applicationId });
  }

  return [...counts.entries()]
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([, entry]) => {
      const subject = entry.id ? subjects.get(entry.id) : undefined;

      // Read from the convention the source files follow, which is the
      // framework's own statement about itself. Absent where no route in the
      // application had a readable path — never guessed from a package name.
      const framework = entry.routes.some((route) => route.source.routerConvention === 'APP')
        ? 'Next.js App Router'
        : undefined;

      return {
        subjectId: entry.id,
        name: entry.name,
        root: detailString(subject, 'root'),
        framework,
        routeCount: entry.routes.length,
      };
    });
}
