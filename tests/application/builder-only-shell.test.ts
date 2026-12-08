/**
 * The workspace: five destinations plus settings, its own shell, no delivery
 * vocabulary, and no zero that is really an unknown.
 *
 * The vocabulary test keeps the product what it is. Procli once shipped a
 * buyer-facing delivery product beside this one; it has been removed, and a
 * builder who came to read their own routes should never be asked about
 * acceptance. The scanner below fails the build rather than trusting review to
 * catch a word that crept back in.
 *
 * The honest-state tests cover the other half. Before the feature workstreams
 * land, every destination has nothing to show — and "nothing to show" must
 * read as "not analysed yet", never as a confident zero. A screen that renders
 * `0 routes` while extraction has not run has told a lie that looks exactly
 * like a fact.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const apiGet = vi.fn();
const apiSend = vi.fn();

vi.mock('../../apps/web/src/server/api-client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  apiSend: (...args: unknown[]) => apiSend(...args),
  fixturesEnabled: () => false,
}));

import {
  BUILDER_ONLY_DESTINATIONS,
  WORKSPACE_SETTINGS,
  builderOnlyProjectPath,
} from '../../apps/web/src/features/builder-only/navigation';
import { toBuilderOnlyAnalysisState } from '../../apps/web/src/features/builder-only/api/analysis-state';
import { FoundationScreen } from '../../apps/web/src/features/builder-only/components/FoundationScreen';

const ROOT = join(__dirname, '..', '..');

beforeEach(() => {
  apiGet.mockReset();
  apiSend.mockReset();
});

describe('Builder Only navigation', () => {
  test('has exactly the five approved destinations, in order', () => {
    expect(BUILDER_ONLY_DESTINATIONS.map((entry) => entry.label)).toEqual([
      'Overview',
      'Routes',
      'Journeys',
      'Data Flow',
      'Gaps',
    ]);
  });

  test('uses only icons the design system already has', () => {
    // Pinned rather than extended: the icon set is not the foundation's to
    // grow, and an invented name is a runtime blank rather than a type error.
    expect(BUILDER_ONLY_DESTINATIONS.map((entry) => entry.icon)).toEqual([
      'scan',
      'arrow',
      'activity',
      'snapshot',
      'blocker',
    ]);
  });

  test('every destination resolves under the project, with the id encoded', () => {
    expect(
      BUILDER_ONLY_DESTINATIONS.map((entry) => builderOnlyProjectPath('a/b', entry.segment)),
    ).toEqual([
      '/understand/workspace/a%2Fb',
      '/understand/workspace/a%2Fb/routes',
      '/understand/workspace/a%2Fb/journeys',
      '/understand/workspace/a%2Fb/data-flow',
      '/understand/workspace/a%2Fb/gaps',
    ]);
    expect(builderOnlyProjectPath('a/b', WORKSPACE_SETTINGS.segment)).toBe(
      '/understand/workspace/a%2Fb/settings',
    );
  });

  test('every destination, and settings, has a page file', () => {
    for (const destination of [...BUILDER_ONLY_DESTINATIONS, WORKSPACE_SETTINGS]) {
      const path = join(
        ROOT,
        'apps/web/src/app/(builder-only)/understand/workspace/[projectId]',
        destination.segment,
        'page.tsx',
      );
      expect(() => statSync(path), `${destination.label} needs a page`).not.toThrow();
    }
  });

  test('the landing page links into the repository workspace', () => {
    for (const page of [
      'apps/web/src/app/(builder-only)/understand/repositories/page.tsx',
      'apps/web/src/app/(builder-only)/understand/page.tsx',
      'apps/web/src/app/page.tsx',
    ]) {
      expect(() => statSync(join(ROOT, page)), `${page} must exist`).not.toThrow();
    }
    const landing = readFileSync(join(ROOT, 'apps/web/src/app/page.tsx'), 'utf8');
    expect(landing).toContain("local ? '/demo' : repositoriesPath()");
    expect(landing).toContain('href={workspaceHref}');
    const workspace = readFileSync(
      join(ROOT, 'apps/web/src/app/(builder-only)/understand/page.tsx'),
      'utf8',
    );
    expect(workspace).toContain('redirect(repositoriesPath())');
  });
});

describe('the web app carries no buyer-delivery vocabulary', () => {
  const FORBIDDEN = ['buyer', 'acceptance', 'delivery scope', 'evidence upload', 'change order', 'invitation'];

  function sourceFiles(directory: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) out.push(...sourceFiles(path));
      else if (/\.tsx?$/.test(entry.name)) out.push(path);
    }
    return out;
  }

  /**
   * Copy with the machinery removed.
   *
   * Imports, comments and JSX attribute values are stripped, because this test
   * is about what a reader sees. `readDeliveryProject` in an import is not
   * buyer language on screen; "Ready for acceptance" in a heading is.
   *
   * `type` joined that list when Journeys added its first form. A form's
   * submit button is `type="submit"`, which a reader never sees and which
   * matched the delivery vocabulary this test exists to keep out. Leaving it
   * in would have made the test's only enforcement mechanism "do not build
   * forms" — and the alternative, dropping an attribute the browser needs,
   * would have traded a real behaviour for a passing assertion.
   */
  function visibleCopy(path: string): string {
    return readFileSync(path, 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/^\s*import[\s\S]*?from\s*'[^']*';\s*$/gm, '')
      .replace(/^\s*import\s+'[^']*';\s*$/gm, '')
      .replace(/(?:href|className|aria-label|name|id|key|htmlFor|type)=\{?["'][^"'}]*["']\}?/g, '');
  }

  const targets = [
    join(ROOT, 'apps/web/src/features/builder-only'),
    join(ROOT, 'apps/web/src/features/repository-context'),
    join(ROOT, 'apps/web/src/widgets'),
    join(ROOT, 'apps/web/src/app'),
  ];

  test('no web source shows delivery vocabulary to a reader', () => {
    const offences: string[] = [];

    for (const target of targets) {
      for (const file of sourceFiles(target)) {
        const copy = visibleCopy(file).toLowerCase();
        for (const word of FORBIDDEN) {
          if (copy.includes(word)) {
            offences.push(`${file.slice(ROOT.length + 1)}: ${word}`);
          }
        }
      }
    }

    expect(offences).toEqual([]);
  });
});

