/**
 * The Builder Only router.
 *
 * Reads only, with exactly one exception. Builder Only describes what was
 * built; nothing it serves can change the model, so every method other than
 * GET answers 404 rather than 405. That is deliberate: a 405 advertises that
 * the path exists and takes other verbs somewhere, and there is nothing here
 * for a write to reach.
 *
 * The exception is a note on a finding. It is a write, and it does not touch
 * the model: an annotation is stored beside the analysis, keyed by the
 * finding's fingerprint, and the next run neither overwrites it nor is
 * constrained by it. The read-only rule is about the extracted facts, and a
 * person's judgement about those facts is not one of them.
 *
 * One endpoint, on purpose. Five Builder Only surfaces need the application
 * knowledge graph, and five readers would be five places for the role rules to
 * be applied slightly differently — the one that got it wrong would leak
 * repository paths to a reader not entitled to them. The projection behind
 * this route applies the canonical visibility rules once.
 */
import {
  DATA_FLOW_COMPLETENESS_VALUES,
  GAP_ANNOTATION_STATUSES,
  GAP_CATEGORIES,
  GAP_CLASSIFICATIONS,
  GAP_LIFECYCLE_STATES,
  DATA_FLOW_OPERATIONS,
  DATA_FLOW_START_KINDS,
  DATA_FLOW_TERMINAL_KINDS,
  GRAPH_RESOLUTION_FILTERS,
  GRAPH_TABLE_SORTS,
  KNOWLEDGE_DERIVATION_STATES,
  SYSTEM_SUBJECT_TYPES,
} from '@procli/contracts';
import type {
  ApplicationKnowledgeGraphDto,
  DuplicationResponse,
  GapAnnotationDto,
  GapFindingView,
  GapsCatalogueResponse,
  ReconciliationResponse,
  DataFlowCatalogueResponse,
  DataFlowTraceResponse,
  DataFlowView,
  ExperienceModelDto,
  GraphFilters,
  GraphHierarchyResponse,
  GraphNeighbourhoodResponse,
  GraphTableResponse,
  PageModelView,
  BuilderOnlySnapshotsResponse,
  PageReconstructionResult,
} from '@procli/contracts';
import { DATA_FLOW_SORTS } from '@procli/analysis/builder-only/data-flow';
import type { DataFlowWindowRequest } from '@procli/analysis/builder-only/data-flow';
import { GAP_SORTS } from '@procli/analysis/builder-only/gaps';
import type { GapWindowRequest } from '@procli/analysis/builder-only/gaps';
import type { RoleProjection, SystemReadContext } from '@procli/domain/system-model';

export interface BuilderOnlyActor {
  readonly tenantId: string;
  readonly projectId: string;
  readonly userId: string;
  readonly role: RoleProjection;
  readonly snapshotId?: string;
  readonly correlationId: string;
}

export interface BuilderOnlyRequest {
  readonly method: string;
  /** Segments after `/api/projects/:projectId/builder-only`. */
  readonly segments: readonly string[];
  readonly query: Readonly<Record<string, string>>;
  /**
   * The parsed body, for the one path that takes one.
   *
   * Parsed by the transport rather than here, so the router stays a pure
   * function of its inputs and can be exercised without a server.
   */
  readonly body?: unknown;
  readonly actor: BuilderOnlyActor;
}

export interface BuilderOnlyResponse {
  readonly status: number;
  readonly body: unknown;
}

