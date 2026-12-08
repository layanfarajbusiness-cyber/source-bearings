/**
 * Canonical identity for system-model subjects.
 *
 * A subject's identity has to survive the things that routinely change about
 * it: a file moving, a component being renamed, a route's label being rewritten
 * for a reader. If identity is derived from any of those, the next snapshot
 * mints a second subject for the same thing, the architecture map draws two
 * nodes where there is one route, and a declaration written against the first
 * silently stops applying.
 *
 * So the canonical key is built from what the thing *is* — the route pattern,
 * the exported symbol's package path, the store's technology and namespace, the
 * package's ecosystem name — and never from where it currently sits or what it
 * is currently called.
 *
 * Ids are then a hash of (snapshot, type, canonical key). Deterministic, so
 * rebuilding the same snapshot produces byte-identical ids and a diff between
 * two builds of one commit is empty; snapshot-scoped, so two snapshots' models
 * coexist in one table without colliding.
 */
import { stableHash } from '@procli/shared/stable-hash';
import type { SystemSubjectType, SystemRelationshipType } from '@procli/domain/system-model';

/** Strips a leading `./`, normalizes separators, and trims. */
export function normalizeSourcePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '').trim();
}

/**
 * The application a path belongs to, as a workspace-relative root.
 *
 * Two routes at `/settings` in two applications are two routes. Scoping the
 * canonical key by application is what keeps them apart — and merging them
 * would tell a reader the system has one settings page when it has two, with
 * different access rules.
 */
export function applicationRootOf(path: string): string {
  const normalized = normalizeSourcePath(path);
  const match = /^((?:apps|packages|services|libs)\/[^/]+)\//.exec(normalized);
  return match?.[1] ?? '.';
}

export interface CanonicalKeyInput {
  readonly subjectType: SystemSubjectType;
  /** Application scope. Use `.` for a single-application repository. */
  readonly application?: string;
  /** The identity-bearing parts, in a fixed order. */
  readonly parts: readonly (string | undefined)[];
}

/**
 * Builds a canonical key.
 *
 * Lower-cased and `|`-joined, with empty parts preserved as empty rather than
 * dropped — dropping them would let `(app, /users, GET)` and `(app, GET)`
 * collapse onto the same key.
 */
export function canonicalKey(input: CanonicalKeyInput): string {
  return [
    input.subjectType,
    input.application ?? '.',
    ...input.parts.map((part) => (part ?? '').trim().toLowerCase()),
  ].join('|');
}

/** The stable id for a subject within one snapshot. */
export function subjectId(input: {
  readonly snapshotId: string;
  readonly subjectType: SystemSubjectType;
  readonly canonicalKey: string;
}): string {
  return `sub_${stableHash([input.snapshotId, input.subjectType, input.canonicalKey].join('::'))}`;
}

/**
 * The stable id for a relationship within one snapshot.
 *
 * Keyed by (source, target-or-unresolved-literal, type) and nothing else, which
 * is what makes two extractors finding the same relationship produce one edge
 * with two pieces of evidence instead of two parallel edges.
 */
export function relationshipId(input: {
  readonly snapshotId: string;
  readonly sourceSubjectId: string;
  readonly targetSubjectId?: string;
  readonly unresolvedTargetRef?: string;
  readonly relationshipType: SystemRelationshipType;
}): string {
  return `rel_${stableHash(
    [
      input.snapshotId,
      input.sourceSubjectId,
      input.targetSubjectId ?? '',
      input.unresolvedTargetRef ?? '',
      input.relationshipType,
    ].join('::'),
  )}`;
}

/** The stable id for one piece of evidence within one snapshot. */
export function evidenceId(input: {
  readonly snapshotId: string;
  readonly path?: string;
  readonly symbol?: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly discriminator?: string;
}): string {
  return `ev_${stableHash(
    [
      input.snapshotId,
      normalizeSourcePath(input.path ?? ''),
      input.symbol ?? '',
      input.startLine ?? '',
      input.endLine ?? '',
      input.discriminator ?? '',
    ].join('::'),
  )}`;
}

/**
 * Normalizes a route pattern into its identity form.
 *
 * Dynamic segments lose their parameter *names* but keep their positions:
 * renaming `[id]` to `[userId]` is not a new route, but `/users/:x` and
 * `/users/settings` most certainly are two different routes.
 */
export function normalizeRoutePattern(pattern: string): string {
  const withLeadingSlash = pattern.startsWith('/') ? pattern : `/${pattern}`;

  return (
    withLeadingSlash
      .replace(/\/+$/, '')
      .split('/')
      .map((segment) => {
        if (segment.startsWith(':') && segment.endsWith('*')) return ':catchall';
        if (segment.startsWith(':')) return ':param';
        return segment;
      })
      .join('/') || '/'
  );
}
