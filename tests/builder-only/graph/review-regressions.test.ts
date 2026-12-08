/**
 * The bugs a review found, each with the assertion that would have caught it.
 *
 * Kept together because what they have in common is more useful than where they
 * live: every one of them is a number or a name that was wrong in a way no
 * correctness test was looking at, and four of the five were introduced by the
 * very commits that added the machinery around them.
 */
import { describe, expect, test } from 'vitest';

import { safeExcerpt } from '../../../packages/shared/src/redaction';
import { buildSystemModel } from '../../../packages/analysis/src/system-model';
import { createModuleResolver } from '../../../packages/analysis/src/workspace/extract/module-resolution';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import {
  PAGE_MODEL_EXTRACTED_NOTHING_LIMITATION,
  projectDomainCoverage,
} from '../../../packages/domain/src/application-knowledge';
import { allSystemDomainsAvailable } from '../../../packages/domain/src/system-model';
import type { SystemModelBundle } from '../../../packages/domain/src/system-model';
import {
  buildGraphIndex,
  projectGraphHeader,
  projectGraphNeighbourhood,
} from '../../../packages/projections/src/builder-only';
import { buildLargeGraph } from './large-graph';

describe('an excerpt never exceeds the cap it was given', () => {
  /**
   * The page-model store caps an excerpt at 4,000 characters with a database
   * CHECK, and that insert shares its unit of work with the system-model save. An
   * excerpt one character over the line therefore rolled back the entire
   * workspace run — so a repository containing a single long JSX expression
   * analysed to nothing at all, with a constraint violation as the only clue.
   *
   * The cause was that the ellipsis was appended after slicing to the full cap.
   */
  // Ordinary prose rather than a repeated character: a long run of one character
  // looks like a key to the entropy filter, which redacts it and never reaches the
  // truncation path this is testing.
  const prose = 'the quick brown fox jumps over the lazy dog and then does it again. ';

  test.each([10, 80, 4_000])('at a cap of %i', (cap) => {
    const result = safeExcerpt(prose.repeat(Math.ceil((cap * 2) / prose.length)), {
      maxLength: cap,
    });

    expect(result.text!.length).toBeLessThanOrEqual(cap);
    expect(result.limitationCodes).toContain('EXCERPT_TRUNCATED');
  });

  test('and still marks the truncation, so the reader knows there is more', () => {
    const result = safeExcerpt(prose.repeat(200), { maxLength: 4_000 });

    expect(result.text!.endsWith('…')).toBe(true);
  });

  test('while leaving a short excerpt exactly as it was', () => {
    expect(safeExcerpt('short enough', { maxLength: 4_000 }).text).toBe('short enough');
  });
});

describe('a neighbourhood counts each subject it reached once', () => {
  const graph = buildLargeGraph({
    routes: 20,
    componentsPerRoute: 2,
    applications: 1,
    unresolvedEvery: 5,
    brokenEvery: 7,
    orphanEvery: 11,
    cycleLength: 10,
  });

  const index = buildGraphIndex(graph);
  const header = projectGraphHeader(index, { applicationName: 'Counting' });

  /**
   * `eligibleCount` existed so a reader could tell how much was left out. It was
   * incremented before the bound was checked, and a subject cut by the bound was
   * never recorded as seen — so every remaining neighbour counted it again, and
   * the count came out larger than the graph. A number that overstates how much
   * was hidden is as misleading as one that understates it.
   */
  test('never reports more eligible than the graph contains', () => {
    for (const maxNodes of [2, 3, 5, 12, 40]) {
      const response = projectGraphNeighbourhood(index, {
        header,
        focusSubjectId: graph.subjects.find((subject) => subject.type === 'ROUTE')!.id,
        depth: 3,
        maxNodes,
      })!;

      expect(response.bound.eligibleCount).toBeLessThanOrEqual(graph.subjects.length);
      expect(response.bound.eligibleCount).toBeGreaterThanOrEqual(response.nodes.length);
    }
  });

  test('reports the same eligible count however tight the bound is', () => {
    const focusSubjectId = graph.subjects.find((subject) => subject.type === 'ROUTE')!.id;

    // The eligible set is a property of the graph and the depth, not of how many
    // were drawn. If the two move together, the number is measuring the wrong
    // thing.
    const tight = projectGraphNeighbourhood(index, {
      header,
      focusSubjectId,
      depth: 1,
      maxNodes: 2,
    })!;
    const loose = projectGraphNeighbourhood(index, {
      header,
      focusSubjectId,
      depth: 1,
      maxNodes: 250,
    })!;

    expect(tight.bound.eligibleCount).toBe(loose.bound.eligibleCount);
  });
});

