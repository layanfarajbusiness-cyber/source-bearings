/**
 * Rebuilding every page a snapshot can support, in the run that captured it.
 *
 * This is the only moment the repository archive exists. The provider reads
 * whole archives and has no single-file read, so a page rebuilt later would
 * mean downloading the repository again; a page rebuilt now costs nothing
 * extra beyond the parse. Everything about the shape of this module follows
 * from that one fact.
 *
 * Three properties it has to hold, none of which are about output quality.
 *
 * **Bounded, without a dead end.** A repository can carry thousands of page
 * routes, and reconstructing all of them must not make page extraction the
 * slowest thing in a scan that was already useful without it. The snapshot is
 * parsed once and every route shares that work, so the cost of the thousandth
 * page is the cost of one page rather than one more reading of the repository.
 * What remains is bounded by wall clock, deterministically ordered, and
 * resumable: a route this pass did not reach is named, carried in a resume
 * token, and reached by the next pass. No route is permanently invisible
 * because it sorted late.
 *
 * **Never fatal.** A page that throws costs its own route. The run service
 * calls this after the system model is built and before it commits; an
 * exception escaping here would lose a scan over a component nobody can parse.
 *
 * **Honest about what it did.** The outcome list is as much the product as the
 * models are. Coverage is computed from it, and coverage is what stops the
 * interface rendering a budget-truncated page set as a complete one.
 */
import { safeExcerpt } from '@procli/shared/redaction';
import type {
  EvidenceRef,
  PageSourceExcerpt,
  StaticPageModel,
  StaticPageNode,
} from '@procli/contracts';
import {
  classifyPageModel,
  isPageRouteSubject,
  MAX_PAGE_EXCERPT_CHARS,
  MAX_PAGE_EXCERPT_LINES,
  type StoredPageModel,
  type StoredPageReconstruction,
} from '@procli/domain/application-knowledge';
import type { CanonicalSystemSubject } from '@procli/domain/system-model';

import type { SourceFile } from '../../workspace/extract/shared';
import { createExtractionCache } from './extraction-cache';
import { extractStaticPageModel } from './extract-static-page-model';
import { loadSnapshot } from './source-project';
import {
  PAGE_LIMITATIONS,
  PAGE_MODEL_EXTRACTOR_ID,
  PAGE_MODEL_EXTRACTOR_VERSION,
} from './page-model.constants';
import type { PageModelRequest } from './page-model.types';

/**
 * How long one extraction pass may spend rebuilding pages.
 *
 * A *time* budget rather than a route count, and the difference is the point.
 * The old fixed ceiling of two hundred and fifty routes was not bounding the
 * work, it was hiding it: every route re-parsed the whole repository, so the
 * count was a proxy for a cost that has since been removed. What remains worth
 * bounding is the scan's wall clock, which a time budget bounds directly — and
 * unlike a route count it does not decide in advance that a repository's two
 * thousand and first page is the one nobody may see.
 *
 * Exceeding it defers routes, by name, with a resume token. Nothing becomes
 * permanently invisible.
 */
export const PAGE_MODEL_TIME_BUDGET_MS = 120_000;

/**
 * The most excerpts one page carries.
 *
 * Excerpts dominate a stored page's size, and a page with thousands of them is
 * a page nobody reads all of. Bounding them keeps a two-thousand-route
 * snapshot's storage linear in something a reader would actually open.
 */
export const MAX_EXCERPTS_PER_PAGE = 400;

/** Lines of context kept above and below an evidence range in an excerpt. */
export const PAGE_EXCERPT_CONTEXT_LINES = 5;

export const PAGE_MODEL_LIMITATIONS = {
  NOT_EXTRACTED_WITHIN_BUDGET: 'PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET',
  EXTRACTION_FAILED: 'PAGE_MODEL_EXTRACTION_FAILED',
  EXCERPTS_TRUNCATED: 'PAGE_MODEL_EXCERPTS_TRUNCATED',
} as const;

export type PageModelOutcomeState =
  | 'EXTRACTED'
  | 'ALREADY_EXTRACTED'
  | 'SKIPPED_BUDGET'
  | 'NO_PAGE_FILE'
  | 'FAILED';

export interface PageModelExtractionOutcome {
  readonly routeSubjectId: string;
  readonly state: PageModelOutcomeState;
  /** Named reason, for anything other than a clean extraction. */
  readonly limitationCode?: string;
}

/**
 * Where a truncated pass stopped, so the next one starts there.
 *
 * Pinned to both the snapshot and the extractor version. A token from a
 * different commit, or from before an extractor change, describes a plan that
 * no longer exists — resuming against it would leave a page set mixing two
 * readings of the application — so it is refused and the pass starts over.
 * That is the cache-invalidation rule, expressed as data rather than as a
 * convention someone has to remember.
 */
