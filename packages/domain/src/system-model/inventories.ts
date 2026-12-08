/**
 * Per-page inventory rules.
 *
 * Each of the thirteen routes shows a slice of the same canonical model, but
 * each slice has its own rules about what qualifies and what may be claimed.
 * The rules that matter most:
 *
 * - A shared component is shared because more than one consumer uses it, not
 *   because it lives in a folder called `shared`.
 * - A dependency is direct or transitive, and a version that could not be
 *   resolved stays unresolved rather than being read off a manifest range.
 * - Authentication is not authorization: knowing who someone is says nothing
 *   about what they may do, and the access page keeps the two apart.
 * - A webhook has a direction. "Integrated with Stripe" is not a claim.
 */
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SystemSubjectType,
} from './source.types';
import { subjectsOfType } from './identity';

/* -------------------------------------------------------------- route kinds */

export type RouteKind = 'PAGE' | 'LAYOUT' | 'API' | 'REDIRECT' | 'MIDDLEWARE' | 'DYNAMIC' | 'UNKNOWN';

export function routeKindOf(subject: CanonicalSystemSubject): RouteKind {
  const declared = subject.detail?.routeKind;
  if (typeof declared === 'string' && isRouteKind(declared)) return declared;

  // A dynamic segment changes what the route is, so it is a kind rather than a
  // decoration on the path.
  if (subject.canonicalKey.includes(':param') || subject.canonicalKey.includes('/*')) {
    return 'DYNAMIC';
  }

  return 'UNKNOWN';
}

function isRouteKind(value: string): value is RouteKind {
  return ['PAGE', 'LAYOUT', 'API', 'REDIRECT', 'MIDDLEWARE', 'DYNAMIC', 'UNKNOWN'].includes(value);
}

/** Routes grouped by their kind, so a redirect is never counted as a page. */
export function groupRoutesByKind(
  subjects: readonly CanonicalSystemSubject[],
): Record<RouteKind, CanonicalSystemSubject[]> {
  const groups: Record<RouteKind, CanonicalSystemSubject[]> = {
    PAGE: [],
    LAYOUT: [],
    API: [],
    REDIRECT: [],
    MIDDLEWARE: [],
    DYNAMIC: [],
    UNKNOWN: [],
  };

  for (const subject of subjectsOfType(subjects, 'ROUTE')) {
    groups[routeKindOf(subject)].push(subject);
  }

  return groups;
}

/* ---------------------------------------------------------- shared components */

export interface SharedComponentAssessment {
  readonly shared: boolean;
  readonly consumerCount: number;
  readonly reason: string;
}

/**
 * Whether a component is genuinely shared.
 *
 * Two or more distinct consumers with evidenced usage. Living in a `shared`
 * directory proves an intention, not a fact, and a component nothing uses is
 * worth surfacing as exactly that.
 */
export function assessSharedComponent(
  component: CanonicalSystemSubject,
  relationships: readonly CanonicalSystemRelationship[],
): SharedComponentAssessment {
  const consumers = new Set(
    relationships
      .filter(
        (relationship) =>
          relationship.targetSubjectId === component.id &&
          (relationship.relationshipType === 'RENDERS' || relationship.relationshipType === 'USES'),
      )
      .map((relationship) => relationship.sourceSubjectId),
  );

  if (consumers.size === 0) {
    return { shared: false, consumerCount: 0, reason: 'No evidenced consumer uses this component.' };
  }

  if (consumers.size === 1) {
    return {
      shared: false,
      consumerCount: 1,
      reason: 'Only one consumer uses it, so it is local rather than shared.',
    };
  }

  return {
    shared: true,
    consumerCount: consumers.size,
    reason: `Used by ${consumers.size} evidenced consumers.`,
  };
}

/** How many subjects a change to this component would reach. */
export function changeImpact(
  componentId: string,
  relationships: readonly CanonicalSystemRelationship[],
): string[] {
  const impacted = new Set<string>();
  let frontier = [componentId];

  while (frontier.length > 0) {
    const next: string[] = [];

    for (const relationship of relationships) {
      if (!relationship.targetSubjectId) continue;
      if (!frontier.includes(relationship.targetSubjectId)) continue;
      if (impacted.has(relationship.sourceSubjectId)) continue;

      impacted.add(relationship.sourceSubjectId);
      next.push(relationship.sourceSubjectId);
    }

    frontier = next;
  }

  return [...impacted];
}

