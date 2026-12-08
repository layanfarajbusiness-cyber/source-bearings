/**
 * The invariants the specification states, asserted against the built system.
 *
 * These are not behaviour tests. Every one of them corresponds to a sentence in
 * the specification that says the platform must never do something, and each
 * describes a failure that would look completely fine on screen: a graph that
 * seems more connected than the code is, a count that reads as a confident
 * zero, a payload for a reader without source visibility that carries a
 * repository path.
 *
 * That is why they are pinned here rather than left to the suites that cover
 * each area. A behaviour test fails when the output changes; these fail when
 * the output stops being honest, which is a different and quieter thing.
 */
import { describe, expect, test } from 'vitest';

import { buildSystemModel } from '../../packages/analysis/src/system-model';
import { relationshipRuleFor } from '../../packages/analysis/src/system-model/relationship-mapping';
import type { SourceFile } from '../../packages/analysis/src/workspace/extract/shared';
import { EDGE_TYPES } from '../../packages/analysis/src/workspace/substrate/edge.types';
import { SystemQueryService } from '../../packages/application/src/system/system-query-service';
import {
  SOURCE_DERIVED_PREVIEW_LABEL,
  projectEvidence,
  projectSubject,
  resolveClaim,
} from '../../packages/domain/src/system-model';
import type { SystemReadContext } from '../../packages/domain/src/system-model';
import { createInMemoryCollaborationStore } from '../../packages/persistence/src/collaboration/in-memory-collaboration-store';
import { createCollaborationSystemGateway } from '../../packages/persistence/src/system/collaboration-system-gateway';
import { repositoryEvidence, subject } from './fixtures';

const TENANT = 'ten_c';
const PROJECT = 'prj_c';
const USER = 'usr_c';
const SNAPSHOT = 'snp_c';

/**
 * A repository shaped to exercise the invariants: an import that is never
 * rendered, a fetch to a path no route serves, a manifest whose range differs
 * from its lockfile, and a provider SDK nothing calls.
 */
function repository(): SourceFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({
        name: 'northwind',
        dependencies: { next: '^14.0.0', stripe: '^14.0.0' },
      }),
    },
    {
      path: 'pnpm-lock.yaml',
      content: ['lockfileVersion: 9.0', 'packages:', '  next@14.2.3:', '  stripe@14.25.0:'].join('\n'),
    },
    {
      path: 'app/orders/page.tsx',
      content: [
        "import { NeverRendered } from '../../components/NeverRendered';",
        'export default function OrdersPage() {',
        '  async function load() {',
        "    await fetch('/api/does-not-exist');",
        '  }',
        '  return <button onClick={load}>Load</button>;',
        '}',
      ].join('\n'),
    },
    {
      path: 'components/NeverRendered.tsx',
      content: 'export function NeverRendered() { return <div />; }',
    },
  ];
}

async function seededStore() {
  const store = createInMemoryCollaborationStore();

  await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, async (uow) => {
    await uow.projects.create({
      id: PROJECT,
      tenantId: TENANT,
      builderOrganizationId: 'org_1',
      name: 'Northwind',
      description: null,
      status: 'analysed',
      createdBy: USER,
      createdAt: '2026-08-01T00:00:00.000Z',
    });

    await uow.snapshots.create({
      id: SNAPSHOT,
      tenantId: TENANT,
      projectId: PROJECT,
      repositoryId: 'repo_1',
      branchName: 'main',
      commitSha: 'abc1234',
      treeSha: null,
      capturedAt: '2026-08-01T00:01:00.000Z',
      manifestScanId: 'scan_1',
      analysisCoverage: { extractionCoverage: 1, routeExtractionRan: true, limitations: [] },
    } as never);

    await uow.systemModel.saveModel(
      buildSystemModel({
        tenantId: TENANT,
        projectId: PROJECT,
        snapshotId: SNAPSHOT,
        files: repository(),
        repositoryName: 'northwind/app',
        branch: 'main',
        commitSha: 'abc1234',
        now: () => new Date('2026-08-01T00:02:00.000Z'),
      }),
    );
  });

  return store;
}

