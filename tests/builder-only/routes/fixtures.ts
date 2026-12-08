/**
 * Synthetic Application Knowledge Graphs for the route catalogue.
 *
 * Deliberately built by hand rather than by running an extractor. The
 * catalogue's contract is with the graph shape, not with any one framework
 * adapter, and a fixture produced by the extractor would make these tests fail
 * whenever the extractor changed — which is the wrong signal from a test about
 * windowing and honesty.
 *
 * Everything here is deterministic. No randomness, no clock, no seed: the
 * determinism gate compares two runs byte for byte, and a fixture that varied
 * would make that gate meaningless.
 */
import type {
  ApplicationKnowledgeGraphDto,
  KnowledgeDomain,
  KnowledgeDomainCoverage,
  KnowledgeRelationshipDto,
  KnowledgeSubjectDto,
} from '@procli/contracts';
import { APPLICATION_KNOWLEDGE_GRAPH_VERSION, KNOWLEDGE_DOMAINS } from '@procli/contracts';

type CoverageState = KnowledgeDomainCoverage['state'];

export function coverageOf(
  routes: CoverageState,
  limitationCodes: readonly string[] = [],
): KnowledgeDomainCoverage[] {
  return KNOWLEDGE_DOMAINS.map((domain: KnowledgeDomain) =>
    domain === 'ROUTES'
      ? { domain, state: routes, limitationCodes: [...limitationCodes] }
      : { domain, state: 'UNAVAILABLE' as const, limitationCodes: ['NOT_COVERED'] },
  );
}

export function graphOf(
  subjects: readonly KnowledgeSubjectDto[],
  relationships: readonly KnowledgeRelationshipDto[],
  coverage: readonly KnowledgeDomainCoverage[] = coverageOf('AVAILABLE'),
): ApplicationKnowledgeGraphDto {
  return {
    version: APPLICATION_KNOWLEDGE_GRAPH_VERSION,
    projectId: 'p_fixture',
    snapshotId: 'snp_fixture',
    subjects,
    relationships,
    coverage,
  };
}

export function subjectOf(
  partial: Partial<KnowledgeSubjectDto> & Pick<KnowledgeSubjectDto, 'id' | 'type'>,
): KnowledgeSubjectDto {
  return {
    humanName: partial.id,
    derivation: 'PROVEN',
    evidence: [],
    limitationCodes: [],
    ...partial,
  };
}

export function relationshipOf(
  partial: Partial<KnowledgeRelationshipDto> &
    Pick<KnowledgeRelationshipDto, 'id' | 'type' | 'sourceId'>,
): KnowledgeRelationshipDto {
  return {
    derivation: 'RESOLVED',
    evidence: [],
    limitationCodes: [],
    ...partial,
  };
}

/**
 * A small application whose paths are the point.
 *
 * Every framework construct the hierarchy has to survive appears once: a
 * static page, a dynamic segment, an optional catch-all, a catch-all, a route
 * under a named layout, an API endpoint, a server action, a webhook and a job.
 */
export const HAND_BUILT_PATHS = [
  '/',
  '/pricing',
  '/dashboard',
  '/dashboard/projects/[projectId]',
  '/dashboard/projects/[projectId]/settings',
  '/docs/[...slug]',
  '/marketing/[[...path]]',
] as const;