export interface BuilderOnlyQueries {
  knowledgeGraph(context: SystemReadContext): Promise<ApplicationKnowledgeGraphDto>;
  pageModel(context: SystemReadContext, routeSubjectId: string): Promise<PageModelView | null>;
  pageReconstruction(
    context: SystemReadContext,
    routeSubjectId: string,
  ): Promise<PageReconstructionResult | null>;
  experience(context: SystemReadContext): Promise<ExperienceModelDto>;
  graphHierarchy(
    context: SystemReadContext,
    request: { expandedRowIds?: readonly string[]; limit?: number; offset?: number },
  ): Promise<GraphHierarchyResponse>;
  graphTable(
    context: SystemReadContext,
    request: { filters?: GraphFilters; limit?: number; offset?: number },
  ): Promise<GraphTableResponse>;
  graphNeighbourhood(
    context: SystemReadContext,
    request: { focusSubjectId: string; depth?: number; maxNodes?: number },
  ): Promise<GraphNeighbourhoodResponse | undefined>;
  dataFlowCatalogue(
    context: SystemReadContext,
    request: DataFlowWindowRequest,
  ): Promise<DataFlowCatalogueResponse>;
  dataFlow(context: SystemReadContext, flowId: string): Promise<DataFlowView | null>;
  dataFlowTrace(
    context: SystemReadContext,
    subjectId: string,
    direction: 'UPSTREAM' | 'DOWNSTREAM',
  ): Promise<DataFlowTraceResponse>;
  gapsCatalogue(
    context: SystemReadContext,
    request: GapWindowRequest,
  ): Promise<GapsCatalogueResponse>;
  gapFinding(context: SystemReadContext, fingerprint: string): Promise<GapFindingView | null>;
  reconciliation(
    context: SystemReadContext,
    request: { offset?: number; limit?: number },
  ): Promise<ReconciliationResponse>;
  duplication(
    context: SystemReadContext,
    request: { offset?: number; limit?: number },
  ): Promise<DuplicationResponse>;
  annotateGapFinding(
    context: SystemReadContext,
    input: {
      readonly findingFingerprint: string;
      readonly status: string;
      readonly note?: string;
      readonly reason?: string;
    },
  ): Promise<
    { ok: true; annotation: GapAnnotationDto } | { ok: false; code: string; message: string }
  >;
  snapshots(context: SystemReadContext): Promise<BuilderOnlySnapshotsResponse>;
}

/**
 * A rejected request, with the parameter named.
 *
 * `400` rather than a silently corrected value. A filter the server quietly
 * ignored produces a screen showing more than the reader asked for, with the
 * filter chip still lit — and they will read the extra rows as matches.
 */
function badRequest(correlationId: string, message: string): BuilderOnlyResponse {
  return {
    status: 400,
    body: {
      error: {
        code: 'INVALID_REQUEST',
        message,
        correlationId,
        retryable: false,
      },
    },
  };
}

/** A positive integer from a query string, or a reason it is not one. */
function parseCount(
  raw: string | undefined,
  name: string,
): { value?: number; error?: string } {
  if (raw === undefined || raw === '') return {};

  // Deliberately strict. `Number('12abc')` is `NaN` but `parseInt('12abc')` is
  // 12, and a caller who sent `12abc` does not know what they asked for.
  if (!/^\d+$/.test(raw)) return { error: `${name} must be a whole number.` };

  const value = Number(raw);
  if (!Number.isSafeInteger(value)) return { error: `${name} is out of range.` };

  return { value };
}

/**
 * A comma-separated list, checked against what the contract allows.
 *
 * An unrecognised value is rejected rather than dropped. Dropping it silently
 * widens the result set while the interface still shows the filter as applied,
 * which is the worst of the three possible behaviours.
 */
function parseEnumList<T extends string>(
  raw: string | undefined,
  allowed: readonly T[],
  name: string,
): { value?: readonly T[]; error?: string } {
  if (raw === undefined || raw === '') return {};

  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  const unknown = parts.filter((part) => !(allowed as readonly string[]).includes(part));

  if (unknown.length > 0) {
    return { error: `${name} does not accept ${unknown.sort().join(', ')}.` };
  }

  return { value: parts as T[] };
}

export interface BuilderOnlyRouterDeps {
  readonly queries: BuilderOnlyQueries;
}

function notFound(correlationId: string): BuilderOnlyResponse {
  return {
    status: 404,
    body: {
      error: {
        code: 'RESOURCE_NOT_FOUND',
        message: 'The requested item does not exist or is not available to you.',
        correlationId,
        retryable: false,
      },
    },
  };
}

