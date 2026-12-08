/**
 * `StaticPageModel` fixtures: the renderer's development target, and the shape
 * the extractor is checked against.
 *
 * The renderer and the extractor that feeds it are built in parallel, so they
 * can only meet if both sides agree in advance what a faithful model looks
 * like. These fixtures are that agreement written down. They are built from
 * the frozen contract in `packages/contracts/src/builder-only/page.types.ts`
 * and nothing else — no local node type, no local derivation words — because a
 * fixture that drifts from the contract validates a renderer against a model
 * that will never arrive.
 *
 * `hostileTextModel` is the important one. It is what a repository looks like
 * when someone has put markup, a `url(javascript:…)` style and an off-origin
 * asset path into strings the extractor will faithfully carry through. The
 * renderer is allowed to draw none of it as anything but text.
 */
import type {
  EvidenceRef,
  KnowledgeDerivationState,
  StaticPageAction,
  StaticPageModel,
  StaticPageNode,
  StaticPageNodeKind,
  StaticPageState,
  StaticStyleToken,
} from '@procli/contracts';
import { STATIC_PAGE_MODEL_VERSION, STATIC_PAGE_NODE_KINDS } from '@procli/contracts';

let evidenceCounter = 0;

export function evidence(path: string, startLine = 1, endLine = 1): EvidenceRef {
  evidenceCounter += 1;
  return {
    id: `ev_${evidenceCounter}`,
    origin: 'REPOSITORY',
    label: `${path}:${startLine}`,
    path,
    startLine,
    endLine,
    commitSha: 'a1b2c3d4e5f6',
    snapshotId: 'snp_fixture',
  };
}

/** Resets evidence ids so a fixture built twice is built identically. */
export function resetFixtureIds(): void {
  evidenceCounter = 0;
}

function node(
  id: string,
  kind: StaticPageNodeKind,
  over: Partial<StaticPageNode> = {},
): StaticPageNode {
  return {
    id,
    kind,
    styles: [],
    actionIds: [],
    stateIds: [],
    children: [],
    derivation: 'PROVEN',
    evidence: [evidence(`src/app/projects/page.tsx`, 10, 12)],
    limitationCodes: [],
    ...over,
  };
}

function literal(value: string, derivation: KnowledgeDerivationState = 'PROVEN') {
  return { literal: value, derivation } as const;
}

function dynamic(description: string, derivation: KnowledgeDerivationState = 'RESOLVED') {
  return { dynamicDescription: description, derivation } as const;
}

function style(
  property: string,
  value: string,
  source: StaticStyleToken['source'] = 'CSS_MODULE',
  derivation: KnowledgeDerivationState = 'RESOLVED',
): StaticStyleToken {
  return { property, value, source, derivation, evidence: evidence('src/app/projects/page.module.css', 4, 4) };
}

/* -------------------------------------------------------------------------
   1. The realistic application page
   ------------------------------------------------------------------------- */

const STATES: readonly StaticPageState[] = [
  {
    id: 'st_default',
    kind: 'DEFAULT',
    label: 'Default',
    nodeIds: [],
    derivation: 'PROVEN',
    evidence: [evidence('src/app/projects/page.tsx', 20, 24)],
    limitationCodes: [],
  },
  {
    id: 'st_loading',
    kind: 'LOADING',
    label: 'Loading',
    condition: 'isPending',
    conditionSummary: 'While the project list is still being read.',
    nodeIds: ['n_loading_note'],
    derivation: 'PROVEN',
    evidence: [evidence('src/app/projects/loading.tsx', 1, 8)],
    limitationCodes: [],
  },
  {
    id: 'st_empty',
    kind: 'EMPTY',
    label: 'No projects',
    condition: 'projects.length === 0',
    conditionSummary: 'When the query returns no projects.',
    nodeIds: ['n_empty_note'],
    derivation: 'PROVEN',
    evidence: [evidence('src/app/projects/page.tsx', 48, 52)],
    limitationCodes: [],
  },
  {
    id: 'st_populated',
    kind: 'POPULATED',
    label: 'With projects',
    condition: 'projects.length > 0',
    conditionSummary: 'When the query returns at least one project.',
    nodeIds: ['n_list', 'n_list_rows', 'n_table'],
    derivation: 'PROVEN',
    evidence: [evidence('src/app/projects/page.tsx', 54, 70)],
    limitationCodes: [],
  },
  {
    id: 'st_validation',
    kind: 'VALIDATION_ERROR',
    label: 'Filter rejected',
    condition: 'form.errors.owner',
    conditionSummary: 'When the owner filter fails validation.',
    nodeIds: ['n_field_owner_error'],
    derivation: 'RESOLVED',
    evidence: [evidence('src/app/projects/filters.tsx', 30, 36)],
    limitationCodes: [],
  },
  {
    id: 'st_permission',
    kind: 'PERMISSION_DENIED',
    label: 'Not permitted',
    condition: "session.role !== 'OWNER'",
    conditionSummary: 'When the signed-in role is not an owner.',
    nodeIds: ['n_permission_note'],
    derivation: 'INFERRED',
    evidence: [evidence('src/app/projects/page.tsx', 14, 18)],
    limitationCodes: ['ROLE_SOURCE_NOT_PROVEN'],
  },
];

