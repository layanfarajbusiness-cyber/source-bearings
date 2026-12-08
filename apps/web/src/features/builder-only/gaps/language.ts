/**
 * The words the Gaps destination uses, in one place.
 *
 * Wording is a correctness concern here rather than a stylistic one. "Broken"
 * and "not established" are different claims; "unused" and "nothing was found
 * calling this" are different claims; "unreachable" and "no inbound path was
 * established" are different claims. Scattering these across components is how
 * two of them end up disagreeing, and the one that overstates is the one that
 * sends somebody to change working code.
 *
 * Every label here is also chosen to be readable without colour. The interface
 * uses tone to reinforce a word that is already there, never to replace one.
 */
import type {
  GapCategory,
  GapClassification,
  GapLifecycleState,
  GapPriorityGroup,
  ReconciliationFieldStatus,
  ReconciliationStatus,
} from '@procli/contracts';
import type { DuplicationClassification } from '@procli/contracts';

export const CLASSIFICATION_LABEL: Readonly<Record<GapClassification, string>> = {
  CONFIRMED_DEFECT: 'Confirmed defect',
  PROBABLE_CONCERN: 'Probable concern',
  INFORMATIONAL: 'Informational',
  ANALYSIS_LIMITATION: 'Analysis limitation',
};

export const CLASSIFICATION_MEANING: Readonly<Record<GapClassification, string>> = {
  CONFIRMED_DEFECT:
    'The source references something that is missing, contradictory or structurally invalid, and the evidence proves it.',
  PROBABLE_CONCERN:
    'The evidence suggests a problem. Static analysis cannot prove what was intended or what happens at run time.',
  INFORMATIONAL:
    'A fact worth knowing that may well be deliberate. Nothing here says it is wrong.',
  ANALYSIS_LIMITATION:
    'Source Bearings could not finish this part of the analysis. This is not a problem found in your application.',
};

export const PRIORITY_GROUP_LABEL: Readonly<Record<GapPriorityGroup, string>> = {
  NEEDS_ATTENTION: 'Needs attention',
  WORTH_REVIEWING: 'Worth reviewing',
  INFORMATIONAL: 'Informational',
  NEEDS_MORE_EVIDENCE: 'Source Bearings needs more evidence',
  RESOLVED_SINCE_PREVIOUS: 'Resolved since the previous snapshot',
};

export const PRIORITY_GROUP_PURPOSE: Readonly<Record<GapPriorityGroup, string>> = {
  NEEDS_ATTENTION: 'Evidence proves something is wrong. Start here.',
  WORTH_REVIEWING: 'Something looks wrong and the source does not settle it.',
  INFORMATIONAL: 'True, and quite possibly intended. Worth knowing, not worth fixing.',
  NEEDS_MORE_EVIDENCE:
    'Source Bearings could not complete this analysis. Nothing here is a statement about your application.',
  RESOLVED_SINCE_PREVIOUS:
    'Present in the previous analysed commit and not in this one, with coverage strong enough to say so.',
};

export const CATEGORY_LABEL: Readonly<Record<GapCategory, string>> = {
  BROKEN_REFERENCE: 'Broken reference',
  REACHABILITY: 'Reachability',
  BROKEN_EXPERIENCE: 'Broken experience',
  FRONTEND_EXPECTATION: 'Frontend expectation',
  BACKEND_OBSERVATION: 'Backend observation',
  CONTRACT_MISMATCH: 'Contract mismatch',
  MISSING_STATE: 'Missing state',
  DUPLICATION: 'Duplication',
  ANALYSIS_LIMITATION: 'Analysis limitation',
};

export const LIFECYCLE_LABEL: Readonly<Record<GapLifecycleState, string>> = {
  NEW: 'New',
  CONTINUING: 'Still present',
  CHANGED: 'Changed',
  RESOLVED: 'Gone',
  UNAVAILABLE_FOR_COMPARISON: 'Cannot be compared',
};

export const LIFECYCLE_MEANING: Readonly<Record<GapLifecycleState, string>> = {
  NEW: 'Not present in the previous analysed commit.',
  CONTINUING: 'Present in the previous analysed commit, unchanged.',
  CHANGED: 'Present before, and what it affects or how strongly it is claimed has changed.',
  RESOLVED:
    'Present before and not now. The newer analysis covered at least as much, so its absence means something.',
  UNAVAILABLE_FOR_COMPARISON:
    'The two commits cannot be compared — there is no earlier one, the analyzer changed, or the newer analysis covered less.',
};

export const RECONCILIATION_STATUS_LABEL: Readonly<Record<ReconciliationStatus, string>> = {
  MATCHED: 'Matched',
  PARTIALLY_MATCHED: 'Partly matched',
  FRONTEND_REQUIREMENT_UNMATCHED: 'Nothing answers this request',
  BACKEND_CAPABILITY_UNUSED: 'No evidenced frontend caller',
  CONFLICTING_CONTRACT: 'The two sides disagree',
  AMBIGUOUS: 'More than one thing could be meant',
  UNAVAILABLE: 'One side could not be established',
};

export const FIELD_STATUS_LABEL: Readonly<Record<ReconciliationFieldStatus, string>> = {
  MATCHED: 'Matched',
  MISSING_ON_BACKEND: 'Not accepted by the back end',
  MISSING_ON_FRONTEND: 'Not sent by the front end',
  RENAMED: 'Renamed on the way',
  TYPE_CONFLICT: 'Different types',
  CONSTRAINT_CONFLICT: 'Different rules',
  UNRESOLVED: 'Could not be followed',
  UNAVAILABLE: 'Not established',
};

