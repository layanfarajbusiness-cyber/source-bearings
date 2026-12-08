/**
 * The element inspector.
 *
 * Nine sections in a fixed order, built from the page model already on screen
 * and from the canonical graph the workspace already holds. It adds no
 * analysis of its own and declares no subject, relationship, evidence or
 * derivation type — a route's relationships are answered beside the replica by
 * the focused-route panel, and asking them again here would put one answer in
 * two places that can disagree.
 */
export { InspectorPanel } from './InspectorPanel';
export { SourceExcerpt } from './SourceExcerpt';
export { SourceEvidenceViewer } from './SourceEvidenceViewer';
export {
  AVAILABILITY_READINGS,
  isAnswered,
  type AvailabilityReading,
  type SectionAvailability,
} from './availability';
export {
  canonicalComponentKey,
  componentIdentity,
  isSameComponent,
  type ComponentIdentity,
} from './component-identity';
export {
  buildEvidenceChain,
  type EvidenceChainStep,
  type EvidenceChainStepKind,
} from './evidence-chain';
export {
  EVIDENCE_ROLE_TITLES,
  definitionRef,
  evidenceForNode,
  evidenceLocation,
  groupEvidence,
  sourceIsVisible,
  type EvidenceEntry,
  type EvidenceGroup,
  type EvidenceRole,
} from './evidence-roles';
export {
  NO_EVIDENCE_RECORDED,
  derivationPhrase,
  derivationTerm,
  explain,
  isGrounded,
  type Explanation,
} from './explanation';
export {
  DERIVATION_TERMS,
  GLOSSARY,
  GLOSSARY_TERMS,
  defineTerm,
  termsIn,
  type GlossaryTerm,
} from './glossary';
export {
  isRecognisedLimitation,
  readLimitation,
  readLimitations,
  type LimitationReading,
} from './limitation-language';
export {
  INSPECTOR_SECTION_ORDER,
  buildInspectorView,
  ownershipOf,
  type ComponentUsage,
  type ComponentUsageIndex,
  type InspectorFact,
  type InspectorOptions,
  type InspectorSection,
  type InspectorSectionKey,
  type InspectorView,
  type NodeOwnership,
} from './inspector-model';