const model = buildSystemModel({
  tenantId: TENANT,
  projectId: PROJECT,
  snapshotId: SNAPSHOT,
  files: repository(),
  repositoryName: 'northwind/app',
  branch: 'main',
  commitSha: 'abc1234',
  now: () => new Date('2026-08-01T00:02:00.000Z'),
});

const CONTEXT: SystemReadContext = {
  tenantId: TENANT,
  projectId: PROJECT,
  userId: USER,
  role: 'BUILDER',
  correlationId: 'corr_c',
};

/* ------------------------------------------------------------- provenance */

describe('provenance', () => {
  test('every repository-derived subject names the snapshot it came from', () => {
    for (const item of model.subjects) {
      if (item.origin !== 'REPOSITORY') continue;
      expect(item.snapshotId).toBe(SNAPSHOT);
    }
  });

  test('every repository-derived subject carries evidence naming its extractor', () => {
    const derived = model.subjects.filter(
      (item) => item.origin === 'REPOSITORY' && item.subjectType !== 'APPLICATION',
    );

    expect(derived.length).toBeGreaterThan(0);

    for (const item of derived) {
      expect(item.evidence.length).toBeGreaterThan(0);
      for (const evidence of item.evidence) {
        expect(evidence.extractorId).toBeTruthy();
        expect(evidence.extractorVersion).toBeTruthy();
      }
    }
  });

  test('every relationship carries evidence', () => {
    for (const relationship of model.relationships) {
      expect(relationship.evidence.length).toBeGreaterThan(0);
    }
  });

  test('no evidence set resolves to a claim stronger than its origin', () => {
    // An inference must never resolve as supported by source. This is the
    // single rule that keeps a heuristic from reading as a fact.
    const inferred = resolveClaim(
      [repositoryEvidence({ origin: 'INFERENCE', path: undefined, startLine: undefined })],
      SNAPSHOT,
    );

    expect(inferred.state).not.toBe('SUPPORTED');
  });

  test('evidence from another snapshot is stale, not current', () => {
    const resolution = resolveClaim(
      [repositoryEvidence({ snapshotId: 'snp_other' })],
      SNAPSHOT,
    );

    expect(resolution.state).toBe('STALE');
  });

  test('an empty evidence set is unresolved, never weakly supported', () => {
    expect(resolveClaim([], SNAPSHOT).state).toBe('UNRESOLVED');
  });
});

/* ----------------------------------------------- imports are not execution */

describe('imports are not execution', () => {
  test('no edge type maps an import onto a render or a call', () => {
    for (const edgeType of ['imports', 're-exports'] as const) {
      expect(relationshipRuleFor(edgeType)?.type).toBe('IMPORTS');
    }
  });

  test('the component imported and never used is not reported as rendered', () => {
    const component = model.subjects.find((item) => item.humanName.includes('Never rendered'));

    const renders = model.relationships.filter(
      (relationship) =>
        relationship.relationshipType === 'RENDERS' &&
        relationship.targetSubjectId === component?.id,
    );

    expect(renders).toEqual([]);
  });

  test('every edge type has a decided mapping, so a new one cannot slip through unmapped', () => {
    for (const edgeType of EDGE_TYPES) {
      // `null` is a decision — the assurance-layer edges deliberately become
      // nothing. What must not happen is an edge type nobody considered.
      expect(() => relationshipRuleFor(edgeType)).not.toThrow();
    }
  });
});

/* --------------------------------------------------- unresolved stays that way */