export const DUPLICATION_LABEL: Readonly<Record<DuplicationClassification, string>> = {
  EXACT_DUPLICATE: 'Exact duplicate',
  STRONG_DUPLICATE_CANDIDATE: 'Strong duplicate candidate',
  SIMILAR_PATTERN: 'Similar pattern',
  INTENTIONAL_REUSE: 'The same thing, used twice',
  UNAVAILABLE: 'Could not be compared',
};

export const DUPLICATION_MEANING: Readonly<Record<DuplicationClassification, string>> = {
  EXACT_DUPLICATE:
    'Defined separately, and structurally identical. This is the only duplication Source Bearings presents as confirmed.',
  STRONG_DUPLICATE_CANDIDATE:
    'Most of the structure and behaviour match, and real differences remain. Advisory.',
  SIMILAR_PATTERN:
    'A useful resemblance. Consolidating may well be the wrong thing to do. Advisory.',
  INTENTIONAL_REUSE:
    'One definition, referenced in more than one place. Nothing is duplicated here.',
  UNAVAILABLE: 'These could not be compared reliably.',
};

/**
 * A limitation code in words.
 *
 * Codes reach the interface from six analyzers and from the canonical model
 * below them, and a reader should never be shown one raw. Anything not named
 * here falls back to a sentence that says what a code *is* rather than
 * pretending to translate it — which is honest, and visible enough that
 * somebody adds the missing entry.
 */
const LIMITATION_WORDS: Readonly<Record<string, string>> = {
  REACHABILITY_LIMITED_BY_NAVIGATION_COVERAGE:
    'Somewhere in this application a destination is decided while the application is running, so no route can be proven unreachable.',
  FRONTEND_CALLERS_NOT_FULLY_ANALYSED:
    'Not every caller could be read, so "nothing calls this" means "nothing that was analysed calls this".',
  COVERAGE_REGRESSED_SINCE_PREVIOUS_SNAPSHOT:
    'This analysis covered less than the previous one, so a finding that is no longer listed has not necessarily been fixed.',
  EXTRACTOR_VERSION_CHANGED_BETWEEN_SNAPSHOTS:
    'The analyzer changed between these two commits, so what counts as a finding changed too. They are not compared.',
  NO_PREVIOUS_SNAPSHOT_TO_COMPARE:
    'This is the first analysed commit for this project, so nothing here says what changed.',
  DUPLICATION_COMPARISON_BOUNDED:
    'Duplication comparison stopped at its limit, so there may be more than is shown.',
  GAP_ANALYSIS_STOPPED_AT_ITS_LIMIT:
    'The analysis stopped at its own limit. What is shown is a part of what there is, not all of it.',
  GAP_ANALYSIS_NOT_RUN_FOR_THIS_SNAPSHOT:
    'No gap analysis has been run for this commit, so nothing on this page describes it.',
  NO_DECLARED_REQUEST_SHAPE_IN_THIS_HANDLER:
    'This handler does not state what shape it accepts, so its fields could not be compared with anything.',
  FRONTEND_REQUEST_READ_FROM_THE_RECONSTRUCTED_FORM:
    'The fields this page sends were read from the form on it rather than followed through the code.',
  FRONTEND_REQUEST_NOT_ESTABLISHED:
    'What this page sends could not be established, so the fields beside it are not missing — they are uncompared.',
  BACKEND_CONTRACT_NOT_ESTABLISHED:
    'What this endpoint accepts could not be established, so the fields beside it are not rejected — they are uncompared.',
  BACKEND_RESPONSE_NOT_ESTABLISHED:
    'What this endpoint returns could not be established.',
  STATES_READ_FROM_RECONSTRUCTED_PAGES_ONLY:
    'States were read from the reconstructed page. A state drawn by a layout or a framework boundary would not be seen.',
  NAVIGATION_READ_FROM_EVIDENCED_CONTROLS_ONLY:
    'Navigation was read from the controls that could be reconstructed. A link Source Bearings could not read would not appear.',
  ACCESS_CHECKS_READ_FROM_EVIDENCED_RELATIONSHIPS_ONLY:
    'Access checks were read from the relationships the extractor established. A check applied some other way would not be seen.',
  REACHED_ONLY_THROUGH_A_WRITTEN_DOWN_JOURNEY:
    'The only path found to this page comes from a journey somebody wrote down rather than from the source.',
  NO_ENTRY_POINT_ESTABLISHED:
    'No place a person can start was established, so nothing can be said about what is reachable from one.',
};

export function limitationInWords(code: string): string {
  const known = LIMITATION_WORDS[code];
  if (known) return known;

  if (code.endsWith('_NOT_COVERED')) {
    const domain = code.replace(/_NOT_COVERED$/, '').toLowerCase().replace(/_/g, ' ');
    return `${domain} was not analysed for this commit, so any claim resting on it is weaker than it looks.`;
  }

  if (code.endsWith('_PARTIALLY_COVERED')) {
    const domain = code.replace(/_PARTIALLY_COVERED$/, '').toLowerCase().replace(/_/g, ' ');
    return `Only part of ${domain} was analysed for this commit.`;
  }

  // Deliberately unflattering, and deliberately visible. An untranslated code
  // is a gap in this table rather than a fact about the application, and it
  // should read that way to whoever sees it.
  return `Source Bearings recorded a limitation it has no plain-language wording for yet (${code}).`;
}