export function handBuiltGraph(
  coverage: readonly KnowledgeDomainCoverage[] = coverageOf('AVAILABLE'),
): ApplicationKnowledgeGraphDto {
  const subjects: KnowledgeSubjectDto[] = [
    subjectOf({ id: 'app_web', type: 'APPLICATION', humanName: 'Web' }),
    subjectOf({ id: 'grp_dashboard', type: 'ROUTE_GROUP', humanName: 'Dashboard layout' }),
    ...HAND_BUILT_PATHS.map((path, position) =>
      subjectOf({
        id: `rt_${position}`,
        type: 'ROUTE',
        humanName: path === '/' ? 'Home' : path.slice(1),
        technicalName: path,
        evidence: [
          {
            id: `ev_${position}`,
            origin: 'REPOSITORY',
            label: 'Route file',
            path: `apps/web/src/app${path === '/' ? '' : path}/page.tsx`,
          },
        ],
      }),
    ),
    subjectOf({
      id: 'api_projects',
      type: 'API_ENDPOINT',
      humanName: 'List projects',
      technicalName: '/api/projects',
    }),
    subjectOf({
      id: 'act_save',
      type: 'SERVER_ACTION',
      humanName: 'Save project',
      technicalName: 'saveProjectAction',
    }),
    subjectOf({
      id: 'hook_stripe',
      type: 'WEBHOOK',
      humanName: 'Stripe events',
      technicalName: '/api/webhooks/stripe',
    }),
    subjectOf({
      id: 'job_digest',
      type: 'BACKGROUND_JOB',
      humanName: 'Nightly digest',
      technicalName: 'jobs/nightly-digest',
    }),
  ];

  const relationships: KnowledgeRelationshipDto[] = [
    ...subjects
      .filter((subject) => subject.id.startsWith('rt_'))
      .map((subject, position) =>
        relationshipOf({
          id: `rel_contains_${position}`,
          type: 'CONTAINS',
          sourceId: 'app_web',
          targetId: subject.id,
        }),
      ),
    relationshipOf({
      id: 'rel_layout_3',
      type: 'CONTAINS',
      sourceId: 'grp_dashboard',
      targetId: 'rt_3',
    }),
    relationshipOf({
      id: 'rel_auth_3',
      type: 'AUTHENTICATES_WITH',
      sourceId: 'rt_3',
      targetId: 'app_web',
    }),
    relationshipOf({ id: 'rel_in_3', type: 'NAVIGATES', sourceId: 'rt_2', targetId: 'rt_3' }),
    relationshipOf({ id: 'rel_act_3', type: 'TRIGGERS', sourceId: 'rt_3', targetId: 'act_save' }),
    relationshipOf({
      id: 'rel_unresolved_5',
      type: 'NAVIGATES',
      sourceId: 'rt_5',
      unresolvedTarget: './wherever',
      derivation: 'UNKNOWN',
    }),
  ];

  return graphOf(subjects, relationships, coverage);
}

const FAMILY_CYCLE = [
  { type: 'ROUTE' as const, prefix: '' },
  { type: 'API_ENDPOINT' as const, prefix: '/api' },
  { type: 'SERVER_ACTION' as const, prefix: '/actions' },
  { type: 'WEBHOOK' as const, prefix: '/api/webhooks' },
  { type: 'BACKGROUND_JOB' as const, prefix: '/jobs' },
];

const SEGMENT_CYCLE = ['', '/[id]', '/[[...rest]]', '/[...all]', '/edit'];

/**
 * The scale fixture: `routeCount` routes across several applications.
 *
 * Built as plain data with no nesting, because the thing under test is whether
 * the catalogue can avoid materialising a structure this size — a fixture that
 * handed it a prebuilt tree would have done the expensive part for it.
 */
export function syntheticRouteGraph(
  routeCount: number,
  options: { applications?: number; coverage?: readonly KnowledgeDomainCoverage[] } = {},
): ApplicationKnowledgeGraphDto {
  const applications = options.applications ?? 4;
  const subjects: KnowledgeSubjectDto[] = [];
  const relationships: KnowledgeRelationshipDto[] = [];

  for (let app = 0; app < applications; app += 1) {
    subjects.push(
      subjectOf({ id: `app_${app}`, type: 'APPLICATION', humanName: `Application ${app}` }),
    );
  }

  for (let position = 0; position < routeCount; position += 1) {
    const app = position % applications;
    const family = FAMILY_CYCLE[position % FAMILY_CYCLE.length]!;
    const section = `section-${position % 37}`;
    const path = `${family.prefix}/app-${app}/${section}${SEGMENT_CYCLE[position % SEGMENT_CYCLE.length]!}/leaf-${position}`;
    const id = `rt_${position}`;

    subjects.push(
      subjectOf({
        id,
        type: family.type,
        humanName: `Route ${position}`,
        technicalName: path,
        derivation: position % 11 === 0 ? 'INFERRED' : 'PROVEN',
        limitationCodes: position % 13 === 0 ? ['DYNAMIC_SEGMENT_UNRESOLVED'] : [],
        evidence: [
          {
            id: `ev_${position}`,
            origin: 'REPOSITORY',
            label: 'Route file',
            path: `apps/app-${app}/src${path}/route.ts`,
            symbolName: `Handler${position}`,
          },
        ],
      }),
    );

    relationships.push(
      relationshipOf({
        id: `rel_contains_${position}`,
        type: 'CONTAINS',
        sourceId: `app_${app}`,
        targetId: id,
      }),
    );

    if (position % 3 === 0) {
      relationships.push(
        relationshipOf({
          id: `rel_auth_${position}`,
          type: 'AUTHORIZES',
          sourceId: id,
          targetId: `app_${app}`,
        }),
      );
    }

    if (position % 5 === 0 && position > 0) {
      relationships.push(
        relationshipOf({
          id: `rel_in_${position}`,
          type: 'NAVIGATES',
          sourceId: `rt_${position - 1}`,
          targetId: id,
        }),
      );
    }
  }

  return graphOf(subjects, relationships, options.coverage ?? coverageOf('AVAILABLE'));
}

