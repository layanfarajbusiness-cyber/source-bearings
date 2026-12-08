/**
 * Turning a scan into pages.
 *
 * Page reconstruction can only happen inside the workspace run: that is the
 * one moment the repository archive is in memory. This is the step that walks
 * the canonical route subjects, rebuilds a page for each one it can, and hands
 * back both the models and an honest account of the routes it did not reach.
 *
 * Three properties matter more than the output itself.
 *
 * It is bounded. A repository can have thousands of page routes, and
 * reconstructing every one would make the scan the slowest thing in the
 * product. So the budget is explicit, and a route beyond it is reported by
 * name rather than quietly missing.
 *
 * It cannot fail the run. Extraction is a best-effort enrichment of a scan
 * that was already useful without it; a page that throws costs its own route
 * and nothing else.
 *
 * It never claims more than it did. Coverage moves off `UNAVAILABLE` only when
 * pages were really built, and reports `PARTIAL` whenever some route was left
 * out — a complete-looking page set over a budget-truncated run is the lie
 * this whole product is built to avoid.
 */
import { describe, expect, test } from 'vitest';

import { extractPageModelsForSnapshot } from '../../packages/analysis/src/builder-only/page-model/extract-page-models';
import { projectDomainCoverage } from '../../packages/domain/src/application-knowledge';
import type { CanonicalSystemSubject } from '../../packages/domain/src/system-model';
import { dashboardRepository, PAGE_FILE } from './page-model/fixture-repository';
import { bundle, repositoryEvidence, subject } from '../system-model/fixtures';

function routeSubject(id: string, path: string, routeKind = 'PAGE'): CanonicalSystemSubject {
  return subject({
    id,
    subjectType: 'ROUTE',
    canonicalKey: `route:app:next:GET:/${id}`,
    humanName: id,
    technicalName: `/${id}`,
    detail: { routeKind },
    evidence: [repositoryEvidence({ id: `ev_${id}`, path })],
  });
}

const BASE = {
  tenantId: 'ten_1',
  projectId: 'prj_1',
  snapshotId: 'snp_1',
  commitSha: 'abc1234',
  now: () => new Date('2026-09-19T10:00:00.000Z'),
};

