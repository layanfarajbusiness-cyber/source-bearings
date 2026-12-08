/**
 * Measuring whether a finding is true, and whether the true ones were found.
 *
 * Both numbers are gated, and the reason is the one the graph and data-flow
 * harnesses beside this file already learned the hard way: **an analyzer that
 * finds nothing has perfect precision.** It reports no false defect because it
 * reports no defect, and under a precision-only gate it scores 1.00 and ships.
 * For this phase the failure would be quieter still, because an empty Gaps
 * page reads as an application with nothing wrong with it — which is the most
 * flattering wrong answer a diagnostic product can give.
 *
 * So recall is gated too, and four counts are gated at zero and reported as
 * raw numbers rather than folded into a ratio, because a ratio hides them:
 *
 * - **False positives.** A finding the corpus says must not exist.
 * - **Unknowns misclassified as defects.** The single most expensive error
 *   this product can make, and the reason the whole phase exists. It gets its
 *   own count so it can never be averaged away against a good week elsewhere.
 * - **Duplicated findings.** Two rows for one problem. A root-cause grouper
 *   that has stopped working scores well on everything else.
 * - **Missed findings.** Something the corpus says is there and is not.
 *
 * Expectations are written as identities rather than counts, in a notation an
 * owner can read against the fixture beside it:
 *
 *     'BROKEN_REFERENCE/LINK_TO_MISSING_ROUTE ~ /chekout/review'
 *     'REACHABILITY/NO_INBOUND_PATH_ESTABLISHED ~ Audit log'
 *
 * Counting would say the analysis found two broken references. Naming says
 * which two, which is the only version that catches an analyzer finding the
 * right number of the wrong things.
 */
import type { GapClassification, GapFindingDto, GapFindingGroupDto } from '@procli/contracts';

export interface GapAccuracyBucket {
  readonly expected: number;
  readonly found: number;
  readonly truePositive: number;
  readonly falsePositive: number;
  readonly falseNegative: number;
  /** TP / (TP + FP), and 1 when nothing was asserted. Never gated alone. */
  readonly precision: number;
  /** TP / (TP + FN), and 1 when nothing was expected. Gated. */
  readonly recall: number;
}

export type GapDimension =
  | 'CONFIRMED_DEFECTS'
  | 'PROBABLE_CONCERNS'
  | 'INFORMATIONAL'
  | 'RECONCILIATION'
  | 'DUPLICATION'
  | 'REACHABILITY';

export const GAP_DIMENSIONS = [
  'CONFIRMED_DEFECTS',
  'PROBABLE_CONCERNS',
  'INFORMATIONAL',
  'RECONCILIATION',
  'DUPLICATION',
  'REACHABILITY',
] as const satisfies readonly GapDimension[];

export interface GapCorpusExpectation {
  /**
   * The dimensions whose lists below name *everything* that should be found.
   *
   * Precision is only as strong as this. A dimension left out is scored
   * against its `absent` list alone, so the number it produces says "we did
   * not make the mistakes we thought of" rather than "we asserted nothing the
   * source does not support". Naming a dimension here makes every unexpected
   * finding in it count against precision.
   */
  readonly exhaustive?: readonly GapDimension[];
  /** Findings that must be present, as `CATEGORY/SUBCATEGORY ~ needle`. */
  readonly present?: readonly string[];
  /** Findings that must NOT be present, in the same notation. */
  readonly absent?: readonly string[];
}

export interface GapAccuracyScore {
  readonly buckets: Readonly<Record<GapDimension, GapAccuracyBucket>>;
  /** Findings the corpus forbade and that were asserted anyway. */
  readonly falsePositives: readonly string[];
  /** Findings the corpus expected that are nowhere in the result. */
  readonly falseNegatives: readonly string[];
  /**
   * Findings whose evidence is an unresolved reference and whose
   * classification is nevertheless a confirmed defect.
   *
   * Computed from the findings rather than from the corpus, so it catches an
   * analyzer nobody wrote an expectation for. Gated at zero.
   */
  readonly unknownsCalledDefects: readonly string[];
  /** Two rows for one problem: one root cause appearing as several groups. */
  readonly duplicatedFindings: readonly string[];
  readonly offences: readonly string[];
}