/* ------------------------------------------------------------- dependencies */

export type DependencyState =
  | 'DIRECT'
  | 'TRANSITIVE'
  | 'WORKSPACE'
  | 'DEV_ONLY'
  | 'OPTIONAL'
  | 'UNRESOLVED';

export interface DependencyAssessment {
  readonly state: DependencyState;
  /** Null when the lockfile did not resolve a version. Never a range. */
  readonly resolvedVersion: string | null;
  readonly declaredRange?: string;
  readonly reason: string;
}

/**
 * Resolves a dependency's state and version.
 *
 * A declared range is not a version. `^2.1.0` tells you what was allowed, not
 * what was installed, and reporting it as the version is how a vulnerable
 * transitive install goes unnoticed.
 */
export function assessDependency(subject: CanonicalSystemSubject): DependencyAssessment {
  const detail = subject.detail ?? {};
  const declaredRange = typeof detail.declaredRange === 'string' ? detail.declaredRange : undefined;
  const lockedVersion = typeof detail.lockedVersion === 'string' ? detail.lockedVersion : null;

  const state: DependencyState =
    subject.subjectType === 'WORKSPACE_PACKAGE'
      ? 'WORKSPACE'
      : detail.optional === true
        ? 'OPTIONAL'
        : detail.devOnly === true
          ? 'DEV_ONLY'
          : detail.direct === true
            ? 'DIRECT'
            : detail.direct === false
              ? 'TRANSITIVE'
              : 'UNRESOLVED';

  return {
    state,
    resolvedVersion: lockedVersion,
    declaredRange,
    reason: lockedVersion
      ? 'Version resolved from the lockfile.'
      : 'No lockfile entry resolved this dependency, so the installed version is unknown.',
  };
}

/* -------------------------------------------------------------------- access */

export type AccessLayer = 'AUTHENTICATION' | 'AUTHORIZATION' | 'ENFORCEMENT';

export interface AccessPath {
  readonly subjectId: string;
  readonly humanName: string;
  /** Which layers have evidence on this path. */
  readonly layers: readonly AccessLayer[];
  /** True when the path authenticates but never checks permission. */
  readonly authenticatedButUnauthorized: boolean;
  /** True when nothing on the path enforces anything. */
  readonly unprotected: boolean;
  readonly reason: string;
}

/**
 * Builds the access path for a route or entry point.
 *
 * Authentication and authorization are separate layers on purpose. A route
 * that requires a session but never checks a role is not protected — it is
 * open to every signed-in user, which is exactly the gap this distinction is
 * meant to make visible.
 */
export function buildAccessPath(
  subject: CanonicalSystemSubject,
  relationships: readonly CanonicalSystemRelationship[],
): AccessPath {
  const outgoing = relationships.filter(
    (relationship) => relationship.sourceSubjectId === subject.id,
  );

  const layers: AccessLayer[] = [];
  if (outgoing.some((relationship) => relationship.relationshipType === 'AUTHENTICATES_WITH')) {
    layers.push('AUTHENTICATION');
  }
  if (outgoing.some((relationship) => relationship.relationshipType === 'AUTHORIZES')) {
    layers.push('AUTHORIZATION');
  }
  if (outgoing.some((relationship) => relationship.relationshipType === 'ENFORCES')) {
    layers.push('ENFORCEMENT');
  }

  const authenticated = layers.includes('AUTHENTICATION');
  const authorized = layers.includes('AUTHORIZATION') || layers.includes('ENFORCEMENT');

  return {
    subjectId: subject.id,
    humanName: subject.humanName,
    layers,
    authenticatedButUnauthorized: authenticated && !authorized,
    unprotected: layers.length === 0,
    reason: !authenticated && !authorized
      ? 'No authentication or authorization evidence was found on this path.'
      : authenticated && !authorized
        ? 'A session is required, but no permission check was found on this path.'
        : 'Authentication and authorization evidence were both found.',
  };
}

/* ---------------------------------------------------------------- async work */

export type WebhookDirection = 'INBOUND' | 'OUTBOUND' | 'UNKNOWN';

