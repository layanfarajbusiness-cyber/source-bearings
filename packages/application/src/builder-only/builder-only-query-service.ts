/**
 * Builder Only's reads.
 *
 * Not one of these decides what the application contains. The extractors made
 * that decision during the scan; this layer decides only who may see which
 * parts of it, and how much of it there is.
 *
 * Not cached. The system workspace caches its thirteen route payloads because
 * each is a fixed projection of one bundle, but the knowledge graph is the
 * input every Builder Only surface derives from, and a stale entry here would
 * go unnoticed across five screens at once.
 */
import type {
  ApplicationKnowledgeGraphDto,
  DuplicationResponse,
  GapAnnotationDto,
  GapFindingDto,
  GapFindingGroupDto,
  GapFindingView,
  GapsCatalogueResponse,
  ReconciliationResponse,
  DataFlowCatalogueResponse,
  DataFlowCatalogueRowDto,
  DataFlowTraceResponse,
  DataFlowView,
  ExperienceModelDto,
  GraphFilters,
  GraphHierarchyResponse,
  GraphNeighbourhoodResponse,
  GraphTableResponse,
  PageModelView,
  BuilderOnlySnapshotSummary,
  BuilderOnlySnapshotsResponse,
  PageReconstructionResult,
} from '@procli/contracts';
import { DATA_FLOW_MODEL_VERSION, GAPS_MODEL_VERSION } from '@procli/contracts';
import { PAGE_MODEL_EXTRACTOR_VERSION } from '@procli/analysis/builder-only/page-model';
import {
  classifyPageModel,
  compareGapSnapshots,
  countPageRoutes,
  isPageRouteSubject,
  dataFlowCatalogueRow,
  dataFlowCoverage,
  groupGapFindings,
  pageCoverage,
  projectGapAnnotation,
  summarizeDataFlows,
  summarizeGapFindings,
  validateGapAnnotation,
} from '@procli/domain/application-knowledge';
import type {
  DataFlowStore,
  GapAnalysisStore,
  GapAnnotationAuditEntry,
  GapAnnotationStore,
  PageModelStore,
  PageReconstructionStore,
  StoredDataFlow,
  StoredGapAnalysis,
} from '@procli/domain/application-knowledge';
import {
  dataFlowFacets,
  selectDataFlowWindow,
  type DataFlowWindowRequest,
} from '@procli/analysis/builder-only/data-flow';
import {
  GAP_ANALYZER_VERSION,
  gapFacets,
  selectGapWindow,
  type GapWindowRequest,
} from '@procli/analysis/builder-only/gaps';
import type { SystemModelGateway, SystemReadContext } from '@procli/domain/system-model';
import {
  buildApplicationKnowledgeGraph,
  buildBuilderOnlyExperienceModel,
  buildGraphIndex,
  buildDataFlowView,
  buildPageModelView,
  narrowDuplicationCandidate,
  narrowFlowForCatalogue,
  narrowGapGroup,
  narrowReconciliationRecord,
  pagesByRoute,
  projectGraphHeader,
  projectGraphHierarchy,
  projectGraphNeighbourhood,
  projectGraphTable,
} from '@procli/projections/builder-only';
import type { GraphIndex } from '@procli/projections/builder-only';

export interface BuilderOnlyQueryDeps {
  readonly gateway: SystemModelGateway;
  readonly pages: PageModelStore;
  /**
   * Stored reconstruction outcomes. Optional so a deployment reading snapshots
   * analysed before outcomes were recorded still answers — from the page alone,
   * and saying so.
   */
  readonly reconstructions?: PageReconstructionStore;
  readonly dataFlows: DataFlowStore;
  readonly gapAnalyses: GapAnalysisStore;
  readonly gapAnnotations: GapAnnotationStore;
  /**
   * The analysed snapshot immediately before one, where there is one.
   *
   * A port rather than a query over the bundle, because the bundle knows the
   * snapshot it describes and the latest one and nothing in between. Lifecycle
   * needs the *previous* analysed snapshot, and a comparison against the
   * latest would compare a commit with itself whenever a reader pinned an
   * older one.
   *
   * Optional: a deployment with no snapshot history answers every finding as
   * "cannot be compared", which is the truth rather than a degraded mode.
   */
  readonly previousAnalysedSnapshotId?: (
    context: SystemReadContext,
    snapshotId: string,
  ) => Promise<string | undefined>;
  /**
   * The project's snapshots, newest first. Optional for the same reason: a
   * deployment with no snapshot history lists none.
   */
  readonly listSnapshots?: (
    context: SystemReadContext,
  ) => Promise<readonly BuilderOnlySnapshotSummary[]>;
  readonly now?: () => Date;
}

