/**
 * Data flow.
 *
 * One input or output at a time, followed from where it enters through
 * checking, shaping, the code that receives it, the store or system it reaches,
 * and back to what a person sees.
 *
 * Everything this module exports is a projection of the canonical model or a
 * reading of it. It declares no route, action, service, store or evidence
 * identity of its own.
 */
export {
  SUPPORTED_ADAPTERS,
  adapterForSpecifier,
  supportMatrix,
  type AdapterEntry,
  type AdapterKind,
} from './adapters';

export {
  DATA_FLOW_EXTRACTOR_ID,
  DATA_FLOW_EXTRACTOR_VERSION,
  DATA_FLOW_LIMITATIONS,
  DATA_FLOW_TIME_BUDGET_MS,
  DEFAULT_DATA_FLOW_PAGE_SIZE,
  LANE_BY_OPERATION,
  LAYER_BY_OPERATION,
  MAX_CALL_DEPTH,
  MAX_DATA_FLOW_PAGE_SIZE,
  MAX_STEPS_PER_FLOW,
} from './data-flow.constants';

export {
  extractDataFlowsForSnapshot,
  type DataFlowExtractionInput,
  type DataFlowExtractionResult,
  type DataFlowOutcome,
  type DataFlowOutcomeState,
  type DataFlowResumeToken,
} from './build-data-flows';

export {
  DATA_FLOW_SORTS,
  dataFlowFacets,
  selectDataFlowWindow,
  type DataFlowFilters,
  type DataFlowSort,
  type DataFlowWindow,
  type DataFlowWindowRequest,
} from './catalogue';

export {
  LANE_LABELS,
  LAYER_LABELS,
  buildFlowDiagram,
  type DiagramEdge,
  type DiagramLane,
  type DiagramNode,
  type FlowDiagram,
} from './diagram';

export {
  DATA_FLOW_GLOSSARY,
  OPERATION_LABELS,
  TERMINAL_LABELS,
  type DataFlowGlossaryTerm,
} from './narrative';

export { formsOnPage, type PageForm, type PageFormField } from './form-inputs';