export async function routeBuilderOnly(
  request: BuilderOnlyRequest,
  deps: BuilderOnlyRouterDeps,
): Promise<BuilderOnlyResponse> {
  const { correlationId } = request.actor;

  const [first, second, ...rest] = request.segments;

  // Two segments everywhere except under `graph`, where a focused
  // neighbourhood is addressed by the subject it focuses on, and under `gaps`,
  // where a finding's note hangs off the finding.
  const deepAllowed = first === 'graph' || first === 'gaps';
  if (rest.length > 0 && !deepAllowed) return notFound(correlationId);
  if (rest.length > 1) return notFound(correlationId);

  // A note on a finding is the one write on this surface. Everything else
  // answers 404 to a non-GET rather than 405, because a 405 advertises that
  // the path takes other verbs somewhere.
  const isAnnotation =
    request.method === 'POST' && first === 'gaps' && second !== undefined && rest[0] === 'annotation';

  if (request.method !== 'GET' && !isAnnotation) return notFound(correlationId);

  // The selected snapshot travels on every read. A page that dropped it would
  // answer from the latest analysis while its own context bar named another
  // commit, which is the exact confusion this product exists to remove.
  const context: SystemReadContext = {
    tenantId: request.actor.tenantId,
    projectId: request.actor.projectId,
    userId: request.actor.userId,
    role: request.actor.role,
    snapshotId: request.query.snapshot ?? request.actor.snapshotId,
    correlationId,
  };

  if (first === 'snapshots') {
    if (second !== undefined) return notFound(correlationId);
    return { status: 200, body: await deps.queries.snapshots(context) };
  }

  if (first === 'knowledge-graph') {
    if (second !== undefined) return notFound(correlationId);
    return { status: 200, body: await deps.queries.knowledgeGraph(context) };
  }

  if (first === 'experience') {
    if (second !== undefined) return notFound(correlationId);
    // Always a model, never a 404. An application whose experience could not
    // be built has screens with no interactions and limitation codes saying
    // so; answering "not found" would make an unanalysed application
    // indistinguishable from a project that does not exist.
    return { status: 200, body: await deps.queries.experience(context) };
  }

  if (first === 'graph') {
    return routeGraph({ request, deps, context, view: second, rest });
  }

  if (first === 'data-flow') {
    if (second === undefined) {
      return routeDataFlowCatalogue({ request, deps, context });
    }

    const flow = await deps.queries.dataFlow(context, decodeURIComponent(second));
    // Absent is 404, never an empty flow. An empty flow renders as an input
    // that goes nowhere, which is a claim about the application rather than an
    // admission that Procli has no trace for it.
    if (!flow) return notFound(correlationId);

    return { status: 200, body: flow };
  }

  if (first === 'data-flow-trace') {
    // A subject id is required rather than defaulted. There is no "the trace"
    // for a project, and answering with some arbitrary subject's would be
    // worse than answering with nothing.
    if (!second) return notFound(correlationId);

    const raw = request.query.direction;
    if (raw !== undefined && raw !== 'UPSTREAM' && raw !== 'DOWNSTREAM') {
      return badRequest(correlationId, 'direction accepts UPSTREAM or DOWNSTREAM.');
    }

    return {
      status: 200,
      // Always a response, never a 404. A subject nothing traces is a real
      // answer with a limitation code; answering "not found" would make it
      // indistinguishable from a subject that does not exist.
      body: await deps.queries.dataFlowTrace(
        context,
        decodeURIComponent(second),
        raw ?? 'DOWNSTREAM',
      ),
    };
  }

  if (first === 'gaps') {
    return routeGaps({ request, deps, context, second, rest });
  }

  if (first === 'reconciliation' || first === 'duplication') {
    if (second !== undefined) return notFound(correlationId);

    const limit = parseCount(request.query.limit, 'limit');
    if (limit.error) return badRequest(correlationId, limit.error);

    const offset = parseCount(request.query.offset, 'offset');
    if (offset.error) return badRequest(correlationId, offset.error);

    const bounded = { limit: limit.value, offset: offset.value };

    return {
      status: 200,
      body:
        first === 'reconciliation'
          ? await deps.queries.reconciliation(context, bounded)
          : await deps.queries.duplication(context, bounded),
    };
  }

  if (first === 'page-model') {
    // A route id is required rather than defaulted. There is no "the page" for
    // a project, and answering with some arbitrary one would be worse than
    // answering with nothing.
    if (!second) return notFound(correlationId);

    const page = await deps.queries.pageModel(context, decodeURIComponent(second));
    // Absent is 404, never an empty model. An empty page renders as a route
    // that draws nothing, which is a claim about the application rather than
    // an admission that Procli did not reconstruct it.
    if (!page) return notFound(correlationId);

    return { status: 200, body: page };
  }

  if (first === 'page-reconstruction') {
    if (!second) return notFound(correlationId);

    // 200 for every route that exists, with the page or the stored reason
    // there is none. 404 is kept for a route the analysed model does not
    // contain, so the interface never reads a status code as a reason.
    const result = await deps.queries.pageReconstruction(context, decodeURIComponent(second));
    if (!result) return notFound(correlationId);

    return { status: 200, body: result };
  }

  return notFound(correlationId);
}