/** The same graph with its arrays reversed — same facts, different order. */
export function reorderedGraph(
  graph: ApplicationKnowledgeGraphDto,
): ApplicationKnowledgeGraphDto {
  return {
    ...graph,
    subjects: [...graph.subjects].reverse(),
    relationships: [...graph.relationships].reverse(),
  };
}

/* ------------------------------------------- the golden App Router fixture */

interface RouteSeed {
  readonly id: string;
  readonly type: KnowledgeSubjectDto['type'];
  readonly name: string;
  readonly pattern: string;
  readonly file: string;
  readonly application: string;
}

/**
 * Two realistic Next.js App Router applications in one repository.
 *
 * Every construct the hierarchy has to distinguish appears at least once, in
 * the framework's own file layout rather than as a synthetic path string: a
 * root layout, two route groups with their own layouts, a static page, a
 * dynamic segment, a catch-all, an optional catch-all, a parallel slot, an
 * intercepting route, a redirect, loading and error states, an API handler,
 * and a not-found file. The second application repeats `/` and a layout name,
 * because a repository where two applications share a route name is the case
 * a single merged tree gets wrong.
 */
const APP_ROUTER_SEEDS: readonly RouteSeed[] = [
  { id: 'rt_web_root_layout', type: 'ROUTE', name: 'Web shell', pattern: '/', file: 'apps/web/src/app/layout.tsx', application: 'app_web' },
  { id: 'rt_web_marketing_layout', type: 'ROUTE', name: 'Marketing layout', pattern: '/', file: 'apps/web/src/app/(marketing)/layout.tsx', application: 'app_web' },
  { id: 'rt_web_home', type: 'ROUTE', name: 'Home', pattern: '/', file: 'apps/web/src/app/(marketing)/page.tsx', application: 'app_web' },
  { id: 'rt_web_pricing', type: 'ROUTE', name: 'Pricing', pattern: '/pricing', file: 'apps/web/src/app/(marketing)/pricing/page.tsx', application: 'app_web' },
  { id: 'rt_web_about', type: 'ROUTE', name: 'About', pattern: '/about', file: 'apps/web/src/app/(marketing)/about/page.tsx', application: 'app_web' },
  { id: 'rt_web_dashboard_layout', type: 'ROUTE', name: 'Dashboard layout', pattern: '/', file: 'apps/web/src/app/(dashboard)/layout.tsx', application: 'app_web' },
  { id: 'rt_web_dashboard', type: 'ROUTE', name: 'Dashboard', pattern: '/dashboard', file: 'apps/web/src/app/(dashboard)/dashboard/page.tsx', application: 'app_web' },
  { id: 'rt_web_projects', type: 'ROUTE', name: 'Projects', pattern: '/projects', file: 'apps/web/src/app/(dashboard)/projects/page.tsx', application: 'app_web' },
  { id: 'rt_web_project', type: 'ROUTE', name: 'Project detail', pattern: '/projects/:projectId', file: 'apps/web/src/app/(dashboard)/projects/[projectId]/page.tsx', application: 'app_web' },
  { id: 'rt_web_project_loading', type: 'ROUTE', name: 'Project loading', pattern: '/projects/:projectId', file: 'apps/web/src/app/(dashboard)/projects/[projectId]/loading.tsx', application: 'app_web' },
  { id: 'rt_web_project_error', type: 'ROUTE', name: 'Project error', pattern: '/projects/:projectId', file: 'apps/web/src/app/(dashboard)/projects/[projectId]/error.tsx', application: 'app_web' },
  { id: 'rt_web_project_modal', type: 'ROUTE', name: 'Project in a dialog', pattern: '/projects/:projectId', file: 'apps/web/src/app/(dashboard)/@modal/(.)projects/[projectId]/page.tsx', application: 'app_web' },
  { id: 'rt_web_docs', type: 'ROUTE', name: 'Docs', pattern: '/docs/:slug*', file: 'apps/web/src/app/docs/[[...slug]]/page.tsx', application: 'app_web' },
  { id: 'rt_web_files', type: 'ROUTE', name: 'Files', pattern: '/files/:path*', file: 'apps/web/src/app/files/[...path]/page.tsx', application: 'app_web' },
  { id: 'rt_web_not_found', type: 'ROUTE', name: 'Not found', pattern: '/', file: 'apps/web/src/app/not-found.tsx', application: 'app_web' },
  { id: 'rt_web_api_projects', type: 'API_ENDPOINT', name: 'Projects API', pattern: '/api/projects', file: 'apps/web/src/app/api/projects/route.ts', application: 'app_web' },
  { id: 'rt_admin_layout', type: 'ROUTE', name: 'Admin shell', pattern: '/', file: 'apps/admin/src/app/layout.tsx', application: 'app_admin' },
  { id: 'rt_admin_home', type: 'ROUTE', name: 'Admin home', pattern: '/', file: 'apps/admin/src/app/page.tsx', application: 'app_admin' },
  { id: 'rt_admin_users', type: 'ROUTE', name: 'Users', pattern: '/users', file: 'apps/admin/src/app/users/page.tsx', application: 'app_admin' },
];