/** How many served reconstructions one process keeps before starting afresh. */
const RECONSTRUCTION_CACHE_ENTRIES = 256;

export class BuilderOnlyQueryService {
  /**
   * Served reconstructions that have a page, by snapshot, route and role.
   *
   * A stored page is immutable for its commit: a continuation adds pages for
   * routes that had none and never rewrites one that exists. Results with no
   * page are not cached, because a continuation can turn them into pages.
   * The role is in the key because redaction depends on it. Bounded by
   * starting a fresh map when full, which is all a per-process cache needs.
   */
  private reconstructionCache = new Map<string, PageReconstructionResult>();

  constructor(private readonly deps: BuilderOnlyQueryDeps) {}

  private rememberReconstruction(key: string, result: PageReconstructionResult): void {
    if (this.reconstructionCache.size >= RECONSTRUCTION_CACHE_ENTRIES) {
      this.reconstructionCache = new Map();
    }
    this.reconstructionCache.set(key, result);
  }

  /**
   * The application knowledge graph, with page coverage computed rather than
   * assumed.
   *
   * The tally is two counts: how many routes could have had a page rebuilt,
   * and how many did. Both are read here rather than stored, because a stored
   * tally is a number that can disagree with the rows it describes — and the
   * whole point of coverage is that it cannot.
   */
  /** The snapshots this project has been captured at, newest first. */
  async snapshots(context: SystemReadContext): Promise<BuilderOnlySnapshotsResponse> {
    const listed = (await this.deps.listSnapshots?.(context)) ?? [];
    return {
      snapshots: [...listed].sort((left, right) =>
        right.capturedAt.localeCompare(left.capturedAt),
      ),
    };
  }

  async knowledgeGraph(context: SystemReadContext): Promise<ApplicationKnowledgeGraphDto> {
    return this.graphFrom(context, await this.deps.gateway.loadBundle(context));
  }

  /**
   * The graph for a bundle that has already been loaded.
   *
   * Split out so a caller needing both the graph and the bundle it came from can
   * have them from one read. Two reads can straddle a snapshot, and then the
   * header and the rows describe different commits.
   */
  private async graphFrom(
    context: SystemReadContext,
    bundle: Awaited<ReturnType<SystemModelGateway['loadBundle']>>,
  ): Promise<ApplicationKnowledgeGraphDto> {
    const snapshotId = bundle.snapshot?.snapshotId;

    const extracted = snapshotId
      ? await this.deps.pages.listExtractedRouteIds({
          tenantId: context.tenantId,
          projectId: context.projectId,
          snapshotId,
        })
      : [];

    // The same tally the catalogue reads. Without it the graph reported
    // DATA_FLOW as unavailable and "not implemented in this model version"
    // while the catalogue beside it served a full set of traced flows for the
    // same snapshot - two surfaces contradicting each other about whether the
    // work had been done, with the wrong one being the surface a reader
    // checks before deciding whether the feature exists.
    const flows = snapshotId
      ? await this.deps.dataFlows.listDataFlows({
          tenantId: context.tenantId,
          projectId: context.projectId,
          snapshotId,
        })
      : [];

    return buildApplicationKnowledgeGraph(bundle, {
      role: context.role,
      pageExtraction: {
        eligible: countPageRoutes(bundle.subjects),
        extracted: extracted.length,
      },
      dataFlowExtraction: snapshotId
        ? {
            eligible: flows[0]?.snapshotEligibleEntryCount ?? 0,
            extracted: flows.length,
          }
        : undefined,
    });
  }

