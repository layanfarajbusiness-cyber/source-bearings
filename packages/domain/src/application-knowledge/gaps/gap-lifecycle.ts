/**
 * What changed between two snapshots, and what merely stopped being visible.
 *
 * The expensive error in this file has a direction. Reporting a fixed problem
 * as still open wastes somebody's afternoon. Reporting an open problem as
 * fixed sends them to production with it. So every rule here is written to
 * fail towards "we cannot tell".
 *
 * Three of those rules do most of the work:
 *
 * - **A finding is matched by fingerprint, never by title.** Titles are prose
 *   and prose gets reworded; a title-matched comparison reports a rewording as
 *   one finding resolved and another found.
 * - **A finding that vanished under weaker coverage is not resolved.** If the
 *   newer snapshot analysed less of the domain the finding rested on, its
 *   absence is a fact about the analysis. It becomes
 *   `UNAVAILABLE_FOR_COMPARISON`, and it stays on the screen.
 * - **An extractor change makes the whole comparison suspect.** Two analyzers
 *   disagreeing about what counts as a finding would otherwise produce a
 *   churn of invented resolutions and inventions, and the churn looks exactly
 *   like a busy week of real change.
 *
 * Nothing here ever deletes a finding. A finding that disappeared silently is
 * the one outcome a reader cannot question, because they never see it.
 */