/**
 * The flow catalogue, with every filter checked against the contract.
 *
 * Rejected rather than corrected, for the same reason the graph table rejects:
 * a filter the server quietly ignored produces a screen showing more than the
 * reader asked for with the chip still lit, and they will read the extra rows
 * as matches. The limit is the one exception — clamped rather than rejected,
 * because a caller asking for too much should get a lot rather than nothing,
 * and the response states the bound it applied.
 */
async function routeDataFlowCatalogue(input: {
  request: BuilderOnlyRequest;
  deps: BuilderOnlyRouterDeps;
  context: SystemReadContext;
}): Promise<BuilderOnlyResponse> {
  const { request, deps, context } = input;
  const { correlationId } = request.actor;
  const query = request.query;

  const limit = parseCount(query.limit, 'limit');
  if (limit.error) return badRequest(correlationId, limit.error);

  const offset = parseCount(query.offset, 'offset');
  if (offset.error) return badRequest(correlationId, offset.error);

  const startKinds = parseEnumList(query.start, DATA_FLOW_START_KINDS, 'start');
  if (startKinds.error) return badRequest(correlationId, startKinds.error);

  const terminalKinds = parseEnumList(query.terminal, DATA_FLOW_TERMINAL_KINDS, 'terminal');
  if (terminalKinds.error) return badRequest(correlationId, terminalKinds.error);

  const operations = parseEnumList(query.operation, DATA_FLOW_OPERATIONS, 'operation');
  if (operations.error) return badRequest(correlationId, operations.error);

  const completeness = parseEnumList(query.state, DATA_FLOW_COMPLETENESS_VALUES, 'state');
  if (completeness.error) return badRequest(correlationId, completeness.error);

  const sort = parseEnumList(query.sort, DATA_FLOW_SORTS, 'sort');
  if (sort.error) return badRequest(correlationId, sort.error);
  if (sort.value && sort.value.length > 1) {
    return badRequest(correlationId, 'sort accepts one value.');
  }

  const list = (raw: string | undefined): string[] =>
    (raw ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);

  return {
    status: 200,
    body: await deps.queries.dataFlowCatalogue(context, {
      filters: {
        query: query.q === '' ? undefined : query.q,
        applicationSubjectIds: list(query.app),
        routeText: query.route?.trim() || undefined,
        startKinds: startKinds.value,
        terminalKinds: terminalKinds.value,
        operations: operations.value,
        stores: list(query.store),
        completeness: completeness.value,
        onlyExternal: query.external === '1',
        onlyAsynchronous: query.async === '1',
        onlyUnresolved: query.unresolved === '1',
      },
      sort: sort.value?.[0],
      limit: limit.value,
      offset: offset.value,
    }),
  };
}

/**
 * The three bounded graph views.
 *
 * Split out because validation is most of the work, and because every one of
 * these has to reject a malformed parameter rather than correct it. A filter the
 * server quietly ignored produces a screen showing more than the reader asked
 * for, with the filter still shown as applied — and they will read the extra rows
 * as matches. A limit is the exception: it is clamped rather than rejected,
 * because a caller asking for too much should get a lot rather than nothing, and
 * the response states the bound it applied.
 */
