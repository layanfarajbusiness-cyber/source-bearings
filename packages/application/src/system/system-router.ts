/**
 * The system-model router.
 *
 * Pure `(request) => response`. Almost all of it is reads: this workspace
 * describes what was built, and the pages that display the model do not change
 * it. The two writes it does accept — a builder declaration and a response to a
 * claim — are additive statements *about* the model rather than edits *to* it.
 * Nothing routed here can alter what an extractor found.
 */
import { collaborationError } from '@procli/domain/collaboration';
import type { SystemRouteKey } from '@procli/contracts';
import { isSystemQuestion } from '@procli/domain/system-model';
import type { RoleProjection, SystemReadContext } from '@procli/domain/system-model';

import { toHttpError } from '../errors/to-http-error';
import type { SystemQueryService } from './system-query-service';
import type { SystemCommandService } from './system-command-service';

export interface SystemActor {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly role: RoleProjection;
  readonly correlationId: string;
}

export interface SystemRequest {
  readonly method: string;
  /** Segments after `/api/projects/:projectId/system`. */
  readonly segments: readonly string[];
  readonly query: Readonly<Record<string, string>>;
  readonly actor: SystemActor;
  /** Parsed JSON body, on the two routes that take one. */
  readonly body?: unknown;
  /**
   * The caller's idempotency key.
   *
   * Required for every write. Without one a retry after a timeout appends a
   * second entry to a history that records what people actually said, so the
   * router rejects the request rather than inventing a key that would make two
   * distinct requests collide.
   */
  readonly idempotencyKey?: string;
}

export interface SystemResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface SystemRouterDeps {
  readonly queries: SystemQueryService;
  /** Absent in a read-only deployment, where the writes answer 404. */
  readonly commands?: SystemCommandService;
}

const ROUTE_SEGMENTS: Readonly<Record<string, SystemRouteKey>> = {
  overview: 'overview',
  architecture: 'architecture',
  journeys: 'journeys',
  routes: 'routes',
  services: 'services',
  'server-entry-points': 'server-entry-points',
  'data-stores': 'data-stores',
  integrations: 'integrations',
  access: 'access',
  'shared-components': 'shared-components',
  dependencies: 'dependencies',
  'async-work': 'async-work',
  evidence: 'evidence',
};