import {
  COVERAGE_REGRESSED_LIMITATION,
  EXTRACTOR_INCOMPATIBLE_LIMITATION,
} from '@procli/contracts';
import type {
  GapFindingDto,
  GapLifecycleState,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from '@procli/contracts';

/** Said when there is nothing to compare against, rather than nothing changed. */
export const NO_PREVIOUS_SNAPSHOT_LIMITATION = 'NO_PREVIOUS_SNAPSHOT_TO_COMPARE';

/** One snapshot's findings, with what is needed to judge them against another. */
export interface GapSnapshotSide {
  readonly snapshotId?: string;
  readonly findings: readonly GapFindingDto[];
  readonly coverage: readonly KnowledgeDomainCoverage[];
  readonly analyzerVersion: string;
}

export interface GapLifecycleResult {
  /**
   * The current snapshot's findings with their lifecycle set, plus the
   * previous snapshot's findings that are gone — carried over as `RESOLVED`
   * or `UNAVAILABLE_FOR_COMPARISON` so nothing disappears without a word.
   */
  readonly findings: readonly GapFindingDto[];
  /** Why the comparison is weaker than it looks, where it is. */
  readonly limitationCodes: readonly string[];
  readonly comparable: boolean;
}

const COVERAGE_RANK: Readonly<Record<KnowledgeDomainCoverage['state'], number>> = {
  UNAVAILABLE: 0,
  PARTIAL: 1,
  AVAILABLE: 2,
};

function coverageOf(
  coverage: readonly KnowledgeDomainCoverage[],
  domain: KnowledgeDomain,
): KnowledgeDomainCoverage['state'] {
  return coverage.find((entry) => entry.domain === domain)?.state ?? 'UNAVAILABLE';
}

/**
 * Whether the newer snapshot knows at least as much as the older one about
 * every domain a finding rested on.
 *
 * Asked per finding rather than globally, because coverage is per domain: a
 * run whose page reconstruction was truncated can still have read every route,
 * and a broken-link finding that only needs routes is still safely comparable.
 * A global check would throw away every honest resolution in the snapshot to
 * protect the findings of one weakened domain.
 */
export function coverageSupportsResolution(input: {
  readonly requiredCoverage: readonly KnowledgeDomain[];
  readonly previous: readonly KnowledgeDomainCoverage[];
  readonly current: readonly KnowledgeDomainCoverage[];
}): boolean {
  return input.requiredCoverage.every(
    (domain) =>
      COVERAGE_RANK[coverageOf(input.current, domain)] >=
      COVERAGE_RANK[coverageOf(input.previous, domain)],
  );
}

/**
 * What counts as the same finding having changed rather than continued.
 *
 * Only things a reader would act on differently: how strongly it is claimed,
 * how much of the application it reaches, and which domains now limit it.
 * Confidence alone does not qualify — a walk that got marginally more certain
 * about the same broken link has not changed the problem, and flagging it
 * would fill the "changed" section with arithmetic.
 */
export function materiallyChanged(
  previous: GapFindingDto,
  current: GapFindingDto,
): boolean {
  if (previous.classification !== current.classification) return true;
  if (previous.impacts.length !== current.impacts.length) return true;

  const previousImpacts = previous.impacts.map((impact) => impact.id).sort().join('|');
  const currentImpacts = current.impacts.map((impact) => impact.id).sort().join('|');
  if (previousImpacts !== currentImpacts) return true;

  const previousLimits = [...previous.limitationCodes].sort().join('|');
  const currentLimits = [...current.limitationCodes].sort().join('|');
  return previousLimits !== currentLimits;
}

/**
 * The two snapshots' findings, reconciled.
 *
 * The four outcomes are the four honest answers, and the fifth state exists
 * because there is a fifth situation: a finding whose absence proves nothing.
 */
export function compareGapSnapshots(input: {
  readonly current: GapSnapshotSide;
  readonly previous?: GapSnapshotSide;
}): GapLifecycleResult {
  const { current, previous } = input;

  // Nothing to compare against. Marking every finding `NEW` here would be a
  // claim that each of them appeared with this commit, which is a statement
  // about the application made entirely out of the absence of history.
  if (!previous || previous.snapshotId === undefined) {
    return {
      findings: current.findings.map((finding) => ({
        ...finding,
        lifecycle: 'UNAVAILABLE_FOR_COMPARISON' as GapLifecycleState,
        limitationCodes: withCode(finding.limitationCodes, NO_PREVIOUS_SNAPSHOT_LIMITATION),
      })),
      limitationCodes: [NO_PREVIOUS_SNAPSHOT_LIMITATION],
      comparable: false,
    };
  }

  // A different analyzer is a different definition of what a finding is. The
  // findings are still shown, and the comparison is not.
  if (previous.analyzerVersion !== current.analyzerVersion) {
    return {
      findings: current.findings.map((finding) => ({
        ...finding,
        lifecycle: 'UNAVAILABLE_FOR_COMPARISON' as GapLifecycleState,
        limitationCodes: withCode(finding.limitationCodes, EXTRACTOR_INCOMPATIBLE_LIMITATION),
      })),
      limitationCodes: [EXTRACTOR_INCOMPATIBLE_LIMITATION],
      comparable: false,
    };
  }

  const previousByFingerprint = new Map(
    previous.findings.map((finding) => [finding.fingerprint, finding]),
  );

  const reconciled: GapFindingDto[] = [];
  const limitations = new Set<string>();

  for (const finding of current.findings) {
    const before = previousByFingerprint.get(finding.fingerprint);

    if (!before) {
      reconciled.push({
        ...finding,
        lifecycle: 'NEW',
        firstSeenSnapshotId: current.snapshotId,
        lastSeenSnapshotId: current.snapshotId,
      });
      continue;
    }

    previousByFingerprint.delete(finding.fingerprint);

    reconciled.push({
      ...finding,
      lifecycle: materiallyChanged(before, finding) ? 'CHANGED' : 'CONTINUING',
      // Carried forward so "how long has this been here?" is answerable across
      // more than one comparison. A first-seen that reset on every snapshot
      // would make every problem look a week old.
      firstSeenSnapshotId: before.firstSeenSnapshotId ?? previous.snapshotId,
      lastSeenSnapshotId: current.snapshotId,
    });
  }

  // Whatever is left was in the previous snapshot and is not in this one.
  for (const gone of previousByFingerprint.values()) {
    const supported = coverageSupportsResolution({
      requiredCoverage: gone.requiredCoverage,
      previous: previous.coverage,
      current: current.coverage,
    });

    if (supported) {
      reconciled.push({ ...gone, lifecycle: 'RESOLVED', lastSeenSnapshotId: previous.snapshotId });
      continue;
    }

    limitations.add(COVERAGE_REGRESSED_LIMITATION);
    reconciled.push({
      ...gone,
      lifecycle: 'UNAVAILABLE_FOR_COMPARISON',
      lastSeenSnapshotId: previous.snapshotId,
      limitationCodes: withCode(gone.limitationCodes, COVERAGE_REGRESSED_LIMITATION),
    });
  }

  return { findings: reconciled, limitationCodes: [...limitations], comparable: true };
}

function withCode(codes: readonly string[], code: string): readonly string[] {
  return codes.includes(code) ? codes : [...codes, code];
}
