/**
 * Data flow, on the domain side.
 *
 * The port the extraction writes through, and the reading rules the interface
 * asks before it shows a number. Nothing here parses source; nothing in the
 * extractor decides what may be claimed.
 */
export {
  MAX_DATA_FLOW_EXCERPT_CHARS,
  MAX_DATA_FLOW_EXCERPT_LINES,
  type DataFlowSnapshotKey,
  type DataFlowStore,
  type DataFlowStoreKey,
  type StoredDataFlow,
} from './data-flow-store';

export {
  DATA_FLOW_BUDGET_LIMITATION,
  DATA_FLOW_EXTRACTED_NOTHING_LIMITATION,
  NO_DATA_FLOW_ENTRY_POINTS_LIMITATION,
  dataFlowCatalogueRow,
  dataFlowCoverage,
  summarizeDataFlows,
  type DataFlowExtractionTally,
} from './data-flow-knowledge';