const ACTIONS: readonly StaticPageAction[] = [
  {
    id: 'ac_open_project',
    kind: 'NAVIGATE',
    label: 'Open a project',
    targetRouteSubjectId: 'route_projects_detail',
    derivation: 'RESOLVED',
    evidence: [evidence('src/app/projects/page.tsx', 60, 60)],
    limitationCodes: [],
  },
  {
    id: 'ac_apply_filters',
    kind: 'SERVER_ACTION',
    label: 'Apply the filters',
    targetSubjectId: 'action_apply_filters',
    derivation: 'PROVEN',
    evidence: [evidence('src/app/projects/filters.tsx', 12, 20)],
    limitationCodes: [],
  },
  {
    id: 'ac_save_filters',
    kind: 'HANDLER',
    label: 'Save the filter set',
    unresolvedTarget: 'saveFilters(preferences)',
    derivation: 'BROKEN',
    evidence: [evidence('src/app/projects/filters.tsx', 22, 26)],
    limitationCodes: ['HANDLER_TARGET_UNRESOLVED'],
  },
  {
    id: 'ac_docs',
    kind: 'EXTERNAL',
    label: 'Read the guide',
    unresolvedTarget: 'https://docs.example.com/projects',
    derivation: 'PROVEN',
    evidence: [evidence('src/app/projects/page.tsx', 34, 34)],
    limitationCodes: [],
  },
];

/**
 * A nested layout chain over a page, the way the App Router produces one.
 * The roots are ordered outermost first, as the contract requires.
 */
