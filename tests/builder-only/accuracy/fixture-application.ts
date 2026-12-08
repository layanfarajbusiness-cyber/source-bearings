/**
 * A trusted fixture application, written to be reconstructed and checked.
 *
 * The corpus used to be a handful of four-line pages, each exercising one
 * construct in isolation. Those catch the construct and miss the thing that
 * actually breaks a reconstruction: a real page uses a layout chain, a route
 * group, a shared component behind an alias, a CSS module, a utility class, a
 * conditional branch and an image all at once, and the interactions between
 * them are where a plausible implementation is wrong rather than incomplete.
 *
 * These are fixtures Procli itself wrote, so they may be rendered in the test
 * environment and compared against — which is the one place this product is
 * allowed to execute the code it is reading, because the code is not a
 * customer's.
 *
 * Everything below is deliberately ordinary. A fixture written to flatter the
 * extractor measures nothing.
 */
export interface FixtureFile {
  readonly path: string;
  readonly content: string;
}

function file(path: string, lines: readonly string[]): FixtureFile {
  return { path, content: lines.join('\n') };
}

/**
 * A small product dashboard: nested layouts through a route group, a design
 * system reached by alias and re-export, CSS modules, global CSS, utility
 * classes, a theme, a breakpoint, a form, a table, a dialog, a static list,
 * dynamic rows, and the three conventional route files.
 */
export function dashboardApplication(): FixtureFile[] {
  return [
    file('tsconfig.json', [
      '{',
      '  "compilerOptions": {',
      '    "baseUrl": ".",',
      '    "paths": { "@/*": ["src/*"] }',
      '  }',
      '}',
    ]),

    /* ------------------------------------------------------------ layouts */

    file('app/layout.tsx', [
      "import './globals.css';",
      "import { SiteHeader } from '@/components/SiteHeader';",
      '',
      'export default function RootLayout({ children }) {',
      '  return (',
      '    <div className="shell">',
      '      <SiteHeader />',
      '      {children}',
      '    </div>',
      '  );',
      '}',
    ]),

    file('app/(workspace)/layout.tsx', [
      "import { Sidebar } from '@/components/Sidebar';",
      '',
      'export default function WorkspaceLayout({ children }) {',
      '  return (',
      '    <div className="workspace md:grid dark:bg-slate-900">',
      '      <Sidebar />',
      '      <main>{children}</main>',
      '    </div>',
      '  );',
      '}',
    ]),

    file('app/(workspace)/projects/layout.tsx', [
      'export default function ProjectsLayout({ children }) {',
      '  return <section className="projects">{children}</section>;',
      '}',
    ]),

    /* --------------------------------------------------- conventional files */

    file('app/(workspace)/projects/loading.tsx', [
      'export default function Loading() {',
      '  return <p>Loading your projects</p>;',
      '}',
    ]),

    file('app/(workspace)/projects/error.tsx', [
      'export default function ProjectsError() {',
      '  return <p>We could not load your projects</p>;',
      '}',
    ]),

    file('app/(workspace)/projects/not-found.tsx', [
      'export default function ProjectsNotFound() {',
      '  return <p>No such project</p>;',
      '}',
    ]),

    /* --------------------------------------------------------------- page */

    file('app/(workspace)/projects/page.tsx', [
      "import Image from 'next/image';",
      "import Link from 'next/link';",
      "import { Card, Dialog } from '@/components';",
      "import { UnsupportedChart } from 'vendor-charts';",
      "import styles from './projects.module.css';",
      '',
      "const TABS = ['Overview', 'Members', 'Billing'];",
      "const PRODUCT = 'Procli';",
      '',
      'export default function ProjectsPage({ projects, isLoading, canCreate }) {',
      '  if (isLoading) {',
      '    return <p>Fetching projects</p>;',
      '  }',
      '',
      '  return (',
      '    <div className={styles.board}>',
      '      <h1>{`Projects in ${PRODUCT}`}</h1>',
      '      <Image src="/logo.svg" alt="Procli logo" width={48} height={48} />',
      '',
      '      <nav className="tabs">',
      '        {TABS.map((tab) => (',
      '          <Link key={tab} href={`/projects`}>{tab}</Link>',
      '        ))}',
      '      </nav>',
      '',
      '      <Card title="Recent activity">',
      '        <p>Nothing has happened yet</p>',
      '      </Card>',
      '',
      '      <form action="/api/projects">',
      '        <label htmlFor="name">Project name</label>',
      '        <input id="name" name="name" placeholder="Acme rebuild" />',
      '        <button type="submit">Create project</button>',
      '      </form>',
      '',
      '      <table className="rows">',
      '        <thead><tr><th>Name</th><th>Owner</th></tr></thead>',
      '        <tbody>',
      '          {projects.map((project) => (',
      '            <tr key={project.id}><td>{project.name}</td><td>{project.owner}</td></tr>',
      '          ))}',
      '        </tbody>',
      '      </table>',
      '',
      '      {canCreate ? <Dialog>Create a new project</Dialog> : <p>Ask an owner to add projects</p>}',
      '',
      '      <UnsupportedChart data={projects} />',
      '    </div>',
      '  );',
      '}',
    ]),

    /* --------------------------------------------------------- components */

    file('src/components/index.ts', [
      "export { Card } from './Card';",
      "export { Dialog } from './Dialog';",
    ]),

    file('src/components/Card.tsx', [
      'export function Card({ title, children }) {',
      '  return (',
      '    <article className="card">',
      '      <h2>{title}</h2>',
      '      {children}',
      '    </article>',
      '  );',
      '}',
    ]),

    file('src/components/Dialog.tsx', [
      'export function Dialog({ children }) {',
      '  return <dialog className="dialog">{children}</dialog>;',
      '}',
    ]),

    file('src/components/SiteHeader.tsx', [
      'export function SiteHeader() {',
      '  return (',
      '    <header className="site-header">',
      '      <img src="/mark.svg" alt="Procli mark" />',
      '    </header>',
      '  );',
      '}',
    ]),

    file('src/components/Sidebar.tsx', [
      'export function Sidebar() {',
      '  return <nav className="sidebar">Workspace</nav>;',
      '}',
    ]),

    /* --------------------------------------------------------------- CSS */

    file('app/globals.css', [
      '.shell { display: flex; flex-direction: column; }',
      '.site-header { height: 64px; }',
      '.sidebar { width: 240px; }',
      '.card { border-radius: 8px; padding: 16px; }',
      '.tabs { display: flex; gap: 8px; }',
      '.tabs:hover { gap: 32px; }',
      '@media (min-width: 768px) {',
      '  .sidebar { width: 320px; }',
      '}',
      '@media (prefers-color-scheme: dark) {',
      '  .card { background-color: #12161c; }',
      '}',
    ]),

    file('app/(workspace)/projects/projects.module.css', [
      '.board { display: grid; gap: 24px; }',
    ]),
  ];
}

/** A page whose component will not parse, beside one that will. */
export function brokenSyntaxApplication(): FixtureFile[] {
  return [
    file('app/layout.tsx', [
      'export default function RootLayout({ children }) {',
      '  return <div className="shell">{children}</div>;',
      '}',
    ]),
    file('app/broken/page.tsx', [
      "import { Broken } from '../../components/Broken';",
      'export default function BrokenPage() {',
      '  return <main><h1>Reports</h1><Broken /></main>;',
      '}',
    ]),
    file('components/Broken.tsx', [
      'export function Broken( {',
      '  return <div>never closed',
      '}',
    ]),
  ];
}
