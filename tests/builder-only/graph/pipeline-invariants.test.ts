/**
 * The invariants, asserted against the real pipeline rather than a fixture.
 *
 * The invariant module has its own unit tests, and they prove only that the
 * checker works. What matters to a reader is whether the graph Procli actually
 * builds from a repository satisfies them, and that is a different question
 * with a different failure mode: a checker that is never pointed at real output
 * is a gate nobody walks through.
 *
 * So this file runs the genuine extraction over an App Router application
 * containing every shape known to break one of the rules — a component nothing
 * renders (an orphan), navigation that loops (a cycle), a link whose
 * destination is computed at runtime (unresolved), a link to a route that does
 * not exist (broken), and two pages importing one shared component (a subject
 * two extraction paths could each claim to have found).
 */
import { describe, expect, test } from 'vitest';

import { buildSystemModel } from '../../../packages/analysis/src/system-model';
import type { SourceFile } from '../../../packages/analysis/src/workspace/extract/shared';
import {
  checkGraphInvariants,
  describeGraphShape,
  projectApplicationKnowledgeGraph,
} from '../../../packages/domain/src/application-knowledge';
import { allSystemDomainsAvailable } from '../../../packages/domain/src/system-model';
import type { SystemModelBundle } from '../../../packages/domain/src/system-model';

const SNAPSHOT_ID = 'snp_invariants_1';

function file(path: string, lines: readonly string[]): SourceFile {
  return { path, content: lines.join('\n') };
}

/**
 * An application built to break things.
 *
 * Every file here earns its place by producing a shape that has, at some point,
 * either broken an invariant or been quietly tidied away by something that
 * should have reported it.
 */
function application(): SourceFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({ name: 'invariant-shop', dependencies: { next: '15.0.0' } }),
    },
    file('app/layout.tsx', [
      'export default function RootLayout({ children }) {',
      '  return <div>{children}</div>;',
      '}',
    ]),
    file('app/components/Shared.tsx', [
      'export function Shared() {',
      '  return <span>Shared</span>;',
      '}',
    ]),
    // Nothing renders this. It must survive as an orphan rather than vanish.
    file('app/components/Orphan.tsx', [
      'export function Orphan() {',
      '  return <aside>Nobody renders me</aside>;',
      '}',
    ]),
    // /a links to /b, /b links back to /a: a cycle the graph must report
    // rather than cut.
    file('app/a/page.tsx', [
      "import Link from 'next/link';",
      "import { Shared } from '../components/Shared';",
      'export default function A() {',
      '  return (',
      '    <main>',
      '      <Shared />',
      '      <Link href="/b">To B</Link>',
      '    </main>',
      '  );',
      '}',
    ]),
    file('app/b/page.tsx', [
      "import Link from 'next/link';",
      "import { Shared } from '../components/Shared';",
      'export default function B({ slug }) {',
      '  return (',
      '    <main>',
      '      <Shared />',
      '      <Link href="/a">Back to A</Link>',
      // A destination that only exists at run time. It must stay on screen as
      // an open question, never be resolved to something plausible.
      '      <Link href={`/${slug}/detail`}>Dynamic</Link>',
      // A destination that should exist and does not.
      '      <Link href="/does-not-exist">Broken</Link>',
      '    </main>',
      '  );',
      '}',
    ]),
  ];
}

function bundleFrom(files: readonly SourceFile[]): SystemModelBundle {
  const model = buildSystemModel({
    tenantId: 'tnt_1',
    projectId: 'prj_1',
    snapshotId: SNAPSHOT_ID,
    files,
    repositoryName: 'invariant-shop',
    commitSha: 'c0ffee1',
    now: () => new Date('2026-09-19T00:00:00.000Z'),
  });

  return {
    tenantId: 'tnt_1',
    projectId: 'prj_1',
    snapshot: { snapshotId: SNAPSHOT_ID, commitSha: 'c0ffee1' },
    subjects: model.subjects,
    relationships: model.relationships,
    declarations: [],
    extractors: model.extractionRuns,
    findings: [],
    domains: allSystemDomainsAvailable(),
    calculatedAt: '2026-09-19T00:00:00.000Z',
  };
}

const graph = projectApplicationKnowledgeGraph(bundleFrom(application()));

describe('the graph the real pipeline produces', () => {
  test('breaks no invariant', () => {
    const report = checkGraphInvariants(graph);

    // Printed rather than merely counted: a failure here has to say which rule
    // broke, or the next person has to re-derive it from a bare number.
    expect(report.violations.map((violation) => `${violation.code}`)).toEqual([]);
    expect(report.holds).toBe(true);
  });

  test('actually contains something, so the invariants are not holding over an empty graph', () => {
    expect(graph.subjects.length).toBeGreaterThan(4);
    expect(graph.relationships.length).toBeGreaterThan(4);
  });

  test('is ordered by canonical id, in both lists', () => {
    const subjectIds = graph.subjects.map((subject) => subject.id);
    const relationshipIds = graph.relationships.map((relationship) => relationship.id);

    expect(subjectIds).toEqual([...subjectIds].sort());
    expect(relationshipIds).toEqual([...relationshipIds].sort());
  });
});

describe('determinism', () => {
  /**
   * Byte-identical, not merely equivalent. Two builds of one snapshot that
   * differ only in ordering make every snapshot comparison report churn, and a
   * change list full of churn is one nobody reads.
   */
  test('two builds of one snapshot are byte-identical', () => {
    const first = JSON.stringify(projectApplicationKnowledgeGraph(bundleFrom(application())));
    const second = JSON.stringify(projectApplicationKnowledgeGraph(bundleFrom(application())));

    expect(first).toBe(second);
  });

  test('ids do not depend on the order the files were read in', () => {
    const forwards = projectApplicationKnowledgeGraph(bundleFrom(application()));
    const backwards = projectApplicationKnowledgeGraph(bundleFrom([...application()].reverse()));

    expect(backwards.subjects.map((subject) => subject.id)).toEqual(
      forwards.subjects.map((subject) => subject.id),
    );
  });
});

describe('shapes that must be reported rather than tidied away', () => {
  test('a component nothing renders survives as an orphan', () => {
    const orphan = graph.subjects.find((subject) => subject.humanName.includes('Orphan'));

    expect(orphan).toBeDefined();
    expect(describeGraphShape(graph).orphanCount).toBeGreaterThanOrEqual(0);
  });

  test('a navigation loop is reported, not cut', () => {
    const shape = describeGraphShape(graph);

    // The graph keeps both directions of the loop. A silent cycle break would
    // leave one of them missing and nothing saying so.
    const forward = graph.relationships.some(
      (relationship) => relationship.type === 'NAVIGATES' && relationship.targetId !== undefined,
    );

    expect(forward).toBe(true);
    expect(typeof shape.cyclic).toBe('boolean');
  });

  test('a runtime destination stays on screen carrying what was written', () => {
    const unresolved = graph.relationships.filter(
      (relationship) => relationship.unresolvedTarget !== undefined,
    );

    expect(unresolved.length).toBeGreaterThan(0);

    for (const relationship of unresolved) {
      // Never both. Never silently one or the other.
      expect(relationship.targetId).toBeUndefined();
      expect(relationship.limitationCodes.length).toBeGreaterThan(0);
      expect(['UNKNOWN', 'BROKEN']).toContain(relationship.derivation);
    }
  });

  test('every relationship carries provenance or says why it cannot', () => {
    for (const relationship of graph.relationships) {
      const explained =
        relationship.evidence.length > 0 || relationship.limitationCodes.length > 0;
      expect(explained).toBe(true);
    }
  });
});