describe('extracting page models during a scan', () => {
  test('reconstructs a page for a route whose page file is in the snapshot', () => {
    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects: [routeSubject('dashboard', PAGE_FILE)],
      files: dashboardRepository(),
    });

    expect(result.models).toHaveLength(1);
    const stored = result.models[0]!;
    expect(stored.routeSubjectId).toBe('dashboard');
    expect(stored.snapshotId).toBe('snp_1');
    expect(stored.model.roots.length).toBeGreaterThan(0);
    expect(result.outcomes[0]?.state).toBe('EXTRACTED');
  });

  test('skips a route that is not a page, rather than inventing one for it', () => {
    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects: [
        routeSubject('api-projects', 'app/api/projects/route.ts', 'API'),
        routeSubject('shell', 'app/layout.tsx', 'LAYOUT'),
      ],
      files: dashboardRepository(),
    });

    expect(result.models).toHaveLength(0);
    expect(result.eligibleRouteCount).toBe(0);
  });

  test('reports a route whose page file is absent instead of storing an empty page', () => {
    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects: [routeSubject('ghost', 'app/ghost/page.tsx')],
      files: dashboardRepository(),
    });

    expect(result.models).toHaveLength(0);
    expect(result.outcomes[0]?.state).toBe('NO_PAGE_FILE');
    expect(result.outcomes[0]?.limitationCode).toBe('PAGE_FILE_NOT_IN_SNAPSHOT');
  });

  test('stops at the route budget and names every route it did not reach', () => {
    const files = dashboardRepository();
    const subjects = ['a', 'b', 'c'].map((id) => routeSubject(id, PAGE_FILE));

    const result = extractPageModelsForSnapshot({ ...BASE, subjects, files, routeBudget: 2 });

    expect(result.models).toHaveLength(2);
    expect(result.budgetExhausted).toBe(true);

    const skipped = result.outcomes.filter((outcome) => outcome.state === 'SKIPPED_BUDGET');
    expect(skipped).toHaveLength(1);
    expect(skipped[0]?.limitationCode).toBe('PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET');
  });

  test('chooses the same routes every time it hits the budget', () => {
    const files = dashboardRepository();
    const forward = ['a', 'b', 'c'].map((id) => routeSubject(id, PAGE_FILE));
    const reversed = [...forward].reverse();

    const first = extractPageModelsForSnapshot({ ...BASE, subjects: forward, files, routeBudget: 2 });
    const second = extractPageModelsForSnapshot({ ...BASE, subjects: reversed, files, routeBudget: 2 });

    // Otherwise which pages a repository has would depend on the order the
    // extractor happened to see its routes in, and two scans of one commit
    // would disagree.
    expect(first.models.map((model) => model.routeSubjectId)).toEqual(
      second.models.map((model) => model.routeSubjectId),
    );
  });

  test('produces byte-identical output for the same snapshot', () => {
    const input = {
      ...BASE,
      subjects: [routeSubject('dashboard', PAGE_FILE)],
      files: dashboardRepository(),
    };

    expect(JSON.stringify(extractPageModelsForSnapshot(input))).toBe(
      JSON.stringify(extractPageModelsForSnapshot(input)),
    );
  });

  test('a route that throws costs its own route and nothing else', () => {
    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects: [routeSubject('dashboard', PAGE_FILE), routeSubject('boom', PAGE_FILE)],
      files: dashboardRepository(),
      // The seam the run service relies on: extraction is best-effort, and a
      // scan that was useful without pages must stay useful when one throws.
      extract: (request) => {
        if (request.routeSubjectId === 'boom') throw new Error('the parser fell over');
        return {
          version: '1.0.0',
          routeSubjectId: request.routeSubjectId,
          snapshotId: request.snapshotId,
          derivation: 'PROVEN',
          roots: [],
          states: [],
          limitations: [],
        };
      },
    });

    expect(result.models.map((model) => model.routeSubjectId)).toEqual(['dashboard']);
    const failed = result.outcomes.find((outcome) => outcome.routeSubjectId === 'boom');
    expect(failed?.state).toBe('FAILED');
    expect(failed?.limitationCode).toBe('PAGE_MODEL_EXTRACTION_FAILED');
  });

  test('captures a redacted excerpt with context around each evidence range', () => {
    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects: [routeSubject('dashboard', PAGE_FILE)],
      files: dashboardRepository(),
    });

    const excerpts = result.models[0]!.excerpts;
    expect(excerpts.length).toBeGreaterThan(0);

    for (const excerpt of excerpts) {
      // Context above the range, never below line 1.
      expect(excerpt.excerptStartLine).toBeLessThanOrEqual(excerpt.startLine);
      expect(excerpt.excerptStartLine).toBeGreaterThanOrEqual(1);
      if (excerpt.text !== undefined) {
        expect(excerpt.text.length).toBeLessThanOrEqual(4000);
        expect(excerpt.text.split('\n').length).toBeLessThanOrEqual(60);
      }
    }
  });

  test('withholds an excerpt that carries key material, and says why', () => {
    // Assembled at runtime so this test file does not itself contain a string
    // every secret scanner in the industry is built to find.
    const marker = ['-----BEGIN', 'RSA', 'PRIVATE', 'KEY-----'].join(' ');
    const files = [
      ...dashboardRepository(),
      {
        path: 'app/secrets/page.tsx',
        content: [
          `const KEY = "${marker}MIIEowIBAAKCAQEA";`,
          'export default function SecretsPage() {',
          '  return <p>Secrets</p>;',
          '}',
        ].join('\n'),
      },
    ];

    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects: [routeSubject('secrets', 'app/secrets/page.tsx')],
      files,
    });

    for (const excerpt of result.models[0]!.excerpts) {
      if (excerpt.limitationCodes.includes('EXCERPT_WITHHELD_KEY_MATERIAL')) {
        // Absent, never an empty string: one is a refusal with a reason, the
        // other reads as a blank file.
        expect(excerpt.text).toBeUndefined();
      }
      expect(excerpt.text ?? '').not.toContain('MIIEowIBAAKCAQEA');
    }
  });
});

describe('what extraction lets the interface claim', () => {
  test('page coverage stays unavailable when nothing was extracted', () => {
    const coverage = projectDomainCoverage(bundle(), {
      pageExtraction: { eligible: 12, extracted: 0 },
    });

    expect(coverage.find((entry) => entry.domain === 'PAGE_STRUCTURE')?.state).toBe('UNAVAILABLE');
  });

  test('page coverage is partial when the budget left routes out', () => {
    const coverage = projectDomainCoverage(bundle(), {
      pageExtraction: { eligible: 12, extracted: 5 },
    });

    for (const domain of ['PAGE_STRUCTURE', 'STYLES']) {
      const entry = coverage.find((item) => item.domain === domain);
      expect(entry?.state).toBe('PARTIAL');
      expect(entry?.limitationCodes).toContain('PAGE_MODEL_NOT_EXTRACTED_WITHIN_BUDGET');
    }
  });

  test('page coverage is available only when every eligible route has a page', () => {
    const coverage = projectDomainCoverage(bundle(), {
      pageExtraction: { eligible: 12, extracted: 12 },
    });

    expect(coverage.find((entry) => entry.domain === 'PAGE_STRUCTURE')?.state).toBe('AVAILABLE');
  });

  test('a repository with no page routes reports unavailable, not available-and-empty', () => {
    const coverage = projectDomainCoverage(bundle(), {
      pageExtraction: { eligible: 0, extracted: 0 },
    });

    // "This application has no pages" and "nothing reconstructed any pages"
    // look identical on screen, so the weaker claim is the one made.
    expect(coverage.find((entry) => entry.domain === 'PAGE_STRUCTURE')?.state).toBe('UNAVAILABLE');
  });

  test('without any extraction result at all, page coverage is still unavailable', () => {
    const coverage = projectDomainCoverage(bundle());

    expect(coverage.find((entry) => entry.domain === 'PAGE_STRUCTURE')?.state).toBe('UNAVAILABLE');
    expect(coverage.find((entry) => entry.domain === 'DATA_FLOW')?.state).toBe('UNAVAILABLE');
  });
});