/** A finding's identity in the corpus's notation. */
export function findingIdentity(finding: GapFindingDto): string {
  return `${finding.category}/${finding.subcategory} ~ ${finding.title}`;
}

/** Whether a finding matches one of the corpus's `CATEGORY/SUB ~ needle` lines. */
function matches(finding: GapFindingDto, entry: string): boolean {
  const [kinds, needle] = entry.split('~').map((part) => part.trim());
  if (kinds === undefined) return false;

  const [category, subcategory] = kinds.split('/').map((part) => part.trim());
  if (finding.category !== category) return false;
  if (subcategory !== undefined && subcategory.length > 0 && finding.subcategory !== subcategory) {
    return false;
  }

  if (needle === undefined || needle.length === 0) return true;

  // Matched against what a reader sees, not against an id. A corpus entry that
  // named a fingerprint would have to be rewritten every time a subject id
  // changed, and nobody would be able to check it against the fixture.
  return (
    finding.title.includes(needle) ||
    finding.primarySubject.humanName.includes(needle) ||
    finding.impacts.some((impact) => impact.humanName.includes(needle))
  );
}

const DIMENSION_OF: Readonly<Record<string, GapDimension>> = {
  BROKEN_REFERENCE: 'CONFIRMED_DEFECTS',
  BROKEN_EXPERIENCE: 'CONFIRMED_DEFECTS',
  REACHABILITY: 'REACHABILITY',
  FRONTEND_EXPECTATION: 'RECONCILIATION',
  CONTRACT_MISMATCH: 'RECONCILIATION',
  BACKEND_OBSERVATION: 'INFORMATIONAL',
  MISSING_STATE: 'PROBABLE_CONCERNS',
  DUPLICATION: 'DUPLICATION',
  ANALYSIS_LIMITATION: 'INFORMATIONAL',
};

function dimensionOf(finding: GapFindingDto): GapDimension {
  return DIMENSION_OF[finding.category] ?? 'INFORMATIONAL';
}

function dimensionOfEntry(entry: string): GapDimension {
  const category = entry.split('~')[0]?.split('/')[0]?.trim() ?? '';
  return DIMENSION_OF[category] ?? 'INFORMATIONAL';
}

const EMPTY: GapAccuracyBucket = {
  expected: 0,
  found: 0,
  truePositive: 0,
  falsePositive: 0,
  falseNegative: 0,
  precision: 1,
  recall: 1,
};

/**
 * Scores one analysis against the corpus's expectations.
 *
 * The three cross-cutting counts — false positives, unknowns called defects
 * and duplicated findings — are computed over the whole result rather than per
 * dimension, because each of them is a failure of the system rather than of
 * one analyzer, and dividing them between analyzers is how they stop being
 * noticed.
 */
