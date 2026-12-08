/**
 * Deciding how much a finding is worth worrying about, and in what order.
 *
 * Two separate questions, deliberately kept apart. *Classification* is how
 * well established the claim is — a proven broken reference, a suggestion, an
 * observation, or an admission that Procli could not finish. *Priority* is
 * what a reader should do about it. They are different because a confidently
 * established observation ("nothing in this snapshot calls this endpoint") is
 * strong evidence of something that may well be entirely fine.
 *
 * Neither is ever derived from a file name, a folder, a word in a label or how
 * alarming something sounds. A file called `legacy-checkout.ts` is not more
 * broken than one called `checkout.ts`, and a product that implies it is will
 * be wrong in public.
 */
import type {
  GapCategory,
  GapClassification,
  GapFindingDto,
  GapPriorityGroup,
  GapSubcategory,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
} from '@procli/contracts';

/**
 * The classification each subcategory is allowed to claim, at most.
 *
 * A ceiling rather than a value: an analyzer may report something weaker than
 * this when its own evidence is weaker, and may never report something
 * stronger. That direction is the whole safety property — the table is read
 * as "this kind of finding can at best be a confirmed defect", so a
 * misbehaving analyzer degrades into over-caution rather than into a false
 * accusation.
 */
const CEILING: Readonly<Record<GapSubcategory, GapClassification>> = {
  /* Broken references. Each of these means the source names a destination and
   * the destination is established not to exist. That is a defect. */
  LINK_TO_MISSING_ROUTE: 'CONFIRMED_DEFECT',
  REDIRECT_TO_MISSING_ROUTE: 'CONFIRMED_DEFECT',
  MISSING_IMPORT_TARGET: 'CONFIRMED_DEFECT',
  FORM_ACTION_TARGET_MISSING: 'CONFIRMED_DEFECT',
  SERVER_ACTION_MISSING: 'CONFIRMED_DEFECT',
  ROUTE_HANDLER_MISSING: 'CONFIRMED_DEFECT',
  INTERNAL_API_TARGET_MISSING: 'CONFIRMED_DEFECT',
  JOURNEY_TRANSITION_TARGET_MISSING: 'CONFIRMED_DEFECT',
  DATA_FLOW_SUBJECT_MISSING: 'CONFIRMED_DEFECT',
  REMOVED_SUBJECT_STILL_REFERENCED: 'CONFIRMED_DEFECT',
  CONTRADICTORY_RELATIONSHIP: 'CONFIRMED_DEFECT',
  DUPLICATE_ROUTE_OWNERSHIP: 'CONFIRMED_DEFECT',

  /* Reachability. Only the proven case is a defect, and it needs a complete
   * graph to be proven at all. Everything else is a question. */
  PROVEN_UNREACHABLE_ROUTE: 'CONFIRMED_DEFECT',
  NO_INBOUND_PATH_ESTABLISHED: 'PROBABLE_CONCERN',
  REACHED_ONLY_BY_DECLARATION: 'INFORMATIONAL',
  REACHED_ONLY_THROUGH_UNRESOLVED_TRANSITION: 'PROBABLE_CONCERN',
  REACHABILITY_UNAVAILABLE: 'ANALYSIS_LIMITATION',

  /* Broken experiences. A control wired to something that is established not
   * to exist is a defect; a shape that merely looks wrong is not. */
  ACTION_WITH_BROKEN_TARGET: 'CONFIRMED_DEFECT',
  JOURNEY_ENDS_AT_BROKEN_TRANSITION: 'CONFIRMED_DEFECT',
  CONTROL_HANDLER_UNRESOLVABLE: 'CONFIRMED_DEFECT',
  FORM_WITHOUT_SUBMISSION_PATH: 'CONFIRMED_DEFECT',
  STATE_WITHOUT_EXIT: 'PROBABLE_CONCERN',
  REDIRECT_LOOP: 'CONFIRMED_DEFECT',
  NAVIGATION_CYCLE_BLOCKS_DESTINATION: 'PROBABLE_CONCERN',
  RETRY_WITH_BROKEN_TARGET: 'CONFIRMED_DEFECT',
  SUCCESS_SCREEN_UNREACHABLE: 'PROBABLE_CONCERN',
  DISPLAYED_RESULT_WITH_BROKEN_FLOW: 'PROBABLE_CONCERN',

  /* Frontend expectations. A call to a method and path no handler answers is
   * provable; what a frontend "expects" of a response usually is not. */
  ACTION_WITHOUT_BACKEND_TARGET: 'PROBABLE_CONCERN',
  FIELD_NOT_ACCEPTED_BY_BACKEND: 'PROBABLE_CONCERN',
  REQUIRED_BACKEND_FIELD_ABSENT: 'CONFIRMED_DEFECT',
  RESPONSE_FIELD_NOT_RETURNED: 'PROBABLE_CONCERN',
  OUTCOME_NOT_REPRESENTED_BY_BACKEND: 'PROBABLE_CONCERN',
  UNSUPPORTED_METHOD_OR_PATH: 'CONFIRMED_DEFECT',
  SYNCHRONOUS_EXPECTATION_OF_ASYNC_WORK: 'PROBABLE_CONCERN',
  AUTHENTICATED_CALL_WITHOUT_ACCESS_TRANSITION: 'PROBABLE_CONCERN',

  /* A backend capability nothing calls. Never a defect by default: it may
   * serve a mobile client, a script, a partner or code this run did not read. */
  NO_EVIDENCED_FRONTEND_CALLER: 'INFORMATIONAL',

  /* Contract mismatches. Both sides are established, and they disagree. */
  METHOD_MISMATCH: 'CONFIRMED_DEFECT',
  PATH_MISMATCH: 'CONFIRMED_DEFECT',
  FIELD_NAME_MISMATCH: 'PROBABLE_CONCERN',
  FIELD_TYPE_MISMATCH: 'CONFIRMED_DEFECT',
  FIELD_REQUIREDNESS_MISMATCH: 'CONFIRMED_DEFECT',
  ENUM_VALUE_MISMATCH: 'PROBABLE_CONCERN',
  VALIDATION_CONSTRAINT_MISMATCH: 'PROBABLE_CONCERN',
  REQUEST_ENCODING_MISMATCH: 'PROBABLE_CONCERN',
  RESPONSE_FIELD_MISMATCH: 'PROBABLE_CONCERN',
  STATUS_MISMATCH: 'PROBABLE_CONCERN',
  SYNCHRONY_MISMATCH: 'PROBABLE_CONCERN',
  ACCESS_EXPECTATION_MISMATCH: 'PROBABLE_CONCERN',

  /* Missing states. Never confirmed: an application may legitimately choose
   * not to draw a state, and "every page needs a loading state" is a design
   * opinion rather than a finding. */
  ERROR_RESPONSE_WITHOUT_PRESENTATION: 'PROBABLE_CONCERN',
  VALIDATION_REJECTION_WITHOUT_MESSAGE: 'PROBABLE_CONCERN',
  ASYNC_SUBMISSION_WITHOUT_PENDING_STATE: 'PROBABLE_CONCERN',
  EMPTY_BRANCH_WITHOUT_CONTENT: 'PROBABLE_CONCERN',
  RETRY_WITHOUT_TARGET: 'PROBABLE_CONCERN',
  PERMISSION_DENIAL_WITHOUT_STATE: 'PROBABLE_CONCERN',

  /* Duplication.
   *
   * None of these is ever a confirmed defect, including the exact one, and
   * that is a deliberate reading of what "confirmed defect" means here: the
   * source references something missing, contradictory or structurally
   * invalid. Two identical validation schemas are none of the three. They are
   * a fact, and whether they should be one schema is a decision only the
   * people who wrote them can make.
   *
   * The confirmation lives where it belongs instead — the duplication
   * candidate itself is classified `EXACT_DUPLICATE`, which is Procli saying
   * "these are definitely the same" without also saying "this is definitely
   * wrong". Filing it as a defect would put duplicated code in the same
   * section as a checkout journey that cannot complete, and a reader told to
   * start with both would learn to start with neither. */
  EXACT_DUPLICATE: 'PROBABLE_CONCERN',
  STRONG_DUPLICATE_CANDIDATE: 'PROBABLE_CONCERN',
  SIMILAR_PATTERN: 'INFORMATIONAL',

  /* Limitations. */
  DOMAIN_NOT_ANALYSED: 'ANALYSIS_LIMITATION',
  DOMAIN_PARTIALLY_ANALYSED: 'ANALYSIS_LIMITATION',
  COMPARISON_NOT_POSSIBLE: 'ANALYSIS_LIMITATION',
};