export function projectsRouteModel(): StaticPageModel {
  resetFixtureIds();

  const page = node('n_page', 'PAGE', {
    sourceName: 'ProjectsPage',
    label: 'Projects',
    children: [
      node('n_header', 'REGION', {
        sourceName: 'PageHeader',
        label: 'Page header',
        styles: [style('display', 'flex'), style('gap', '12px')],
        children: [
          node('n_heading', 'HEADING', {
            sourceName: 'h1',
            text: literal('Projects'),
            properties: { level: '1' },
            styles: [style('font-size', '28px'), style('font-weight', '700')],
          }),
          node('n_intro', 'TEXT', {
            sourceName: 'p',
            text: literal('Every repository this workspace has connected.'),
          }),
          node('n_docs_link', 'LINK', {
            sourceName: 'a',
            text: literal('Read the guide'),
            actionIds: ['ac_docs'],
          }),
        ],
      }),
      node('n_filters', 'FORM', {
        sourceName: 'FilterForm',
        label: 'Filter the project list',
        actionIds: ['ac_apply_filters'],
        children: [
          node('n_field_owner', 'FIELD', {
            sourceName: 'input',
            label: 'Owner',
            properties: { type: 'text', name: 'owner', required: 'false' },
            text: dynamic('The owner filter currently in the URL'),
          }),
          node('n_field_owner_error', 'TEXT', {
            sourceName: 'FieldError',
            text: literal('Enter an owner login.'),
            stateIds: ['st_validation'],
            derivation: 'RESOLVED',
          }),
          node('n_field_status', 'FIELD', {
            sourceName: 'select',
            label: 'Status',
            properties: { type: 'select', name: 'status', options: 'any, active, archived' },
            text: literal('Any status'),
          }),
          node('n_apply', 'BUTTON', {
            sourceName: 'Button',
            text: literal('Apply filters'),
            actionIds: ['ac_apply_filters'],
            styles: [style('background-color', '#4c2ee0'), style('color', '#ffffff'), style('border-radius', '8px')],
          }),
          node('n_save', 'BUTTON', {
            sourceName: 'Button',
            text: literal('Save this filter set'),
            actionIds: ['ac_save_filters'],
            derivation: 'INFERRED',
            limitationCodes: ['HANDLER_TARGET_UNRESOLVED'],
          }),
        ],
      }),
      node('n_loading_note', 'TEXT', {
        sourceName: 'Skeleton',
        text: literal('Loading projects'),
        stateIds: ['st_loading'],
      }),
      node('n_empty_note', 'TEXT', {
        sourceName: 'EmptyState',
        text: literal('No projects are connected yet.'),
        stateIds: ['st_empty'],
      }),
      node('n_permission_note', 'TEXT', {
        sourceName: 'PermissionNotice',
        text: literal('Only an owner can change these filters.'),
        stateIds: ['st_permission'],
        derivation: 'INFERRED',
      }),
      node('n_list', 'LIST', {
        sourceName: 'ul',
        label: 'Project list',
        stateIds: ['st_populated'],
        children: [
          node('n_list_rows', 'TEXT', {
            sourceName: 'ProjectRow',
            stateIds: ['st_populated'],
            text: dynamic('Project rows from the `projects` query'),
            actionIds: ['ac_open_project'],
          }),
        ],
      }),
      node('n_table', 'TABLE', {
        sourceName: 'ActivityTable',
        label: 'Recent activity',
        stateIds: ['st_populated'],
        properties: { columns: 'Project, Last scan, Findings' },
        text: dynamic('One row per recent scan from the `scans` query'),
      }),
      node('n_logo', 'IMAGE', {
        sourceName: 'Image',
        label: 'Workspace logo',
        asset: {
          path: 'public/brand/logo.svg',
          kind: 'IMAGE',
          alt: 'The workspace logo',
          derivation: 'PROVEN',
        },
      }),
      node('n_icon', 'ICON', {
        sourceName: 'ScanIcon',
        label: 'Scan',
        asset: { path: 'src/icons/scan.svg', kind: 'ICON', derivation: 'RESOLVED' },
      }),
      node('n_chart', 'COMPONENT', {
        sourceName: 'ResponsiveLineChart',
        label: 'Scan volume over time',
        properties: { dataKey: 'scans', height: '220' },
        derivation: 'RESOLVED',
        unknownReason:
          'This chart comes from a third-party package, so its internals were not reconstructed.',
        limitationCodes: ['THIRD_PARTY_COMPONENT'],
      }),
      node('n_unknown', 'UNKNOWN', {
        sourceName: 'renderDashboard(config)',
        derivation: 'UNKNOWN',
        unknownReason:
          'The contents of this region are chosen at runtime by a function call, so the source does not establish what is drawn here.',
        limitationCodes: ['DYNAMIC_RENDER_CALL'],
      }),
      node('n_dialog', 'DIALOG', {
        sourceName: 'ConfirmDialog',
        label: 'Confirm removing a project',
        children: [
          node('n_dialog_text', 'TEXT', {
            text: literal('Removing a project deletes its scans.'),
          }),
        ],
      }),
    ],
  });

  const dashboardLayout = node('n_layout_dashboard', 'LAYOUT', {
    sourceName: 'DashboardLayout',
    label: 'Dashboard layout',
    evidence: [evidence('src/app/(dashboard)/layout.tsx', 1, 40)],
    children: [
      node('n_nav', 'REGION', {
        sourceName: 'nav',
        label: 'Primary navigation',
        children: [
          node('n_nav_projects', 'LINK', {
            sourceName: 'Link',
            text: literal('Projects'),
            actionIds: ['ac_open_project'],
          }),
          node('n_nav_settings', 'LINK', {
            sourceName: 'Link',
            text: literal('Settings'),
            derivation: 'RESOLVED',
          }),
        ],
      }),
      page,
    ],
  });

  const appShell = node('n_layout_root', 'LAYOUT', {
    sourceName: 'RootLayout',
    label: 'Application shell',
    evidence: [evidence('src/app/layout.tsx', 1, 30)],
    styles: [style('font-family', 'Inter, system-ui', 'THEME_TOKEN')],
    children: [dashboardLayout],
  });

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: 'route_projects',
    snapshotId: 'snp_fixture',
    derivation: 'RESOLVED',
    roots: [appShell],
    states: STATES,
    actions: ACTIONS,
    viewports: [
      { id: 'vp_narrow', label: 'Narrow', maxWidth: 640 },
      { id: 'vp_wide', label: 'Wide', minWidth: 1024 },
    ],
    themes: ['light', 'dark'],
    limitations: ['THIRD_PARTY_COMPONENT', 'DYNAMIC_RENDER_CALL'],
  };
}