export async function routeSystem(
  request: SystemRequest,
  deps: SystemRouterDeps,
): Promise<SystemResponse> {
  try {
    const context = readContext(request);
    const [first, second, third] = request.segments;

    // Awaited inside the try rather than returned: a returned promise rejects
    // after this frame, escaping the catch below, and a refused write would
    // reach the client as an internal error instead of as a refusal.
    if (request.method === 'POST') return await post(request, deps, first, second);

    // A saved view is the one thing in this workspace a person may delete:
    // it is their own arrangement, not a record of what anybody said or found.
    if (request.method === 'DELETE') {
      if (first !== 'views' || !second || third) return notFound(request.actor.correlationId);
      if (!deps.commands) return notFound(request.actor.correlationId);

      const deleted = await deps.commands.deleteCanvasView(
        {
          tenantId: request.actor.tenantId,
          projectId: request.actor.projectId,
          userId: request.actor.userId,
          role: request.actor.role,
          correlationId: request.actor.correlationId,
        },
        second,
      );
      return deleted
        ? { status: 200, body: { deleted: true } }
        : notFound(request.actor.correlationId);
    }

    if (request.method !== 'GET') return notFound(request.actor.correlationId);

    // Bare `/system` is the overview, so a link that drops the segment still
    // lands somewhere meaningful.
    if (!first || first === 'overview') {
      return { status: 200, body: await deps.queries.overview(context) };
    }

    if (first === 'subjects') {
      return await subjectRoute(request, deps, second, third);
    }

    // The experience model is a projection of the same bundle, not one of the
    // thirteen inventory routes, so it answers on its own path rather than
    // being folded into a page payload that would then differ by route.
    if (first === 'experience') {
      if (second) return notFound(request.actor.correlationId);
      return { status: 200, body: await deps.queries.experience(context) };
    }

    // A trace answers one question from one subject. It is parameterised, so
    // it gets its own path rather than being folded into a page payload that
    // would then differ depending on what the reader had clicked.
    if (first === 'trace') {
      const startSubjectId = request.query.subject;
      if (second || !startSubjectId) return notFound(request.actor.correlationId);

      return {
        status: 200,
        body: await deps.queries.trace(context, {
          startSubjectId,
          intent: request.query.intent || undefined,
          direction: request.query.direction || undefined,
          maxDepth: traceDepth(request.query.depth),
        }),
      };
    }

    // A question compiles to a graph query; the answer is the relationships
    // that matched, with their evidence. Nothing here writes prose.
    if (first === 'questions') {
      const subjectId = request.query.subject;
      const questionId = request.query.question;
      if (second || !subjectId || !isSystemQuestion(questionId)) {
        return notFound(request.actor.correlationId);
      }

      return {
        status: 200,
        body: await deps.queries.question(context, { subjectId, questionId }),
      };
    }

    if (first === 'explain') {
      const relationshipId = request.query.relationship;
      if (second || !relationshipId) return notFound(request.actor.correlationId);

      const explanation = await deps.queries.explain(context, relationshipId);
      if (!explanation) return notFound(request.actor.correlationId);

      return { status: 200, body: explanation };
    }

    // Saved views are human-authored content read beside the model. They live
    // on their own path for the same reason they live in their own table:
    // nothing about them should be reachable through a canonical read.
    if (first === 'views') {
      if (!second) {
        return { status: 200, body: await deps.queries.canvasViews(context) };
      }

      if (third) return notFound(request.actor.correlationId);

      const view = await deps.queries.canvasView(context, second);
      if (!view) return notFound(request.actor.correlationId);

      return { status: 200, body: view };
    }

    // What a change here could reach. Its own path because it is a question
    // about one subject, and because the wording it answers with — connected,
    // potentially affected — has to stay attached to the numbers.
    if (first === 'impact') {
      const subjectId = request.query.subject;
      if (second || !subjectId) return notFound(request.actor.correlationId);

      return {
        status: 200,
        body: await deps.queries.impact(context, {
          subjectId,
          maxDepth: traceDepth(request.query.depth),
        }),
      };
    }

    if (first === 'compare') {
      const compareSnapshotId = request.query.compareSnapshot || request.query.against;
      if (!compareSnapshotId) return notFound(request.actor.correlationId);

      return {
        status: 200,
        body: await deps.queries.compare(context, compareSnapshotId),
      };
    }

    const route = ROUTE_SEGMENTS[first];
    if (!route) return notFound(request.actor.correlationId);

    // The architecture route takes a neighbourhood focus as a sub-segment, and
    // the canvas asks for the same restriction with `?focus=` so a focused view
    // is a shareable link to the page rather than a second endpoint.
    const focusSubjectId =
      route === 'architecture'
        ? second === 'neighborhood'
          ? request.query.subject || undefined
          : request.query.focus || undefined
        : undefined;

    if (route === 'architecture' && second && second !== 'neighborhood') {
      return notFound(request.actor.correlationId);
    }
    if (route !== 'architecture' && second) {
      return notFound(request.actor.correlationId);
    }

    return {
      status: 200,
      body: await deps.queries.route(context, route, {
        overlay: request.query.overlay || undefined,
        focusSubjectId,
        neighbourDepth: focusSubjectId ? neighbourDepth(request.query.depth) : undefined,
        lens: route === 'architecture' ? request.query.lens || undefined : undefined,
      }),
    };
  } catch (error) {
    const mapped = toHttpError(error, request.actor.correlationId);
    return { status: mapped.status, body: mapped.body };
  }
}

/**
 * `/subjects/:id` and its facets.
 *
 * The facets are slices of one payload rather than separate reads: the detail
 * projection resolves the subject, its relationships, its evidence and its
 * impact together, and serving each from its own query would let the four
 * disagree about the same subject within one screen.
 */