describe('analysis state is honest about what has not happened', () => {
  test('maps every model state without a silent default', () => {
    expect(toBuilderOnlyAnalysisState('CURRENT').state).toBe('AVAILABLE');
    expect(toBuilderOnlyAnalysisState('COMPLETED_WITH_LIMITATIONS').state).toBe('AVAILABLE');
    expect(toBuilderOnlyAnalysisState('MIXED_EVIDENCE').state).toBe('AVAILABLE');
    expect(toBuilderOnlyAnalysisState('NEWER_COMMIT_AVAILABLE').state).toBe('AVAILABLE');
    expect(toBuilderOnlyAnalysisState('STALE_AFTER_CHANGE').state).toBe('AVAILABLE');
    expect(toBuilderOnlyAnalysisState('BUILDING').state).toBe('BUILDING');
    expect(toBuilderOnlyAnalysisState('PARTIAL').state).toBe('BUILDING');
    expect(toBuilderOnlyAnalysisState('UNAVAILABLE').state).toBe('UNAVAILABLE');
  });

  test('every state carries a reason in words', () => {
    for (const modelState of [
      'CURRENT',
      'BUILDING',
      'COMPLETED_WITH_LIMITATIONS',
      'PARTIAL',
      'STALE_AFTER_CHANGE',
      'NEWER_COMMIT_AVAILABLE',
      'MIXED_EVIDENCE',
      'UNAVAILABLE',
    ] as const) {
      expect(toBuilderOnlyAnalysisState(modelState).reason.length).toBeGreaterThan(10);
    }
  });
});

describe('the foundation destination screens', () => {
  const overview = (modelState: string) => ({
    status: 'OK' as const,
    data: {
      context: {
        projectId: 'p1',
        projectName: 'Northwind',
        modelState,
        modelStateExplanation: 'Extraction finished.',
        extractionCompleteness: 1,
        unresolvedCount: 0,
        roleProjection: 'BUILDER',
        snapshotId: 'snp_1',
        commitSha: 'abc1234',
      },
      brief: [],
      inventory: [],
      unknowns: [],
      capabilities: [],
    },
  });

  test('states the destination purpose and never a count', async () => {
    apiGet.mockResolvedValue(overview('CURRENT'));

    const html = renderToStaticMarkup(
      await FoundationScreen({ projectId: 'p1', destinationKey: 'routes' }),
    );

    expect(html).toContain('Routes');
    expect(html).not.toMatch(/\b0 routes\b/i);
    expect(html).not.toMatch(/\bNo routes found\b/i);
  });

  test('says analysis is still building rather than showing an empty result', async () => {
    apiGet.mockResolvedValue(overview('BUILDING'));

    const html = renderToStaticMarkup(
      await FoundationScreen({ projectId: 'p1', destinationKey: 'journeys' }),
    );

    expect(html.toLowerCase()).toContain('still being built');
  });

  test('names the reason when the model is unavailable', async () => {
    apiGet.mockResolvedValue(overview('UNAVAILABLE'));

    const html = renderToStaticMarkup(
      await FoundationScreen({ projectId: 'p1', destinationKey: 'gaps' }),
    );

    expect(html.toLowerCase()).toContain('unavailable');
    expect(html).not.toMatch(/\b0\b/);
  });

  test('a failed read shows its code rather than an empty application', async () => {
    apiGet.mockResolvedValue({
      status: 'UNAVAILABLE',
      code: 'SNAPSHOT_NOT_FOUND',
      message: 'No snapshot has been captured for this project.',
      correlationId: 'cor_9',
    });

    const html = renderToStaticMarkup(
      await FoundationScreen({ projectId: 'p1', destinationKey: 'overview' }),
    );

    expect(html).toContain('SNAPSHOT_NOT_FOUND');
    expect(html).not.toMatch(/\b0\b/);
  });

  test('says its own analysis has not been built yet where that is true', async () => {
    apiGet.mockResolvedValue(overview('CURRENT'));

    const html = renderToStaticMarkup(
      await FoundationScreen({ projectId: 'p1', destinationKey: 'data-flow' }),
    );

    expect(html.toLowerCase()).toContain('not built yet');
  });
});