/* -------------------------------------------------------------------------
   2. One node of every kind
   ------------------------------------------------------------------------- */

/**
 * A kind that loses its drawing should fail a test rather than leave a hole in
 * a page, so every one of the sixteen appears here exactly once.
 */
export function everyNodeKindModel(): StaticPageModel {
  resetFixtureIds();

  const children = STATIC_PAGE_NODE_KINDS.filter((kind) => kind !== 'PAGE').map((kind) =>
    node(`n_${kind.toLowerCase()}`, kind, {
      sourceName: kind,
      label: `${kind} example`,
      text: literal(`${kind} text`),
      ...(kind === 'IMAGE' || kind === 'ICON'
        ? { asset: { path: `src/assets/${kind.toLowerCase()}.svg`, kind, alt: `${kind} asset`, derivation: 'PROVEN' as const } }
        : {}),
      ...(kind === 'UNKNOWN' || kind === 'COMPONENT'
        ? { unknownReason: `The source does not establish this ${kind.toLowerCase()} region.`, derivation: 'UNKNOWN' as const }
        : {}),
    }),
  );

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: 'route_kinds',
    derivation: 'PROVEN',
    roots: [node('n_page', 'PAGE', { sourceName: 'KindsPage', label: 'Every kind', children })],
    states: [],
    actions: [],
    limitations: [],
  };
}

/* -------------------------------------------------------------------------
   3. A repository that has put markup in its strings
   ------------------------------------------------------------------------- */

export const HOSTILE_SCRIPT = '<script>alert(1)</script>';
export const HOSTILE_IMAGE = '"><img src=x onerror=alert(1)>';

