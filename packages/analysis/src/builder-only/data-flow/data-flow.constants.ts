/**
 * The named reasons a data flow, or part of one, could not be established, and
 * the bounds that produce some of them.
 *
 * A leaf module on purpose. The expression reader, the statement walker, the
 * store detector and the flow builder all need these codes, and every one of
 * those is also needed by whatever assembles the extraction request — so
 * holding the codes beside the request type would make a cycle out of what is
 * really a shared vocabulary. A vocabulary depends on nothing.
 *
 * Codes rather than sentences, because they are counted in coverage and
 * compared between snapshots. The sentence a builder reads is composed in the
 * interface from the code, so rewording the prose never silently changes what
 * is being counted.
 */
import type { DataFlowLane, DataFlowLayer, DataFlowOperation } from '@procli/contracts';

export const DATA_FLOW_EXTRACTOR_ID = 'builder-only/data-flow';
export const DATA_FLOW_EXTRACTOR_VERSION = '1.0.0';

export const DATA_FLOW_LIMITATIONS = {
  /* what could not be opened */
  ENTRY_FILE_NOT_IN_SNAPSHOT: 'DATA_FLOW_ENTRY_FILE_NOT_IN_SNAPSHOT',
  ENTRY_FILE_DID_NOT_PARSE: 'DATA_FLOW_ENTRY_FILE_DID_NOT_PARSE',
  ENTRY_SYMBOL_NOT_FOUND: 'DATA_FLOW_ENTRY_SYMBOL_NOT_FOUND',
  EXTRACTION_FAILED: 'DATA_FLOW_EXTRACTION_FAILED',
  NOT_EXTRACTED_WITHIN_BUDGET: 'DATA_FLOW_NOT_EXTRACTED_WITHIN_BUDGET',

  /* where the walk stopped */
  CALL_TARGET_NOT_RESOLVED: 'DATA_FLOW_CALL_TARGET_NOT_RESOLVED',
  CALL_TARGET_OUTSIDE_SNAPSHOT: 'DATA_FLOW_CALL_TARGET_OUTSIDE_SNAPSHOT',
  CALL_DEPTH_LIMIT_REACHED: 'DATA_FLOW_CALL_DEPTH_LIMIT_REACHED',
  STEP_LIMIT_REACHED: 'DATA_FLOW_STEP_LIMIT_REACHED',
  RECURSION_STOPPED: 'DATA_FLOW_RECURSION_STOPPED',

  /* where a value's story stopped */
  FIELD_LINEAGE_NOT_ESTABLISHED: 'DATA_FLOW_FIELD_LINEAGE_NOT_ESTABLISHED',
  /**
   * A request shape was recognised from the receiver's name alone.
   *
   * `request.json()` on a route handler's own parameter is the framework's
   * convention and is proven. The same call on a local variable that merely
   * happens to be called `request` is a name match, and the step says so
   * rather than claiming the application reads a request body it does not.
   */
  REQUEST_RECEIVER_NOT_BOUND: 'DATA_FLOW_REQUEST_RECEIVER_MATCHED_BY_NAME',
  OBJECT_LEVEL_FALLBACK: 'DATA_FLOW_FELL_BACK_TO_OBJECT_LEVEL_LINEAGE',
  SPREAD_NOT_RESOLVED: 'DATA_FLOW_SPREAD_PROPERTIES_NOT_RESOLVED',
  AMBIGUOUS_ORIGIN: 'DATA_FLOW_VALUE_HAS_MORE_THAN_ONE_POSSIBLE_ORIGIN',
  DYNAMIC_PROPERTY_KEY: 'DATA_FLOW_DYNAMIC_PROPERTY_KEY_NOT_RESOLVED',
  HELPER_BODY_NOT_ESTABLISHED: 'DATA_FLOW_HELPER_RETURN_SHAPE_NOT_ESTABLISHED',

  /* where a store or a provider stopped */
  DYNAMIC_QUERY_NOT_RESOLVED: 'DATA_FLOW_DYNAMIC_QUERY_NOT_RESOLVED',
  ENTITY_NOT_MATCHED_TO_SUBJECT: 'DATA_FLOW_ENTITY_NOT_MATCHED_TO_CANONICAL_SUBJECT',
  STORE_ARGUMENT_NOT_READ: 'DATA_FLOW_STORE_ARGUMENT_NOT_STATICALLY_READABLE',
  EXTERNAL_TARGET_NOT_LITERAL: 'DATA_FLOW_EXTERNAL_TARGET_NOT_A_LITERAL',
  UNSUPPORTED_ADAPTER: 'DATA_FLOW_ADAPTER_NOT_IN_SUPPORT_MATRIX',

  /* control flow the reader has to know about */
  LOOP_BODY_WALKED_ONCE: 'DATA_FLOW_LOOP_BODY_WALKED_ONCE',
  BRANCH_LIMIT_REACHED: 'DATA_FLOW_BRANCH_LIMIT_REACHED',
  ERROR_HANDLING_NOT_ESTABLISHED: 'DATA_FLOW_ERROR_HANDLING_NOT_ESTABLISHED',
  ASYNC_CONTINUATION_NOT_ESTABLISHED: 'DATA_FLOW_ASYNCHRONOUS_CONTINUATION_NOT_ESTABLISHED',

  /* what a reader is not being shown */
  SOURCE_NOT_SHOWN_TO_THIS_READER: 'DATA_FLOW_SOURCE_NOT_SHOWN_TO_THIS_READER',
  SECRET_VALUE_NEVER_SHOWN: 'DATA_FLOW_CONFIGURATION_VALUE_DESCRIBED_NOT_SHOWN',
} as const;

