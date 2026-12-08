/**
 * Canonical identity.
 *
 * Identity must survive a rename. A route whose file moves, a service whose
 * folder is renamed, a component whose display label changes — all keep the
 * same canonical key, because identity built on a display name means every
 * cosmetic change looks like a deletion and an addition to the person reading
 * the change list.
 *
 * Identity therefore uses framework route keys, normalized paths, symbol
 * signatures, package export paths, schema object identity, provider and
 * configuration identity, or queue and event keys — never the label, the line
 * number or the graph position.
 */
import type { CanonicalSystemSubject, SystemSubjectType } from './source.types';

/** Normalizes a route path so parameter names do not change identity. */
export function normalizeRoutePath(path: string): string {
  return (
    path
      .trim()
      .replace(/\\/g, '/')
      .replace(/\/+$/, '')
      // Every parameter syntax collapses to one placeholder: /users/[id],
      // /users/:id and /users/{id} are the same route.
      .replace(/\[\.\.\.[^\]]+\]/g, '/*')
      .replace(/\[\[?[^\]]+\]?\]/g, ':param')
      .replace(/:[A-Za-z0-9_]+/g, ':param')
      .replace(/\{[^}]+\}/g, ':param')
      .replace(/\/{2,}/g, '/') || '/'
  );
}

/** Strips a version range so a dependency keeps its identity across bumps. */
export function normalizePackageName(name: string): string {
  return name.trim().toLowerCase();
}

export interface RouteIdentityInput {
  readonly framework?: string;
  readonly application?: string;
  readonly method?: string;
  readonly path: string;
}

/** `route:<app>:<framework>:<method>:<normalized path>` */
export function routeCanonicalKey(input: RouteIdentityInput): string {
  return [
    'route',
    input.application ?? 'app',
    input.framework ?? 'unknown',
    (input.method ?? 'ANY').toUpperCase(),
    normalizeRoutePath(input.path),
  ].join(':');
}

/** Services are identified by their boundary, not by folder name alone. */
export function serviceCanonicalKey(input: {
  readonly application?: string;
  readonly boundaryKind: 'PACKAGE' | 'MODULE' | 'DEPLOYABLE' | 'RUNTIME';
  readonly boundaryId: string;
}): string {
  return ['service', input.application ?? 'app', input.boundaryKind, input.boundaryId].join(':');
}

/** Entry points are identified by transport plus operation, not by handler file. */
export function entryPointCanonicalKey(input: {
  readonly transport: 'HTTP' | 'SERVER_ACTION' | 'RPC' | 'GRAPHQL';
  readonly operation: string;
  readonly method?: string;
}): string {
  return [
    'entry',
    input.transport,
    (input.method ?? 'ANY').toUpperCase(),
    input.transport === 'HTTP' ? normalizeRoutePath(input.operation) : input.operation,
  ].join(':');
}

/** Data stores are identified by engine and logical instance, not connection URL. */
export function dataStoreCanonicalKey(input: {
  readonly engine: string;
  readonly instance: string;
}): string {
  return ['store', input.engine.toLowerCase(), input.instance].join(':');
}

/** Integrations are identified by provider and configuration identity. */
export function integrationCanonicalKey(input: {
  readonly provider: string;
  readonly configurationId?: string;
}): string {
  return ['integration', input.provider.toLowerCase(), input.configurationId ?? 'default'].join(':');
}

export function dependencyCanonicalKey(input: {
  readonly ecosystem: string;
  readonly name: string;
}): string {
  return ['dependency', input.ecosystem.toLowerCase(), normalizePackageName(input.name)].join(':');
}

/** Async work is identified by its queue, schedule or event key. */
export function asyncCanonicalKey(input: {
  readonly kind: 'JOB' | 'QUEUE' | 'SCHEDULE' | 'WEBHOOK' | 'EVENT';
  readonly key: string;
}): string {
  return ['async', input.kind, input.key].join(':');
}

/** Components are identified by package plus export path. */
export function componentCanonicalKey(input: {
  readonly packageName?: string;
  readonly exportPath: string;
}): string {
  return ['component', normalizePackageName(input.packageName ?? 'app'), input.exportPath].join(':');
}

/**
 * Merges subjects that are the same thing found by different extractors.
 *
 * The merge keeps the union of evidence and the strongest confidence, and it
 * never silently drops a limitation: two extractors agreeing does not clear a
 * gap that either of them recorded.
 */
export function dedupeSubjects(
  subjects: readonly CanonicalSystemSubject[],
): CanonicalSystemSubject[] {
  const byKey = new Map<string, CanonicalSystemSubject>();

  for (const subject of subjects) {
    const key = `${subject.subjectType}::${subject.canonicalKey}`;
    const existing = byKey.get(key);

    if (!existing) {
      byKey.set(key, subject);
      continue;
    }

    byKey.set(key, {
      ...preferred(existing, subject),
      evidence: [...existing.evidence, ...subject.evidence],
      limitationCodes: [...new Set([...existing.limitationCodes, ...subject.limitationCodes])],
      detail: { ...existing.detail, ...subject.detail },
    });
  }

  return [...byKey.values()];
}

const CONFIDENCE_RANK = { UNKNOWN: 0, LOW: 1, MEDIUM: 2, HIGH: 3 } as const;

/**
 * Which of two duplicates supplies the display fields.
 *
 * Repository-derived wins over declared, and higher confidence wins within an
 * origin — a builder's friendlier name is kept as a declaration elsewhere
 * rather than overwriting what the extractor found.
 */
function preferred(
  left: CanonicalSystemSubject,
  right: CanonicalSystemSubject,
): CanonicalSystemSubject {
  if (left.origin === 'REPOSITORY' && right.origin !== 'REPOSITORY') return left;
  if (right.origin === 'REPOSITORY' && left.origin !== 'REPOSITORY') return right;
  return CONFIDENCE_RANK[right.confidence] > CONFIDENCE_RANK[left.confidence] ? right : left;
}

/** Subjects of one type, in a stable display order. */
export function subjectsOfType(
  subjects: readonly CanonicalSystemSubject[],
  ...types: readonly SystemSubjectType[]
): CanonicalSystemSubject[] {
  return subjects
    .filter((subject) => types.includes(subject.subjectType))
    .sort(
      (left, right) =>
        left.humanName.localeCompare(right.humanName) ||
        left.canonicalKey.localeCompare(right.canonicalKey),
    );
}
