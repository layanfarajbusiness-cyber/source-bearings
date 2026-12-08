/**
 * Turning a flat list of findings into the thing a reader can act on.
 *
 * Two operations live here, and they are the two the product's honesty rests
 * on.
 *
 * **Grouping** collapses every finding sharing a root cause into one row with
 * many impacts. Without it, one missing server action is four findings — the
 * button, the journey, the flow and the route — and the summary says "4
 * problems" about one afternoon's work. With it the summary says "1", and the
 * reader can still open it and see all four places it lands.
 *
 * **Summarising** counts what was found, and refuses to count what was not
 * established. Every count is a `GapCountDto` rather than a number, because
 * the difference between "no confirmed defects" and "confirmed defects could
 * not be established" is the entire difference between a useful screen and a
 * dangerous one — and they render identically as a zero.
 */
import type {
  GapAnnotationDto,
  GapCountDto,
  GapFindingDto,
  GapFindingGroupDto,
  GapsSummaryDto,
  KnowledgeDomainCoverage,
} from '@procli/contracts';

import {
  compareByImpact,
  impactWeight,
  priorityGroup,
  priorityGroupRank,
} from './gap-classification';

/**
 * The finding that speaks for its group.
 *
 * The strongest claim first, then the one reaching the most experiences. Never
 * the first one the analyzers happened to emit: a group headed by its weakest
 * member reads as a minor observation with a confirmed defect hidden inside
 * it, and nobody expands a minor observation.
 */
function chooseePrimary(findings: readonly GapFindingDto[]): GapFindingDto {
  const ranked = [...findings].sort((left, right) => {
    const byGroup =
      priorityGroupRank(priorityGroup(left)) - priorityGroupRank(priorityGroup(right));
    if (byGroup !== 0) return byGroup;

    const byImpact = right.impacts.length - left.impacts.length;
    if (byImpact !== 0) return byImpact;

    // Deterministic tie-break on identity rather than on wording.
    return left.fingerprint < right.fingerprint ? -1 : left.fingerprint > right.fingerprint ? 1 : 0;
  });

  // Safe: every caller groups a non-empty list, and an empty group would be a
  // row about nothing.
  return ranked[0] as GapFindingDto;
}

function idsOfKind(
  findings: readonly GapFindingDto[],
  kind: 'ROUTE' | 'JOURNEY' | 'DATA_FLOW' | 'PAGE_ELEMENT',
): string[] {
  const seen = new Set<string>();

  for (const finding of findings) {
    for (const impact of finding.impacts) {
      if (impact.kind === kind) seen.add(impact.id);
    }
  }

  return [...seen].sort();
}

/**
 * Findings, grouped by the cause they share.
 *
 * Deterministic in both directions: groups are ordered by priority and then by
 * evidenced impact, and members inside a group are ordered by fingerprint. The
 * determinism gate reads this, and so does snapshot comparison — an order that
 * depended on emission order would report reshuffling as change.
 */
export function groupGapFindings(input: {
  readonly findings: readonly GapFindingDto[];
  readonly annotations?: ReadonlyMap<string, GapAnnotationDto>;
}): GapFindingGroupDto[] {
  const byCause = new Map<string, GapFindingDto[]>();

  for (const finding of input.findings) {
    const existing = byCause.get(finding.rootCauseFingerprint);
    if (existing) existing.push(finding);
    else byCause.set(finding.rootCauseFingerprint, [finding]);
  }

  const groups = [...byCause.entries()].map(([rootCauseFingerprint, members]) => {
    const primary = chooseePrimary(members);
    const supporting = members
      .filter((finding) => finding.id !== primary.id)
      .sort((left, right) => (left.fingerprint < right.fingerprint ? -1 : 1));

    const routeIds = idsOfKind(members, 'ROUTE');
    const journeyIds = idsOfKind(members, 'JOURNEY');
    const dataFlowIds = idsOfKind(members, 'DATA_FLOW');
    const elementIds = idsOfKind(members, 'PAGE_ELEMENT');

    const limitationCodes = [
      ...new Set(members.flatMap((finding) => finding.limitationCodes)),
    ].sort();

    return {
      rootCauseFingerprint,
      primary,
      supporting,
      priorityGroup: priorityGroup(primary),
      affectedRouteIds: routeIds,
      affectedJourneyIds: journeyIds,
      affectedDataFlowIds: dataFlowIds,
      affectedPageElementIds: elementIds,
      evidenceCount: members.reduce((total, finding) => total + finding.evidence.length, 0),
      limitationCodes,
      // Looked up across every member, not only the primary. Which finding
      // speaks for a group is re-decided on every read — a classification
      // change is enough to swap it — so a note written against yesterday's
      // primary vanished from the row, the form and the filter without ever
      // being reported as orphaned. The primary is preferred where it has one,
      // so a group with two notes shows the one about the finding on screen.
      annotation:
        input.annotations?.get(primary.fingerprint) ??
        members
          .map((finding) => input.annotations?.get(finding.fingerprint))
          .find((annotation) => annotation !== undefined),
    } satisfies GapFindingGroupDto;
  });

  return groups.sort((left, right) => {
    const byGroup =
      priorityGroupRank(left.priorityGroup) - priorityGroupRank(right.priorityGroup);
    if (byGroup !== 0) return byGroup;

    return compareByImpact(
      {
        weight: impactWeight({
          primary: left.primary,
          routeIds: left.affectedRouteIds,
          journeyIds: left.affectedJourneyIds,
          dataFlowIds: left.affectedDataFlowIds,
          onEntryPath: onEntryPath(left),
        }),
        fingerprint: left.rootCauseFingerprint,
      },
      {
        weight: impactWeight({
          primary: right.primary,
          routeIds: right.affectedRouteIds,
          journeyIds: right.affectedJourneyIds,
          dataFlowIds: right.affectedDataFlowIds,
          onEntryPath: onEntryPath(right),
        }),
        fingerprint: right.rootCauseFingerprint,
      },
    );
  });
}

