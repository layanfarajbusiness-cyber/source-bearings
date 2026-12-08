/**
 * The Data Flow contract, version 1.0.0.
 *
 * Where a value begins, what happens to it, and where it ends up. Like the
 * Application Knowledge Graph and the Experience Model beside it, this is a
 * projection of the canonical System Model rather than a second model: every
 * step that corresponds to something the graph already knows about carries
 * that subject's canonical id, every claim carries the evidence that proves
 * it, and nothing here mints a second identity for a route, an action, a
 * service, a handler or a data store.
 *
 * Four rules run through every type in this file. Each is written because its
 * opposite reads as a fact about the application rather than about the
 * analysis.
 *
 * - **An import is not a call, and a call is not a field transfer.** A step
 *   exists because the source calls something; a *field mapping* exists
 *   because the source passes a value into it. The two are separate shapes so
 *   that a call whose arguments could not be read produces a step with no
 *   mappings rather than a mapping nobody can support.
 * - **An unknown transformation is not the identity function.** Where a helper
 *   could not be opened, the step is `UNRESOLVED_TRANSFORMATION`, its outputs
 *   are `UNKNOWN`, and the mapping says so. Passing the input through
 *   unchanged would be a claim that the helper does nothing.
 * - **A candidate set is not a resolution.** Where a value could have come
 *   from more than one place, every candidate is kept. Picking one would be a
 *   guess presented as lineage.
 * - **A side effect and a screen are different outputs.** A database write and
 *   the confirmation a person reads are two terminals, never one, because a
 *   reader asking "did it save?" and a reader asking "what did they see?" are
 *   asking different questions.
 */
import type { EvidenceRef } from '../system';
import type { KnowledgeDerivationState, KnowledgeDomainCoverage } from './knowledge.types';
import type { PageSourceExcerpt } from './page.types';

export const DATA_FLOW_MODEL_VERSION = '1.0.0';

/* -------------------------------------------------------------- vocabulary */

/**
 * What one step does, normalized.
 *
 * Deliberately long. A single `TRANSFORMS` label would be easy to produce and
 * would tell a reader nothing: "the source transforms the email" and "the
 * source lowercases the email" are the same sentence only to whoever wrote the
 * extractor. Where a more specific supported operation is established, it is
 * the one that gets recorded; `UNRESOLVED_TRANSFORMATION` is reserved for the
 * case where nothing more specific could be read.
 */
export type DataFlowOperation =
  /* inputs */
  | 'USER_INPUT'
  | 'ROUTE_PARAMETER'
  | 'SEARCH_PARAMETER'
  | 'REQUEST_BODY'
  | 'REQUEST_HEADER'
  | 'REQUEST_COOKIE'
  | 'CONFIGURATION_INPUT'
  | 'LITERAL_DEFAULT'
  /* checking and shaping */
  | 'VALIDATION'
  | 'PARSING'
  | 'NORMALIZATION'
  | 'FILTERING'
  | 'MAPPING'
  | 'AGGREGATION'
  | 'CALCULATION'
  | 'FORMATTING'
  | 'OBJECT_CONSTRUCTION'
  | 'OBJECT_MERGE'
  | 'FIELD_RENAME'
  | 'SERIALIZATION'
  | 'DESERIALIZATION'
  /* moving */
  | 'FUNCTION_CALL'
  | 'SERVER_ACTION'
  | 'ROUTE_HANDLER'
  | 'SERVICE_CALL'
  | 'INTERNAL_API_CALL'
  | 'EXTERNAL_API_CALL'
  /* storing */
  | 'DATABASE_READ'
  | 'DATABASE_CREATE'
  | 'DATABASE_UPDATE'
  | 'DATABASE_UPSERT'
  | 'DATABASE_DELETE'
  | 'CACHE_READ'
  | 'CACHE_WRITE'
  | 'CACHE_DELETE'
  /* continuing elsewhere */
  | 'QUEUE_PUBLISH'
  | 'EVENT_EMIT'
  | 'BACKGROUND_PROCESSING'
  /* coming back */
  | 'RETURNED_RESPONSE'
  | 'REDIRECT_RESULT'
  | 'RENDERED_OUTPUT'
  | 'ERROR_OUTPUT'
  /* the honest ends */
  | 'UNRESOLVED_TRANSFORMATION'
  | 'EXTERNAL_BOUNDARY';