async function routeGraph(input: {
  request: BuilderOnlyRequest;
  deps: BuilderOnlyRouterDeps;
  context: SystemReadContext;
  view: string | undefined;
  rest: readonly string[];
}): Promise<BuilderOnlyResponse> {
  const { request, deps, context, view, rest } = input;
  const { correlationId } = request.actor;
  const query = request.query;

  const limit = parseCount(query.limit, 'limit');
  if (limit.error) return badRequest(correlationId, limit.error);

  const offset = parseCount(query.offset, 'offset');
  if (offset.error) return badRequest(correlationId, offset.error);

  if (view === 'hierarchy') {
    if (rest.length > 0) return notFound(correlationId);

    return {
      status: 200,
      body: await deps.queries.graphHierarchy(context, {
        // Empty rather than absent when the parameter is missing: nothing is open
        // by default, because a tree that expanded everything would build ten
        // thousand rows to show forty.
        expandedRowIds: (query.expanded ?? '')
          .split(',')
          .map((value) => value.trim())
          .filter(Boolean),
        limit: limit.value,
        offset: offset.value,
      }),
    };
  }

  if (view === 'table') {
    if (rest.length > 0) return notFound(correlationId);

    const subjectTypes = parseEnumList(query.types, SYSTEM_SUBJECT_TYPES, 'types');
    if (subjectTypes.error) return badRequest(correlationId, subjectTypes.error);

    const derivations = parseEnumList(
      query.derivation,
      KNOWLEDGE_DERIVATION_STATES,
      'derivation',
    );
    if (derivations.error) return badRequest(correlationId, derivations.error);

    const resolution = parseEnumList(query.resolution, GRAPH_RESOLUTION_FILTERS, 'resolution');
    if (resolution.error) return badRequest(correlationId, resolution.error);

    const sort = parseEnumList(query.sort, GRAPH_TABLE_SORTS, 'sort');
    if (sort.error) return badRequest(correlationId, sort.error);
    if (sort.value && sort.value.length > 1) {
      return badRequest(correlationId, 'sort accepts one value.');
    }

    return {
      status: 200,
      body: await deps.queries.graphTable(context, {
        filters: {
          query: query.q === '' ? undefined : query.q,
          subjectTypes: subjectTypes.value,
          derivations: derivations.value,
          ownerIds: (query.owner ?? '')
            .split(',')
            .map((value) => value.trim())
            .filter(Boolean),
          resolution: resolution.value,
          sort: sort.value?.[0],
        },
        limit: limit.value,
        offset: offset.value,
      }),
    };
  }

  if (view === 'neighbourhood') {
    const [focus] = rest;
    // Required rather than defaulted. There is no "the neighbourhood" of a
    // project, and answering with some arbitrary subject's would be worse than
    // answering with nothing.
    if (!focus) return notFound(correlationId);

    const depth = parseCount(query.depth, 'depth');
    if (depth.error) return badRequest(correlationId, depth.error);

    const maxNodes = parseCount(query.nodes, 'nodes');
    if (maxNodes.error) return badRequest(correlationId, maxNodes.error);

    const neighbourhood = await deps.queries.graphNeighbourhood(context, {
      focusSubjectId: decodeURIComponent(focus),
      depth: depth.value,
      maxNodes: maxNodes.value,
    });

    // Absent is 404, never an empty neighbourhood. An empty one renders as a
    // subject nothing connects to, which is a claim about the application rather
    // than an admission that there is no such subject.
    if (!neighbourhood) return notFound(correlationId);

    return { status: 200, body: neighbourhood };
  }

  return notFound(correlationId);
}

/**
 * The Gaps surface: the catalogue, one finding, and a note on one finding.
 *
 * Every filter is checked against the contract and rejected rather than
 * corrected, for the reason the graph table rejects: a filter the server
 * quietly ignored produces a screen showing more than the reader asked for
 * with the chip still lit, and they will read the extra rows as matches.
 *
 * The note is the one write. It is checked here for shape and in the domain
 * for authority — the role check lives beside the finding rules rather than in
 * the transport, so a second transport cannot forget it.
 */
