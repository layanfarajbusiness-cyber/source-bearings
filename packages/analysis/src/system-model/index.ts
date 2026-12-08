/**
 * The system-model extraction pipeline.
 *
 * Turns a repository snapshot into the canonical model behind "How is the
 * system built?" — subjects, relationships and the evidence for each, bound to
 * one immutable snapshot.
 *
 * It builds on the assurance graph rather than beside it. That fact layer
 * already refuses to hold an element without a provenance range, which is the
 * property the whole workspace rests on; re-deriving routes and services here
 * would produce a second answer to the same question, and two answers disagree
 * eventually.
 */
export {
  buildSystemModel,
  mergeSubjects,
  GRAPH_EXTRACTOR_ID,
  GRAPH_EXTRACTOR_VERSION,
  type BuildSystemModelInput,
} from './build-system-model';

export {
  canonicalKey,
  normalizeRoutePattern,
  normalizeSourcePath,
  applicationRootOf,
  subjectId,
  relationshipId,
  evidenceId,
} from './identity';

export {
  evidenceFromProvenance,
  fileEvidence,
  originForEvidenceLevel,
  confidenceForEvidenceLevel,
} from './evidence';

export {
  toCanonicalSubject,
  subjectTypeForNode,
  humanNameForRoute,
  humanize,
} from './subject-mapping';

export {
  toCanonicalRelationship,
  relationshipRuleFor,
  mergeRelationships,
  confidenceForStatus,
} from './relationship-mapping';

export {
  extractDependencies,
  DEPENDENCY_EXTRACTOR_ID,
  type DependencyExtractionResult,
} from './extractors/dependency-extractor';

export {
  extractIntegrations,
  INTEGRATION_EXTRACTOR_ID,
  type IntegrationState,
} from './extractors/integration-extractor';

export {
  extractStructure,
  STRUCTURE_EXTRACTOR_ID,
  type StructureExtractionResult,
} from './extractors/structure-extractor';

export {
  extractJourneys,
  JOURNEY_EXTRACTOR_ID,
  type JourneyExtractionResult,
} from './extractors/journey-extractor';