export interface PageExtractionResumeToken {
  readonly snapshotId: string;
  readonly extractorVersion: string;
  /** The first route of the remaining work, in the plan's own order. */
  readonly nextRouteSubjectId: string;
  readonly completedRouteCount: number;
}

export interface PageModelExtractionResult {
  readonly models: readonly StoredPageModel[];
  readonly outcomes: readonly PageModelExtractionOutcome[];
  /**
   * One persisted outcome for every eligible route this pass decided about.
   *
   * `ALREADY_EXTRACTED` routes have none: an earlier pass already recorded
   * them, and rewriting that record would erase what it established.
   */
  readonly reconstructions: readonly StoredPageReconstruction[];
  /** Routes that could have had a page rebuilt. */
  readonly eligibleRouteCount: number;
  readonly extractedRouteCount: number;
  readonly budgetExhausted: boolean;
  /**
   * Routes this pass did not reach, by name.
   *
   * Named rather than counted, because "1,742 of 2,000" tells a reader how
   * much is missing and nothing about whether the page they came to look at is
   * one of them.
   */
  readonly deferredRouteIds: readonly string[];
  /** Present exactly when `deferredRouteIds` is non-empty. */
  readonly resume?: PageExtractionResumeToken;
}

export interface PageModelExtractionInput {
  readonly tenantId: string;
  readonly projectId: string;
  readonly snapshotId: string;
  readonly commitSha?: string;
  readonly subjects: readonly CanonicalSystemSubject[];
  readonly files: readonly SourceFile[];
  /** A hard cap on routes for this pass. Absent means "as many as fit in time". */
  readonly routeBudget?: number;
  /** Wall clock this pass may use. Defaults to `PAGE_MODEL_TIME_BUDGET_MS`. */
  readonly timeBudgetMs?: number;
  /** Injectable so the budget can be exercised without waiting for a real clock. */
  readonly clock?: () => number;
  /** Continue a truncated pass. Ignored when it does not match this snapshot. */
  readonly resume?: PageExtractionResumeToken;
  /**
   * Routes a previous pass already stored.
   *
   * Passed rather than re-derived so a resumed run does not rebuild a page it
   * already has: the point of resuming is to finish the work, not repeat it.
   */
  readonly alreadyExtractedRouteIds?: Iterable<string>;
  readonly now?: () => Date;
  /**
   * The extractor, injectable so a caller can exercise the failure path.
   *
   * Production always uses the real one. This exists because "a page that
   * throws costs its own route" is a promise the run service depends on, and a
   * promise nothing can test is a promise nobody should rely on.
   */
  readonly extract?: (request: PageModelRequest) => StaticPageModel;
}

/**
 * The file that renders this route.
 *
 * Taken from the subject's own evidence rather than guessed from its path: the
 * route's evidence is what the extractor recorded when it found the route, so
 * it is the same file by construction. A guess reconstructed from the URL
 * would break on route groups, which appear in the filesystem and not in the
 * URL.
 */
function pageFileOf(subject: CanonicalSystemSubject): string | undefined {
  for (const evidence of subject.evidence) {
    if (evidence.path && /(^|\/)page\.(tsx|ts|jsx|js)$/.test(evidence.path)) {
      return evidence.path;
    }
  }
  return undefined;
}

/** Every evidence reference on a page, in a stable order, de-duplicated by id. */
function evidenceOf(model: StaticPageModel): EvidenceRef[] {
  const byId = new Map<string, EvidenceRef>();

  const visit = (node: StaticPageNode): void => {
    for (const evidence of node.evidence) {
      if (!byId.has(evidence.id)) byId.set(evidence.id, evidence);
    }
    for (const child of node.children) visit(child);
  };

  for (const root of model.roots) visit(root);
  for (const state of model.states) {
    for (const evidence of state.evidence) {
      if (!byId.has(evidence.id)) byId.set(evidence.id, evidence);
    }
  }
  for (const action of model.actions ?? []) {
    for (const evidence of action.evidence) {
      if (!byId.has(evidence.id)) byId.set(evidence.id, evidence);
    }
  }

  return [...byId.values()].sort((left, right) => left.id.localeCompare(right.id));
}

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: 'typescript',
  tsx: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  css: 'css',
  json: 'json',
};

function languageOf(path: string): string | undefined {
  return LANGUAGE_BY_EXTENSION[path.split('.').pop() ?? ''];
}

/**
 * A redacted window around one evidence range.
 *
 * Bounded twice, in lines and in characters, because the two limits catch
 * different things: a wide range of short lines and a narrow range of minified
 * ones. Both bounds are the store's contract rather than tuning — a bounded
 * excerpt is evidence, an unbounded one is a copy of the file.
 */