export function webhookDirection(subject: CanonicalSystemSubject): WebhookDirection {
  const declared = subject.detail?.direction;
  if (declared === 'INBOUND' || declared === 'OUTBOUND') return declared;
  return 'UNKNOWN';
}

/**
 * Async work grouped by kind.
 *
 * A queue with no evidenced consumer is reported as such: work that is enqueued
 * and never processed is a real defect, and an inventory that quietly lists the
 * queue as present would hide it.
 */
export function groupAsyncWork(
  subjects: readonly CanonicalSystemSubject[],
  relationships: readonly CanonicalSystemRelationship[],
): {
  readonly jobs: CanonicalSystemSubject[];
  readonly queues: CanonicalSystemSubject[];
  readonly schedules: CanonicalSystemSubject[];
  readonly webhooks: CanonicalSystemSubject[];
  readonly queuesWithoutConsumer: CanonicalSystemSubject[];
} {
  const queues = subjectsOfType(subjects, 'QUEUE');

  const consumed = new Set(
    relationships
      .filter((relationship) => relationship.relationshipType === 'CONSUMES')
      .map((relationship) => relationship.targetSubjectId)
      .filter((id): id is string => Boolean(id)),
  );

  return {
    jobs: subjectsOfType(subjects, 'BACKGROUND_JOB'),
    queues,
    schedules: subjectsOfType(subjects, 'SCHEDULE'),
    webhooks: subjectsOfType(subjects, 'WEBHOOK'),
    queuesWithoutConsumer: queues.filter((queue) => !consumed.has(queue.id)),
  };
}

/* ------------------------------------------------------------- data and integrations */

/** Data operations grouped by what they do, since a read and a delete differ. */
export function groupDataOperations(
  relationships: readonly CanonicalSystemRelationship[],
): { reads: number; writes: number; deletes: number } {
  return {
    reads: relationships.filter((relationship) => relationship.relationshipType === 'READS').length,
    writes: relationships.filter((relationship) => relationship.relationshipType === 'WRITES').length,
    deletes: relationships.filter((relationship) => relationship.relationshipType === 'DELETES')
      .length,
  };
}

/**
 * Whether an integration is actually used, or merely configured.
 *
 * A provider in an environment file is configuration. A call on an evidenced
 * path is use. Reporting the first as the second overstates what the system
 * does — and understates it when a used provider has no configuration found.
 */
export function integrationUsage(
  integration: CanonicalSystemSubject,
  relationships: readonly CanonicalSystemRelationship[],
): { used: boolean; configured: boolean; reason: string } {
  const used = relationships.some(
    (relationship) =>
      relationship.targetSubjectId === integration.id &&
      (relationship.relationshipType === 'CALLS' ||
        relationship.relationshipType === 'SENDS_WEBHOOK' ||
        relationship.relationshipType === 'RECEIVES_WEBHOOK'),
  );

  const configured = integration.detail?.configured === true;

  return {
    used,
    configured,
    reason: used
      ? 'An evidenced call reaches this provider.'
      : configured
        ? 'Configured, but no evidenced call to it was found.'
        : 'Neither configuration nor an evidenced call was found.',
  };
}

/** Subject types each page owns, so one subject never appears on two pages by accident. */
export const PAGE_SUBJECT_TYPES: Readonly<Record<string, readonly SystemSubjectType[]>> = {
  routes: ['ROUTE', 'ROUTE_GROUP'],
  services: ['SERVICE'],
  'server-entry-points': ['API_ENDPOINT', 'SERVER_ACTION', 'RPC_PROCEDURE', 'GRAPHQL_OPERATION'],
  'data-stores': ['DATA_STORE', 'DATA_ENTITY'],
  integrations: ['EXTERNAL_INTEGRATION'],
  access: ['AUTH_PROVIDER', 'ROLE', 'PERMISSION', 'ACCESS_CONTROL'],
  'shared-components': ['SHARED_COMPONENT', 'COMPONENT'],
  dependencies: ['DEPENDENCY', 'WORKSPACE_PACKAGE'],
  'async-work': ['BACKGROUND_JOB', 'QUEUE', 'SCHEDULE', 'WEBHOOK', 'EVENT_PRODUCER', 'EVENT_CONSUMER'],
  evidence: ['EVIDENCE_ARTIFACT'],
};