function onEntryPath(group: GapFindingGroupDto): boolean {
  return [group.primary, ...group.supporting].some((finding) =>
    finding.impacts.some((impact) => impact.onEntryPath === true),
  );
}

/** A count that is allowed to be a number, or the reason it is not. */
function count(label: string, value: number): GapCountDto {
  return { label, value };
}

function unavailable(label: string, reason: string): GapCountDto {
  return { label, unavailableReason: reason };
}

/**
 * The summary above the catalogue.
 *
 * No overall health score, deliberately. A single number over findings of four
 * different classifications, some of which are observations and some of which
 * are admissions that Procli could not finish, is a number that means nothing
 * and will be quoted in a meeting as though it means something.
 *
 * The lifecycle counts are unavailable rather than zero when there was nothing
 * to compare against. "Nothing is new" and "we cannot tell what is new" are
 * different answers, and on a first analysis only the second is true.
 */
export function summarizeGapFindings(input: {
  /**
   * The root causes, not the findings.
   *
   * The catalogue below this summary shows one row per cause, and a headline
   * reading "4 confirmed defects" above a list of one is the product
   * contradicting itself about the number it exists to get right. One cause is
   * one problem, here as everywhere else.
   */
  readonly groups: readonly GapFindingGroupDto[];
  readonly comparable: boolean;
  readonly comparisonLimitationCodes: readonly string[];
  readonly comparedToSnapshotId?: string;
  readonly coverage: readonly KnowledgeDomainCoverage[];
}): GapsSummaryDto {
  const primaries = input.groups.map((group) => group.primary);
  const live = primaries.filter((finding) => finding.lifecycle !== 'RESOLVED');

  const byClassification = (value: GapFindingDto['classification']): number =>
    live.filter((finding) => finding.classification === value).length;

  const byLifecycle = (value: GapFindingDto['lifecycle']): number =>
    primaries.filter((finding) => finding.lifecycle === value).length;

  // Counted across every finding under a live cause, not only its primary. A
  // cause reaches everything its members reach, which is the whole point of
  // grouping them.
  const liveGroups = input.groups.filter((group) => group.primary.lifecycle !== 'RESOLVED');

  const impactIds = (kind: 'ROUTE' | 'JOURNEY' | 'DATA_FLOW'): number =>
    new Set(
      liveGroups.flatMap((group) =>
        kind === 'ROUTE'
          ? group.affectedRouteIds
          : kind === 'JOURNEY'
            ? group.affectedJourneyIds
            : group.affectedDataFlowIds,
      ),
    ).size;

  const comparisonReason = input.comparisonLimitationCodes[0] ?? 'NO_COMPARISON_AVAILABLE';

  // Counting affected routes requires knowing what the routes are. Without
  // route coverage the denominator is unknown and so is the numerator, and a
  // number here would be a count of what happened to be read.
  const routesAvailable =
    input.coverage.find((entry) => entry.domain === 'ROUTES')?.state !== 'UNAVAILABLE';
  const journeysAvailable =
    input.coverage.find((entry) => entry.domain === 'JOURNEYS')?.state !== 'UNAVAILABLE';
  const flowsAvailable =
    input.coverage.find((entry) => entry.domain === 'DATA_FLOW')?.state !== 'UNAVAILABLE';

  return {
    confirmedDefects: count('Confirmed defects', byClassification('CONFIRMED_DEFECT')),
    probableConcerns: count('Probable concerns', byClassification('PROBABLE_CONCERN')),
    informational: count('Informational observations', byClassification('INFORMATIONAL')),
    analysisLimitations: count('Analysis limitations', byClassification('ANALYSIS_LIMITATION')),
    newFindings: input.comparable
      ? count('New since the previous commit', byLifecycle('NEW'))
      : unavailable('New since the previous commit', comparisonReason),
    continuingFindings: input.comparable
      ? count('Still present', byLifecycle('CONTINUING') + byLifecycle('CHANGED'))
      : unavailable('Still present', comparisonReason),
    resolvedFindings: input.comparable
      ? count('Gone since the previous commit', byLifecycle('RESOLVED'))
      : unavailable('Gone since the previous commit', comparisonReason),
    affectedRoutes: routesAvailable
      ? count('Routes affected', impactIds('ROUTE'))
      : unavailable('Routes affected', 'ROUTES_NOT_COVERED'),
    affectedJourneys: journeysAvailable
      ? count('Journeys affected', impactIds('JOURNEY'))
      : unavailable('Journeys affected', 'JOURNEYS_NOT_COVERED'),
    affectedDataFlows: flowsAvailable
      ? count('Data flows affected', impactIds('DATA_FLOW'))
      : unavailable('Data flows affected', 'DATA_FLOW_NOT_COVERED'),
    comparisonLimitationCodes: [...input.comparisonLimitationCodes],
    comparedToSnapshotId: input.comparedToSnapshotId,
  };
}