export const DATA_FLOW_OPERATIONS = [
  'USER_INPUT',
  'ROUTE_PARAMETER',
  'SEARCH_PARAMETER',
  'REQUEST_BODY',
  'REQUEST_HEADER',
  'REQUEST_COOKIE',
  'CONFIGURATION_INPUT',
  'LITERAL_DEFAULT',
  'VALIDATION',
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
  'FUNCTION_CALL',
  'SERVER_ACTION',
  'ROUTE_HANDLER',
  'SERVICE_CALL',
  'INTERNAL_API_CALL',
  'EXTERNAL_API_CALL',
  'DATABASE_READ',
  'DATABASE_CREATE',
  'DATABASE_UPDATE',
  'DATABASE_UPSERT',
  'DATABASE_DELETE',
  'CACHE_READ',
  'CACHE_WRITE',
  'CACHE_DELETE',
  'QUEUE_PUBLISH',
  'EVENT_EMIT',
  'BACKGROUND_PROCESSING',
  'RETURNED_RESPONSE',
  'REDIRECT_RESULT',
  'RENDERED_OUTPUT',
  'ERROR_OUTPUT',
  'UNRESOLVED_TRANSFORMATION',
  'EXTERNAL_BOUNDARY',
] as const satisfies readonly DataFlowOperation[];

/**
 * Where a step happens, in the reader's terms.
 *
 * Lanes are a presentation of where code runs, not a new fact about it: the
 * lane is derived from the operation and the subject, so two views of the same
 * step cannot disagree about which side of the network it is on.
 */
export type DataFlowLane =
  | 'BROWSER_UI'
  | 'NEXT_SERVER'
  | 'SERVICE_DOMAIN'
  | 'PERSISTENCE'
  | 'EXTERNAL'
  | 'ASYNC'
  | 'RETURNED_UI';

export const DATA_FLOW_LANES = [
  'BROWSER_UI',
  'NEXT_SERVER',
  'SERVICE_DOMAIN',
  'PERSISTENCE',
  'EXTERNAL',
  'ASYNC',
  'RETURNED_UI',
] as const satisfies readonly DataFlowLane[];

/**
 * The column a step is drawn in, left to right.
 *
 * Input → Validate → Transform → Send → Store → Return → Display. Assigned by
 * the analysis rather than computed in the browser, so the same flow draws the
 * same way on every render and in every client — a force-directed layout would
 * take the one property a reader came for.
 */
export type DataFlowLayer =
  | 'INPUT'
  | 'VALIDATE'
  | 'TRANSFORM'
  | 'SEND'
  | 'STORE'
  | 'RETURN'
  | 'DISPLAY';

export const DATA_FLOW_LAYERS = [
  'INPUT',
  'VALIDATE',
  'TRANSFORM',
  'SEND',
  'STORE',
  'RETURN',
  'DISPLAY',
] as const satisfies readonly DataFlowLayer[];

/* ------------------------------------------------------------------ values */

/** What sort of thing a tracked value is. */
export type DataFlowValueKind = 'FIELD' | 'OBJECT' | 'COLLECTION' | 'SCALAR' | 'UNKNOWN';

/**
 * One value being followed.
 *
 * `name` is the identifier or property path as the source writes it; `label`
 * is what a non-coder reads. Both are kept: the label is what makes the flow
 * legible, and the name is what stops the label being trusted further than it
 * should be.
 *
 * `sensitive` marks a value the model may describe but never quote — an
 * environment value, a token, a connection string. The flow says that a
 * configuration value is used; it never says which one or what it contains.
 */