function excerptFor(
  evidence: EvidenceRef,
  sources: ReadonlyMap<string, string>,
): PageSourceExcerpt | undefined {
  const { path, startLine, endLine } = evidence;
  if (!path || startLine === undefined) return undefined;

  const content = sources.get(path);
  if (content === undefined) {
    return {
      evidenceId: evidence.id,
      path,
      startLine,
      endLine: endLine ?? startLine,
      excerptStartLine: startLine,
      limitationCodes: ['EXCERPT_SOURCE_UNAVAILABLE'],
    };
  }

  const lines = content.split(/\r?\n/);
  const rangeEnd = Math.min(lines.length, endLine ?? startLine);
  const from = Math.max(1, startLine - PAGE_EXCERPT_CONTEXT_LINES);
  const to = Math.min(lines.length, rangeEnd + PAGE_EXCERPT_CONTEXT_LINES);

  const limitationCodes: string[] = [];

  let selected = lines.slice(from - 1, to);
  if (selected.length > MAX_PAGE_EXCERPT_LINES) {
    selected = selected.slice(0, MAX_PAGE_EXCERPT_LINES);
    limitationCodes.push('EXCERPT_TRUNCATED');
  }

  const result = safeExcerpt(selected.join('\n'), { maxLength: MAX_PAGE_EXCERPT_CHARS });
  for (const code of result.limitationCodes) {
    if (!limitationCodes.includes(code)) limitationCodes.push(code);
  }

  return {
    evidenceId: evidence.id,
    path,
    startLine,
    endLine: endLine ?? startLine,
    excerptStartLine: from,
    // Absent rather than empty when nothing could be made safe: a refusal with
    // a reason and a blank file are different answers.
    text: result.text && result.text.length > 0 ? result.text : undefined,
    language: languageOf(path),
    limitationCodes,
  };
}

/**
 * Rebuild the pages for one snapshot.
 *
 * Pure: the same subjects and files produce byte-identical output, which the
 * determinism gate depends on and which is also what makes the budget
 * meaningful — routes are sorted by canonical key before the budget applies,
 * so two scans of one commit reconstruct the same pages rather than whichever
 * ones the extractor happened to see first.
 */