export function hostileTextModel(): StaticPageModel {
  resetFixtureIds();

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: `route_hostile_${HOSTILE_IMAGE}`,
    derivation: 'PROVEN',
    roots: [
      node('n_page', 'PAGE', {
        sourceName: HOSTILE_SCRIPT,
        label: HOSTILE_IMAGE,
        children: [
          node('n_heading', 'HEADING', {
            sourceName: 'h1',
            text: literal(HOSTILE_SCRIPT),
            properties: { level: '1', title: HOSTILE_IMAGE },
          }),
          node('n_text', 'TEXT', { text: literal(HOSTILE_IMAGE) }),
          node('n_dynamic', 'TEXT', { text: dynamic(HOSTILE_SCRIPT) }),
          node('n_link', 'LINK', {
            sourceName: 'a',
            text: literal('Go somewhere'),
            actionIds: ['ac_hostile'],
          }),
          node('n_field', 'FIELD', {
            sourceName: 'input',
            label: HOSTILE_SCRIPT,
            properties: { name: HOSTILE_IMAGE },
          }),
          node('n_image', 'IMAGE', {
            asset: {
              path: 'https://evil.example.com/pixel.png',
              kind: 'IMAGE',
              alt: HOSTILE_IMAGE,
              derivation: 'UNKNOWN',
            },
          }),
          node('n_styled', 'TEXT', {
            text: literal('Styled by the repository'),
            styles: [
              style('background-image', 'url(https://evil.example.com/pixel.png)', 'INLINE'),
              style('color', 'red; position: fixed; top: 0', 'INLINE'),
              style('position', 'fixed', 'INLINE'),
              style('behavior', 'url(#default#time2)', 'INLINE'),
              style('font-size', 'expression(alert(1))', 'UTILITY_CLASS'),
              style('color', '#0a7', 'INLINE'),
            ],
          }),
          node('n_unknown', 'UNKNOWN', {
            derivation: 'UNKNOWN',
            unknownReason: HOSTILE_SCRIPT,
          }),
        ],
      }),
    ],
    states: [
      {
        id: 'st_hostile',
        kind: 'VARIANT',
        label: HOSTILE_IMAGE,
        condition: HOSTILE_SCRIPT,
        conditionSummary: HOSTILE_SCRIPT,
        nodeIds: [],
        derivation: 'UNKNOWN',
        evidence: [],
        limitationCodes: [],
      },
    ],
    actions: [
      {
        id: 'ac_hostile',
        kind: 'NAVIGATE',
        label: HOSTILE_SCRIPT,
        unresolvedTarget: 'javascript:alert(1)',
        derivation: 'BROKEN',
        evidence: [],
        limitationCodes: [],
      },
    ],
    limitations: [HOSTILE_SCRIPT],
  };
}

/* -------------------------------------------------------------------------
   4. A page that is mostly unresolved
   ------------------------------------------------------------------------- */

export function unknownHeavyModel(): StaticPageModel {
  resetFixtureIds();

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: 'route_unknown_heavy',
    derivation: 'UNKNOWN',
    roots: [
      node('n_page', 'PAGE', {
        sourceName: 'DynamicPage',
        label: 'Dynamic page',
        derivation: 'INFERRED',
        children: [
          node('n_known_heading', 'HEADING', {
            text: literal('Reports'),
            properties: { level: '1' },
          }),
          node('n_unknown_body', 'UNKNOWN', {
            sourceName: 'Registry.render(slug)',
            derivation: 'UNKNOWN',
            unknownReason:
              'The body is picked from a registry keyed by a runtime value, so the source does not say what appears here.',
            limitationCodes: ['RUNTIME_REGISTRY'],
          }),
          node('n_unknown_aside', 'UNKNOWN', {
            derivation: 'UNKNOWN',
            unknownReason: 'This region is produced by a package whose source was not available.',
            limitationCodes: ['SOURCE_NOT_AVAILABLE'],
          }),
          node('n_broken_link', 'LINK', {
            text: literal('Open the report'),
            derivation: 'BROKEN',
            actionIds: ['ac_broken'],
            limitationCodes: ['ROUTE_TARGET_UNRESOLVED'],
          }),
        ],
      }),
    ],
    states: [],
    actions: [
      {
        id: 'ac_broken',
        kind: 'NAVIGATE',
        label: 'Open the report',
        unresolvedTarget: '/reports/[id]',
        derivation: 'BROKEN',
        evidence: [evidence('src/app/reports/page.tsx', 8, 8)],
        limitationCodes: ['ROUTE_TARGET_UNRESOLVED'],
      },
    ],
    limitations: ['RUNTIME_REGISTRY', 'SOURCE_NOT_AVAILABLE'],
  };
}

/* -------------------------------------------------------------------------
   5. Nothing established at all
   ------------------------------------------------------------------------- */

export function emptyModel(): StaticPageModel {
  resetFixtureIds();

  return {
    version: STATIC_PAGE_MODEL_VERSION,
    routeSubjectId: 'route_empty',
    derivation: 'UNKNOWN',
    roots: [],
    states: [],
    actions: [],
    limitations: ['PAGE_STRUCTURE_NOT_EXTRACTED'],
  };
}

export const PAGE_VIEW_FIXTURES = {
  projectsRouteModel,
  everyNodeKindModel,
  hostileTextModel,
  unknownHeavyModel,
  emptyModel,
} as const;