export interface DataFlowValueDto {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly kind: DataFlowValueKind;
  /** The type as the source states it. Never inferred from the name. */
  readonly typeName?: string;
  /** True only where the source proves optionality. Absent means not established. */
  readonly optional?: boolean;
  /**
   * Where this value could have come from, when more than one origin fits.
   *
   * Kept rather than resolved. Choosing one candidate would turn an ambiguity
   * into a lineage claim nothing supports.
   */
  readonly candidateOriginValueIds?: readonly string[];
  /**
   * The rules the source states about this value, where it states any.
   *
   * Carried on the value rather than only on the step that checked it, because
   * a rule is a fact about one field and a step checks many. Reconciliation
   * needs it field by field: a form that accepts twenty characters against a
   * schema that accepts ten is a disagreement nobody can see from a step-level
   * list of every rule the schema states.
   *
   * Absent means the source states none *here*, never that none exist.
   */
  readonly constraints?: readonly DataFlowConstraintDto[];
  readonly sensitive?: boolean;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------------------------ inputs */

export type DataFlowInputSource =
  | 'FORM_FIELD'
  | 'FORM_DATA_KEY'
  | 'COMPONENT_VALUE'
  | 'CALLBACK_PARAMETER'
  | 'ROUTE_PARAMETER'
  | 'SEARCH_PARAMETER'
  | 'JSON_BODY'
  | 'FORM_ENCODED_BODY'
  | 'HEADER'
  | 'COOKIE'
  | 'SERVER_ACTION_ARGUMENT'
  | 'HANDLER_ARGUMENT'
  | 'CONFIGURATION';

export const DATA_FLOW_INPUT_SOURCES = [
  'FORM_FIELD',
  'FORM_DATA_KEY',
  'COMPONENT_VALUE',
  'CALLBACK_PARAMETER',
  'ROUTE_PARAMETER',
  'SEARCH_PARAMETER',
  'JSON_BODY',
  'FORM_ENCODED_BODY',
  'HEADER',
  'COOKIE',
  'SERVER_ACTION_ARGUMENT',
  'HANDLER_ARGUMENT',
  'CONFIGURATION',
] as const satisfies readonly DataFlowInputSource[];

/** The control a person types into, where the source names one. */
export type DataFlowControlKind =
  | 'TEXT'
  | 'TEXTAREA'
  | 'SELECT'
  | 'CHECKBOX'
  | 'RADIO'
  | 'HIDDEN'
  | 'FILE'
  | 'UNKNOWN';

/** One rule the source states about a value. */
export interface DataFlowConstraintDto {
  readonly id: string;
  /** `required`, `minLength`, `email`, `min`, `pattern`… as the source names it. */
  readonly rule: string;
  /** The bound, where the source states a literal one. */
  readonly value?: string;
  /** The message the source defines. Never invented. */
  readonly message?: string;
  /** Which mechanism states it: an HTML attribute, a schema, a guard clause. */
  readonly mechanism:
    | 'HTML_ATTRIBUTE'
    | 'SCHEMA'
    | 'GUARD_CLAUSE'
    | 'TYPE_ANNOTATION'
    | 'DATABASE_CONSTRAINT';
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/**
 * Something that enters the system.
 *
 * `required` is three-valued on purpose: `true`, `false`, and absent for "the
 * source does not say". A field with no `required` attribute and no schema
 * entry is not an optional field; it is a field whose optionality nothing
 * established, and rendering that as "optional" is a claim about the
 * application.
 */
export interface DataFlowInputDto {
  readonly id: string;
  readonly valueId: string;
  readonly source: DataFlowInputSource;
  /** The label a person reads on screen, where the page reconstruction found one. */
  readonly visibleLabel?: string;
  readonly technicalName: string;
  readonly expectedType?: string;
  readonly required?: boolean;
  readonly controlKind?: DataFlowControlKind;
  /** Only where the source writes a literal. Never a plausible example. */
  readonly defaultValue?: string;
  readonly constraints: readonly DataFlowConstraintDto[];
  /** The reconstructed page node this control was read from. */
  readonly pageNodeId?: string;
  readonly routeSubjectId?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* ---------------------------------------------------------- field mappings */

/**
 * How one step's inputs became its outputs.
 *
 * `OBJECT_LEVEL` is the honest fallback where field-level tracking became
 * ambiguous: the whole object moved, and the model says that instead of
 * inventing a per-field story. `UNKNOWN` is weaker still — something happened
 * and nothing established what.
 */
export type DataFlowMappingKind =
  | 'ONE_TO_ONE'
  | 'ONE_TO_MANY'
  | 'MANY_TO_ONE'
  | 'RENAME'
  | 'DERIVED'
  | 'REMOVED'
  | 'DEFAULTED'
  | 'OBJECT_LEVEL'
  | 'UNKNOWN';

export interface DataFlowFieldMappingDto {
  readonly id: string;
  readonly inputValueIds: readonly string[];
  readonly outputValueIds: readonly string[];
  readonly operation: DataFlowOperation;
  readonly kind: DataFlowMappingKind;
  /** What happened, in words: "trim, then lowercase". Composed, never free text. */
  readonly summary: string;
  /**
   * The same mapping said without naming a field.
   *
   * The summary names identifiers — "renamed from `email` to `customerEmail`"
   * — which is the whole point of a mapping table and is also source. This is
   * what a reader without that entitlement sees instead.
   */
  readonly plainSummary: string;
  /** Why field-level tracking stopped, where it did. */
  readonly fallbackReason?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------------------------- steps */

/** A read, write or delete against something that stores data. */
export interface DataFlowStoreOperationDto {
  /** The canonical data store or entity subject. Never a second identity. */
  readonly subjectId?: string;
  /** The entity or table as the source names it, when no subject resolved. */
  readonly entityName?: string;
  readonly adapter: string;
  readonly operation: Extract<
    DataFlowOperation,
    | 'DATABASE_READ'
    | 'DATABASE_CREATE'
    | 'DATABASE_UPDATE'
    | 'DATABASE_UPSERT'
    | 'DATABASE_DELETE'
    | 'CACHE_READ'
    | 'CACHE_WRITE'
    | 'CACHE_DELETE'
  >;
  /** Fields the source writes, where the argument could be read. */
  readonly writtenFields: readonly string[];
  /** Fields the source selects, where the argument could be read. */
  readonly readFields: readonly string[];
  /** Keys the query filters on, where they could be read. */
  readonly filterKeys: readonly string[];
  /** True where the call sits inside an evidenced transaction boundary. */
  readonly inTransaction?: boolean;
  readonly limitationCodes: readonly string[];
}

/**
 * The seven questions the Step Inspector answers, composed by the analysis.
 *
 * Composed from evidence rather than written free-hand, so the sentence a
 * reader sees can never say more than the model established. Every field is a
 * complete sentence: a blank one would read as "nothing to say" when what is
 * meant is "nothing was established".
 */
export interface DataFlowStepExplanationDto {
  readonly entering: string;
  readonly action: string;
  readonly leaving: string;
  readonly belief: string;
  readonly conditions: string;
  readonly failures: string;
  readonly unresolved: string;
}

export interface DataFlowStepDto {
  readonly id: string;
  /** The canonical subject this step is, where it is one. */
  readonly subjectId?: string;
  readonly operation: DataFlowOperation;
  readonly lane: DataFlowLane;
  readonly layer: DataFlowLayer;
  /**
   * What this step does, in the product's words.
   *
   * Names the thing the source names — the field, the entity, the function —
   * because that is what makes a diagram worth reading to somebody debugging
   * their own application.
   */
  readonly label: string;
  /**
   * The same step said without naming anything from the source.
   *
   * Carried beside `label` for the same reason `conditionSummary` is carried
   * beside `condition`: a reader with no entitlement to see source still needs
   * to know what happened here, and blanking the label would leave them a
   * diagram of unlabelled boxes. The projection swaps one for the other; it
   * never edits the technical one, because editing prose to remove identifiers
   * is a rule nobody can verify.
   */
  readonly plainLabel: string;
  /** The symbol as the source writes it. Withheld from a reader without source. */
  readonly technicalSymbol?: string;
  readonly inputValueIds: readonly string[];
  readonly outputValueIds: readonly string[];
  readonly mappings: readonly DataFlowFieldMappingDto[];
  /** The expression this step is guarded by, as written. */
  readonly condition?: string;
  /** That expression in words. Source-free by construction. */
  readonly conditionSummary?: string;
  /**
   * True where the evidenced work continues after the request returns.
   *
   * A queue publish is synchronous; what the worker then does is not. Marking
   * the boundary is what stops a background job being drawn as part of the
   * request that scheduled it.
   */
  readonly asynchronous: boolean;
  readonly store?: DataFlowStoreOperationDto;
  /** The provider or host, where the call leaves the repository. */
  readonly externalTarget?: string;
  /** What the resolver was reaching for and could not follow. */
  readonly unresolvedTarget?: string;
  /** The route this step renders or answers, for navigation back to the page. */
  readonly routeSubjectId?: string;
  /** The collapsed function or service group this step belongs to. */
  readonly groupId?: string;
  readonly explanation: DataFlowStepExplanationDto;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/** A collapsible group of steps: one function body, one service. */
export interface DataFlowGroupDto {
  readonly id: string;
  readonly label: string;
  /**
   * The same section named without its symbol.
   *
   * A group's label is the function or route it was opened for, which is
   * source. This is what a reader without source access is shown instead —
   * composed here, from the lane and the section's position, so the
   * projection swaps one for the other rather than editing the first.
   */
  readonly plainLabel: string;
  readonly subjectId?: string;
  readonly stepIds: readonly string[];
  readonly lane: DataFlowLane;
}

/* ------------------------------------------------------------------- edges */

export type DataFlowEdgeKind =
  | 'SEQUENCE'
  | 'BRANCH_TRUE'
  | 'BRANCH_FALSE'
  | 'MERGE'
  | 'ASYNC_HANDOFF'
  | 'RETURN'
  | 'UNRESOLVED';

export interface DataFlowEdgeDto {
  readonly id: string;
  readonly fromStepId: string;
  /** Absent where the next step could not be established. Never guessed. */
  readonly toStepId?: string;
  readonly kind: DataFlowEdgeKind;
  /** The fields this edge carries. Empty where the edge carries control only. */
  readonly carriedValueIds: readonly string[];
  readonly label: string;
  readonly condition?: string;
  readonly conditionSummary?: string;
  readonly unresolvedTarget?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

/* --------------------------------------------------------------- terminals */

export type DataFlowTerminalKind =
  | 'USER_VISIBLE_OUTPUT'
  | 'SERVER_RESPONSE'
  | 'PERSISTED_SIDE_EFFECT'
  | 'EXTERNAL_SIDE_EFFECT'
  | 'ASYNCHRONOUS_CONTINUATION'
  | 'ERROR_OUTPUT'
  | 'REDIRECT'
  | 'UNKNOWN_OUTCOME';

export const DATA_FLOW_TERMINAL_KINDS = [
  'USER_VISIBLE_OUTPUT',
  'SERVER_RESPONSE',
  'PERSISTED_SIDE_EFFECT',
  'EXTERNAL_SIDE_EFFECT',
  'ASYNCHRONOUS_CONTINUATION',
  'ERROR_OUTPUT',
  'REDIRECT',
  'UNKNOWN_OUTCOME',
] as const satisfies readonly DataFlowTerminalKind[];

export interface DataFlowTerminalDto {
  readonly stepId: string;
  readonly kind: DataFlowTerminalKind;
  readonly label: string;
  /**
   * The same ending without the literal it names.
   *
   * A terminal label is composed from source: the host a request reaches, the
   * route a redirect targets, the entity a write lands in. This is the kind's
   * own wording, which says what sort of ending it is and names nothing.
   */
  readonly plainLabel: string;
  readonly limitationCodes: readonly string[];
}

/** A branch that ended where the evidence did. */
export interface DataFlowUnresolvedDto {
  readonly stepId: string;
  /** The literal the resolver was reaching for. Withheld without source access. */
  readonly target?: string;
  readonly reason: string;
  /**
   * The same gap described without naming what was being reached for.
   *
   * `reason` may quote a package specifier or a module path, which is the
   * same string `target` beside it withholds. Stripping `target` while
   * keeping a reason that repeats it would make the strip decorative.
   */
  readonly plainReason: string;
  readonly limitationCodes: readonly string[];
}

/* ------------------------------------------------------------------- flows */

export type DataFlowCompleteness = 'COMPLETE' | 'PARTIAL' | 'UNRESOLVED';

export const DATA_FLOW_COMPLETENESS_VALUES = [
  'COMPLETE',
  'PARTIAL',
  'UNRESOLVED',
] as const satisfies readonly DataFlowCompleteness[];

/** What kind of thing a flow starts from. */
export type DataFlowStartKind =
  | 'FORM'
  | 'PAGE_FIELD'
  | 'SERVER_ACTION'
  | 'ROUTE_HANDLER'
  | 'PAGE_LOAD'
  | 'SERVICE'
  | 'BACKGROUND_JOB';

export const DATA_FLOW_START_KINDS = [
  'FORM',
  'PAGE_FIELD',
  'SERVER_ACTION',
  'ROUTE_HANDLER',
  'PAGE_LOAD',
  'SERVICE',
  'BACKGROUND_JOB',
] as const satisfies readonly DataFlowStartKind[];

/**
 * What a bounded traversal did not reach, stated rather than implied.
 *
 * Reported per bound so a reader can see which limit was hit. A silent cutoff
 * makes a bounded answer look like a complete one, which is the one thing a
 * bounded answer must never do.
 */
export interface DataFlowTruncationDto {
  readonly depthTruncated: boolean;
  readonly stepsTruncated: boolean;
  readonly depthLimit: number;
  readonly stepLimit: number;
}

export interface DataFlowDto {
  readonly version: typeof DATA_FLOW_MODEL_VERSION;
  readonly flowId: string;
  readonly snapshotId?: string;
  readonly commitSha?: string;
  /** A neutral generated name. Never a guess at business intent. */
  readonly name: string;
  readonly startKind: DataFlowStartKind;
  /** The canonical subject the flow starts from. */
  readonly startSubjectId: string;
  /** The reconstructed page the start sits on, where there is one. */
  readonly startRouteSubjectId?: string;
  readonly startPageNodeId?: string;
  readonly applicationSubjectId?: string;
  readonly applicationName?: string;
  readonly routePattern?: string;
  readonly inputs: readonly DataFlowInputDto[];
  readonly values: readonly DataFlowValueDto[];
  readonly steps: readonly DataFlowStepDto[];
  readonly edges: readonly DataFlowEdgeDto[];
  readonly groups: readonly DataFlowGroupDto[];
  readonly terminals: readonly DataFlowTerminalDto[];
  readonly unresolved: readonly DataFlowUnresolvedDto[];
  readonly derivation: KnowledgeDerivationState;
  readonly completeness: DataFlowCompleteness;
  readonly truncation: DataFlowTruncationDto;
  readonly limitationCodes: readonly string[];
}

/* --------------------------------------------------------------- catalogue */

export interface DataFlowCatalogueRowDto {
  readonly flowId: string;
  readonly name: string;
  readonly startKind: DataFlowStartKind;
  readonly startLabel: string;
  readonly startSubjectId: string;
  readonly terminalLabel: string;
  readonly terminalKinds: readonly DataFlowTerminalKind[];
  readonly applicationSubjectId?: string;
  readonly applicationName?: string;
  readonly routePattern?: string;
  readonly routeSubjectId?: string;
  readonly stepCount: number;
  readonly fieldCount: number;
  readonly branchCount: number;
  readonly unresolvedCount: number;
  readonly completeness: DataFlowCompleteness;
  readonly derivation: KnowledgeDerivationState;
  readonly operations: readonly DataFlowOperation[];
  readonly storeSubjectIds: readonly string[];
  readonly storeNames: readonly string[];
  /**
   * The stores this flow touches, each name kept with its own subject id.
   *
   * The two lists above are independently de-duplicated and sorted, and only
   * resolved stores have a subject id at all, so they routinely differ in
   * length and order. Anything that needs to know *which* subject a name
   * belongs to reads this; pairing the two lists by position bound a name to
   * whichever id happened to sort alongside it.
   */
  readonly stores: readonly { readonly name: string; readonly subjectId?: string }[];
  readonly hasExternalBoundary: boolean;
  readonly hasAsynchronousBoundary: boolean;
  readonly limitationCodes: readonly string[];
}

/**
 * A count that knows whether it may be believed.
 *
 * `state` is not decoration. An unanalysed domain reporting `0` and an
 * analysed one reporting `0` render identically, and only one of them is a
 * fact about the application — so a count whose domain is unavailable arrives
 * with `value: null` and cannot be displayed as a number at all.
 */
export interface DataFlowCountDto {
  readonly value: number | null;
  readonly state: 'KNOWN' | 'PARTIAL' | 'UNAVAILABLE';
  readonly limitationCodes: readonly string[];
}

export interface DataFlowOverviewDto {
  readonly inputs: DataFlowCountDto;
  readonly forms: DataFlowCountDto;
  readonly serverActions: DataFlowCountDto;
  readonly endpoints: DataFlowCountDto;
  readonly services: DataFlowCountDto;
  readonly validations: DataFlowCountDto;
  readonly transformations: DataFlowCountDto;
  readonly dataStores: DataFlowCountDto;
  readonly reads: DataFlowCountDto;
  readonly writes: DataFlowCountDto;
  readonly deletes: DataFlowCountDto;
  readonly externalBoundaries: DataFlowCountDto;
  readonly asynchronousBoundaries: DataFlowCountDto;
  readonly completeTraces: DataFlowCountDto;
  readonly partialTraces: DataFlowCountDto;
  readonly unresolvedTraces: DataFlowCountDto;
}

/** The values a filter control offers, taken from the flows that exist. */
export interface DataFlowFacetsDto {
  readonly applications: readonly { readonly id: string; readonly name: string }[];
  readonly routePatterns: readonly string[];
  readonly startKinds: readonly DataFlowStartKind[];
  readonly terminalKinds: readonly DataFlowTerminalKind[];
  readonly operations: readonly DataFlowOperation[];
  readonly stores: readonly { readonly id?: string; readonly name: string }[];
}

export interface DataFlowCatalogueResponse {
  readonly version: typeof DATA_FLOW_MODEL_VERSION;
  readonly projectId: string;
  /** Absent when no snapshot has been captured. Never faked to a zero-state. */
  readonly snapshotId?: string;
  readonly commitSha?: string;
  readonly overview: DataFlowOverviewDto;
  readonly rows: readonly DataFlowCatalogueRowDto[];
  readonly facets: DataFlowFacetsDto;
  readonly total: number;
  readonly offset: number;
  readonly limit: number;
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly limitationCodes: readonly string[];
}

/**
 * One flow as served, after role projection.
 *
 * Excerpts are the Phase 4 shape, reused rather than redeclared: the Step
 * Inspector renders them with the same viewer the element inspector uses, and
 * a second excerpt type would be a second place for the redaction rules to be
 * applied slightly differently.
 */
export interface DataFlowView {
  readonly version: typeof DATA_FLOW_MODEL_VERSION;
  readonly flow: DataFlowDto;
  readonly excerpts: readonly PageSourceExcerpt[];
  readonly extractorId: string;
  readonly extractorVersion: string;
  readonly extractedAt: string;
}

/**
 * The flows that touch one subject, in one direction.
 *
 * Answers "where does this data go?" and "where did this value come from?"
 * from a page element, a journey step or a canonical subject, without the
 * caller needing to know which flows exist.
 */
export interface DataFlowTraceResponse {
  readonly version: typeof DATA_FLOW_MODEL_VERSION;
  readonly projectId: string;
  readonly snapshotId?: string;
  readonly subjectId: string;
  readonly direction: 'UPSTREAM' | 'DOWNSTREAM';
  readonly rows: readonly DataFlowCatalogueRowDto[];
  /** The steps inside those flows that name this subject, for deep links. */
  readonly stepIds: readonly { readonly flowId: string; readonly stepId: string }[];
  readonly limitationCodes: readonly string[];
}
