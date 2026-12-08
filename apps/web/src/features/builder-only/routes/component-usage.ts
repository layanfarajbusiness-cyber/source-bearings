/**
 * Where else in the application one component is used.
 *
 * The page model answers this within a page: two nodes resolving to one
 * declaration are one component, and the inspector says so. Across routes it
 * cannot — a page model is one route's reconstruction and has never seen the
 * others. The canonical graph has: it carries component subjects and the
 * routes that render them, both established during the scan.
 *
 * So this joins the two, and the join is the part worth being careful about.
 * It is keyed on the declaring *file* first and the declared name second. The
 * file is what makes it safe: two components called `Card` in two directories
 * do not collide, because their paths differ, and a match therefore means the
 * graph and the page model are talking about the same declaration rather than
 * about two things that read alike. A join on name alone would produce exactly
 * the false reuse claim the inspector's identity rules exist to prevent — and
 * it would produce it at the worst possible moment, when a builder is deciding
 * whether changing something is safe.
 *
 * Where the graph carries no component subjects at all, the index reports
 * itself unavailable rather than empty. "This component is used nowhere else"
 * and "nothing here extracted components" are opposite claims, and an empty
 * map cannot tell them apart.
 */
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeSubjectDto,
  SystemSubjectType,
} from '@procli/contracts';

import type { ComponentUsage, ComponentUsageIndex } from '../inspector';

const COMPONENT_TYPES: ReadonlySet<SystemSubjectType> = new Set(['COMPONENT', 'SHARED_COMPONENT']);

/** Relationship types that mean "this route puts that component on a page". */
const RENDERING_TYPES: ReadonlySet<string> = new Set(['RENDERS', 'CONTAINS', 'DECLARES']);

export const COMPONENT_USAGE_UNAVAILABLE = 'COMPONENT_SUBJECTS_NOT_EXTRACTED';

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** The names the graph knows a component by, where they read as identifiers. */
function subjectNames(subject: KnowledgeSubjectDto): readonly string[] {
  const names: string[] = [];

  // `technicalName` is a path as often as a symbol, so it only counts when it
  // reads as an identifier. A path used as a symbol would key the index on
  // `file::file`, which matches nothing and quietly loses the component.
  if (subject.technicalName && IDENTIFIER.test(subject.technicalName)) {
    names.push(subject.technicalName);
  }
  if (IDENTIFIER.test(subject.humanName)) names.push(subject.humanName);

  return names;
}

/**
 * The canonical keys this subject is the declaration for.
 *
 * A reference that names a symbol is a declaration: file and symbol together,
 * paired, never crossed. Pairing every path with every name would key a
 * component on the files that merely *use* it, and two components could then
 * collide on a name they share — which is precisely the false reuse claim this
 * module exists to prevent.
 *
 * Where no reference names a symbol the subject has one chance: a single
 * reference, whose file is then unambiguous. With several unnamed references
 * there is no way to tell which file declares it, so it is left out of the
 * index rather than guessed into it.
 */
function keysFor(subject: KnowledgeSubjectDto): readonly string[] {
  const declared = subject.evidence
    .filter((evidence) => evidence.path && evidence.symbolName)
    .map((evidence) => `${evidence.path ?? ''}::${evidence.symbolName ?? ''}`);

  if (declared.length > 0) return [...new Set(declared)];

  const paths = [
    ...new Set(
      subject.evidence.map((evidence) => evidence.path).filter((path): path is string => !!path),
    ),
  ];
  if (paths.length !== 1) return [];

  const path = paths[0] as string;
  return [...new Set(subjectNames(subject).map((name) => `${path}::${name}`))];
}

export function buildComponentUsageIndex(
  graph: ApplicationKnowledgeGraphDto,
): ComponentUsageIndex {
  const components = graph.subjects.filter((subject) => COMPONENT_TYPES.has(subject.type));

  if (components.length === 0) {
    return {
      byComponentKey: {},
      availability: 'UNAVAILABLE',
      limitationCodes: [COMPONENT_USAGE_UNAVAILABLE],
    };
  }

  const routes = new Map(
    graph.subjects
      .filter((subject) => subject.type === 'ROUTE')
      .map((subject) => [subject.id, subject] as const),
  );

  const usageBySubject = new Map<string, ComponentUsage[]>();

  for (const relationship of graph.relationships) {
    if (!RENDERING_TYPES.has(relationship.type)) continue;
    if (!relationship.targetId) continue;

    const route = routes.get(relationship.sourceId);
    if (!route) continue;

    const existing = usageBySubject.get(relationship.targetId) ?? [];
    if (existing.some((usage) => usage.routeSubjectId === route.id)) continue;

    existing.push({
      routeSubjectId: route.id,
      routePath: route.technicalName ?? route.humanName,
      evidenceId: relationship.evidence[0]?.id,
      derivation: relationship.derivation,
    });
    usageBySubject.set(relationship.targetId, existing);
  }

  const byComponentKey: Record<string, ComponentUsage[]> = {};

  for (const component of components) {
    const usages = usageBySubject.get(component.id) ?? [];
    if (usages.length === 0) continue;

    for (const key of keysFor(component)) {
      const merged = byComponentKey[key] ?? [];
      for (const usage of usages) {
        if (!merged.some((seen) => seen.routeSubjectId === usage.routeSubjectId)) merged.push(usage);
      }
      byComponentKey[key] = merged.sort((a, b) => a.routePath.localeCompare(b.routePath));
    }
  }

  return { byComponentKey, availability: 'AVAILABLE' };
}

/** The usages of one component on routes other than the one being read. */
export function usagesElsewhere(
  index: ComponentUsageIndex,
  componentKey: string,
  currentRouteSubjectId: string,
): readonly ComponentUsage[] {
  return (index.byComponentKey[componentKey] ?? []).filter(
    (usage) => usage.routeSubjectId !== currentRouteSubjectId,
  );
}