export function extractPageModelsForSnapshot(
  input: PageModelExtractionInput,
): PageModelExtractionResult {
  const extract = input.extract ?? extractStaticPageModel;
  const routeBudget = input.routeBudget ?? Number.POSITIVE_INFINITY;
  const timeBudgetMs = input.timeBudgetMs ?? PAGE_MODEL_TIME_BUDGET_MS;
  const clock = input.clock ?? (() => Date.now());
  const startedAt = clock();
  const extractedAt = (input.now ?? (() => new Date()))().toISOString();
  const sources = new Map(input.files.map((file) => [file.path, file.content]));
  const alreadyExtracted = new Set(input.alreadyExtractedRouteIds ?? []);

  const eligible = input.subjects
    .filter(isPageRouteSubject)
    .slice()
    .sort((left, right) => left.canonicalKey.localeCompare(right.canonicalKey));

  // A resume token that does not describe this exact plan is refused rather
  // than honoured: a token from another commit or another extractor version
  // would skip past routes the current plan orders differently, leaving a page
  // set that mixes two readings of the application.
  const resumable =
    input.resume !== undefined &&
    input.resume.snapshotId === input.snapshotId &&
    input.resume.extractorVersion === PAGE_MODEL_EXTRACTOR_VERSION;
  const resumeIndex = resumable
    ? eligible.findIndex((subject) => subject.id === input.resume?.nextRouteSubjectId)
    : -1;
  const start = resumeIndex > 0 ? resumeIndex : 0;

  // Parsed once for the whole pass. This is what removed the quadratic cost
  // the old route ceiling was standing in for.
  const snapshot = loadSnapshot(input.files);
  const cache = createExtractionCache(snapshot);

  const models: StoredPageModel[] = [];
  const outcomes: PageModelExtractionOutcome[] = [];
  const reconstructions: StoredPageReconstruction[] = [];
  const record = (
    subject: CanonicalSystemSubject,
    fields: Pick<StoredPageReconstruction, 'status' | 'reason' | 'attempted' | 'retryable' | 'deferred'> & {
      readonly pageFile?: string;
      readonly limitationCodes?: readonly string[];
    },
  ): void => {
    reconstructions.push({
      tenantId: input.tenantId,
      projectId: input.projectId,
      snapshotId: input.snapshotId,
      routeSubjectId: subject.id,
      extractorId: PAGE_MODEL_EXTRACTOR_ID,
      extractorVersion: PAGE_MODEL_EXTRACTOR_VERSION,
      completedAt: extractedAt,
      ...fields,
      limitationCodes: [...(fields.limitationCodes ?? [])].sort(),
    });
  };
  const deferredRouteIds: string[] = [];
  let budgetExhausted = false;
  let resumeFrom: string | undefined;

  for (const subject of eligible.slice(0, start)) {
    outcomes.push({ routeSubjectId: subject.id, state: 'ALREADY_EXTRACTED' });
  }

  for (const subject of eligible.slice(start)) {
    if (alreadyExtracted.has(subject.id)) {
      outcomes.push({ routeSubjectId: subject.id, state: 'ALREADY_EXTRACTED' });
      continue;
    }

    const overBudget = models.length >= routeBudget || clock() - startedAt >= timeBudgetMs;
    if (overBudget) {
      budgetExhausted = true;
      resumeFrom ??= subject.id;
      deferredRouteIds.push(subject.id);
      outcomes.push({
        routeSubjectId: subject.id,
        state: 'SKIPPED_BUDGET',
        limitationCode: PAGE_MODEL_LIMITATIONS.NOT_EXTRACTED_WITHIN_BUDGET,
      });
      record(subject, {
        status: 'UNAVAILABLE',
        reason: 'EXTRACTION_DEFERRED',
        attempted: false,
        retryable: true,
        deferred: true,
        limitationCodes: [PAGE_MODEL_LIMITATIONS.NOT_EXTRACTED_WITHIN_BUDGET],
      });
      continue;
    }

    const pageFile = pageFileOf(subject);
    if (!pageFile || !sources.has(pageFile)) {
      // No model at all, rather than an empty one. An empty page renders as a
      // route that draws nothing, which is a claim about the application.
      outcomes.push({
        routeSubjectId: subject.id,
        state: 'NO_PAGE_FILE',
        limitationCode: PAGE_LIMITATIONS.PAGE_FILE_NOT_IN_SNAPSHOT,
      });
      record(subject, {
        status: 'UNAVAILABLE',
        reason: 'PAGE_FILE_MISSING',
        pageFile,
        attempted: true,
        retryable: false,
        deferred: false,
        limitationCodes: [PAGE_LIMITATIONS.PAGE_FILE_NOT_IN_SNAPSHOT],
      });
      continue;
    }

    let model: StaticPageModel;
    try {
      model = extract({
        routeSubjectId: subject.id,
        pageFile,
        files: input.files,
        snapshot,
        cache,
        snapshotId: input.snapshotId,
        commitSha: input.commitSha,
      });
    } catch {
      // Deliberately swallowed. The caller has a scan worth keeping and this
      // is an enrichment of it; the route says what happened and the run
      // continues. The error itself is not carried into the record because it
      // can name repository paths and symbols.
      outcomes.push({
        routeSubjectId: subject.id,
        state: 'FAILED',
        limitationCode: PAGE_MODEL_LIMITATIONS.EXTRACTION_FAILED,
      });
      // Not retryable: the same extractor over the same commit fails the same
      // way. A newer extractor version is what changes the answer.
      record(subject, {
        status: 'UNAVAILABLE',
        reason: 'EXTRACTION_FAILED',
        pageFile,
        attempted: true,
        retryable: false,
        deferred: false,
        limitationCodes: [PAGE_MODEL_LIMITATIONS.EXTRACTION_FAILED],
      });
      continue;
    }

    const allExcerpts = evidenceOf(model)
      .map((evidence) => excerptFor(evidence, sources))
      .filter((excerpt): excerpt is PageSourceExcerpt => excerpt !== undefined);

    const excerpts = allExcerpts.slice(0, MAX_EXCERPTS_PER_PAGE);
    const storedModel =
      excerpts.length < allExcerpts.length
        ? {
            ...model,
            limitations: [
              ...new Set([...model.limitations, PAGE_MODEL_LIMITATIONS.EXCERPTS_TRUNCATED]),
            ].sort(),
          }
        : model;

    models.push({
      tenantId: input.tenantId,
      projectId: input.projectId,
      snapshotId: input.snapshotId,
      routeSubjectId: subject.id,
      model: storedModel,
      excerpts,
      extractorId: PAGE_MODEL_EXTRACTOR_ID,
      extractorVersion: PAGE_MODEL_EXTRACTOR_VERSION,
      extractedAt,
    });
    outcomes.push({ routeSubjectId: subject.id, state: 'EXTRACTED' });
    record(subject, {
      ...classifyPageModel(storedModel),
      pageFile,
      attempted: true,
      retryable: false,
      deferred: false,
      limitationCodes: storedModel.limitations,
    });
  }

  return {
    models,
    outcomes,
    reconstructions,
    eligibleRouteCount: eligible.length,
    extractedRouteCount: models.length,
    budgetExhausted,
    deferredRouteIds,
    resume: resumeFrom
      ? {
          snapshotId: input.snapshotId,
          extractorVersion: PAGE_MODEL_EXTRACTOR_VERSION,
          nextRouteSubjectId: resumeFrom,
          completedRouteCount: start + models.length,
        }
      : undefined,
  };
}
