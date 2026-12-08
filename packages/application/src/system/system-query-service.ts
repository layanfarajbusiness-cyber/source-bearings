/**
 * The system-model query services.
 *
 * Reads a prepared bundle and projects it; nothing here decides what the system
 * contains. A stored projection is served only when the logic version that
 * built it matches the current one, so a rule change rebuilds rather than
 * serving a conclusion nobody would draw today.
 */
import type {
  CanvasViewListResponse,
  CanvasViewResponse,
  SystemComparisonResponse,
  SystemExperienceResponse,
  SystemOverviewResponse,
  SystemRouteKey,
  SystemRouteResponse,
  SystemExplanationResponse,
  SystemImpactResponse,
  SystemQuestionResponse,
  SystemSubjectDetailResponse,
  SystemTraceResponse,
} from '@procli/contracts';
import type {
  CanvasViewRecord,
  SystemReadContext,
  SystemReadModelStore,
  SystemModelGateway,
} from '@procli/domain/system-model';
import {
  SYSTEM_PROJECTION_VERSION,
  buildSubjectDetail,
  buildSystemComparison,
  buildSystemExperience,
  buildSystemOverview,
  buildCanvasView,
  buildCanvasViewList,
  buildRelationshipExplanation,
  buildSystemImpact,
  buildSystemQuestion,
  buildSystemRoute,
  buildSystemTrace,
} from '@procli/projections/system';

export interface SystemQueryDeps {
  readonly gateway: SystemModelGateway;
  readonly readModels?: SystemReadModelStore;
  readonly now?: () => Date;
  /**
   * Saved canvas views for this reader.
   *
   * A separate seam from the model gateway on purpose: these are human-authored
   * and are read from a different table, and keeping the seams apart is what
   * stops one being served through the other. Absent in a deployment that does
   * not offer saved views, where the routes answer 404.
   */
  readonly readViews?: (context: SystemReadContext) => Promise<CanvasViewRecord[]>;
}

export class SystemQueryService {
  constructor(private readonly deps: SystemQueryDeps) {}

  async overview(context: SystemReadContext): Promise<SystemOverviewResponse> {
    const cached = await this.cached<SystemOverviewResponse>(context, 'overview');
    if (cached) return cached;

    const bundle = await this.deps.gateway.loadBundle(context);
    const response = buildSystemOverview(bundle, { role: context.role, now: this.now() });

    await this.store(context, 'overview', response);
    return response;
  }

  async route(
    context: SystemReadContext,
    route: SystemRouteKey,
    options: {
      readonly overlay?: string;
      readonly focusSubjectId?: string;
      readonly neighbourDepth?: number;
      readonly lens?: string;
    } = {},
  ): Promise<SystemRouteResponse> {
    // The graph accepts an overlay and a focus, so those reads are not cacheable
    // by route key alone and go straight to the projection.
    const parameterised = Boolean(options.overlay || options.focusSubjectId || options.lens);

    if (!parameterised) {
      const cached = await this.cached<SystemRouteResponse>(context, route);
      if (cached) return cached;
    }

    const bundle = await this.deps.gateway.loadBundle(context);
    const response = buildSystemRoute(bundle, route, {
      role: context.role,
      now: this.now(),
      overlay: options.overlay as never,
      focusSubjectId: options.focusSubjectId,
      neighbourDepth: options.neighbourDepth,
      lens: options.lens as never,
    });

    if (!parameterised) await this.store(context, route, response);
    return response;
  }

  /**
   * The experience model: screens, states, actions and navigation.
   *
   * Not cached alongside the thirteen route payloads. It is derived from the
   * same bundle by its own rules, and storing it under a route key would let a
   * stale entry answer a question that route never asked.
   */
  async experience(context: SystemReadContext): Promise<SystemExperienceResponse> {
    const bundle = await this.deps.gateway.loadBundle(context);
    return buildSystemExperience(bundle, { role: context.role, now: this.now() });
  }

  /**
   * A trace from one subject, along one question's relationships.
   *
   * Never cached: it is parameterised by subject, intent, direction and depth,
   * and a stored answer keyed by anything less would answer a question nobody
   * asked.
   */
  async trace(
    context: SystemReadContext,
    options: {
      readonly startSubjectId: string;
      readonly intent?: string;
      readonly direction?: string;
      readonly maxDepth?: number;
    },
  ): Promise<SystemTraceResponse> {
    const bundle = await this.deps.gateway.loadBundle(context);

    return buildSystemTrace(bundle, {
      role: context.role,
      now: this.now(),
      startSubjectId: options.startSubjectId,
      intent: options.intent as never,
      direction: options.direction as never,
      maxDepth: options.maxDepth,
    });
  }

  /**
   * One deterministic question about one subject.
   *
   * Never cached, for the same reason a trace is not: the answer is
   * parameterised by subject and question, and it is cheap to derive from a
   * bundle that is already loaded.
   */
  async question(
    context: SystemReadContext,
    options: { readonly subjectId: string; readonly questionId: string },
  ): Promise<SystemQuestionResponse> {
    const bundle = await this.deps.gateway.loadBundle(context);

    return buildSystemQuestion(bundle, {
      role: context.role,
      now: this.now(),
      subjectId: options.subjectId,
      questionId: options.questionId as never,
    });
  }