export function appRouterGraph(
  coverage: readonly KnowledgeDomainCoverage[] = coverageOf('AVAILABLE'),
): ApplicationKnowledgeGraphDto {
  const subjects: KnowledgeSubjectDto[] = [
    subjectOf({
      id: 'app_admin',
      type: 'APPLICATION',
      humanName: 'Admin',
      detail: { root: 'apps/admin', packageName: '@acme/admin' },
    }),
    subjectOf({
      id: 'app_web',
      type: 'APPLICATION',
      humanName: 'Web',
      detail: { root: 'apps/web', packageName: '@acme/web' },
    }),
    ...APP_ROUTER_SEEDS.map((seed) =>
      subjectOf({
        id: seed.id,
        type: seed.type,
        humanName: seed.name,
        technicalName: seed.pattern,
        detail: { sourcePath: seed.file, routePattern: seed.pattern },
        evidence: [
          {
            id: `ev_${seed.id}`,
            origin: 'REPOSITORY',
            label: 'Route file',
            path: seed.file,
            startLine: 1,
            endLine: 12,
            commitSha: 'c0ffee1',
            extractorId: 'next-app-router',
            extractorVersion: '2.4.0',
            confidence: 'HIGH',
          },
        ],
      }),
    ),
  ];

  const relationships: KnowledgeRelationshipDto[] = [
    ...APP_ROUTER_SEEDS.map((seed) =>
      relationshipOf({
        id: `rel_contains_${seed.id}`,
        type: 'CONTAINS',
        sourceId: seed.application,
        targetId: seed.id,
      }),
    ),
    relationshipOf({
      id: 'rel_auth_dashboard',
      type: 'AUTHORIZES',
      sourceId: 'rt_web_dashboard',
      targetId: 'app_web',
    }),
    relationshipOf({
      id: 'rel_auth_projects',
      type: 'AUTHORIZES',
      sourceId: 'rt_web_projects',
      targetId: 'app_web',
    }),
    relationshipOf({
      id: 'rel_link_projects',
      type: 'NAVIGATES',
      sourceId: 'rt_web_dashboard',
      targetId: 'rt_web_projects',
      detail: { navigationKind: 'LINK' },
    }),
    relationshipOf({
      id: 'rel_link_project',
      type: 'NAVIGATES',
      sourceId: 'rt_web_projects',
      targetId: 'rt_web_project',
      detail: { navigationKind: 'LINK' },
    }),
    relationshipOf({
      id: 'rel_redirect_about',
      type: 'REDIRECTS',
      sourceId: 'rt_web_about',
      targetId: 'rt_web_pricing',
      detail: { navigationKind: 'REDIRECT' },
    }),
    relationshipOf({
      id: 'rel_unresolved_project',
      type: 'NAVIGATES',
      sourceId: 'rt_web_project',
      unresolvedTarget: '`/projects/${next}`',
      derivation: 'UNKNOWN',
      limitationCodes: ['DYNAMIC_TARGET'],
    }),
    relationshipOf({
      id: 'rel_handler_projects',
      type: 'HANDLES',
      sourceId: 'rt_web_projects',
      targetId: 'rt_web_api_projects',
      detail: { navigationKind: 'ROUTE_HANDLER' },
    }),
  ];

  return graphOf(subjects, relationships, coverage);
}
