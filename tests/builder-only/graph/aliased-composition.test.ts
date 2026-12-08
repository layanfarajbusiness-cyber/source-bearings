/**
 * The failure this whole resolver exists for, asserted end to end.
 *
 * A page imports `Button` from `@/components`. Two things stand between that
 * import and the graph: the alias, which only `tsconfig.json` explains, and the
 * barrel, which forwards the name without defining it. Miss either one and the
 * render edge has no target — and the interface then reports that the page
 * renders nothing. Not "unknown". An authoritative empty list, on a page that is
 * full of components.
 *
 * These assertions run the real extraction, because the resolver's own unit
 * tests cannot tell whether anything calls it. That was the shape of the
 * original bug: two extractors, each resolving imports its own way, neither
 * reading the tsconfig, and a green test suite the whole time.
 */
import { describe, expect, test } from 'vitest';

import { buildSystemModel } from '../../../packages/analysis/src/system-model';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';

const SNAPSHOT_ID = 'snp_alias_1';

function file(path: string, lines: readonly string[]): SourceFile {
  return { path, content: lines.join('\n') };
}

/**
 * A repository that imports the way repositories actually do.
 *
 * `@/components` is declared in the tsconfig, `components/index.ts` is a barrel
 * that defines nothing, and one component is re-exported under a different name
 * on the way out — the three things that each independently broke resolution.
 */
function application(): SourceFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({ name: 'aliased', dependencies: { next: '15.0.0' } }),
    },
    {
      path: 'tsconfig.json',
      content: JSON.stringify({
        compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } },
      }),
    },
    file('src/components/index.ts', [
      "export { Button } from './Button';",
      "export { Banner as PromoBanner } from './Banner';",
      "export * from './forms';",
    ]),
    file('src/components/Button.tsx', [
      'export function Button({ label }) {',
      '  return <button>{label}</button>;',
      '}',
    ]),
    file('src/components/Banner.tsx', [
      'export function Banner() {',
      '  return <aside>Promotion</aside>;',
      '}',
    ]),
    file('src/components/forms/index.ts', ["export { SearchField } from './SearchField';"]),
    file('src/components/forms/SearchField.tsx', [
      'export function SearchField() {',
      '  return <input aria-label="Search" />;',
      '}',
    ]),
    file('src/app/layout.tsx', [
      'export default function RootLayout({ children }) {',
      '  return <div>{children}</div>;',
      '}',
    ]),
    file('src/app/page.tsx', [
      "import { Button, PromoBanner, SearchField } from '@/components';",
      '',
      'export default function HomePage() {',
      '  return (',
      '    <main>',
      '      <PromoBanner />',
      '      <SearchField />',
      '      <Button label="Buy" />',
      '    </main>',
      '  );',
      '}',
    ]),
  ];
}

const model = buildSystemModel({
  tenantId: 'tnt_1',
  projectId: 'prj_1',
  snapshotId: SNAPSHOT_ID,
  files: application(),
  repositoryName: 'aliased',
  commitSha: 'a11a5ed',
  now: () => new Date('2026-09-19T00:00:00.000Z'),
});

/** Every subject name, so a miss reads as a name rather than as a count. */
const subjectNames = model.subjects.map((subject) => subject.humanName);

function resolvedTargetsFrom(sourceName: string, type: string): string[] {
  const byId = new Map(model.subjects.map((subject) => [subject.id, subject]));
  const source = model.subjects.find((subject) => subject.humanName === sourceName);
  if (!source) return [];

  return model.relationships
    .filter(
      (relationship) =>
        relationship.sourceSubjectId === source.id &&
        relationship.relationshipType === type &&
        relationship.targetSubjectId !== undefined,
    )
    .map((relationship) => byId.get(relationship.targetSubjectId!)?.humanName ?? '(missing)')
    .sort();
}

describe('a component imported through a tsconfig alias', () => {
  test('becomes a subject at all', () => {
    expect(subjectNames).toContain('Button');
  });

  test('is reached by a render edge from the page, not left dangling', () => {
    const rendered = resolvedTargetsFrom('Home', 'RENDERS');

    // All three. Before this work the page rendered none of them, and said so
    // as a fact rather than as an unknown: the alias was not understood, the
    // barrel was not followed, the instance node was dropped without being
    // resolved to the component it instantiates, and `<Button>` was mistaken
    // for an HTML `<button>` and discarded outright.
    expect(rendered).toEqual(['Banner', 'Button', 'Search field']);
  });
});

describe('a component re-exported under another name', () => {
  test('resolves to its definition rather than to the barrel', () => {
    const banner = model.subjects.find((subject) => subject.humanName === 'Banner');

    expect(banner).toBeDefined();
    // The definition, not `index.ts`. Resolving to the barrel makes every
    // component in a repository look like it lives in one file.
    expect(banner?.evidence.some((evidence) => evidence.path?.endsWith('Banner.tsx'))).toBe(true);
  });

  test('does not appear twice under both names', () => {
    // One canonical identity per component. A rename on the way out is an alias,
    // not a second component, and counting it twice inflates every total the
    // interface shows.
    const banners = subjectNames.filter((name) => name === 'Banner' || name === 'PromoBanner');

    expect(banners.length).toBeLessThanOrEqual(1);
  });
});

describe('a component behind two barrels', () => {
  test('resolves through the star re-export', () => {
    // Humanized, as every subject name is: the interface shows 'Search field'.
    expect(subjectNames).toContain('Search field');
  });
});

describe('what the resolver must still refuse to do', () => {
  test('no render edge points at a file merely because the name looks similar', () => {
    const byId = new Map(model.subjects.map((subject) => [subject.id, subject]));

    for (const relationship of model.relationships) {
      if (relationship.relationshipType !== 'RENDERS') continue;
      if (!relationship.targetSubjectId) continue;

      const target = byId.get(relationship.targetSubjectId);
      expect(target).toBeDefined();

      // Every resolved render target is a real subject with real evidence. A
      // guess would arrive with neither.
      expect(target!.evidence.length).toBeGreaterThan(0);
    }
  });

  test('the same repository resolves identically twice', () => {
    const again = buildSystemModel({
      tenantId: 'tnt_1',
      projectId: 'prj_1',
      snapshotId: SNAPSHOT_ID,
      files: application(),
      repositoryName: 'aliased',
      commitSha: 'a11a5ed',
      now: () => new Date('2026-09-19T00:00:00.000Z'),
    });

    expect(again.subjects.map((subject) => subject.id)).toEqual(
      model.subjects.map((subject) => subject.id),
    );
    expect(again.relationships.map((relationship) => relationship.id)).toEqual(
      model.relationships.map((relationship) => relationship.id),
    );
  });
});
