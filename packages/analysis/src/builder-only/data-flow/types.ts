/**
 * The shapes the walk builds before a flow exists.
 *
 * A draft step is everything the walk establishes about one thing the source
 * does. What it deliberately does *not* carry is the lane, the layer and the
 * seven explanation sentences: those are derived from the operation and the
 * evidence once the walk is finished, in one place, so that the prose a reader
 * sees can never say more than the walk recorded. A walker that wrote its own
 * sentences would be the party with an interest in its own output reading
 * well.
 */
import type {
  DataFlowFieldMappingDto,
  DataFlowOperation,
  DataFlowStoreOperationDto,
  EvidenceRef,
  KnowledgeDerivationState,
} from '@procli/contracts';

export interface DraftStep {
  readonly id: string;
  readonly subjectId?: string;
  readonly operation: DataFlowOperation;
  readonly label: string;
  readonly technicalSymbol?: string;
  readonly inputValueIds: readonly string[];
  readonly outputValueIds: readonly string[];
  readonly mappings: readonly DataFlowFieldMappingDto[];
  readonly condition?: string;
  readonly conditionSummary?: string;
  readonly asynchronous: boolean;
  readonly store?: DataFlowStoreOperationDto;
  readonly externalTarget?: string;
  readonly unresolvedTarget?: string;
  readonly routeSubjectId?: string;
  readonly groupId?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface DraftEdge {
  readonly id: string;
  readonly fromStepId: string;
  readonly toStepId?: string;
  readonly kind:
    | 'SEQUENCE'
    | 'BRANCH_TRUE'
    | 'BRANCH_FALSE'
    | 'MERGE'
    | 'ASYNC_HANDOFF'
    | 'RETURN'
    | 'UNRESOLVED';
  readonly carriedValueIds: readonly string[];
  readonly condition?: string;
  readonly conditionSummary?: string;
  readonly unresolvedTarget?: string;
  readonly derivation: KnowledgeDerivationState;
  readonly evidence: readonly EvidenceRef[];
  readonly limitationCodes: readonly string[];
}

export interface DraftGroup {
  readonly id: string;
  readonly label: string;
  readonly subjectId?: string;
  readonly stepIds: string[];
}

/**
 * What an expression yielded.
 *
 * `valueIds` is plural because a destructuring target, a conditional and a
 * tuple all yield more than one, and because an expression whose origin is
 * ambiguous yields every candidate rather than one chosen at random.
 */
export interface Evaluation {
  readonly valueIds: readonly string[];
  /** The step this expression produced, when it produced one. */
  readonly stepId?: string;
  /** True when nothing about this expression could be established. */
  readonly unknown?: boolean;
}
