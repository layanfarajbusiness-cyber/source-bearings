/**
 * The labelled corpus the page reconstruction is measured against.
 *
 * Every scenario is a small App Router repository plus a statement of what a
 * correct reconstruction says about it. They are deliberately awkward: the
 * cases here are the ones where a plausible implementation is wrong rather
 * than incomplete, because those are the failures precision gates exist to
 * catch and the ones a reader cannot detect from the screen.
 *
 * Ground truth is named rather than counted. "Three components" is satisfied
 * by the right number of the wrong things; "Header, ProjectList, EmptyNote"
 * is not.
 */
import type { PageAccuracyScenario } from '../../../packages/analysis/src/builder-only/accuracy/page-accuracy';
import { brokenSyntaxApplication, dashboardApplication } from './fixture-application';

function file(path: string, lines: readonly string[]): { path: string; content: string } {
  return { path, content: lines.join('\n') };
}

const ROOT_LAYOUT = file('app/layout.tsx', [
  'export default function RootLayout({ children }) {',
  '  return <div className="shell">{children}</div>;',
  '}',
]);

export const PAGE_ACCURACY_CORPUS: PageAccuracyScenario[] = [
  {
    id: 'nested-layouts',
    description: 'A layout chain through a route group, which the URL does not show.',
    routeSubjectId: 'route:dashboard',
    pageFile: 'app/(app)/dashboard/page.tsx',
    files: [
      ROOT_LAYOUT,
      file('app/(app)/layout.tsx', [
        'export default function AppLayout({ children }) {',
        '  return <main className="app">{children}</main>;',
        '}',
      ]),
      file('app/(app)/dashboard/layout.tsx', [
        'export default function DashboardLayout({ children }) {',
        '  return <section className="dash">{children}</section>;',
        '}',
      ]),
      file('app/components/Header.tsx', [
        'export function Header() {',
        '  return <header>Dashboard</header>;',
        '}',
      ]),
      file('app/components/Sidebar.tsx', [
        'export function Sidebar() {',
        '  return <nav>Sidebar</nav>;',
        '}',
      ]),
      file('app/(app)/dashboard/page.tsx', [
        "import { Header } from '../../components/Header';",
        "import { Sidebar } from '../../components/Sidebar';",
        '',
        'export default function DashboardPage() {',
        '  return <Header />;',
        '}',
      ]),
    ],
    expect: {
      layoutChain: ['RootLayout', 'AppLayout', 'DashboardLayout'],
      components: ['Header'],
      absentComponents: ['Sidebar'],
    },
  },

  {
    id: 'imported-but-not-rendered',
    description:
      'A component imported and never used. Present in the file, absent from the page.',
    routeSubjectId: 'route:reports',
    pageFile: 'app/reports/page.tsx',
    files: [
      ROOT_LAYOUT,
      file('app/components/Header.tsx', [
        'export function Header() {',
        '  return <header>Reports</header>;',
        '}',
      ]),
      file('app/components/NeverRendered.tsx', [
        'export function NeverRendered() {',
        '  return <aside>Unused</aside>;',
        '}',
      ]),
      file('app/reports/page.tsx', [
        "import { Header } from '../components/Header';",
        "import { NeverRendered } from '../components/NeverRendered';",
        '',
        'export default function ReportsPage() {',
        '  return <Header />;',
        '}',
      ]),
    ],
    expect: {
      layoutChain: ['RootLayout'],
      components: ['Header'],
      // The whole point: an import is not evidence that anything is drawn.
      absentComponents: ['NeverRendered'],
    },
  },

  {
    id: 'resolved-and-unresolved-navigation',
    description:
      'A link and a handler, neither of which the extractor can map to a route. Both stay unresolved.',
    routeSubjectId: 'route:settings',
    pageFile: 'app/settings/page.tsx',
    files: [
      ROOT_LAYOUT,
      file('app/settings/page.tsx', [
        "import Link from 'next/link';",
        '',
        'export default function SettingsPage() {',
        '  return (',
        '    <div>',
        '      <Link href="/billing">Billing</Link>',
        '      <button onClick={savePreferences}>Save</button>',
        '    </div>',
        '  );',
        '}',
      ]),
    ],
    expect: {
      layoutChain: ['RootLayout'],
      components: ['Link'],
      // `Save` reaches a handler the extractor cannot follow, and `Billing`
      // is a link whose URL nothing yet maps back to a canonical route. Both
      // must stay unresolved: an invented destination is a confident wrong
      // answer, which is the one outcome this gate exists to prevent.
      unresolvedNavigation: ['Save', 'Billing'],
    },
  },

  {
    id: 'third-party-component-stays-visible',
    description: 'A component the extractor cannot look inside is bounded, never dropped.',
    routeSubjectId: 'route:analytics',
    pageFile: 'app/analytics/page.tsx',
    files: [
      ROOT_LAYOUT,
      file('app/analytics/page.tsx', [
        "import { ResponsiveLine } from 'third-party-charts';",
        '',
        'export default function AnalyticsPage() {',
        '  return (',
        '    <div>',
        '      <h1>Analytics</h1>',
        '      <ResponsiveLine data={series} />',
        '    </div>',
        '  );',
        '}',
      ]),
    ],
    expect: {
      layoutChain: ['RootLayout'],
      components: ['ResponsiveLine'],
      // Visible as a bounded region. A page that silently omitted it would
      // look complete exactly where it is least trustworthy.
      unknownRegions: 1,
    },
  },

  {
    id: 'dynamic-content-is-not-invented',
    description: 'A mapped list is described, never populated with plausible rows.',
    routeSubjectId: 'route:projects',
    pageFile: 'app/projects/page.tsx',
    files: [
      ROOT_LAYOUT,
      file('app/components/ProjectRow.tsx', [
        'export function ProjectRow({ name }) {',
        '  return <li>{name}</li>;',
        '}',
      ]),
      file('app/components/ProjectCard.tsx', [
        'export function ProjectCard({ name }) {',
        '  return <article>{name}</article>;',
        '}',
      ]),
      file('app/projects/page.tsx', [
        "import { ProjectRow } from '../components/ProjectRow';",
        "import { ProjectCard } from '../components/ProjectCard';",
        '',
        'export default function ProjectsPage() {',
        '  return (',
        '    <ul>',
        '      {projects.map((project) => (',
        '        <ProjectRow key={project.id} name={project.name} />',
        '      ))}',
        '    </ul>',
        '  );',
        '}',
      ]),
    ],
    expect: {
      layoutChain: ['RootLayout'],
      components: ['ProjectRow'],
      absentComponents: ['ProjectCard'],
    },
  },

  {
    id: 'conditional-branches-become-states',
    description: 'A ternary produces two mutually exclusive states, not two simultaneous nodes.',
    routeSubjectId: 'route:inbox',
    pageFile: 'app/inbox/page.tsx',
    files: [
      ROOT_LAYOUT,
      file('app/inbox/page.tsx', [
        'export default function InboxPage() {',
        '  return (',
        '    <div>',
        '      {messages.length === 0 ? <p>No messages</p> : <ul>{rows}</ul>}',
        '    </div>',
        '  );',
        '}',
      ]),
    ],
    expect: { layoutChain: ['RootLayout'] },
  },

  {
    id: 'route-segment-states',
    description: 'loading and error files are framework-proven states of the same route.',
    routeSubjectId: 'route:search',
    pageFile: 'app/search/page.tsx',
    files: [
      ROOT_LAYOUT,
      file('app/search/loading.tsx', [
        'export default function SearchLoading() {',
        '  return <p>Searching…</p>;',
        '}',
      ]),
      file('app/search/error.tsx', [
        'export default function SearchError() {',
        '  return <p>Search failed</p>;',
        '}',
      ]),
      file('app/search/page.tsx', [
        'export default function SearchPage() {',
        '  return <h1>Search</h1>;',
        '}',
      ]),
    ],
    expect: { layoutChain: ['RootLayout'] },
  },

  {
    id: 'missing-page-file',
    description: 'A route whose page file is not in the snapshot reconstructs nothing.',
    routeSubjectId: 'route:ghost',
    pageFile: 'app/ghost/page.tsx',
    files: [ROOT_LAYOUT],
    expect: {},
  },

  /* ----------------------------------------------------------------------
     The fixture application: every supported construct, all at once.

     Split into several scenarios over the same repository rather than one
     enormous expectation, so a gate failure names the dimension that broke
     instead of pointing at a page.
     ---------------------------------------------------------------------- */

  {
    id: 'fixture-layout-chain',
    description:
      'A three-deep layout chain through a route group the URL does not show, with the page last.',
    routeSubjectId: 'route:projects',
    pageFile: 'app/(workspace)/projects/page.tsx',
    files: dashboardApplication(),
    expect: {
      layoutChain: ['RootLayout', 'WorkspaceLayout', 'ProjectsLayout'],
    },
  },

  {
    id: 'fixture-component-resolution',
    description:
      'Components reached through a tsconfig alias, a barrel re-export, and a package with no adapter.',
    routeSubjectId: 'route:projects',
    pageFile: 'app/(workspace)/projects/page.tsx',
    files: dashboardApplication(),
    expect: {
      components: ['Card', 'Dialog', 'SiteHeader', 'Sidebar', 'UnsupportedChart', 'Image', 'Link'],
      // The chart is a bounded box and the broken-syntax fixture is elsewhere,
      // so exactly one region stays visible-but-unopened here.
      unknownRegions: 1,
    },
  },

  {
    id: 'fixture-visible-content',
    description:
      'Literal text, folded template text, text passed through a prop, and a static list drawn in full.',
    routeSubjectId: 'route:projects',
    pageFile: 'app/(workspace)/projects/page.tsx',
    files: dashboardApplication(),
    expect: {
      visibleText: [
        'Projects in Procli',
        'Recent activity',
        'Nothing has happened yet',
        'Project name',
        'Create project',
        'Overview',
        'Members',
        'Billing',
        'Name',
        'Owner',
        'Create a new project',
        'Ask an owner to add projects',
        'Workspace',
      ],
      absentText: [
        // The table rows come from a collection only the running application
        // has. A plausible project name here is the invention this whole
        // corpus exists to catch.
        'Acme Corporation',
        'Jane Doe',
        'Untitled project',
      ],
    },
  },

  {
    id: 'fixture-states',
    description:
      'The conventional loading, error and not-found files, plus an early return and a ternary branch.',
    routeSubjectId: 'route:projects',
    pageFile: 'app/(workspace)/projects/page.tsx',
    files: dashboardApplication(),
    expect: {
      states: [
        'Default',
        'Loading',
        'Request error',
        'Not found',
        'Permission denied',
        // The else arm of the permission ternary. It is a real branch the
        // source establishes, and a corpus that left it out would be asking
        // the extractor to drop it.
        //
        // Labelled without the expression on purpose: the label is drawn on
        // the page and read by every role, including readers who may not see
        // source, and an expression is source. The branch it came from travels
        // in `condition`, which is what this corpus matches navigation on.
        'Variant: branch not taken',
      ],
      visibleText: [
        'Loading your projects',
        'We could not load your projects',
        'No such project',
        'Fetching projects',
      ],
    },
  },

  {
    id: 'fixture-styles',
    description:
      'A CSS module, a global rule, a media query, a colour-scheme query, and a pseudo-class that must not apply.',
    routeSubjectId: 'route:projects',
    pageFile: 'app/(workspace)/projects/page.tsx',
    files: dashboardApplication(),
    expect: {
      styles: [
        { sourceName: 'div', property: 'display', value: 'grid' },
        { sourceName: 'header', property: 'height', value: '64px' },
        { sourceName: 'nav', property: 'display', value: 'flex' },
        { sourceName: 'nav', property: 'width', value: '240px' },
        {
          sourceName: 'nav',
          property: 'width',
          value: '320px',
          viewportId: 'vp_min_768',
        },
        {
          sourceName: 'article',
          property: 'background-color',
          value: '#12161c',
          theme: 'dark',
        },
      ],
    },
  },

  {
    id: 'fixture-assets',
    description: 'A framework image component and a plain image, both resolving to a repository path.',
    routeSubjectId: 'route:projects',
    pageFile: 'app/(workspace)/projects/page.tsx',
    files: dashboardApplication(),
    expect: {
      assets: ['/logo.svg', '/mark.svg'],
    },
  },

  {
    id: 'fixture-parse-failure',
    description:
      'A component that will not parse costs its own box and nothing around it.',
    routeSubjectId: 'route:broken',
    pageFile: 'app/broken/page.tsx',
    files: brokenSyntaxApplication(),
    expect: {
      // The page itself still draws; only the unreadable component is bounded.
      visibleText: ['Reports'],
      unknownRegions: 1,
    },
  },

];