async function routeGaps(input: {
  request: BuilderOnlyRequest;
  deps: BuilderOnlyRouterDeps;
  context: SystemReadContext;
  second: string | undefined;
  rest: readonly string[];
}): Promise<BuilderOnlyResponse> {
  const { request, deps, context, second, rest } = input;
  const { correlationId } = request.actor;
  const query = request.query;

  if (second !== undefined && rest[0] === 'annotation') {
    // Only POST reaches the note. A GET here answered 400 with a message about
    // a missing body, which advertises that the path exists and takes another
    // verb — the exact thing the 404-not-405 rule above exists to prevent.
    if (request.method !== 'POST') return notFound(correlationId);

    return routeAnnotation({ request, deps, context, fingerprint: decodeURIComponent(second) });
  }

  if (rest.length > 0) return notFound(correlationId);

  if (second !== undefined) {
    const finding = await deps.queries.gapFinding(context, decodeURIComponent(second));
    // Absent is 404, never an empty finding. An empty one renders as a problem
    // that affects nothing, which is a claim about the application rather than
    // an admission that this snapshot does not hold it.
    if (!finding) return notFound(correlationId);
    return { status: 200, body: finding };
  }

  const limit = parseCount(query.limit, 'limit');
  if (limit.error) return badRequest(correlationId, limit.error);

  const offset = parseCount(query.offset, 'offset');
  if (offset.error) return badRequest(correlationId, offset.error);

  const categories = parseEnumList(query.category, GAP_CATEGORIES, 'category');
  if (categories.error) return badRequest(correlationId, categories.error);

  const classifications = parseEnumList(
    query.classification,
    GAP_CLASSIFICATIONS,
    'classification',
  );
  if (classifications.error) return badRequest(correlationId, classifications.error);

  const lifecycles = parseEnumList(query.lifecycle, GAP_LIFECYCLE_STATES, 'lifecycle');
  if (lifecycles.error) return badRequest(correlationId, lifecycles.error);

  const derivations = parseEnumList(query.derivation, KNOWLEDGE_DERIVATION_STATES, 'derivation');
  if (derivations.error) return badRequest(correlationId, derivations.error);

  const annotationStatuses = parseEnumList(query.note, GAP_ANNOTATION_STATUSES, 'note');
  if (annotationStatuses.error) return badRequest(correlationId, annotationStatuses.error);

  const sort = parseEnumList(query.sort, GAP_SORTS, 'sort');
  if (sort.error) return badRequest(correlationId, sort.error);
  if (sort.value && sort.value.length > 1) {
    return badRequest(correlationId, 'sort accepts one value.');
  }

  const list = (raw: string | undefined): string[] =>
    (raw ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);

  return {
    status: 200,
    body: await deps.queries.gapsCatalogue(context, {
      filters: {
        query: query.q === '' ? undefined : query.q,
        applicationSubjectIds: list(query.app),
        categories: categories.value,
        classifications: classifications.value,
        lifecycles: lifecycles.value,
        derivations: derivations.value,
        routeText: query.route?.trim() || undefined,
        journeyIds: list(query.journey),
        // Three states, not two. Absent means "do not filter"; `1` and `0` are
        // the two halves of a real question, and collapsing the first into the
        // second would make "show me everything" and "show me what nobody has
        // looked at" the same request.
        annotated: query.annotated === '1' ? true : query.annotated === '0' ? false : undefined,
        annotationStatuses: annotationStatuses.value,
      },
      sort: sort.value?.[0],
      limit: limit.value,
      offset: offset.value,
    }),
  };
}

/**
 * A note on one finding.
 *
 * The body is validated for shape here and for authority in the domain. A
 * status this contract does not define is rejected rather than stored, because
 * a stored status nothing renders is a decision the reader made and will never
 * see again.
 */
async function routeAnnotation(input: {
  request: BuilderOnlyRequest;
  deps: BuilderOnlyRouterDeps;
  context: SystemReadContext;
  fingerprint: string;
}): Promise<BuilderOnlyResponse> {
  const { request, deps, context, fingerprint } = input;
  const { correlationId } = request.actor;

  const body = request.body;
  if (typeof body !== 'object' || body === null) {
    return badRequest(correlationId, 'A note requires a JSON body.');
  }

  const fields = body as Record<string, unknown>;
  const status = fields.status;
  const note = fields.note;
  const reason = fields.reason;

  if (typeof status !== 'string') {
    return badRequest(correlationId, 'status is required.');
  }
  if (note !== undefined && typeof note !== 'string') {
    return badRequest(correlationId, 'note must be text.');
  }
  if (reason !== undefined && typeof reason !== 'string') {
    return badRequest(correlationId, 'reason must be text.');
  }

  const result = await deps.queries.annotateGapFinding(context, {
    findingFingerprint: fingerprint,
    status,
    note,
    reason,
  });

  if (result.ok) return { status: 200, body: result.annotation };

  // A reader who may not annotate is told the path does not exist rather than
  // that they are not allowed to use it. The second answer confirms that
  // somebody else's project has findings worth annotating.
  if (result.code === 'NOT_AUTHORIZED' || result.code === 'UNKNOWN_FINDING') {
    return notFound(correlationId);
  }

  return badRequest(correlationId, result.message);
}