  /**
   * The graph, indexed, with the header the screens show above it.
   *
   * One place builds both, because a header describing one snapshot above a table
   * showing another is exactly the confusion this product exists to remove — and
   * two methods each loading the bundle could return exactly that if a snapshot
   * landed between them.
   */
  private async view(context: SystemReadContext): Promise<{
    index: GraphIndex;
    header: ReturnType<typeof projectGraphHeader>;
    includeSourcePaths: boolean;
  }> {
    // One load, used for both. This called `knowledgeGraph` and then loaded the
    // bundle again, which meant the header and the rows could come from two
    // different reads — and if a snapshot landed between them, a header naming
    // one commit above a table built from another. That is precisely the
    // confusion the comment on this method claimed to prevent, committed by the
    // method itself.
    const bundle = await this.deps.gateway.loadBundle(context);
    const graph = await this.graphFrom(context, bundle);
    const index = buildGraphIndex(graph);

    const latest = bundle.latestSnapshot?.snapshotId;
    const selected = bundle.snapshot?.snapshotId;

    const header = projectGraphHeader(index, {
      applicationName: bundle.projectName ?? bundle.projectId,
      commitSha: bundle.snapshot?.commitSha,
      branch: bundle.snapshot?.branch,
      analysedAt: bundle.extractedAt,
      // Only where both are known. With either missing, nothing has established
      // whether this is current, and `UNKNOWN` says so rather than implying the
      // analysis is up to date on the strength of a missing field.
      freshness:
        latest === undefined || selected === undefined
          ? 'UNKNOWN'
          : latest === selected
            ? 'FRESH'
            : 'STALE',
    });

    return {
      index,
      header,
      // Read from the projection rather than from the role, so the flag cannot
      // disagree with what the redaction actually did. An observer's evidence has no
      // path, and a table column that asked for one would be empty anyway — but
      // deriving it from the data means a future role can never be given a column
      // the redaction was supposed to remove.
      includeSourcePaths: graph.subjects.some((subject) =>
        subject.evidence.some((evidence) => evidence.path !== undefined),
      ),
    };
  }

  /** The hierarchy, bounded. The default view for a reader who does not code. */
  async graphHierarchy(
    context: SystemReadContext,
    request: { expandedRowIds?: readonly string[]; limit?: number; offset?: number } = {},
  ): Promise<GraphHierarchyResponse> {
    const { index, header } = await this.view(context);

    return projectGraphHierarchy(index, {
      header,
      expandedRowIds: request.expandedRowIds,
      limit: request.limit,
      offset: request.offset,
    });
  }

  /** The inventory, bounded, filtered and sorted. */
  async graphTable(
    context: SystemReadContext,
    request: { filters?: GraphFilters; limit?: number; offset?: number } = {},
  ): Promise<GraphTableResponse> {
    const { index, header, includeSourcePaths } = await this.view(context);

    return projectGraphTable(index, {
      header,
      includeSourcePaths,
      filters: request.filters,
      limit: request.limit,
      offset: request.offset,
    });
  }

  /**
   * One subject's bounded neighbourhood, or nothing.
   *
   * Nothing rather than an empty neighbourhood for a subject that is not in the
   * graph: "this does not exist" and "this is connected to nothing" are different
   * answers, and only the second is a fact about the application.
   */
  async graphNeighbourhood(
    context: SystemReadContext,
    request: { focusSubjectId: string; depth?: number; maxNodes?: number },
  ): Promise<GraphNeighbourhoodResponse | undefined> {
    const { index, header } = await this.view(context);

    return projectGraphNeighbourhood(index, {
      header,
      focusSubjectId: request.focusSubjectId,
      depth: request.depth,
      maxNodes: request.maxNodes,
    });
  }

  /**
   * One reconstructed page, or nothing.
   *
   * Null rather than an empty model when a route has no page: an empty page
   * renders as a route that draws nothing, which is a claim about the
   * application. Null lets the caller say "not reconstructed" instead.
   */
  async pageModel(
    context: SystemReadContext,
    routeSubjectId: string,
  ): Promise<PageModelView | null> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const snapshotId = bundle.snapshot?.snapshotId;
    if (!snapshotId) return null;

    const stored = await this.deps.pages.loadPageModel({
      tenantId: context.tenantId,
      projectId: context.projectId,
      snapshotId,
      routeSubjectId,
    });

