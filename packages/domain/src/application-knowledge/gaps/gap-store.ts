/**
 * What survives a workspace run for the diagnostics found in one snapshot.
 *
 * The same boundary the page and data-flow stores draw, for the same reason:
 * the analysis happens while the repository archive is in memory, and then the
 * source is gone. What is stored is derived — findings, reconciliation records,
 * duplication candidates, evidence references — plus the bounded redacted
 * excerpts the evidence viewer needs.
 *
 * One document per snapshot rather than a row per finding. The three lists are
 * read together on every request (the summary counts across all of them, the
 * catalogue groups across all of them, the lifecycle compares all of them), so
 * a row-per-finding schema would buy a query nobody makes and cost a migration
 * every time the contract gained a field. The catalogue's own sort keys are
 * stored beside the document so a bounded window does not have to parse the
 * whole thing — which matters at the sizes this has to hold.
 */
import type {
  DuplicationCandidateDto,
  GapFindingDto,
  KnowledgeDomainCoverage,
  PageSourceExcerpt,
  ReconciliationRecordDto,
} from '@procli/contracts';

/** The hard ceiling on one stored excerpt, matching the flow and page stores. */
export const MAX_GAP_EXCERPT_CHARS = 4000;

/** The most lines one excerpt may carry, whatever their length. */
export const MAX_GAP_EXCERPT_LINES = 60;

/**
 * What one run established about one snapshot.
 *
 * `coverage` is stored rather than recomputed on read. Comparison between two
 * snapshots asks what the *earlier* run could see, and a coverage reading
 * derived from today's code would answer with today's capabilities — which is
 * how a finding gets reported as resolved because the analyzer got better.
 */
export interface StoredGapAnalysis {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly findings: readonly GapFindingDto[];
  readonly reconciliation: readonly ReconciliationRecordDto[];
  readonly duplication: readonly DuplicationCandidateDto[];
  readonly coverage: readonly KnowledgeDomainCoverage[];
  /** True when an analyzer stopped on its bound rather than on its input. */
  readonly truncated: boolean;
  readonly limitationCodes: readonly string[];
  readonly excerpts: readonly PageSourceExcerpt[];
  readonly analyzerId: string;
  readonly analyzerVersion: string;
  readonly analysedAt: string;
}

export interface GapAnalysisKey {
  /**
   * Carried on the key, not only on the record.
   *
   * A store-backed adapter has to open a tenant-scoped unit of work before it
   * can read anything, and it is constructed once at startup rather than per
   * request — so the tenant has to arrive with the question.
   */
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
}

export interface GapAnalysisStore {
  /**
   * Writes the analysis for one snapshot.
   *
   * Replaces the stored analysis for that `(projectId, snapshotId)` and
   * touches no other snapshot — re-analysing commit B leaves the findings a
   * reviewer read at commit A exactly as they were, which is what makes the
   * comparison between them mean anything.
   */
  saveGapAnalysis(analysis: StoredGapAnalysis): Promise<void>;

  /**
   * One snapshot's analysis, or null.
   *
   * Null rather than an empty analysis. An empty analysis renders as an
   * application with nothing wrong with it, which is a claim about the
   * application rather than an admission that nothing was analysed.
   */
  loadGapAnalysis(key: GapAnalysisKey): Promise<StoredGapAnalysis | null>;

  /**
   * The analysis for one snapshot without its excerpts.
   *
   * Used for the *previous* side of a comparison, which needs fingerprints,
   * classifications and coverage and never needs source. Excerpts are the
   * largest part of a stored analysis by a wide margin, and loading the
   * previous snapshot's windows to decide what is new would double the cost of
   * every page load to show nothing.
   */
  loadGapAnalysisSummary(key: GapAnalysisKey): Promise<StoredGapAnalysis | null>;
}