const STRENGTH: Readonly<Record<GapClassification, number>> = {
  CONFIRMED_DEFECT: 3,
  PROBABLE_CONCERN: 2,
  INFORMATIONAL: 1,
  ANALYSIS_LIMITATION: 0,
};

/**
 * The strongest classification a subcategory may carry.
 *
 * Exported so an analyzer can ask rather than assume, and so a test can assert
 * the table is complete without reading the table.
 */
export function classificationCeiling(subcategory: GapSubcategory): GapClassification {
  return CEILING[subcategory];
}

/**
 * The classification a finding actually gets.
 *
 * The weaker of what the analyzer proposed and what the subcategory allows,
 * and then weaker still when the coverage it depends on is not complete. That
 * last step is the one that matters: a confirmed broken link rests on having
 * read every route, and a snapshot that read three quarters of them cannot
 * prove a route is missing — it can only say it did not find one.
 */
export function resolveClassification(input: {
  readonly subcategory: GapSubcategory;
  readonly proposed: GapClassification;
  readonly requiredCoverage: readonly KnowledgeDomain[];
  readonly coverage: readonly KnowledgeDomainCoverage[];
}): { classification: GapClassification; limitationCodes: readonly string[] } {
  const ceiling = CEILING[input.subcategory];
  const capped =
    STRENGTH[input.proposed] <= STRENGTH[ceiling] ? input.proposed : ceiling;

  const byDomain = new Map(input.coverage.map((entry) => [entry.domain, entry]));
  const degraded: string[] = [];

  for (const domain of input.requiredCoverage) {
    const entry = byDomain.get(domain);
    // A domain absent from the coverage list is treated as unavailable rather
    // than as available. Coverage is the thing that licenses the claim, and a
    // missing licence is not a licence.
    if (!entry || entry.state === 'UNAVAILABLE') {
      degraded.push(`${domain}_NOT_COVERED`);
    } else if (entry.state === 'PARTIAL') {
      degraded.push(`${domain}_PARTIALLY_COVERED`);
    }
  }

  if (degraded.length === 0) return { classification: capped, limitationCodes: [] };

  // Incomplete coverage cannot make a defect out of a question, so the
  // demotion only ever moves downwards — and it never demotes past
  // `PROBABLE_CONCERN`, because the evidence that was found is still evidence.
  // An informational observation stays informational.
  const demoted: GapClassification =
    capped === 'CONFIRMED_DEFECT' ? 'PROBABLE_CONCERN' : capped;

  return { classification: demoted, limitationCodes: degraded };
}

