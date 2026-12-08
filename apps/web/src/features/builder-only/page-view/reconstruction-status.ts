import type { PageReconstructionResult, StaticPageModel } from '@procli/contracts';

/**
 * Why there is, or is not, a page on this screen.
 *
 * "Could not analyse" and "there is nothing here" are the two answers this
 * product must never let a reader confuse, and they are one blank rectangle
 * apart. A route whose page file is missing from the snapshot, a route whose
 * component would not parse, a route the extraction pass ran out of time
 * before reaching, and a route whose page genuinely draws nothing all produce
 * the same absence — so each one gets its own named state, its own sentence,
 * and its own tone.
 *
 * The sentences are written for someone who does not read code. They say what
 * Source Bearings did, what it did not, and what would change the answer, because a
 * reader who cannot act on a status will eventually stop reading them.
 */
export type ReconstructionState =
  | 'RECONSTRUCTED'
  | 'PARTIAL'
  | 'NO_VISUAL_OUTPUT'
  | 'NO_PAGE_FILE'
  | 'NOT_EXTRACTED'
  | 'EXTRACTION_FAILED'
  | 'NOT_RENDERABLE'
  | 'LEGACY_RECONSTRUCTION'
  | 'EXTRACTION_PENDING'
  | 'BUDGET_EXHAUSTED'
  | 'PARSE_FAILED'
  | 'UNSUPPORTED_SYNTAX'
  | 'STALE_SNAPSHOT'
  | 'SOURCE_UNAVAILABLE'
  | 'UNAUTHORIZED_SOURCE'
  | 'REQUEST_FAILED';

export type ReconstructionTone = 'OK' | 'PARTIAL' | 'BLOCKED';

export interface ReconstructionStatus {
  readonly state: ReconstructionState;
  readonly tone: ReconstructionTone;
  readonly title: string;
  readonly detail: string;
  /** True when a replica should be drawn at all. */
  readonly drawsReplica: boolean;
  readonly limitationCodes: readonly string[];
}

/** What the caller knows about this route before the model is consulted. */
export interface ReconstructionInput {
  readonly model?: StaticPageModel;
  /**
   * The outcome the backend stored for this route.
   *
   * Authoritative whenever present: the reason a page is missing is a stored
   * fact, not something to reconstruct from a status code.
   */
  readonly outcome?: Pick<
    PageReconstructionResult,
    'status' | 'reason' | 'retryable' | 'legacyExtractor' | 'limitationCodes'
  >;
  /** The route has no `page` file in the analysed snapshot. */
  readonly hasPageFile?: boolean;
  /** A page-model read that did not come back `OK`. */
  readonly failure?: 'NOT_FOUND' | 'UNAUTHORIZED' | 'SOURCE_UNAVAILABLE' | 'REQUEST_FAILED';
  /** The pass that built this snapshot deferred some routes, including possibly this one. */
  readonly extractionPending?: boolean;
  /** This route was named as deferred by the extraction pass. */
  readonly deferredByBudget?: boolean;
  /** The reader is looking at a commit older than the project's latest analysis. */
  readonly staleSnapshot?: boolean;
}

const NEVER_AN_EMPTY_PAGE =
  'A page is not drawn, rather than drawn empty. An empty page and a page Source Bearings could not read look identical on screen, and only one of them would be true here.';

function status(
  state: ReconstructionState,
  tone: ReconstructionTone,
  title: string,
  detail: string,
  drawsReplica: boolean,
  limitationCodes: readonly string[] = [],
): ReconstructionStatus {
  return { state, tone, title, detail, drawsReplica, limitationCodes };
}

