/**
 * Unknown stays visible.
 *
 * A page that omits what the extractor could not reconstruct looks complete
 * exactly where it is least trustworthy. Every case below is one the
 * extractor cannot resolve; in each one the requirement is the same, that
 * something is drawn, that it is labelled, and that it says why.
 */
import { describe, expect, it } from 'vitest';

import { extractStaticPageModel } from '../../../packages/analysis/src/builder-only/page-model';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import { PAGE_FILE, dashboardRepository } from './fixture-repository';
import { allNodes, findBySourceName } from './helpers';

function build(files: SourceFile[]) {
  return extractStaticPageModel({
    routeSubjectId: 'sub_dashboard',
    snapshotId: 'snp_1',
    pageFile: PAGE_FILE,
    files,
  });
}

function withPage(content: string): SourceFile[] {
  const files = dashboardRepository().filter((file) => file.path !== PAGE_FILE);
  files.push({ path: PAGE_FILE, content });
  return files;
}

describe('unknown regions', () => {
  it('bounds a third-party component instead of dropping it', () => {
    const chart = findBySourceName(build(dashboardRepository()), 'Chart');

    expect(chart).toHaveLength(1);
    expect(chart[0]?.kind).toBe('COMPONENT');
    expect(chart[0]?.unknownReason).toBeTruthy();
    expect(chart[0]?.properties?.title).toBe('Spend');
  });

  it('keeps the known children of an unresolvable component', () => {
    const built = build(
      withPage(
        [
          "import { Panel } from 'third-party-ui';",
          'export default function Page() {',
          '  return <Panel><h2>Revenue</h2></Panel>;',
          '}',
        ].join('\n'),
      ),
    );

    const panel = findBySourceName(built, 'Panel')[0];
    expect(panel?.kind).toBe('COMPONENT');
    expect(panel?.children.map((child) => child.sourceName)).toEqual(['h2']);
  });

  it('marks a dynamic tag name as unknown rather than guessing an element', () => {
    const built = build(
      withPage(
        [
          'export default function Page({ As }) {',
          '  return <div><As>text</As></div>;',
          '}',
        ].join('\n'),
      ),
    );

    const unknown = allNodes(built).filter((node) => node.kind === 'UNKNOWN' || node.kind === 'COMPONENT');
    expect(unknown.length).toBeGreaterThan(0);
    for (const node of unknown) expect(node.unknownReason).toBeTruthy();
  });

  it('degrades only the affected route when the page file will not parse', () => {
    const built = build(
      withPage('export default function Page() { return <div>unclosed }'),
    );

    expect(allNodes(built).some((node) => node.kind === 'UNKNOWN' || node.kind === 'PAGE')).toBe(true);
    expect(built.limitations.length).toBeGreaterThan(0);
    expect(built.derivation).toBe('UNKNOWN');
  });

  it('reports a page file that is not in the snapshot rather than returning an empty page', () => {
    const built = extractStaticPageModel({
      routeSubjectId: 'sub_missing',
      snapshotId: 'snp_1',
      pageFile: 'app/absent/page.tsx',
      files: dashboardRepository(),
    });

    expect(built.limitations).toContain('PAGE_FILE_NOT_IN_SNAPSHOT');
    expect(built.derivation).toBe('UNKNOWN');
  });

  it('never leaves an UNKNOWN or COMPONENT node without a reason', () => {
    const built = build(dashboardRepository());
    const silent = allNodes(built)
      .filter((node) => (node.kind === 'UNKNOWN' || node.kind === 'COMPONENT') && !node.unknownReason)
      .map((node) => node.sourceName ?? node.id);

    expect(silent).toEqual([]);
  });
});