describe('a component written as an arrow function is one subject, not two', () => {
  /**
   * The App Router convention-file rule was applied to `function Layout()` and not
   * to `const Layout = () => …; export default Layout`, so the arrow spelling
   * still produced a COMPONENT beside the ROUTE — two rows for one file, with the
   * relationships split between them and nothing on screen to say they were the
   * same thing. Arrow components are at least as common as function ones.
   */
  const files: SourceFile[] = [
    {
      path: 'package.json',
      content: JSON.stringify({ name: 'arrow', dependencies: { next: '15.0.0' } }),
    },
    {
      path: 'app/layout.tsx',
      content: [
        'const RootLayout = ({ children }) => <div>{children}</div>;',
        'export default RootLayout;',
      ].join('\n'),
    },
    {
      path: 'app/page.tsx',
      content: ['const Home = () => <main>Home</main>;', 'export default Home;'].join('\n'),
    },
  ];

  const model = buildSystemModel({
    tenantId: 't',
    projectId: 'p',
    snapshotId: 'snp_arrow',
    files,
    repositoryName: 'arrow',
    now: () => new Date('2026-09-19T00:00:00.000Z'),
  });

  test('the layout does not appear as a component as well as a route', () => {
    const layoutSubjects = model.subjects.filter((subject) =>
      subject.evidence.some((evidence) => evidence.path === 'app/layout.tsx'),
    );

    expect(layoutSubjects.map((subject) => subject.subjectType)).toEqual(['ROUTE']);
  });

  test('nor does the page', () => {
    const pageSubjects = model.subjects.filter((subject) =>
      subject.evidence.some((evidence) => evidence.path === 'app/page.tsx'),
    );

    expect(pageSubjects.map((subject) => subject.subjectType)).toEqual(['ROUTE']);
  });
});

describe("a package's baseUrl does not apply to the whole repository", () => {
  /**
   * A `baseUrl` is relative to the tsconfig that declares it. It was being taken
   * from whichever config sorted first and applied to imports from every file, so
   * in a monorepo a sub-package's `baseUrl` silently resolved bare specifiers
   * against the wrong directory — for the whole repository.
   */
  const resolver = createModuleResolver([
    { path: 'tsconfig.json', content: JSON.stringify({ compilerOptions: {} }) },
    {
      path: 'packages/inner/tsconfig.json',
      content: JSON.stringify({ compilerOptions: { baseUrl: 'src' } }),
    },
    { path: 'packages/inner/src/thing.ts', content: '' },
    { path: 'apps/web/page.tsx', content: '' },
  ]);

  test('a bare specifier does not resolve through another package\'s baseUrl', () => {
    // `thing` is only reachable through `packages/inner`'s own baseUrl, so from
    // `apps/web` it is a package name that is not in the snapshot.
    expect(resolver.resolveModule('apps/web/page.tsx', 'thing').kind).toBe('EXTERNAL');
  });

  test('a relative import inside that package still resolves', () => {
    expect(resolver.resolveModule('packages/inner/src/other.ts', './thing')).toMatchObject({
      kind: 'RESOLVED',
      path: 'packages/inner/src/thing.ts',
    });
  });
});

describe('page coverage says which kind of nothing it found', () => {
  const bundle = (): SystemModelBundle => ({
    tenantId: 't',
    projectId: 'p',
    snapshot: { snapshotId: 'snp_1' },
    subjects: [],
    relationships: [],
    declarations: [],
    extractors: [],
    findings: [],
    domains: allSystemDomainsAvailable(),
    calculatedAt: '2026-09-19T00:00:00.000Z',
  });

  function pageCoverageCode(options: Parameters<typeof projectDomainCoverage>[1]): string {
    return (
      projectDomainCoverage(bundle(), options).find((entry) => entry.domain === 'PAGE_STRUCTURE')
        ?.limitationCodes[0] ?? ''
    );
  }

  /**
   * Three situations render identically — an empty Page Structure section — and
   * only one of them means something a person could fix. Reporting a failed run as
   * "not implemented in this model version" sends them away from a bug.
   */
  test('a run that had pages and reconstructed none says so', () => {
    expect(pageCoverageCode({ pageExtraction: { eligible: 12, extracted: 0 } })).toBe(
      PAGE_MODEL_EXTRACTED_NOTHING_LIMITATION,
    );
  });

  test('a snapshot with no pages says that instead', () => {
    expect(pageCoverageCode({ pageExtraction: { eligible: 0, extracted: 0 } })).toBe(
      'NO_PAGE_ROUTES_IN_SNAPSHOT',
    );
  });

  test('and no reconstruction at all is still a limit of the model version', () => {
    expect(pageCoverageCode({})).toBe('NOT_IMPLEMENTED_IN_MODEL_VERSION_1_0_0');
  });
});