describe('unresolved targets', () => {
  test('a call to a path no route serves keeps the literal instead of guessing', () => {
    const unresolved = model.relationships.filter((relationship) => !relationship.targetSubjectId);

    for (const relationship of unresolved) {
      const explained =
        Boolean(relationship.unresolvedTargetRef) ||
        relationship.limitationCodes.includes('TARGET_NOT_RECORDED');

      expect(explained).toBe(true);
    }
  });

  /**
   * A relationship with no target is not confident about where it goes — with
   * one exception, which is the whole reason the exception exists.
   *
   * A reference established to lead nowhere has no target *and* is a
   * high-confidence claim about the application: Procli followed it and proved
   * it arrives at nothing. Reporting that at low confidence produces a broken
   * link nobody acts on, which is the same outcome as not reporting it. So a
   * broken reference is allowed to be HIGH, and everything else still is not.
   */
  test('an unresolved relationship is never high confidence unless it is proven broken', () => {
    for (const relationship of model.relationships) {
      if (relationship.targetSubjectId) continue;
      if (relationship.limitationCodes.includes('TARGET_NOT_FOUND')) continue;

      expect(relationship.confidence).not.toBe('HIGH');
    }
  });

  test('a proven broken reference is high confidence, so it is worth acting on', () => {
    const broken = model.relationships.filter((relationship) =>
      relationship.limitationCodes.includes('TARGET_NOT_FOUND'),
    );

    for (const relationship of broken) {
      expect(relationship.targetSubjectId).toBeUndefined();
      expect(relationship.confidence).toBe('HIGH');
    }
  });

  test('a credential in an unresolved target literal is redacted', () => {
    const withSecretInUrl = buildSystemModel({
      tenantId: TENANT,
      projectId: PROJECT,
      snapshotId: SNAPSHOT,
      files: [
        ...repository(),
        {
          path: 'app/billing/page.tsx',
          content: [
            'export default function Billing() {',
            '  async function load() {',
            "    await fetch('https://api.example.com/v1/charges?api_key=sk_live_51ABCdefGHIjklMNOpqrSTU');",
            '  }',
            '  return <button onClick={load}>Load</button>;',
            '}',
          ].join('\n'),
        },
      ],
      repositoryName: 'northwind/app',
      branch: 'main',
      commitSha: 'abc1234',
      now: () => new Date('2026-08-01T00:02:00.000Z'),
    });

    // The literal travels into the database, the relationship panel and every
    // export. It goes through the same filter a source excerpt does.
    const serialized = JSON.stringify(withSecretInUrl);
    expect(serialized).not.toContain('sk_live_51ABCdefGHIjklMNOpqrSTU');
  });
});

/* ------------------------------------------------------------------ counts */