  /**
   * What a change to one subject could reach.
   *
   * Connectedness along evidenced behaviour, never a claim about consequence.
   * Not cached: it is parameterised by subject and depth and derived from a
   * bundle already in hand.
   */
  async impact(
    context: SystemReadContext,
    options: { readonly subjectId: string; readonly maxDepth?: number },
  ): Promise<SystemImpactResponse> {
    const bundle = await this.deps.gateway.loadBundle(context);

    return buildSystemImpact(bundle, {
      role: context.role,
      now: this.now(),
      subjectId: options.subjectId,
      maxDepth: options.maxDepth,
    });
  }

  /**
   * Why two subjects are connected.
   *
   * Undefined when this reader may not see the relationship, which the router
   * answers as absent rather than as forbidden.
   */
  async explain(
    context: SystemReadContext,
    relationshipId: string,
  ): Promise<SystemExplanationResponse | undefined> {
    const bundle = await this.deps.gateway.loadBundle(context);

    return buildRelationshipExplanation(bundle, {
      role: context.role,
      now: this.now(),
      relationshipId,
    });
  }

  /**
   * The saved canvas views for a project.
   *
   * Human-authored content, read beside the model rather than out of it. The
   * list carries no annotations resolved against the model — that happens when
   * one view is opened, because resolving every view against every subject to
   * draw a list of titles is work nobody asked for.
   */
  async canvasViews(context: SystemReadContext): Promise<CanvasViewListResponse> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const views = await this.readableViews(context);

    return buildCanvasViewList(bundle, { role: context.role, now: this.now() }, views);
  }

  /**
   * The views this reader may see.
   *
   * A private view belongs to whoever made it. Enforced here, on the read
   * path, rather than only at save time: an id in a URL is not authorization,
   * and a view listed for everyone would leak its author's notes to anyone who
   * guessed the link.
   */
  private async readableViews(context: SystemReadContext): Promise<CanvasViewRecord[]> {
    const stored = this.deps.readViews ? await this.deps.readViews(context) : [];

    return stored.filter(
      (view) => view.visibility === 'PROJECT' || view.createdBy === context.userId,
    );
  }

  /**
   * One saved view, resolved against the model being read.
   *
   * Annotations whose anchor is gone come back marked as orphaned. They are
   * never reattached to a subject that merely shares a name.
   */
  async canvasView(
    context: SystemReadContext,
    viewId: string,
  ): Promise<CanvasViewResponse | undefined> {
    const bundle = await this.deps.gateway.loadBundle(context);
    const view = (await this.readableViews(context)).find((candidate) => candidate.id === viewId);
    // A view this reader may not see is reported as absent rather than as
    // forbidden: "you may not see this" confirms it exists.
    if (!view) return undefined;

    return buildCanvasView(bundle, { role: context.role, now: this.now() }, view);
  }

  /**
   * One subject in full: its claim, relationships, evidence, impact and history.
   *
   * Never cached. A detail read is where someone goes to check the model
   * against the repository, and serving that from a stored projection is the
   * one place a stale read model would be actively misleading rather than
   * merely out of date.
   *
   * Returns undefined when this reader may not see the subject, which the
   * router answers as absent rather than forbidden.
   */
  async subject(
    context: SystemReadContext,
    subjectId: string,
  ): Promise<SystemSubjectDetailResponse | undefined> {
    const bundle = await this.deps.gateway.loadBundle(context);
    return buildSubjectDetail(bundle, subjectId, { role: context.role, now: this.now() });
  }

  /**
   * What changed between the selected snapshot and another one.
   *
   * Both models are loaded and diffed at the reader's visibility, rather than
   * diffed in full and filtered afterwards. Filtering a completed diff leaks
   * through its counts: "eleven things changed, you may see four" still tells
   * you there were eleven.
   */
  async compare(
    context: SystemReadContext,
    compareSnapshotId: string,
  ): Promise<SystemComparisonResponse> {
    const base = await this.deps.gateway.loadBundle(context);
    const compare = await this.deps.gateway.loadBundle({
      ...context,
      snapshotId: compareSnapshotId,
    });

    return buildSystemComparison(base, compare, { role: context.role, now: this.now() });
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  private async cached<T>(context: SystemReadContext, routeKey: string): Promise<T | undefined> {
    if (!this.deps.readModels) return undefined;

    const stored = await this.deps.readModels.find({
      tenantId: context.tenantId,
      projectId: context.projectId,
      role: context.role,
      routeKey,
      snapshotId: context.snapshotId,
    });

    if (!stored || stored.projectionVersion !== SYSTEM_PROJECTION_VERSION) return undefined;
    return stored.payload as T;
  }

  private async store(
    context: SystemReadContext,
    routeKey: string,
    payload: unknown,
  ): Promise<void> {
    if (!this.deps.readModels) return;

    await this.deps.readModels.save({
      tenantId: context.tenantId,
      projectId: context.projectId,
      snapshotId: context.snapshotId,
      role: context.role,
      routeKey,
      projectionVersion: SYSTEM_PROJECTION_VERSION,
      projectedAt: this.now().toISOString(),
      payload,
    });
  }
}
