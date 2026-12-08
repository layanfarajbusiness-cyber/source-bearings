/**
 * Slice A reached by keyboard and read aloud.
 *
 * The renderer's own accessibility is already covered against fixtures in
 * `page-view/accessibility.test.ts`. What that suite cannot see is everything
 * built on top of it since — the inspector, the source explorer, the composed
 * route workspace and Overview — and the fact that the models now come from
 * the extractor rather than from a fixture written by the same hand as the
 * test.
 *
 * Two rules run through all of it.
 *
 * A state is never carried by colour alone. Every distinction this product
 * draws — selected or not, analysed or not, proven or inferred, evidence lines
 * or context lines — is a distinction a builder has to act on, and a tint that
 * says so to some readers and nothing to others is a claim made to only half
 * the audience.
 *
 * An answer a reader has to click for is an answer they have not been given.
 * The inspector exists to explain the thing under the cursor immediately, so
 * its short answers are asserted to be present before anything is expanded.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';

import type { PageSourceExcerpt, StaticPageModel } from '@procli/contracts';
import { extractStaticPageModel } from '../../packages/analysis/src/builder-only/page-model';
import { PageReplica, XRAY_OVERLAYS } from '../../apps/web/src/features/builder-only/page-view';
import { INSPECTOR_SECTION_ORDER, InspectorPanel } from '../../apps/web/src/features/builder-only/inspector';
import { SourceExcerpt } from '../../apps/web/src/features/builder-only/inspector/SourceExcerpt';
import { nodeIdsIn, nodeTags, visibleText } from './page-view/markup';

/**
 * A page model produced by the real extractor.
 *
 * The point of paying the extraction cost inside an accessibility suite is
 * that a fixture is written to be renderable and a real model is not. Nodes
 * the extractor emits with no text, no source name, or a kind the fixtures
 * never exercise are exactly the ones a renderer leaves unnamed, and a fixture
 * cannot find them because the person writing it already knew what to include.
 */
function extractedModel(): StaticPageModel {
  const files = [
    {
      path: 'app/layout.tsx',
      content: [
        'export default function RootLayout({ children }) {',
        '  return <div className="shell">{children}</div>;',
        '}',
      ].join('\n'),
    },
    {
      path: 'app/components/Chart.tsx',
      content: ['export function Chart() {', '  return <canvas />;', '}'].join('\n'),
    },
    {
      path: 'app/projects/page.tsx',
      content: [
        "import Link from 'next/link';",
        "import { Chart } from '../components/Chart';",
        '',
        'export default function ProjectsPage() {',
        '  return (',
        '    <main>',
        '      <h1>Projects</h1>',
        '      {empty ? <p>Nothing yet</p> : <ul>{rows}</ul>}',
        '      <Chart />',
        '      <Link href="/projects/new">New project</Link>',
        '      <button onClick={archive}>Archive</button>',
        '    </main>',
        '  );',
        '}',
      ].join('\n'),
    },
  ];

  return extractStaticPageModel({
    routeSubjectId: 'route:projects',
    pageFile: 'app/projects/page.tsx',
    files,
    snapshotId: 'a11y',
  });
}

const model = extractedModel();

/** The first node the extractor produced that has evidence to inspect. */
function firstNodeId(): string {
  const ids = nodeIdsIn(renderToStaticMarkup(PageReplica({ model, mode: 'PAGE' })));
  const first = ids[0];
  if (first === undefined) throw new Error('the extractor produced no drawable nodes');
  return first;
}

describe('a real extracted model is as reachable as a fixture one', () => {
  const html = renderToStaticMarkup(PageReplica({ model, mode: 'PAGE' }));

  test('the extractor actually produced a page to test against', () => {
    // Without this the assertions below pass vacuously on an empty model,
    // which is the failure mode of every test that renders extractor output.
    expect(nodeIdsIn(html).length).toBeGreaterThan(3);
  });

  test('every node the extractor emitted is in the tab order', () => {
    for (const tag of nodeTags(html)) expect(tag).toContain('tabindex="0"');
  });

  test('every node the extractor emitted carries a name', () => {
    // The real risk: a node with no text and no source name falling back to
    // an empty label, which a fixture written by hand would never contain.
    for (const tag of nodeTags(html)) {
      const name = /aria-label="([^"]*)"/.exec(tag)?.[1] ?? '';
      expect(name.trim().length).toBeGreaterThan(2);
    }
  });

  test('every node reports its selection state rather than implying it', () => {
    for (const tag of nodeTags(html)) expect(tag).toMatch(/aria-selected="(true|false)"/);
  });

  test.each(XRAY_OVERLAYS.map((overlay) => overlay.id))(
    'X-ray overlay %s draws the same extracted nodes and words as Page View',
    (overlay) => {
      const xray = renderToStaticMarkup(PageReplica({ model, mode: 'XRAY', overlay }));

      expect(nodeIdsIn(xray)).toEqual(nodeIdsIn(html));
      // X-ray may add explanation (placeholder reasons, the page's limitation
      // codes); it may never lose a word Page View shows.
      const xrayText = visibleText(xray);
      for (const word of visibleText(html).split(/\s+/).filter(Boolean)) {
        expect(xrayText).toContain(word);
      }
    },
  );
});