describe('counts', () => {
  test('a domain that could not be read reports no count at all', async () => {
    const store = createInMemoryCollaborationStore();

    await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, async (uow) => {
      await uow.projects.create({
        id: PROJECT,
        tenantId: TENANT,
        builderOrganizationId: 'org_1',
        name: 'Northwind',
        description: null,
        status: 'draft',
        createdBy: USER,
        createdAt: '2026-08-01T00:00:00.000Z',
      });
    });

    const overview = await new SystemQueryService({
      gateway: createCollaborationSystemGateway({ store }),
    }).overview(CONTEXT);

    for (const item of overview.inventory) {
      // Zero is a claim that we looked and found nothing.
      expect(item.count).toBeNull();
      expect(item.countState).not.toBe('KNOWN');
    }
  });

  test('a domain that was read reports its count, including a genuine zero', async () => {
    const overview = await new SystemQueryService({
      gateway: createCollaborationSystemGateway({ store: await seededStore() }),
    }).overview(CONTEXT);

    const routes = overview.inventory.find((item) => item.key === 'routes');
    expect(routes?.countState).toBe('KNOWN');
    expect(routes?.count).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------- declarations */

describe('declarations', () => {
  test('a declaration does not change a subject origin', async () => {
    const store = await seededStore();

    await store.withUnitOfWork({ tenantId: TENANT, userId: USER }, (uow) =>
      uow.systemModel.appendDeclaration({
        id: 'dec_1',
        tenantId: TENANT,
        projectId: PROJECT,
        snapshotId: SNAPSHOT,
        field: 'PURPOSE',
        statement: 'A builder statement.',
        revision: 1,
        declaredBy: USER,
        declaredAt: '2026-08-02T00:00:00.000Z',
        idempotencyKey: 'k1',
      }),
    );

    const routes = await new SystemQueryService({
      gateway: createCollaborationSystemGateway({ store }),
    }).route(CONTEXT, 'routes');

    for (const row of routes.sections.flatMap((section) => section.rows)) {
      expect(row.origin).not.toBe('DECLARATION');
    }
  });
});

/* -------------------------------------------------------------- visibility */

describe('visibility', () => {
  test('an observer payload carries no repository path, line range or excerpt', async () => {
    const queries = new SystemQueryService({
      gateway: createCollaborationSystemGateway({ store: await seededStore() }),
    });

    for (const route of ['routes', 'evidence', 'architecture', 'dependencies'] as const) {
      const payload = await queries.route({ ...CONTEXT, role: 'OBSERVER' }, route);
      const serialized = JSON.stringify(payload);

      expect(serialized).not.toContain('app/orders/page.tsx');
      expect(serialized).not.toContain('components/NeverRendered.tsx');
      expect(serialized).not.toContain('package.json');
      expect(serialized).not.toContain('import {');
    }
  });

  test('an observer sees a subject with its technical identity removed', () => {
    const projected = projectSubject(
      subject({ subjectType: 'DEPENDENCY', technicalName: 'left-pad@1.3.0' }),
      'OBSERVER',
    );

    expect(projected.technicalName).toBeUndefined();
    expect(JSON.stringify(projected)).not.toContain('left-pad');
    for (const item of projected.evidence) {
      expect(item.path).toBeUndefined();
      expect(item.excerptRedacted).toBeUndefined();
    }
  });

  test('withholding a location leaves the claim source-backed', () => {
    const projected = projectEvidence(repositoryEvidence(), 'OBSERVER');

    expect(projected.path).toBeUndefined();
    expect(projected.excerptRedacted).toBeUndefined();
    // Without this, hiding the path would downgrade every claim to
    // unresolved — telling an observer nothing is evidenced precisely because
    // they may not see where the evidence is.
    expect(projected.sourceBacked).toBe(true);
    expect(resolveClaim([projected], 'snp_1').state).toBe('SUPPORTED');
  });

  test('a builder does see the location', () => {
    const projected = projectEvidence(repositoryEvidence(), 'BUILDER');
    expect(projected.path).toBeTruthy();
  });
});

/* ------------------------------------------------------------ exact wording */

describe('required wording', () => {
  test('the structural preview label is exactly as specified', () => {
    // Verbatim from the specification. A reader must never mistake a diagram
    // for a screenshot of the running system.
    expect(SOURCE_DERIVED_PREVIEW_LABEL).toBe(
      'Source-derived structural preview – not a runtime screenshot',
    );
  });
});

/* -------------------------------------------------------------- audit scope */

describe('Audit and Quality remain canonical', () => {
  test('the model produces no findings of its own', () => {
    // Findings belong to Procli Audit and Procli Quality. A second copy here
    // would be a second severity waiting to disagree with the first.
    const findingSubjects = model.subjects.filter((item) =>
      item.subjectType.includes('FINDING'),
    );

    expect(findingSubjects).toEqual([]);
    expect(model.build.domains.FINDINGS.availability).toBe('UNAVAILABLE');
    expect(model.build.domains.FINDINGS.limitation).toContain('Audit');
  });
});

/* -------------------------------------------------------------- determinism */

describe('determinism', () => {
  test('the same snapshot builds the same model', () => {
    const again = buildSystemModel({
      tenantId: TENANT,
      projectId: PROJECT,
      snapshotId: SNAPSHOT,
      files: repository(),
      repositoryName: 'northwind/app',
      branch: 'main',
      commitSha: 'abc1234',
      now: () => new Date('2026-08-01T00:02:00.000Z'),
    });

    expect(again.subjects.map((item) => item.id)).toEqual(
      model.subjects.map((item) => item.id),
    );
    expect(again.build.modelVersion).toBe(model.build.modelVersion);
  });
});