/**
 * How deep a call chain is followed before the walk stops and says so.
 *
 * Six is the depth at which a page → action → service → repository → adapter
 * chain is fully told. Past that a chain is usually a framework's own
 * plumbing, and following it produces more steps than a reader can hold
 * without adding a fact about their application.
 */
export const MAX_CALL_DEPTH = 6;

/**
 * The most steps one flow may contain.
 *
 * A bound on the answer rather than on the question: a handler with four
 * hundred statements has a real flow, and what a reader needs from it is the
 * shape plus an explicit statement that it was cut, not a silently shortened
 * version of it.
 */
export const MAX_STEPS_PER_FLOW = 240;

/** The most mutually exclusive branches one function contributes. */
export const MAX_BRANCHES_PER_FUNCTION = 16;

/** The most values one flow tracks before it falls back to object level. */
export const MAX_VALUES_PER_FLOW = 600;

/**
 * How long one extraction pass may spend building flows.
 *
 * A time budget rather than a flow count, for the same reason page
 * reconstruction uses one: a count decides in advance that a repository's
 * later-sorting entry points are the ones nobody may ever see, while a clock
 * bounds the thing that actually needs bounding — the scan's wall time.
 */
export const DATA_FLOW_TIME_BUDGET_MS = 120_000;

/** The most excerpts one stored flow carries. */
export const MAX_EXCERPTS_PER_FLOW = 300;

/** Lines of context kept above and below an evidence range in an excerpt. */
export const DATA_FLOW_EXCERPT_CONTEXT_LINES = 4;

/** Default and maximum page sizes for the flow catalogue. */
export const DEFAULT_DATA_FLOW_PAGE_SIZE = 25;
export const MAX_DATA_FLOW_PAGE_SIZE = 100;

/**
 * Which lane each operation is drawn in.
 *
 * Derived from the operation rather than stored beside it, so two views of one
 * step cannot disagree about which side of the network it happens on. A step
 * whose own subject says otherwise — a service call that resolved to a
 * background job — overrides this at the point the step is built; this is the
 * default, not the last word.
 */
export const LANE_BY_OPERATION: Readonly<Record<DataFlowOperation, DataFlowLane>> = {
  USER_INPUT: 'BROWSER_UI',
  ROUTE_PARAMETER: 'NEXT_SERVER',
  SEARCH_PARAMETER: 'NEXT_SERVER',
  REQUEST_BODY: 'NEXT_SERVER',
  REQUEST_HEADER: 'NEXT_SERVER',
  REQUEST_COOKIE: 'NEXT_SERVER',
  CONFIGURATION_INPUT: 'NEXT_SERVER',
  LITERAL_DEFAULT: 'NEXT_SERVER',
  VALIDATION: 'NEXT_SERVER',
  PARSING: 'NEXT_SERVER',
  NORMALIZATION: 'NEXT_SERVER',
  FILTERING: 'NEXT_SERVER',
  MAPPING: 'NEXT_SERVER',
  AGGREGATION: 'NEXT_SERVER',
  CALCULATION: 'NEXT_SERVER',
  FORMATTING: 'NEXT_SERVER',
  OBJECT_CONSTRUCTION: 'NEXT_SERVER',
  OBJECT_MERGE: 'NEXT_SERVER',
  FIELD_RENAME: 'NEXT_SERVER',
  SERIALIZATION: 'NEXT_SERVER',
  DESERIALIZATION: 'NEXT_SERVER',
  FUNCTION_CALL: 'SERVICE_DOMAIN',
  SERVER_ACTION: 'NEXT_SERVER',
  ROUTE_HANDLER: 'NEXT_SERVER',
  SERVICE_CALL: 'SERVICE_DOMAIN',
  INTERNAL_API_CALL: 'NEXT_SERVER',
  EXTERNAL_API_CALL: 'EXTERNAL',
  DATABASE_READ: 'PERSISTENCE',
  DATABASE_CREATE: 'PERSISTENCE',
  DATABASE_UPDATE: 'PERSISTENCE',
  DATABASE_UPSERT: 'PERSISTENCE',
  DATABASE_DELETE: 'PERSISTENCE',
  CACHE_READ: 'PERSISTENCE',
  CACHE_WRITE: 'PERSISTENCE',
  CACHE_DELETE: 'PERSISTENCE',
  QUEUE_PUBLISH: 'ASYNC',
  EVENT_EMIT: 'ASYNC',
  BACKGROUND_PROCESSING: 'ASYNC',
  RETURNED_RESPONSE: 'RETURNED_UI',
  REDIRECT_RESULT: 'RETURNED_UI',
  RENDERED_OUTPUT: 'RETURNED_UI',
  ERROR_OUTPUT: 'RETURNED_UI',
  UNRESOLVED_TRANSFORMATION: 'SERVICE_DOMAIN',
  EXTERNAL_BOUNDARY: 'EXTERNAL',
};