describe('the inspector answers before it is opened', () => {
  const html = renderToStaticMarkup(
    InspectorPanel({ model, selectedNodeId: firstNodeId(), routeNames: {} }),
  );

  test('all nine sections are present for an element that answers few of them', () => {
    const keys = [...html.matchAll(/data-section="([A-Z_]+)"/g)].map((match) => match[1]);

    expect(keys).toEqual([...INSPECTOR_SECTION_ORDER]);
  });

  test('every section displays its answer without a disclosure', () => {
    const sections = [...html.matchAll(/<section[^>]*data-section="[A-Z_]+"/g)];
    expect(sections).toHaveLength(INSPECTOR_SECTION_ORDER.length);
    expect(html).not.toMatch(/<details[^>]*data-section=/);
    expect([...html.matchAll(/class="pc-inspector__answer"/g)]).toHaveLength(sections.length);
  });

  test('every section carries a heading a reader can navigate by', () => {
    expect([...html.matchAll(/<h4 class="pc-inspector__label"/g)]).toHaveLength(INSPECTOR_SECTION_ORDER.length);
  });

  test('an unanalysed section says so in words, not only in styling', () => {
    // The Data section has no extractor at this model version, and "no data
    // operations found" and "data flow is not analysed" are opposite claims
    // that look identical when the only difference is a tint.
    expect(html).toContain('Not analysed');
    expect(html).toMatch(/data-section="DATA"/);
  });

  test('the idle panel says what to do rather than rendering an empty frame', () => {
    const idle = renderToStaticMarkup(InspectorPanel({ model, routeNames: {} }));

    expect(idle).toContain('Select anything on the page');
    expect(idle).not.toContain('data-section=');
  });
});

describe('the source explorer is readable without seeing it', () => {
  const excerpt: PageSourceExcerpt = {
    evidenceId: 'ev_1',
    path: 'app/projects/page.tsx',
    startLine: 8,
    endLine: 9,
    excerptStartLine: 6,
    text: ['function ProjectsPage() {', '  return (', '    <main>', '      <h1>Projects</h1>'].join(
      '\n',
    ),
    limitationCodes: [],
  };

  const html = renderToStaticMarkup(
    SourceExcerpt({ excerpt, repository: 'acme/app', commitSha: 'abc123' }),
  );

  test('the excerpt names which lines the claim came from, in text', () => {
    // The highlight on the evidence lines is a tint. This sentence is the
    // version of the same fact that survives not being able to see it.
    expect(html).toContain('Lines 8–9');
  });

  test('the excerpt is named by the file it came from', () => {
    expect(html).toContain('app/projects/page.tsx');
    expect(html).toContain('at abc123');
  });

  test('line numbers do not interrupt the code being read aloud', () => {
    // Announcing "six function seven return eight main" makes the excerpt
    // unreadable; the range in the caption already carries the location.
    const numbers = [...html.matchAll(/<span class="pc-source__number"[^>]*>/g)];

    expect(numbers.length).toBeGreaterThan(0);
    for (const number of numbers) expect(number[0]).toContain('aria-hidden="true"');
  });

  test('the GitHub link is named by what it does, not by its URL', () => {
    expect(html).toContain('Open in GitHub');
    expect(html).toContain('href="https://github.com/acme/app/blob/abc123/app/projects/page.tsx#L8-L9"');
  });

  test('a withheld excerpt says it was withheld', () => {
    const withheld = renderToStaticMarkup(
      SourceExcerpt({
        excerpt: { ...excerpt, text: undefined, limitationCodes: ['EXCERPT_WITHHELD_KEY_MATERIAL'] },
      }),
    );

    expect(withheld).toContain('withheld');
    expect(withheld).toContain('EXCERPT_WITHHELD_KEY_MATERIAL');
  });

  test('an absent excerpt says it is not shown, never that there is no code', () => {
    const absent = renderToStaticMarkup(SourceExcerpt({}));

    expect(absent).toContain('not shown');
    expect(absent).not.toContain('no code');
  });
});