export function reconstructionStatus(input: ReconstructionInput): ReconstructionStatus {
  if (input.failure === 'UNAUTHORIZED') {
    return status(
      'UNAUTHORIZED_SOURCE',
      'BLOCKED',
      'You are not permitted to see this route’s page',
      'Source Bearings may hold a reconstruction of this route, but your role does not include reading it. Nothing here says whether the page exists.',
      false,
    );
  }

  if (input.failure === 'SOURCE_UNAVAILABLE') {
    return status(
      'SOURCE_UNAVAILABLE',
      'BLOCKED',
      'The source behind this page is no longer readable',
      'The commit this reconstruction was pinned to can no longer be read, so neither the page nor the evidence behind it can be shown.',
      false,
    );
  }

  if (input.failure === 'REQUEST_FAILED') {
    return status(
      'REQUEST_FAILED',
      'BLOCKED',
      'This route’s page could not be loaded',
      `Source Bearings could not fetch the reconstruction for this route. ${NEVER_AN_EMPTY_PAGE}`,
      false,
    );
  }

  const outcome = input.outcome;
  if (outcome && !input.model) {
    const fromOutcome = statusForMissingPage(outcome);
    if (fromOutcome) return fromOutcome;
  }

  if (input.hasPageFile === false) {
    return status(
      'NO_PAGE_FILE',
      'BLOCKED',
      'This route has no page file at this commit',
      'The route exists in the application, and the file that would draw it is not in the analysed snapshot. There is nothing to reconstruct, which is different from a page with nothing on it.',
      false,
      ['PAGE_FILE_NOT_IN_SNAPSHOT'],
    );
  }

  if (!input.model) {
    if (input.deferredByBudget) {
      return status(
        'BUDGET_EXHAUSTED',
        'PARTIAL',
        'This route was not reached before the analysis budget ran out',
        'Page reconstruction is bounded so one repository cannot consume a scan. This route is pending rather than unreadable; a further pass over the same commit reaches it.',
        false,
        ['PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET'],
      );
    }

    if (input.extractionPending) {
      return status(
        'EXTRACTION_PENDING',
        'PARTIAL',
        'Page reconstruction for this commit is not finished',
        'Some routes in this snapshot still have no reconstruction. This may be one of them.',
        false,
      );
    }

    return status(
      'NOT_EXTRACTED',
      'BLOCKED',
      'This route’s page was not reconstructed',
      `Source Bearings has no reconstruction of this route at the analysed commit. ${NEVER_AN_EMPTY_PAGE}`,
      false,
    );
  }

  const model = input.model;
  const limitations = model.limitations ?? [];

  if (limitations.includes('PAGE_FILE_DID_NOT_PARSE') || limitations.includes('FILE_DID_NOT_PARSE')) {
    return status(
      'PARSE_FAILED',
      'PARTIAL',
      'Part of this page could not be read as code',
      'One or more of the files behind this route could not be parsed, so what they draw is shown as an unresolved region rather than guessed at. Everything else on this page was still established.',
      true,
      limitations.filter((code) => code.endsWith('DID_NOT_PARSE')),
    );
  }

  if ((model.roots ?? []).length === 0) {
    return status(
      'NO_VISUAL_OUTPUT',
      'BLOCKED',
      'Nothing about this page’s structure could be established',
      `The route was found and its page file was read, and no element in it could be resolved. ${NEVER_AN_EMPTY_PAGE}`,
      false,
      limitations,
    );
  }

  if (limitations.includes('NO_DEFAULT_EXPORT_COMPONENT')) {
    return status(
      'UNSUPPORTED_SYNTAX',
      'PARTIAL',
      'This page is written in a shape Source Bearings cannot fully follow',
      'The App Router convention did not lead to a component this analysis can read. What could be established is drawn; the rest is marked unresolved.',
      true,
      ['NO_DEFAULT_EXPORT_COMPONENT'],
    );
  }

  if (outcome?.legacyExtractor) {
    return status(
      'LEGACY_RECONSTRUCTION',
      'PARTIAL',
      'Preview created with an earlier renderer',
      'This page was reconstructed by a previous version of Source Bearings, which drew layouts beside the page rather than around it. A new scan of this commit rebuilds it with the current renderer.',
      true,
      limitations,
    );
  }

  if (input.staleSnapshot) {
    return status(
      'STALE_SNAPSHOT',
      'PARTIAL',
      'This reconstruction is from an older commit',
      'You are looking at a snapshot that is not the project’s most recent analysis. The page below is accurate to the commit it was built from, not to the branch as it stands now.',
      true,
      limitations,
    );
  }

  if (outcome?.status === 'RECONSTRUCTED' || (model.derivation === 'PROVEN' && limitations.length === 0)) {
    return status(
      'RECONSTRUCTED',
      'OK',
      'Reconstructed from source',
      'Every element below was established from the files at this commit.',
      true,
    );
  }

  return status(
    'PARTIAL',
    'PARTIAL',
    'Reconstructed from source, with parts unresolved',
    'Most of this page was established from source. What could not be is left visible and labelled rather than filled in or dropped.',
    true,
    limitations,
  );
}

/**
 * The stored reason a route has no page, in the reader's words.
 *
 * Undefined for an outcome this screen has no sentence for, which falls back
 * to the generic "not reconstructed" rather than guessing.
 */
function statusForMissingPage(
  outcome: NonNullable<ReconstructionInput['outcome']>,
): ReconstructionStatus | undefined {
  switch (outcome.reason) {
    case 'EXTRACTION_DEFERRED':
      return status(
        'BUDGET_EXHAUSTED',
        'PARTIAL',
        'This route was not reached before the analysis budget ran out',
        'Page reconstruction is bounded so one repository cannot consume a scan. This route is pending rather than unreadable; a further pass over the same commit reaches it.',
        false,
        ['PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET'],
      );
    case 'PAGE_FILE_MISSING':
      return status(
        'NO_PAGE_FILE',
        'BLOCKED',
        'This route has no page file at this commit',
        'The route exists in the application, and the file that would draw it is not in the analysed snapshot. There is nothing to reconstruct, which is different from a page with nothing on it.',
        false,
        ['PAGE_FILE_NOT_IN_SNAPSHOT'],
      );
    case 'EXTRACTION_FAILED':
      return status(
        'EXTRACTION_FAILED',
        'BLOCKED',
        'Source Bearings could not reconstruct this page',
        `Reading this route’s source stopped with an error inside Source Bearings, so no page was built. That is a limit of the analysis, not a finding about the application. ${NEVER_AN_EMPTY_PAGE}`,
        false,
        [...outcome.limitationCodes],
      );
    case 'NO_VISUAL_OUTPUT':
      return status(
        'NO_VISUAL_OUTPUT',
        'BLOCKED',
        'Nothing about this page’s structure could be established',
        `The route was found and its page file was read, and no element in it could be resolved. ${NEVER_AN_EMPTY_PAGE}`,
        false,
        [...outcome.limitationCodes],
      );
    case 'NOT_RENDERABLE_ROUTE':
      return status(
        'NOT_RENDERABLE',
        'BLOCKED',
        'This route does not draw a page of its own',
        'Layouts, templates and state files are drawn inside the pages that use them, and API routes draw nothing. Open one of those pages to see this file in place.',
        false,
      );
    case 'NOT_ATTEMPTED':
      return status(
        'NOT_EXTRACTED',
        'BLOCKED',
        'This route’s page has not been reconstructed yet',
        `The analysis of this commit predates page reconstruction for this route. A new scan builds it. ${NEVER_AN_EMPTY_PAGE}`,
        false,
      );
    case 'SNAPSHOT_MISSING':
      return status(
        'NOT_EXTRACTED',
        'BLOCKED',
        'This project has no analysed commit yet',
        'Page reconstruction runs as part of a scan. Once a commit is analysed, its pages appear here.',
        false,
      );
    default:
      return undefined;
  }
}
