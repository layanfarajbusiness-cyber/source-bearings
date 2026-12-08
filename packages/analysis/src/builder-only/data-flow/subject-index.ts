/**
 * Finding the canonical subject behind something the walk just read.
 *
 * The rule this module exists to enforce: **the walk never mints an identity.**
 * When it reads `prisma.orders.create(…)` it asks here whether the graph
 * already knows an `orders` entity, and takes that subject's id if so. When
 * the graph does not, the step records the entity *name* and a limitation code
 * saying no canonical subject matched — it does not create a data entity,
 * because inventing one would put a table on the Data Flow page that the
 * Routes page, the architecture map and the inventory have never heard of.
 *
 * The second rule is that a name is not a match. An entity lookup compares a
 * normalized table name against the entity subjects the graph holds; it does
 * not fuzzy-match, and it does not accept "close enough". `orders` and
 * `order_items` are different tables, and a lookup that conflated them would
 * report a write to the wrong one.
 */
import type { CanonicalSystemSubject } from '@procli/domain/system-model';

import { normalizeSourcePath } from '../../system-model/identity';

/** A symbol the walk can open: a file path plus an exported name. */
export interface SymbolLocation {
  readonly path: string;
  readonly symbolName?: string;
}

function normalizeEntityName(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * The subjects a data-flow walk needs to look up, indexed once.
 *
 * Built per snapshot and shared by every flow, because a repository with two
 * thousand routes has one graph and rebuilding these maps per flow is the
 * difference between a scan and a stall.
 */
export class SubjectIndex {
  private readonly byId = new Map<string, CanonicalSystemSubject>();

  /** `path#symbol` and `path` alone, for service, action and endpoint lookup. */
  private readonly byLocation = new Map<string, CanonicalSystemSubject[]>();

  private readonly entityByName = new Map<string, CanonicalSystemSubject>();

  private readonly storeByName = new Map<string, CanonicalSystemSubject>();

  private readonly integrationByName = new Map<string, CanonicalSystemSubject>();

  private readonly asyncByName = new Map<string, CanonicalSystemSubject>();

  private readonly routeByPattern = new Map<string, CanonicalSystemSubject>();

  private readonly endpointByPattern = new Map<string, CanonicalSystemSubject[]>();

  constructor(subjects: readonly CanonicalSystemSubject[]) {
    for (const subject of subjects) {
      this.byId.set(subject.id, subject);

      for (const key of locationKeys(subject)) {
        const existing = this.byLocation.get(key);
        if (existing) existing.push(subject);
        else this.byLocation.set(key, [subject]);
      }

      const entityName = readDetail(subject, 'entity') ?? subject.humanName;
      if (subject.subjectType === 'DATA_ENTITY') {
        const key = normalizeEntityName(entityName);
        // First wins, and the subjects arrive in a deterministic order, so two
        // entities that normalize alike resolve the same way on every run
        // rather than differently depending on iteration.
        if (!this.entityByName.has(key)) this.entityByName.set(key, subject);
      }

      if (subject.subjectType === 'DATA_STORE') {
        for (const candidate of [readDetail(subject, 'technology'), subject.humanName]) {
          if (!candidate) continue;
          const key = normalizeEntityName(candidate);
          if (!this.storeByName.has(key)) this.storeByName.set(key, subject);
        }
      }

      if (subject.subjectType === 'EXTERNAL_INTEGRATION') {
        for (const candidate of [readDetail(subject, 'provider'), subject.humanName]) {
          if (!candidate) continue;
          const key = normalizeEntityName(candidate);
          if (!this.integrationByName.has(key)) this.integrationByName.set(key, subject);
        }
      }

      if (
        subject.subjectType === 'QUEUE' ||
        subject.subjectType === 'BACKGROUND_JOB' ||
        subject.subjectType === 'EVENT_PRODUCER' ||
        subject.subjectType === 'EVENT_CONSUMER' ||
        subject.subjectType === 'SCHEDULE'
      ) {
        const key = normalizeEntityName(subject.humanName);
        if (!this.asyncByName.has(key)) this.asyncByName.set(key, subject);
      }

      const pattern = readDetail(subject, 'routePattern');
      if (pattern && subject.subjectType === 'ROUTE') {
        const key = normalizeRoute(pattern);
        if (!this.routeByPattern.has(key)) this.routeByPattern.set(key, subject);
      }
      if (pattern && subject.subjectType === 'API_ENDPOINT') {
        const key = normalizeRoute(pattern);
        const existing = this.endpointByPattern.get(key);
        if (existing) existing.push(subject);
        else this.endpointByPattern.set(key, [subject]);
      }
    }
  }

  subject(id: string): CanonicalSystemSubject | undefined {
    return this.byId.get(id);
  }

  /**
   * The subject declared at one place in the source.
   *
   * Matched on `path#symbol` first and on the path alone only as a fallback,
   * because a file frequently declares several exported services and matching
   * on the path alone would attribute all of them to whichever sorted first.
   */
  atLocation(
    location: SymbolLocation,
    types?: readonly CanonicalSystemSubject['subjectType'][],
  ): CanonicalSystemSubject | undefined {
    const path = normalizeSourcePath(location.path);
    const wanted = types ? new Set(types) : undefined;

    const exact = location.symbolName
      ? (this.byLocation.get(`${path}#${location.symbolName}`) ?? [])
      : [];
    const byPath = this.byLocation.get(path) ?? [];

    for (const candidates of [exact, byPath]) {
      const found = candidates.find((subject) => !wanted || wanted.has(subject.subjectType));
      if (found) return found;
    }
    return undefined;
  }

  /** A data entity by the table or model name the source wrote. */
  entity(name: string): CanonicalSystemSubject | undefined {
    return this.entityByName.get(normalizeEntityName(name));
  }

  store(name: string): CanonicalSystemSubject | undefined {
    return this.storeByName.get(normalizeEntityName(name));
  }

  integration(name: string): CanonicalSystemSubject | undefined {
    return this.integrationByName.get(normalizeEntityName(name));
  }

  asyncWork(name: string): CanonicalSystemSubject | undefined {
    return this.asyncByName.get(normalizeEntityName(name));
  }

  route(pattern: string): CanonicalSystemSubject | undefined {
    return this.routeByPattern.get(normalizeRoute(pattern));
  }

  /**
   * The endpoint a relative URL addresses, where exactly one matches.
   *
   * Exactly one on purpose. A literal that matches a static route and a
   * dynamic one is ambiguous, and picking either would present a guess as a
   * resolution — the caller records the literal as unresolved instead.
   */
  endpoint(pattern: string, method?: string): CanonicalSystemSubject | undefined {
    const candidates = this.endpointByPattern.get(normalizeRoute(pattern)) ?? [];
    if (candidates.length === 0) return undefined;

    if (method) {
      const byMethod = candidates.filter(
        (subject) => (readDetail(subject, 'method') ?? '').toUpperCase() === method.toUpperCase(),
      );
      if (byMethod.length === 1) return byMethod[0];
    }

    return candidates.length === 1 ? candidates[0] : undefined;
  }
}

/** A route pattern reduced to the form two spellings of one route share. */
function normalizeRoute(pattern: string): string {
  const withSlash = pattern.startsWith('/') ? pattern : `/${pattern}`;
  return (
    withSlash
      .split('?')[0]!
      .replace(/\/+$/, '')
      .split('/')
      .map((segment) =>
        /^\[.*\]$/.test(segment) || segment.startsWith(':') || /^\$\{.*\}$/.test(segment)
          ? ':param'
          : segment,
      )
      .join('/')
      .toLowerCase() || '/'
  );
}

function readDetail(subject: CanonicalSystemSubject, key: string): string | undefined {
  const value = subject.detail?.[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Every `path#symbol` and `path` this subject can be found by.
 *
 * Read from evidence and from `detail.sourcePath`, because the two are written
 * by different extractors and a subject may carry either. Both are normalized
 * so a leading `./` never makes a lookup miss.
 */
function locationKeys(subject: CanonicalSystemSubject): string[] {
  const keys = new Set<string>();

  for (const evidence of subject.evidence) {
    if (!evidence.path) continue;
    const path = normalizeSourcePath(evidence.path);
    keys.add(path);
    if (evidence.symbolName) keys.add(`${path}#${evidence.symbolName}`);
  }

  const detailPath = readDetail(subject, 'sourcePath');
  if (detailPath) keys.add(normalizeSourcePath(detailPath));

  // `technicalName` is `path#symbol` for services, actions and components —
  // the only place the symbol survives for a subject whose evidence recorded a
  // range but no symbol name.
  if (subject.technicalName?.includes('#')) {
    const [path, symbol] = subject.technicalName.split('#');
    if (path && symbol) keys.add(`${normalizeSourcePath(path)}#${symbol}`);
  }

  return [...keys];
}
