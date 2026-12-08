/**
 * What the interface is allowed to say about a page it has been handed.
 *
 * The case that matters is the unreadable one. A route whose page file will
 * not parse produces a model with no established structure, and the honest
 * reading of that is "this is not covered" — not an empty page, which is what
 * the same model looks like if nobody asks.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import {
  pageStructureCoverage,
  pageStyleCoverage,
  summarizePageModel,
} from '../../../packages/domain/src/application-knowledge/page';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';

function build(files: SourceFile[] = dashboardRepository()) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files,
  });
}

describe('page knowledge', () => {
  it('counts what the page contains and names every unknown region', () => {
    const summary = summarizePageModel(build());

    expect(summary.nodeCount).toBeGreaterThan(0);
    expect(summary.countsByKind.HEADING).toBe(1);
    expect(summary.unknownRegions.map((region) => region.sourceName)).toContain('Chart');
    for (const region of summary.unknownRegions) expect(region.reason.length).toBeGreaterThan(10);
  });

  it('reports no node missing provenance for a model this platform built', () => {
    expect(summarizePageModel(build()).nodesWithoutEvidence).toEqual([]);
  });

  it('carries unresolved destinations rather than presenting them as resolved', () => {
    expect(summarizePageModel(build()).unresolvedActionTargets).toEqual(['/', '/settings']);
  });

  it('calls page structure partial while any region is unknown', () => {
    expect(pageStructureCoverage(build())).toMatchObject({
      domain: 'PAGE_STRUCTURE',
      state: 'PARTIAL',
    });
  });

  it('refuses to claim coverage for a route whose page could not be read', () => {
    const structure = pageStructureCoverage(
      extractStaticPageModel({
        routeSubjectId: 'sub_missing',
        snapshotId: 'snp_1',
        pageFile: 'app/absent/page.tsx',
        files: dashboardRepository(),
      }),
    );

    expect(structure.state).toBe('UNAVAILABLE');
    expect(structure.limitationCodes).toContain('PAGE_FILE_NOT_IN_SNAPSHOT');
  });

  it('calls styles partial while a utility class is left unexpanded', () => {
    const coverage = pageStyleCoverage(build());

    expect(coverage.state).toBe('PARTIAL');
    expect(coverage.limitationCodes).toContain('STYLE_SOURCE_NOT_PROVEN_UTILITY_CLASS');
  });
});