/**
 * Which of the five sections a group belongs in.
 *
 * Lifecycle wins over classification for exactly one case: a finding that is
 * gone since the previous snapshot belongs under "resolved", whatever it used
 * to be. Everything else follows the classification, because the classification
 * is already the answer to "how much should I trust this?".
 */
export function priorityGroup(finding: GapFindingDto): GapPriorityGroup {
  if (finding.lifecycle === 'RESOLVED') return 'RESOLVED_SINCE_PREVIOUS';

  switch (finding.classification) {
    case 'CONFIRMED_DEFECT':
      return 'NEEDS_ATTENTION';
    case 'PROBABLE_CONCERN':
      return 'WORTH_REVIEWING';
    case 'INFORMATIONAL':
      return 'INFORMATIONAL';
    case 'ANALYSIS_LIMITATION':
      return 'NEEDS_MORE_EVIDENCE';
  }
}

const GROUP_ORDER: readonly GapPriorityGroup[] = [
  'NEEDS_ATTENTION',
  'WORTH_REVIEWING',
  'INFORMATIONAL',
  'NEEDS_MORE_EVIDENCE',
  'RESOLVED_SINCE_PREVIOUS',
];

export function priorityGroupRank(group: GapPriorityGroup): number {
  return GROUP_ORDER.indexOf(group);
}

/**
 * The impact a group has, as a comparable tuple.
 *
 * Every term is something that was counted from evidence. Nothing here is a
 * weighting somebody chose because it felt important, and nothing reads a file
 * name — the ordering has to survive the question "why is this one first?"
 * being asked by somebody who disagrees with the answer.
 */
export interface GapImpactWeight {
  readonly confirmedBrokenPath: number;
  readonly journeys: number;
  readonly routes: number;
  readonly onEntryPath: number;
  readonly dataFlows: number;
  readonly persisted: number;
}

const CONFIRMED_BROKEN_CATEGORIES: readonly GapCategory[] = [
  'BROKEN_REFERENCE',
  'BROKEN_EXPERIENCE',
];

export function impactWeight(input: {
  readonly primary: GapFindingDto;
  readonly routeIds: readonly string[];
  readonly journeyIds: readonly string[];
  readonly dataFlowIds: readonly string[];
  readonly onEntryPath: boolean;
}): GapImpactWeight {
  return {
    confirmedBrokenPath:
      input.primary.classification === 'CONFIRMED_DEFECT' &&
      CONFIRMED_BROKEN_CATEGORIES.includes(input.primary.category)
        ? 1
        : 0,
    journeys: input.journeyIds.length,
    routes: input.routeIds.length,
    onEntryPath: input.onEntryPath ? 1 : 0,
    dataFlows: input.dataFlowIds.length,
    // A problem that survived a commit is more likely to be real than one that
    // appeared with the commit being reviewed, and it is also the one nobody
    // has looked at.
    persisted: input.primary.lifecycle === 'CONTINUING' ? 1 : 0,
  };
}

/** Ordering within a priority group. Descending impact, then by fingerprint. */
export function compareByImpact(
  left: { weight: GapImpactWeight; fingerprint: string },
  right: { weight: GapImpactWeight; fingerprint: string },
): number {
  const terms: (keyof GapImpactWeight)[] = [
    'confirmedBrokenPath',
    'journeys',
    'routes',
    'onEntryPath',
    'dataFlows',
    'persisted',
  ];

  for (const term of terms) {
    const difference = right.weight[term] - left.weight[term];
    if (difference !== 0) return difference;
  }

  // The tie-break is the fingerprint rather than the title, so the order is
  // identical for one snapshot however the wording changes. The determinism
  // gate depends on this.
  return left.fingerprint < right.fingerprint ? -1 : left.fingerprint > right.fingerprint ? 1 : 0;
}
