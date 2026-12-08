/**
 * What the gap analysis reads, and what it produces.
 *
 * Everything it reads is already canonical. It never opens a source file, and
 * that is the design rather than an omission: page reconstruction, journey
 * extraction and data-flow tracing have each already turned source into
 * evidence-backed structure, and a seventh pass over the repository would be a
 * seventh opinion about what the repository contains. Where this phase needs
 * a normalized shape — a component tree, an operation sequence, a schema — it
 * normalizes what those passes produced.
 *
 * The consequence worth stating: every finding here is exactly as strong as
 * the artefact it rests on, and it says which. That is why `requiredCoverage`
 * is on the candidate rather than added afterwards.
 */
import type {
  DataFlowDto,
  DuplicationCandidateDto,
  ExperienceModelDto,
  GapCategory,
  GapClassification,
  GapFindingDto,
  GapImpactDto,
  GapSubcategory,
  GapSubjectRefDto,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
  ReconciliationRecordDto,
  StaticPageModel,
} from '@procli/contracts';
import type { EvidenceRef } from '@procli/contracts';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
} from '@procli/domain/system-model';
import type { DuplicationTally, ReconciliationTally } from '@procli/domain/application-knowledge';

/** The analyzer's own identity, carried on every finding it emits. */
export const GAP_ANALYZER_ID = 'builder-only.gaps';

/**
 * The analyzer version.
 *
 * Bumped when what counts as a finding changes, not when an implementation
 * detail does. Snapshot comparison refuses to compare across a change to this,
 * so raising it needlessly costs every project one snapshot of lifecycle
 * information.
 */
export const GAP_ANALYZER_VERSION = '1.0.0';

/**
 * The bounds the analysis runs inside.
 *
 * Every one of these is a defence against a repository rather than against a
 * bug. Duplication in particular is quadratic in the size of a comparison
 * block, so the block size is capped and the cap is reported — a truncated
 * comparison that reported itself as complete would let a reader conclude
 * there is no duplication in the half of the application nobody compared.
 */
export interface GapAnalysisLimits {
  /** The most findings that will be emitted, across every analyzer. */
  readonly findings: number;
  /** The most reconciliation records that will be built. */
  readonly reconciliation: number;
  /** The most members one duplication block may hold before it is cut. */
  readonly duplicationBlock: number;
  /** The most duplication candidates that will be emitted. */
  readonly duplicationCandidates: number;
  /** The most screens reachability will explore from one entry point. */
  readonly reachabilityNodes: number;
}

export const GAP_ANALYSIS_LIMIT_DEFAULTS: GapAnalysisLimits = {
  findings: 5000,
  reconciliation: 5000,
  // Thirty members is four hundred and thirty-five comparisons — the point
  // where one accidental block of near-identical generated files stops being
  // a blip and starts being the whole run.
  duplicationBlock: 30,
  duplicationCandidates: 2000,
  reachabilityNodes: 50000,
};

export interface GapAnalysisInput {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly commitSha?: string;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly relationships: readonly CanonicalSystemRelationship[];
  readonly experience: ExperienceModelDto;
  readonly dataFlows: readonly DataFlowDto[];
  readonly pages: readonly { readonly routeSubjectId: string; readonly model: StaticPageModel }[];
  /**
   * Coverage for the seven domains that are already settled when this runs.
   *
   * The remaining two — reconciliation and duplication — are this analysis's
   * own output, and are resolved from its tallies rather than passed in.
   */
  readonly baseCoverage: readonly KnowledgeDomainCoverage[];
  readonly limits?: Partial<GapAnalysisLimits>;
  readonly now?: () => Date;
}

/**
 * A finding before it has an identity.
 *
 * Separate from the DTO because two things are decided centrally rather than
 * by each analyzer: the fingerprint, which has to be built the same way
 * everywhere or grouping breaks, and the classification, which is capped by
 * the subcategory and demoted by coverage. An analyzer that minted its own id
 * and set its own classification would be an analyzer that could quietly
 * promote a guess to a defect.
 */
export interface GapCandidate {
  readonly category: GapCategory;
  readonly subcategory: GapSubcategory;
  /** The strongest thing this analyzer believes. Capped and demoted later. */
  readonly proposedClassification: GapClassification;
  readonly derivation: GapFindingDto['derivation'];
  readonly confidence: number;
  readonly primarySubject: GapSubjectRefDto;
  readonly relatedSubjects: readonly GapSubjectRefDto[];
  readonly impacts: readonly GapImpactDto[];
  readonly evidence: readonly EvidenceRef[];
  readonly title: string;
  readonly explanation: string;
  /**
   * The same two sentences with nothing quoted from the source.
   *
   * Optional here and required on the DTO: most findings quote nothing, so
   * they default to the pair above. An analyzer that does quote a literal — a
   * module path, an unresolved target, a symbol — must supply these, and the
   * redaction test asserts that none of the quoted ones reaches a reader who
   * may not see source.
   */
  readonly plainTitle?: string;
  readonly plainExplanation?: string;
  readonly technicalExplanation: string;
  readonly impactExplanation: string;
  readonly limitationCodes: readonly string[];
  readonly requiredCoverage: readonly KnowledgeDomain[];
  /**
   * The identity of the underlying problem, in two parts.
   *
   * `causeFamily` is what kind of cause it is — a missing target, an
   * unreachable screen, a contract disagreement. `causeSubjectKey` is the one
   * thing that is wrong. Two findings agreeing on both are one problem.
   */
  readonly causeFamily: string;
  readonly causeSubjectKey: string;
  /** The keys that identify this finding within its cause. */
  readonly identityKeys: readonly string[];
  readonly recommendation?: string;
  readonly reconciliationId?: string;
  readonly duplicationId?: string;
}

export interface GapAnalysisResult {
  readonly findings: readonly GapFindingDto[];
  readonly reconciliation: readonly ReconciliationRecordDto[];
  readonly duplication: readonly DuplicationCandidateDto[];
  /** All nine domains, with this phase's two resolved from its own tallies. */
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly reconciliationTally: ReconciliationTally;
  readonly duplicationTally: DuplicationTally;
  readonly truncated: boolean;
  readonly limitationCodes: readonly string[];
  readonly analyzerId: string;
  readonly analyzerVersion: string;
}