/**
 * Scale, and the dead end that used to be at the end of it.
 *
 * The old ceiling of two hundred and fifty routes was not bounding the work,
 * it was hiding it: every route re-parsed the whole repository, so the count
 * was standing in for a quadratic cost. These assertions pin both halves of
 * the fix — the shared parse, and the fact that nothing is invisible because
 * it sorted late.
 */
describe('scale', () => {
  function largeRepository(routeCount: number): {
    files: { path: string; content: string }[];
    subjects: CanonicalSystemSubject[];
  } {
    const files: { path: string; content: string }[] = [
      {
        path: 'app/layout.tsx',
        content:
          'export default function RootLayout({ children }) { return <div>{children}</div>; }',
      },
      {
        path: 'app/globals.css',
        content: Array.from(
          { length: 400 },
          (_unused, index) => `.rule-${index} { padding: ${index}px; }`,
        ).join('\n'),
      },
      {
        path: 'components/Shared.tsx',
        content: 'export function Shared({ label }) { return <section>{label}</section>; }',
      },
    ];

    const subjects: CanonicalSystemSubject[] = [];
    for (let index = 0; index < routeCount; index += 1) {
      const id = `r${String(index).padStart(5, '0')}`;
      const path = `app/${id}/page.tsx`;
      files.push({
        path,
        content: [
          "import { Shared } from '../../components/Shared';",
          'export default function Page() {',
          `  return <main className="rule-${index % 400}"><h1>Route ${index}</h1><Shared label="Shared" /></main>;`,
          '}',
        ].join('\n'),
      });
      subjects.push(routeSubject(id, path));
    }

    return { files, subjects };
  }

  test('reconstructs every route of a two-thousand-route repository', () => {
    const { files, subjects } = largeRepository(2000);

    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects,
      files,
      timeBudgetMs: Number.POSITIVE_INFINITY,
    });

    expect(result.eligibleRouteCount).toBe(2000);
    expect(result.extractedRouteCount).toBe(2000);
    expect(result.budgetExhausted).toBe(false);
    expect(result.deferredRouteIds).toEqual([]);
    expect(result.resume).toBeUndefined();
  }, 300_000);

  test('names every route a truncated pass did not reach, and where to resume', () => {
    const { files, subjects } = largeRepository(40);

    let tick = 0;
    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects,
      files,
      timeBudgetMs: 5,
      // Each read advances the clock by a millisecond, so the budget expires
      // after a handful of routes without the test waiting for real time.
      clock: () => (tick += 1),
    });

    expect(result.budgetExhausted).toBe(true);
    expect(result.deferredRouteIds.length).toBeGreaterThan(0);
    expect(result.extractedRouteCount + result.deferredRouteIds.length).toBe(40);
    expect(result.resume?.nextRouteSubjectId).toBe(result.deferredRouteIds[0]);
    expect(result.resume?.snapshotId).toBe(BASE.snapshotId);
  });

  test('spends a resumed pass on the routes the first one deferred', () => {
    const { files, subjects } = largeRepository(12);

    let tick = 0;
    const first = extractPageModelsForSnapshot({
      ...BASE,
      subjects,
      files,
      timeBudgetMs: 4,
      clock: () => (tick += 1),
    });
    expect(first.budgetExhausted).toBe(true);

    const second = extractPageModelsForSnapshot({
      ...BASE,
      subjects,
      files,
      resume: first.resume,
      timeBudgetMs: Number.POSITIVE_INFINITY,
    });

    expect(second.models.map((model) => model.routeSubjectId)).toEqual([
      ...first.deferredRouteIds,
    ]);
    expect(second.budgetExhausted).toBe(false);
  });

  test('refuses a resume token from another snapshot rather than skipping routes', () => {
    const { files, subjects } = largeRepository(6);

    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects,
      files,
      resume: {
        snapshotId: 'snp_other',
        extractorVersion: '1.0.0',
        nextRouteSubjectId: 'r00004',
        completedRouteCount: 4,
      },
    });

    expect(result.extractedRouteCount).toBe(6);
  });

  test('never rebuilds a page a previous pass already stored', () => {
    const { files, subjects } = largeRepository(6);

    const result = extractPageModelsForSnapshot({
      ...BASE,
      subjects,
      files,
      alreadyExtractedRouteIds: ['r00000', 'r00001'],
    });

    expect(result.models.map((model) => model.routeSubjectId)).not.toContain('r00000');
    expect(result.outcomes.filter((outcome) => outcome.state === 'ALREADY_EXTRACTED')).toHaveLength(
      2,
    );
  });
});