    return stored ? buildPageModelView(stored, { role: context.role }) : null;
  }

  /**
   * One route's reconstruction outcome, with its page when there is one.
   *
   * Null only when the route does not exist in the analysed model — the one
   * case that is genuinely "not found". Every existing route gets an answer:
   * a page, or a stored reason there is none.
   */
  async pageReconstruction(
    context: SystemReadContext,
    routeSubjectId: string,
  ): Promise<PageReconstructionResult | null> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const snapshotId = bundle.snapshot?.snapshotId;
    const subject = bundle.subjects.find((candidate) => candidate.id === routeSubjectId);

    const unavailable = (
      reason: PageReconstructionResult['reason'],
      retryable: boolean,
    ): PageReconstructionResult => ({
      routeSubjectId,
      snapshotId: snapshotId ?? '',
      status: 'UNAVAILABLE',
      reason,
      limitationCodes: [],
      retryable,
      page: null,
    });

    if (!snapshotId) return subject ? unavailable('SNAPSHOT_MISSING', true) : null;
    if (!subject) return null;
    if (!isPageRouteSubject(subject)) return unavailable('NOT_RENDERABLE_ROUTE', false);

    const key = {
      tenantId: context.tenantId,
      projectId: context.projectId,
      snapshotId,
      routeSubjectId,
    };
    const cacheKey = JSON.stringify([context.tenantId, context.projectId, snapshotId, routeSubjectId, context.role]);
    const cached = this.reconstructionCache.get(cacheKey);
    if (cached) return cached;

    const [stored, record] = await Promise.all([
      this.deps.pages.loadPageModel(key),
      this.deps.reconstructions?.loadPageReconstruction(key) ?? Promise.resolve(null),
    ]);

    if (stored) {
      // The stored outcome is authoritative when it describes this page; a
      // page with no outcome beside it predates outcome recording and is
      // classified from the model itself.
      const outcome =
        record && record.extractorVersion === stored.extractorVersion
          ? { status: record.status, reason: record.reason, limitationCodes: record.limitationCodes }
          : { ...classifyPageModel(stored.model), limitationCodes: stored.model.limitations };
      const result: PageReconstructionResult = {
        routeSubjectId,
        snapshotId,
        ...outcome,
        retryable: false,
        extractorVersion: stored.extractorVersion,
        legacyExtractor: stored.extractorVersion !== PAGE_MODEL_EXTRACTOR_VERSION,
        page: buildPageModelView(stored, { role: context.role }),
      };
      this.rememberReconstruction(cacheKey, result);
      return result;
    }

    if (record) {
      return {
        routeSubjectId,
        snapshotId,
        status: record.status,
        reason: record.reason,
        limitationCodes: record.limitationCodes,
        retryable: record.retryable,
        extractorVersion: record.extractorVersion,
        legacyExtractor: record.extractorVersion !== PAGE_MODEL_EXTRACTOR_VERSION,
        page: null,
      };
    }

    // Eligible, no page, no outcome: this snapshot was analysed before
    // outcomes were recorded, or before this route was reached. A new scan
    // answers it.
    return unavailable('NOT_ATTEMPTED', true);
  }

  /**
   * The Experience Model for one snapshot.
   *
   * Read whole rather than per screen. A journey crosses screens, so the
   * states and controls of every screen have to be in hand before any path can
   * be traced; asking for them one route at a time would be a round trip per
   * screen and no page at all on a large repository.
   *
   * A project with no snapshot gets a model with no screens and a limitation
   * saying why, never an empty model that reads as an application with no
   * pages in it.
   */
  async experience(context: SystemReadContext): Promise<ExperienceModelDto> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const snapshotId = bundle.snapshot?.snapshotId;

    const stored = snapshotId
      ? await this.deps.pages.listPageModels({
          tenantId: context.tenantId,
          projectId: context.projectId,
          snapshotId,
        })
      : [];

    return buildBuilderOnlyExperienceModel(bundle, {
      role: context.role,
      pages: pagesByRoute(stored),
    });
  }

  /* ------------------------------------------------------------- data flow */

  /**
   * Every traced flow for one snapshot, as rows, already role-projected.
   *
   * Read whole and narrowed here rather than filtered in the store, because
   * the catalogue's counts and its facets both have to describe the same set
   * the rows came from. A store-side filter would make the overview describe
   * one set and the rows another, and the disagreement would only ever be
   * noticed by the reader who counted.
   */
  private async flowRows(context: SystemReadContext): Promise<{
    stored: StoredDataFlow[];
    rows: DataFlowCatalogueRowDto[];
    snapshotId?: string;
    commitSha?: string;
  }> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const snapshotId = bundle.snapshot?.snapshotId;

    const stored = snapshotId
      ? await this.deps.dataFlows.listDataFlows({
          tenantId: context.tenantId,
          projectId: context.projectId,
          snapshotId,
        })
      : [];

    return {
      stored,
      rows: stored.map((record) =>
        dataFlowCatalogueRow(narrowFlowForCatalogue(record.flow, context.role)),
      ),
      snapshotId,
      commitSha: bundle.snapshot?.commitSha,
    };
  }

  /**
   * The Data Flow catalogue: overview, a bounded window of rows, and facets.
   *
   * A project with no snapshot gets an overview whose every count is
   * unavailable and no rows, never an overview of zeros — a zero is a claim
   * about the application, and nothing here supports one.
   */
  async dataFlowCatalogue(
    context: SystemReadContext,
    request: DataFlowWindowRequest = {},
  ): Promise<DataFlowCatalogueResponse> {
    const { stored, rows, snapshotId, commitSha } = await this.flowRows(context);

    // The denominator comes from the run that traced these flows, carried on
    // every row it wrote. Without it a budget-truncated set and a complete one
    // are the same catalogue.
    const eligible = stored[0]?.snapshotEligibleEntryCount ?? 0;
    const coverage = dataFlowCoverage(
      snapshotId === undefined ? undefined : { eligible, extracted: stored.length },
    );

    // A form is only ever found by reading a reconstructed page, so the form
    // count answers to page reconstruction as well as to this extraction. A
    // snapshot whose pages could not be read has no form-started flows at
    // all, and reporting `0 forms` as a known number there states as a fact
    // about the application what is only a gap in the analysis.
    const bundle = await this.deps.gateway.loadBundle(context);
    const extractedRoutes = snapshotId
      ? await this.deps.pages.listExtractedRouteIds({
          tenantId: context.tenantId,
          projectId: context.projectId,
          snapshotId,
        })
      : [];
    const formCoverage = pageCoverage(
      'DATA_FLOW',
      snapshotId === undefined
        ? undefined
        : {
            eligible: countPageRoutes(bundle.subjects),
            extracted: extractedRoutes.length,
          },
    );

    const window = selectDataFlowWindow(rows, request);

    return {
      version: DATA_FLOW_MODEL_VERSION,
      projectId: context.projectId,
      snapshotId,
      commitSha,
      overview: summarizeDataFlows(
        stored.map((record) => record.flow),
        coverage,
        { formCoverage },
      ),
      rows: window.rows,
      facets: dataFlowFacets(rows),
      total: window.total,
      offset: window.offset,
      limit: window.limit,
      coverage: [coverage],
      limitationCodes: [...coverage.limitationCodes],
    };
  }

  /**
   * One traced flow, or nothing.
   *
   * Nothing rather than an empty flow for a flow this snapshot does not hold:
   * an empty flow renders as an input that goes nowhere, which is a claim
   * about the application rather than an admission that Procli has no trace.
   */
  async dataFlow(context: SystemReadContext, flowId: string): Promise<DataFlowView | null> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const snapshotId = bundle.snapshot?.snapshotId;
    if (!snapshotId) return null;

    const stored = await this.deps.dataFlows.loadDataFlow({
      tenantId: context.tenantId,
      projectId: context.projectId,
      snapshotId,
      flowId,
    });

    return stored ? buildDataFlowView(stored, { role: context.role }) : null;
  }

  /**
   * The flows that touch one canonical subject, in one direction.
   *
   * This is what "show where this data goes" and "show where this value comes
   * from" are wired to, from a page element, a journey step or a graph node.
   * Downstream is the flows that *start* at the subject; upstream is the flows
   * that *reach* it. A flow that does both appears in both, because it truly
   * does both.
   */
  async dataFlowTrace(
    context: SystemReadContext,
    subjectId: string,
    direction: 'UPSTREAM' | 'DOWNSTREAM',
  ): Promise<DataFlowTraceResponse> {
    const { stored, rows, snapshotId } = await this.flowRows(context);
    const rowsById = new Map(rows.map((row) => [row.flowId, row]));

    const matched: DataFlowCatalogueRowDto[] = [];
    const stepIds: { flowId: string; stepId: string }[] = [];

    for (const record of stored) {
      const flow = record.flow;
      const startsHere =
        flow.startSubjectId === subjectId ||
        flow.startRouteSubjectId === subjectId ||
        flow.startPageNodeId === subjectId;

      const touching = flow.steps.filter(
        (step) =>
          step.subjectId === subjectId ||
          step.routeSubjectId === subjectId ||
          step.store?.subjectId === subjectId,
      );

      const relevant = direction === 'DOWNSTREAM' ? startsHere || touching.length > 0 : touching.length > 0;
      if (!relevant) continue;

      const row = rowsById.get(flow.flowId);
      if (row) matched.push(row);
      for (const step of touching) stepIds.push({ flowId: flow.flowId, stepId: step.id });
    }

    return {
      version: DATA_FLOW_MODEL_VERSION,
      projectId: context.projectId,
      snapshotId,
      subjectId,
      direction,
      rows: matched,
      stepIds,
      // Empty is a statement about the evidence, never about the application:
      // "no traced flow names this" rather than "nothing uses this".
      limitationCodes: matched.length === 0 ? ['NO_TRACED_FLOW_NAMES_THIS_SUBJECT'] : [],
    };
  }

  /* ------------------------------------------------------------------ gaps */

  /**
   * One snapshot's analysis, the previous one's, and the notes on both.
   *
   * Read together rather than by three methods, because every Gaps answer
   * needs all three at once: a finding's lifecycle is a statement about two
   * snapshots, and a group's annotation is a statement about a person. Three
   * reads could straddle a run and produce a summary describing one commit
   * above rows built from another.
   */
  private async gapView(context: SystemReadContext): Promise<{
    snapshotId?: string;
    commitSha?: string;
    stored: StoredGapAnalysis | null;
    groups: GapFindingGroupDto[];
    findings: readonly GapFindingDto[];
    comparable: boolean;
    comparisonLimitationCodes: readonly string[];
    comparedToSnapshotId?: string;
    applicationOf: (routeSubjectId: string) => string | undefined;
    applicationNameOf: (subjectId: string) => string;
    /** Every canonical subject's own name, for surfaces that hold only ids. */
    subjectNames: ReadonlyMap<string, string>;
  }> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const snapshotId = bundle.snapshot?.snapshotId;

    const key = snapshotId
      ? { tenantId: context.tenantId, projectId: context.projectId, snapshotId }
      : undefined;

    const stored = key ? await this.deps.gapAnalyses.loadGapAnalysis(key) : null;

    // The application a route belongs to, read from the canonical model rather
    // than from a path. Two applications in a monorepo both having a `/health`
    // route is normal, and a filter that grouped them by path prefix would
    // show one project's findings under another's name.
    const ownerOf = new Map(
      bundle.subjects
        .filter((subject) => subject.ownerApplicationId !== undefined)
        .map((subject) => [subject.id, subject.ownerApplicationId as string]),
    );

    // Containment is a relationship as well as a field, and the analyzer reads
    // both. Reading only the field here meant a route owned through a
    // `CONTAINS` edge had no application on this side: it vanished from the
    // facet and from the `app` filter, so filtering by its own application
    // hid it.
    const applications = new Set(
      bundle.subjects
        .filter((subject) => subject.subjectType === 'APPLICATION')
        .map((subject) => subject.id),
    );

    for (const relationship of bundle.relationships) {
      if (relationship.relationshipType !== 'CONTAINS') continue;
      if (!applications.has(relationship.sourceSubjectId)) continue;
      if (!relationship.targetSubjectId) continue;
      if (ownerOf.has(relationship.targetSubjectId)) continue;

      ownerOf.set(relationship.targetSubjectId, relationship.sourceSubjectId);
    }
    const applicationNames = new Map(
      bundle.subjects
        .filter((subject) => subject.subjectType === 'APPLICATION')
        .map((subject) => [subject.id, subject.humanName]),
    );

    // Every subject's own name, for the surfaces that hold ids and nothing
    // else. Duplication is the one that needs it: reuse is shown and never
    // filed, so its routes appear in no finding and the page had nowhere to
    // look a name up — it printed the subject id where a reader expects the
    // name of one of their own pages.
    const subjectNames = new Map(
      bundle.subjects.map((subject) => [subject.id, subject.humanName]),
    );

    const applicationOf = (routeSubjectId: string): string | undefined =>
      ownerOf.get(routeSubjectId);
    const applicationNameOf = (subjectId: string): string =>
      applicationNames.get(subjectId) ?? subjectId;

    if (!stored || !snapshotId) {
      return {
        snapshotId,
        commitSha: bundle.snapshot?.commitSha,
        stored: null,
        groups: [],
        findings: [],
        comparable: false,
        comparisonLimitationCodes: ['GAP_ANALYSIS_NOT_RUN_FOR_THIS_SNAPSHOT'],
        applicationOf,
        applicationNameOf,
        subjectNames,
      };
    }

    const previousSnapshotId = await this.deps.previousAnalysedSnapshotId?.(
      context,
      snapshotId,
    );

    const previous = previousSnapshotId
      ? await this.deps.gapAnalyses.loadGapAnalysisSummary({
          tenantId: context.tenantId,
          projectId: context.projectId,
          snapshotId: previousSnapshotId,
        })
      : null;

    const lifecycle = compareGapSnapshots({
      current: {
        snapshotId,
        findings: stored.findings,
        coverage: stored.coverage,
        analyzerVersion: stored.analyzerVersion,
      },
      previous: previous
        ? {
            snapshotId: previous.snapshotId,
            findings: previous.findings,
            coverage: previous.coverage,
            analyzerVersion: previous.analyzerVersion,
          }
        : undefined,
    });

    const annotations = await this.deps.gapAnnotations.listAnnotations({
      tenantId: context.tenantId,
      projectId: context.projectId,
    });

    const live = new Set(lifecycle.findings.map((finding) => finding.fingerprint));
    const annotationsByFingerprint = new Map<string, GapAnnotationDto>(
      annotations.map((annotation) => [
        annotation.findingFingerprint,
        projectGapAnnotation(annotation, live),
      ]),
    );

    // Redacted before grouping, so a group's own fields are built from what
    // this reader may see. Grouping first and redacting after would leave the
    // evidence count and the limitation list describing rows the reader never
    // receives.
    const narrowed = lifecycle.findings.map((finding) =>
      narrowGapGroup(
        { rootCauseFingerprint: '', primary: finding, supporting: [], priorityGroup: 'INFORMATIONAL', affectedRouteIds: [], affectedJourneyIds: [], affectedDataFlowIds: [], affectedPageElementIds: [], evidenceCount: 0, limitationCodes: [] },
        context.role,
      ).primary,
    );

    return {
      snapshotId,
      commitSha: bundle.snapshot?.commitSha,
      stored,
      subjectNames,
      groups: groupGapFindings({ findings: narrowed, annotations: annotationsByFingerprint }),
      findings: narrowed,
      comparable: lifecycle.comparable,
      comparisonLimitationCodes: lifecycle.limitationCodes,
      comparedToSnapshotId: lifecycle.comparable ? previousSnapshotId : undefined,
      applicationOf,
      applicationNameOf,
    };
  }

  /**
   * The Gaps catalogue: a summary, a bounded window of root causes, and facets.
   *
   * A project whose snapshot was never analysed for gaps gets a summary whose
   * every count is unavailable and no groups, never a summary of zeros. A zero
   * is a claim that nothing is wrong with the application, and nothing here
   * supports one.
   */
  async gapsCatalogue(
    context: SystemReadContext,
    request: GapWindowRequest = {},
  ): Promise<GapsCatalogueResponse> {
    const view = await this.gapView(context);

    const coverage = view.stored?.coverage ?? [];
    const window = selectGapWindow(view.groups, request, view.applicationOf);

    return {
      version: GAPS_MODEL_VERSION,
      projectId: context.projectId,
      snapshotId: view.snapshotId,
      commitSha: view.commitSha,
      summary: summarizeGapFindings({
        // The whole set of causes rather than the page of them, so the
        // headline describes the application and the rows describe the page.
        groups: view.groups,
        comparable: view.comparable,
        comparisonLimitationCodes: view.comparisonLimitationCodes,
        comparedToSnapshotId: view.comparedToSnapshotId,
        coverage,
      }),
      groups: window.groups,
      // Counted over the filtered set rather than over everything, so a chip
      // never promises rows the filters have already excluded — the only
      // person who notices that disagreement is the one who counted.
      facets: gapFacets(window.filtered, view.applicationNameOf, view.applicationOf),
      total: window.total,
      offset: window.offset,
      limit: window.limit,
      truncated: view.stored?.truncated ?? false,
      coverage,
      limitationCodes: [
        ...(view.stored?.limitationCodes ?? []),
        ...view.comparisonLimitationCodes,
      ],
    };
  }

  /**
   * One root cause, with everything its detail view needs.
   *
   * Addressed by fingerprint rather than by id. An id is scoped to a snapshot;
   * a link somebody shared last week would 404 after the next run, which is
   * exactly when they want to check whether it is still there.
   */
  async gapFinding(
    context: SystemReadContext,
    fingerprint: string,
  ): Promise<GapFindingView | null> {
    const view = await this.gapView(context);

    const group = view.groups.find(
      (entry) =>
        entry.rootCauseFingerprint === fingerprint ||
        entry.primary.fingerprint === fingerprint ||
        entry.supporting.some((finding) => finding.fingerprint === fingerprint),
    );

    // Nothing rather than an empty group. "This finding is not in this
    // snapshot" and "this finding affects nothing" are different answers, and
    // only the second is a statement about the application.
    if (!group || !view.stored) return null;

    const reconciliationId = group.primary.reconciliationId;
    const duplicationId = group.primary.duplicationId;

    const reconciliation = reconciliationId
      ? view.stored.reconciliation.find((record) => record.id === reconciliationId)
      : undefined;
    const duplication = duplicationId
      ? view.stored.duplication.find((candidate) => candidate.id === duplicationId)
      : undefined;

    return {
      version: GAPS_MODEL_VERSION,
      projectId: context.projectId,
      snapshotId: view.snapshotId,
      group,
      reconciliation: reconciliation
        ? narrowReconciliationRecord(reconciliation, context.role)
        : undefined,
      duplication: duplication
        ? narrowDuplicationCandidate(duplication, context.role)
        : undefined,
      limitationCodes: [...group.limitationCodes],
    };
  }

  /** The reconciliation table, bounded. */
  async reconciliation(
    context: SystemReadContext,
    request: { offset?: number; limit?: number } = {},
  ): Promise<ReconciliationResponse> {
    const view = await this.gapView(context);
    const records = view.stored?.reconciliation ?? [];

    const limit = Math.min(Math.max(request.limit ?? 25, 1), 100);
    const offset = Math.max(request.offset ?? 0, 0);

    return {
      version: GAPS_MODEL_VERSION,
      projectId: context.projectId,
      snapshotId: view.snapshotId,
      records: records
        .slice(offset, offset + limit)
        .map((record) => narrowReconciliationRecord(record, context.role)),
      total: records.length,
      offset,
      limit,
      coverage: view.stored?.coverage ?? [],
      limitationCodes: [...(view.stored?.limitationCodes ?? [])],
    };
  }

  /** The duplication comparisons, bounded. */
  async duplication(
    context: SystemReadContext,
    request: { offset?: number; limit?: number } = {},
  ): Promise<DuplicationResponse> {
    const view = await this.gapView(context);
    const candidates = view.stored?.duplication ?? [];

    const limit = Math.min(Math.max(request.limit ?? 25, 1), 100);
    const offset = Math.max(request.offset ?? 0, 0);

    return {
      version: GAPS_MODEL_VERSION,
      projectId: context.projectId,
      snapshotId: view.snapshotId,
      candidates: candidates
        .slice(offset, offset + limit)
        .map((candidate) => narrowDuplicationCandidate(candidate, context.role)),
      routeNames: Object.fromEntries(
        [
          ...new Set(
            candidates
              .slice(offset, offset + limit)
              .flatMap((candidate) => candidate.members.flatMap((member) => member.routeSubjectIds)),
          ),
        ]
          .map((routeSubjectId) => [routeSubjectId, view.subjectNames?.get(routeSubjectId)])
          .filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      ),
      total: candidates.length,
      offset,
      limit,
      coverage: view.stored?.coverage ?? [],
      limitationCodes: [...(view.stored?.limitationCodes ?? [])],
    };
  }

  /**
   * A reader's note on one finding.
   *
   * The only write in this service, and it writes beside the analysis rather
   * than into it. The finding is untouched: a note saying "this is intentional"
   * changes what the interface shows about the reader's decision and nothing
   * about what Procli found, so the next run cannot be constrained by it and
   * cannot overwrite it.
   *
   * The fingerprint is checked against the findings of the snapshot being
   * annotated. An endpoint that accepted any string would happily store notes
   * against identities nobody can reach.
   */
  async annotateGapFinding(
    context: SystemReadContext,
    input: {
      readonly findingFingerprint: string;
      readonly status: string;
      readonly note?: string;
      readonly reason?: string;
    },
  ): Promise<{ ok: true; annotation: GapAnnotationDto } | { ok: false; code: string; message: string }> {
    const view = await this.gapView(context);
    const known = new Set(view.findings.map((finding) => finding.fingerprint));

    const rejection = validateGapAnnotation({
      role: context.role,
      status: input.status,
      note: input.note,
      reason: input.reason,
      knownFingerprints: known,
      findingFingerprint: input.findingFingerprint,
    });

    if (rejection) return { ok: false, code: rejection.code, message: rejection.message };

    const existing = (
      await this.deps.gapAnnotations.listAnnotations({
        tenantId: context.tenantId,
        projectId: context.projectId,
      })
    ).find((annotation) => annotation.findingFingerprint === input.findingFingerprint);

    const at = (this.deps.now?.() ?? new Date()).toISOString();
    const status = input.status as GapAnnotationDto['status'];

    const audit: GapAnnotationAuditEntry = {
      tenantId: context.tenantId,
      projectId: context.projectId,
      findingFingerprint: input.findingFingerprint,
      previousStatus: existing?.status,
      status,
      actorUserId: context.userId,
      at,
      reason: input.reason,
    };

    await this.deps.gapAnnotations.saveAnnotation(
      {
        tenantId: context.tenantId,
        projectId: context.projectId,
        findingFingerprint: input.findingFingerprint,
        status,
        note: input.note,
        reason: input.reason,
        authorUserId: context.userId,
        updatedAt: at,
      },
      audit,
    );

    return {
      ok: true,
      annotation: {
        findingFingerprint: input.findingFingerprint,
        status,
        note: input.note,
        reason: input.reason,
        authorUserId: context.userId,
        updatedAt: at,
        orphaned: false,
      },
    };
  }
}