/** Which column each operation is drawn in, left to right. */
export const LAYER_BY_OPERATION: Readonly<Record<DataFlowOperation, DataFlowLayer>> = {
  USER_INPUT: 'INPUT',
  ROUTE_PARAMETER: 'INPUT',
  SEARCH_PARAMETER: 'INPUT',
  REQUEST_BODY: 'INPUT',
  REQUEST_HEADER: 'INPUT',
  REQUEST_COOKIE: 'INPUT',
  CONFIGURATION_INPUT: 'INPUT',
  LITERAL_DEFAULT: 'INPUT',
  VALIDATION: 'VALIDATE',
  PARSING: 'TRANSFORM',
  NORMALIZATION: 'TRANSFORM',
  FILTERING: 'TRANSFORM',
  MAPPING: 'TRANSFORM',
  AGGREGATION: 'TRANSFORM',
  CALCULATION: 'TRANSFORM',
  FORMATTING: 'TRANSFORM',
  OBJECT_CONSTRUCTION: 'TRANSFORM',
  OBJECT_MERGE: 'TRANSFORM',
  FIELD_RENAME: 'TRANSFORM',
  SERIALIZATION: 'TRANSFORM',
  DESERIALIZATION: 'TRANSFORM',
  FUNCTION_CALL: 'SEND',
  SERVER_ACTION: 'SEND',
  ROUTE_HANDLER: 'SEND',
  SERVICE_CALL: 'SEND',
  INTERNAL_API_CALL: 'SEND',
  EXTERNAL_API_CALL: 'STORE',
  DATABASE_READ: 'STORE',
  DATABASE_CREATE: 'STORE',
  DATABASE_UPDATE: 'STORE',
  DATABASE_UPSERT: 'STORE',
  DATABASE_DELETE: 'STORE',
  CACHE_READ: 'STORE',
  CACHE_WRITE: 'STORE',
  CACHE_DELETE: 'STORE',
  QUEUE_PUBLISH: 'STORE',
  EVENT_EMIT: 'STORE',
  BACKGROUND_PROCESSING: 'STORE',
  RETURNED_RESPONSE: 'RETURN',
  REDIRECT_RESULT: 'RETURN',
  RENDERED_OUTPUT: 'DISPLAY',
  ERROR_OUTPUT: 'RETURN',
  UNRESOLVED_TRANSFORMATION: 'TRANSFORM',
  EXTERNAL_BOUNDARY: 'STORE',
};

/** Operations that read from somewhere data is kept. */
export const READ_OPERATIONS: readonly DataFlowOperation[] = ['DATABASE_READ', 'CACHE_READ'];

/** Operations that change something that is kept. */
export const WRITE_OPERATIONS: readonly DataFlowOperation[] = [
  'DATABASE_CREATE',
  'DATABASE_UPDATE',
  'DATABASE_UPSERT',
  'CACHE_WRITE',
];

export const DELETE_OPERATIONS: readonly DataFlowOperation[] = [
  'DATABASE_DELETE',
  'CACHE_DELETE',
];

/** Operations that shape a value without deciding whether to accept it. */
export const TRANSFORM_OPERATIONS: readonly DataFlowOperation[] = [
  'PARSING',
  'NORMALIZATION',
  'FILTERING',
  'MAPPING',
  'AGGREGATION',
  'CALCULATION',
  'FORMATTING',
  'OBJECT_CONSTRUCTION',
  'OBJECT_MERGE',
  'FIELD_RENAME',
  'SERIALIZATION',
  'DESERIALIZATION',
];

/** Operations whose work continues after the request has been answered. */
export const ASYNC_OPERATIONS: readonly DataFlowOperation[] = [
  'QUEUE_PUBLISH',
  'EVENT_EMIT',
  'BACKGROUND_PROCESSING',
];

/** Operations that leave the analysed repository. */
export const EXTERNAL_OPERATIONS: readonly DataFlowOperation[] = [
  'EXTERNAL_API_CALL',
  'EXTERNAL_BOUNDARY',
];

/** Operations that describe something entering the system. */
export const INPUT_OPERATIONS: readonly DataFlowOperation[] = [
  'USER_INPUT',
  'ROUTE_PARAMETER',
  'SEARCH_PARAMETER',
  'REQUEST_BODY',
  'REQUEST_HEADER',
  'REQUEST_COOKIE',
  'CONFIGURATION_INPUT',
  'LITERAL_DEFAULT',
];

/** Operations that describe something the flow produced. */
export const OUTPUT_OPERATIONS: readonly DataFlowOperation[] = [
  'RETURNED_RESPONSE',
  'REDIRECT_RESULT',
  'RENDERED_OUTPUT',
  'ERROR_OUTPUT',
];