export function scoreGapAnalysis(input: {
  readonly findings: readonly GapFindingDto[];
  readonly groups: readonly GapFindingGroupDto[];
  readonly expect: GapCorpusExpectation;
}): GapAccuracyScore {
  const present = input.expect.present ?? [];
  const absent = input.expect.absent ?? [];
  const exhaustive = new Set(input.expect.exhaustive ?? []);

  const falseNegatives = present.filter(
    (entry) => !input.findings.some((finding) => matches(finding, entry)),
  );

  const forbidden = absent.filter((entry) =>
    input.findings.some((finding) => matches(finding, entry)),
  );

  // In an exhaustive dimension, anything found and not expected is a false
  // positive — which is what the word precision is supposed to mean.
  const unexpected = input.findings.filter((finding) => {
    if (!exhaustive.has(dimensionOf(finding))) return false;
    return !present.some((entry) => matches(finding, entry));
  });

  const falsePositives = [
    ...forbidden,
    ...unexpected.map((finding) => findingIdentity(finding)),
  ];

  /**
   * The failure this whole phase exists to prevent.
   *
   * A finding whose own limitation codes say the evidence could not be
   * followed, carrying the strongest classification the product has. Checked
   * against the findings themselves rather than against a corpus entry, so it
   * catches an analyzer nobody thought to write an expectation for.
   */
  const unknownsCalledDefects = input.findings
    .filter(
      (finding) =>
        finding.classification === 'CONFIRMED_DEFECT' &&
        (finding.derivation === 'UNKNOWN' ||
          finding.limitationCodes.some(
            (code) => code.endsWith('_NOT_COVERED') || code.endsWith('_PARTIALLY_COVERED'),
          )),
    )
    .map((finding) => findingIdentity(finding));

  /**
   * The same problem reported twice.
   *
   * Counted over *findings*, not over groups. Counting groups per root cause
   * was the first version of this and it could never fire: the grouper keys
   * groups on exactly that fingerprint, so the count was one by construction —
   * a gate that asserted the grouper had used a `Map`.
   *
   * What actually goes wrong is a finding appearing in more than one group, or
   * two findings with one fingerprint reaching the catalogue at all. Either
   * means the reader is told about one problem twice, which is the thing the
   * root-cause layer exists to prevent.
   */
  const seenFindings = new Map<string, number>();
  for (const group of input.groups) {
    for (const finding of [group.primary, ...group.supporting]) {
      seenFindings.set(finding.fingerprint, (seenFindings.get(finding.fingerprint) ?? 0) + 1);
    }
  }

  const emitted = new Map<string, number>();
  for (const finding of input.findings) {
    emitted.set(finding.fingerprint, (emitted.get(finding.fingerprint) ?? 0) + 1);
  }

  const duplicatedFindings = [
    ...[...seenFindings.entries()]
      .filter(([, count]) => count > 1)
      .map(([fingerprint, count]) => `${fingerprint} appears in ${String(count)} groups`),
    ...[...emitted.entries()]
      .filter(([, count]) => count > 1)
      .map(([fingerprint, count]) => `${fingerprint} was emitted ${String(count)} times`),
  ];

  const buckets = Object.fromEntries(
    GAP_DIMENSIONS.map((dimension) => {
      const expectedHere = present.filter((entry) => dimensionOfEntry(entry) === dimension);
      const foundHere = input.findings.filter((finding) => dimensionOf(finding) === dimension);

      const truePositive = expectedHere.filter((entry) =>
        foundHere.some((finding) => matches(finding, entry)),
      ).length;

      const falsePositive = exhaustive.has(dimension)
        ? foundHere.filter((finding) => !expectedHere.some((entry) => matches(finding, entry)))
            .length
        : absent.filter(
            (entry) =>
              dimensionOfEntry(entry) === dimension &&
              foundHere.some((finding) => matches(finding, entry)),
          ).length;

      const denominator = truePositive + falsePositive;

      return [
        dimension,
        {
          ...EMPTY,
          expected: expectedHere.length,
          found: foundHere.length,
          truePositive,
          falsePositive,
          falseNegative: expectedHere.length - truePositive,
          precision: denominator === 0 ? 1 : truePositive / denominator,
          recall: expectedHere.length === 0 ? 1 : truePositive / expectedHere.length,
        },
      ];
    }),
  ) as Record<GapDimension, GapAccuracyBucket>;

  const offences = [
    ...falseNegatives.map((entry) => `expected and not found: ${entry}`),
    ...falsePositives.map((entry) => `asserted and must not exist: ${entry}`),
    ...unknownsCalledDefects.map((entry) => `unknown reported as a defect: ${entry}`),
    ...duplicatedFindings.map((entry) => `one cause reported more than once: ${entry}`),
  ];

  return {
    buckets,
    falsePositives,
    falseNegatives,
    unknownsCalledDefects,
    duplicatedFindings,
    offences,
  };
}

/**
 * The share of findings carrying each classification.
 *
 * Reported rather than gated. It is the number a reader of the accuracy report
 * checks to see whether the analyzers have started calling everything a
 * defect, and it means nothing as a threshold — an application really can have
 * no confirmed defects.
 */
export function classificationMix(
  findings: readonly GapFindingDto[],
): Record<GapClassification, number> {
  const mix: Record<GapClassification, number> = {
    CONFIRMED_DEFECT: 0,
    PROBABLE_CONCERN: 0,
    INFORMATIONAL: 0,
    ANALYSIS_LIMITATION: 0,
  };

  for (const finding of findings) mix[finding.classification] += 1;

  return mix;
}