async function subjectRoute(
  request: SystemRequest,
  deps: SystemRouterDeps,
  subjectId: string | undefined,
  facet: string | undefined,
): Promise<SystemResponse> {
  if (!subjectId) return notFound(request.actor.correlationId);

  const detail = await deps.queries.subject(readContext(request), subjectId);

  // A subject this reader may not see is reported as absent, not as forbidden.
  // "You may not see this" confirms it exists, which is itself the information
  // being withheld.
  if (!detail) return notFound(request.actor.correlationId);

  switch (facet) {
    case undefined:
      return { status: 200, body: detail };
    case 'relationships':
      return { status: 200, body: { context: detail.context, relationships: detail.relationships } };
    case 'evidence':
      return { status: 200, body: { context: detail.context, evidence: detail.evidence } };
    case 'impact':
      return { status: 200, body: { context: detail.context, impact: detail.impact } };
    case 'history':
      return { status: 200, body: { context: detail.context, history: detail.history } };
    default:
      return notFound(request.actor.correlationId);
  }
}

async function post(
  request: SystemRequest,
  deps: SystemRouterDeps,
  first: string | undefined,
  second: string | undefined,
): Promise<SystemResponse> {
  if (!deps.commands || second) return notFound(request.actor.correlationId);

  // Saving a view is an overwrite of one row the person owns, guarded by its
  // revision rather than by an idempotency key: a retried save writes the same
  // arrangement, and the revision is what stops it landing on top of somebody
  // else's edit.
  if (first === 'views') {
    const result = await deps.commands.saveCanvasView(
      {
        tenantId: request.actor.tenantId,
        projectId: request.actor.projectId,
        userId: request.actor.userId,
        role: request.actor.role,
        correlationId: request.actor.correlationId,
      },
      request.body as never,
    );

    // A conflict is not an error to swallow: the caller gets 409 and the
    // stored version, so a person can see what they would have replaced.
    return 'conflict' in result
      ? { status: 409, body: result }
      : { status: 200, body: result };
  }

  // No key, no write. Generating one here would defeat the purpose: two
  // requests that are retries of each other would get different keys and both
  // would land.
  //
  // Bounded because the key comes from a header and is stored under a unique
  // index. An unbounded one lets a caller write kilobytes per request into a
  // table nothing prunes.
  const key = request.idempotencyKey?.trim();

  if (!key || key.length > 200) {
    const error = collaborationError('VALIDATION_FAILED', {
      correlationId: request.actor.correlationId,
      technicalMessage: 'an Idempotency-Key header of up to 200 characters is required',
    });
    return { status: error.statusCode, body: toHttpError(error, request.actor.correlationId).body };
  }

  const actor = {
    tenantId: request.actor.tenantId,
    projectId: request.actor.projectId,
    userId: request.actor.userId,
    role: request.actor.role,
    correlationId: request.actor.correlationId,
  };

  if (first === 'declarations') {
    return {
      status: 201,
      body: await deps.commands.declare(actor, request.body as never, key),
    };
  }

  return notFound(request.actor.correlationId);
}

function readContext(request: SystemRequest): SystemReadContext {
  return {
    tenantId: request.actor.tenantId,
    projectId: request.actor.projectId,
    userId: request.actor.userId,
    role: request.actor.role,
    snapshotId: request.query.snapshot || undefined,
    correlationId: request.actor.correlationId,
  };
}

/**
 * The requested neighbourhood depth.
 *
 * Only one and two are accepted. An unparseable or out-of-range depth falls
 * back to one hop rather than being honoured as an unbounded expansion: a
 * mistyped URL should not ask a large repository for its whole graph.
 */
function neighbourDepth(value: string | undefined): number {
  return value === '2' ? 2 : 1;
}

/**
 * The depth a trace may walk.
 *
 * Bounded, and an unparseable value falls back to the default rather than to
 * "no limit": a mistyped URL should not ask a large repository to walk itself.
 */
function traceDepth(value: string | undefined): number | undefined {
  const parsed = Number.parseInt(value ?? '', 10);
  if (!Number.isFinite(parsed)) return undefined;
  return Math.min(8, Math.max(1, parsed));
}

function notFound(correlationId: string): SystemResponse {
  const error = collaborationError('RESOURCE_NOT_FOUND', { correlationId });
  return { status: error.statusCode, body: toHttpError(error, correlationId).body };
}
