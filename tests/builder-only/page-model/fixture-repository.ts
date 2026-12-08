/**
 * One synthetic App Router repository, shared by the page-model suite.
 *
 * It is deliberately small and deliberately awkward: a route group that does
 * not appear in the URL, a nested layout chain, a component that is imported
 * and never rendered, a third-party component the extractor cannot look
 * inside, dynamic content that must not be invented, and a conditional branch.
 * Every acceptance criterion this workstream owes has something here to fail
 * against.
 */
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';

export const PAGE_FILE = 'app/(marketing)/dashboard/page.tsx';

export function dashboardRepository(): SourceFile[] {
  return [
    {
      path: 'app/layout.tsx',
      content: [
        'export default function RootLayout({ children }) {',
        '  return (',
        '    <div className="shell">',
        '      <nav><a href="/">Home</a></nav>',
        '      {children}',
        '    </div>',
        '  );',
        '}',
      ].join('\n'),
    },
    {
      path: 'app/(marketing)/layout.tsx',
      content: [
        'export default function MarketingLayout({ children }) {',
        '  return <section className="marketing">{children}</section>;',
        '}',
      ].join('\n'),
    },
    {
      path: 'app/(marketing)/dashboard/layout.tsx',
      content: [
        'export default function DashboardLayout({ children }) {',
        '  return <div className="dashboard">{children}</div>;',
        '}',
      ].join('\n'),
    },
    {
      path: 'app/(marketing)/dashboard/template.tsx',
      content: [
        'export default function DashboardTemplate({ children }) {',
        '  return <div className="template">{children}</div>;',
        '}',
      ].join('\n'),
    },
    {
      path: 'app/(marketing)/dashboard/loading.tsx',
      content: 'export default function Loading() { return <p>Loading projects</p>; }',
    },
    {
      path: 'app/(marketing)/dashboard/error.tsx',
      content: 'export default function ErrorState() { return <p>Something went wrong</p>; }',
    },
    {
      path: 'app/(marketing)/dashboard/not-found.tsx',
      content: 'export default function NotFound() { return <p>No such project</p>; }',
    },
    {
      path: PAGE_FILE,
      content: [
        "import { Header } from '../../../components/Header';",
        "import { NeverRendered } from '../../../components/NeverRendered';",
        "import { Chart } from 'third-party-charts';",
        "import Link from 'next/link';",
        "import styles from './dashboard.module.css';",
        '',
        'export default function DashboardPage({ projects, isLoading }) {',
        '  return (',
        '    <main className={styles.main} style={{ padding: "16px" }}>',
        '      <Header />',
        '      <h1>Your projects</h1>',
        '      {isLoading ? <p>Loading</p> : <p>Ready</p>}',
        '      <Chart data={projects} title="Spend" />',
        '      <Link href="/settings">Settings</Link>',
        '      <ul>',
        '        {projects.map((project) => (',
        '          <li key={project.id}>{project.name}</li>',
        '        ))}',
        '      </ul>',
        '    </main>',
        '  );',
        '}',
      ].join('\n'),
    },
    {
      path: 'components/Header.tsx',
      content: [
        'export function Header() {',
        '  return (',
        '    <header className="site-header">',
        '      <img src="/logo.svg" alt="Procli logo" />',
        '    </header>',
        '  );',
        '}',
      ].join('\n'),
    },
    {
      path: 'components/NeverRendered.tsx',
      content: 'export function NeverRendered() { return <aside>Never drawn</aside>; }',
    },
    {
      path: 'app/(marketing)/dashboard/dashboard.module.css',
      content: '.main { display: flex; padding: 24px; }',
    },
    {
      path: 'app/globals.css',
      content: '.shell { background: #fff; }\n.site-header { height: 64px; }',
    },
  ];
}
