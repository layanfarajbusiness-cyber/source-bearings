/**
 * The fence around eight parallel workstreams.
 *
 * Builder Only is built by eight sessions working at once over one
 * application model. Each one is reasonable on its own, and the failure mode
 * is not that any of them is wrong — it is that a page-model session and a
 * route session both need to say what a route's identity is, both define it
 * correctly for their own purposes, and the two definitions cannot be
 * reconciled afterwards without rewriting both. This repository has already
 * paid for that shape twice: a duplicate rule generation and a duplicate scan
 * engine, each of which survived because it was locally correct.
 *
 * So the shared vocabulary lives in exactly one place per concept, and this
 * test fails the build when a workstream defines its own. It is a structural
 * test, not a behavioural one: when it fails the default assumption is that
 * the structure regressed, and widening the approved list below is a
 * deliberate act that needs its own justification.
 *
 * It also checks the reverse direction — that the ownership document exists
 * and that the directories it hands out do not overlap. Two workstreams told
 * they own the same folder will both edit it, and the conflict surfaces at
 * integration time when it is most expensive.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');

const OWNERSHIP_DOC = 'docs/builder-only/module-boundaries.md';

/**
 * Where each shared concept is allowed to be declared.
 *
 * A declaration anywhere else is a second canonical model, whatever it is
 * called locally.
 */
const CONTRACT_OWNERS: ReadonlyArray<{
  /** The exported name no workstream may redeclare. */
  readonly symbol: string;
  /** The files permitted to declare it. */
  readonly owners: readonly string[];
  readonly why: string;
}> = [
  {
    symbol: 'KnowledgeDerivationState',
    owners: ['packages/contracts/src/builder-only/knowledge.types.ts'],
    why: 'Five derivation states, or the interface cannot keep its accuracy promise.',
  },
  {
    symbol: 'KnowledgeDomain',
    owners: ['packages/contracts/src/builder-only/knowledge.types.ts'],
    why: 'Coverage is reported per domain; a second domain set makes coverage unreadable.',
  },
  {
    symbol: 'ApplicationKnowledgeGraphDto',
    owners: ['packages/contracts/src/builder-only/knowledge.types.ts'],
    why: 'One graph contract over the canonical System Model.',
  },
  {
    symbol: 'KnowledgeSubjectDto',
    owners: ['packages/contracts/src/builder-only/knowledge.types.ts'],
    why: 'Subject identity is canonical; a second subject type forks it.',
  },
  {
    symbol: 'KnowledgeRelationshipDto',
    owners: ['packages/contracts/src/builder-only/knowledge.types.ts'],
    why: 'Relationship identity is canonical; a second relationship type forks it.',
  },
  {
    symbol: 'StaticPageModel',
    owners: ['packages/contracts/src/builder-only/page.types.ts'],
    why: 'The extractor and the renderer are built by different workstreams against this.',
  },
  {
    symbol: 'StaticPageNode',
    owners: ['packages/contracts/src/builder-only/page.types.ts'],
    why: 'The renderer draws only these primitives; a second node type is a safety hole.',
  },
  {
    symbol: 'StaticPageNodeKind',
    owners: ['packages/contracts/src/builder-only/page.types.ts'],
    why: 'A closed primitive set is what keeps repository code out of the renderer.',
  },
  {
    symbol: 'StaticPageState',
    owners: ['packages/contracts/src/builder-only/page.types.ts'],
    why: 'States are produced by one workstream and rendered by another.',
  },
  {
    symbol: 'StaticPageAction',
    owners: ['packages/contracts/src/builder-only/page.types.ts'],
    why: 'Actions are produced by one workstream and rendered by another.',
  },
  {
    symbol: 'ExperienceModelDto',
    owners: ['packages/contracts/src/builder-only/experience.types.ts'],
    why: 'One experience contract over the canonical model; journeys read it, they do not fork it.',
  },
  {
    symbol: 'ExperienceInteractionDto',
    owners: ['packages/contracts/src/builder-only/experience.types.ts'],
    why: 'An interaction is produced by one workstream and drawn by another.',
  },
  {
    symbol: 'ExperienceStateTransitionDto',
    owners: ['packages/contracts/src/builder-only/experience.types.ts'],
    why: 'A transition is the connector a storyboard draws; two definitions is two graphs.',
  },
  {
    symbol: 'ExperienceStateKind',
    owners: ['packages/contracts/src/system/system.types.ts'],
    why: 'The experience vocabulary predates Builder Only; the second product re-exports it.',
  },
  {
    symbol: 'DataFlowDto',
    owners: ['packages/contracts/src/builder-only/data-flow.types.ts'],
    why: 'One flow contract over the canonical model; the extractor, the store and the explorer all read it.',
  },
  {
    symbol: 'DataFlowStepDto',
    owners: ['packages/contracts/src/builder-only/data-flow.types.ts'],
    why: 'A step is produced by one workstream and drawn by another; two definitions is two diagrams.',
  },
  {
    symbol: 'DataFlowOperation',
    owners: ['packages/contracts/src/builder-only/data-flow.types.ts'],
    why: 'The operation vocabulary decides what a lane, a layer and a count mean. A second one makes all three unreadable.',
  },
  {
    symbol: 'EvidenceRef',
    owners: ['packages/contracts/src/system/system.types.ts'],
    why: 'Source evidence is the platform-wide provenance type, shared with the System Model.',
  },
  {
    symbol: 'SourceEvidenceRef',
    owners: ['packages/domain/src/system-model/source.types.ts'],
    why: 'The canonical evidence record. Builder Only projects it; it does not redefine it.',
  },
  {
    symbol: 'CanonicalSystemSubject',
    owners: ['packages/domain/src/system-model/source.types.ts'],
    why: 'Route and component identity is canonical, not per-workstream.',
  },
  {
    symbol: 'BuilderOnlyDestination',
    owners: ['apps/web/src/features/builder-only/navigation.ts'],
    why: 'Five destinations, owned by the shell rather than by any feature in it.',
  },
  {
    symbol: 'BuilderOnlyAnalysisState',
    owners: ['apps/web/src/features/builder-only/api/analysis-state.ts'],
    why: 'One reading of whether analysis can be trusted yet.',
  },
];

/**
 * The directories each workstream owns.
 *
 * Kept here as well as in the README because a document drifts silently and a
 * test does not. These must stay disjoint: two workstreams handed the same
 * folder will both edit it.
 */
const WORKSTREAM_OWNERSHIP: Readonly<Record<string, readonly string[]>> = {
  'route-hierarchy': [
    'packages/analysis/src/builder-only/routes',
    'apps/web/src/features/builder-only/routes',
  ],
  'static-page-model': [
    'packages/analysis/src/builder-only/page-model',
    'packages/domain/src/application-knowledge/page',
  ],
  'page-renderer': ['apps/web/src/features/builder-only/page-view'],
  'inspector-source': ['apps/web/src/features/builder-only/inspector'],
  'states-journeys': [
    'packages/domain/src/application-knowledge/experience',
    'packages/analysis/src/builder-only/journeys',
    'apps/web/src/features/builder-only/journeys',
  ],
  'data-flow': [
    'packages/analysis/src/builder-only/data-flow',
    'packages/domain/src/application-knowledge/data-flow',
    'apps/web/src/features/builder-only/data-flow',
  ],
  'gaps-duplication': [
    'packages/analysis/src/builder-only/reconciliation',
    'apps/web/src/features/builder-only/gaps',
  ],
  'accuracy-scale': ['tests/builder-only/accuracy'],
};

function repoFiles(): string[] {
  return execSync('git ls-files', { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
}

/** Every source file a Builder Only workstream could write into. */
function candidateSources(): string[] {
  return repoFiles().filter(
    (file) =>
      /^(packages\/[^/]+\/src|apps\/[^/]+\/src)\/.*\.tsx?$/.test(file) &&
      existsSync(join(ROOT, file)),
  );
}

/** A top-level declaration or re-export of a name, ignoring comments. */
function declares(text: string, symbol: string): boolean {
  const body = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const declaration = new RegExp(
    String.raw`export\s+(?:declare\s+)?(?:type|interface|enum|const|class)\s+${symbol}\b`,
  );
  return declaration.test(body);
}

describe('Builder Only module boundaries', () => {
  const sources = candidateSources();

  it('declares every shared contract in exactly one approved file', () => {
    const offences: string[] = [];

    for (const contract of CONTRACT_OWNERS) {
      const declaringFiles = sources.filter((file) =>
        declares(readFileSync(join(ROOT, file), 'utf8'), contract.symbol),
      );

      for (const file of declaringFiles) {
        if (!contract.owners.includes(file)) {
          offences.push(`${contract.symbol} is declared in ${file}; ${contract.why}`);
        }
      }

      if (declaringFiles.length === 0) {
        offences.push(`${contract.symbol} is declared nowhere; ${contract.why}`);
      }
    }

    expect(offences).toEqual([]);
  });

  it('keeps every approved owner file present', () => {
    const missing = [...new Set(CONTRACT_OWNERS.flatMap((contract) => contract.owners))].filter(
      (file) => !existsSync(join(ROOT, file)),
    );

    expect(missing).toEqual([]);
  });

  it('publishes the workstream ownership document', () => {
    expect(existsSync(join(ROOT, OWNERSHIP_DOC))).toBe(true);
  });

  it('names every workstream in the ownership document, with its directories', () => {
    const doc = readFileSync(join(ROOT, OWNERSHIP_DOC), 'utf8');
    const missing: string[] = [];

    for (const [workstream, directories] of Object.entries(WORKSTREAM_OWNERSHIP)) {
      if (!doc.includes(workstream)) missing.push(`workstream ${workstream}`);
      for (const directory of directories) {
        if (!doc.includes(directory)) missing.push(`${workstream}: ${directory}`);
      }
    }

    expect(missing).toEqual([]);
  });

  it('hands no directory to two workstreams', () => {
    const owners = new Map<string, string[]>();

    for (const [workstream, directories] of Object.entries(WORKSTREAM_OWNERSHIP)) {
      for (const directory of directories) {
        owners.set(directory, [...(owners.get(directory) ?? []), workstream]);
      }
    }

    const shared = [...owners.entries()]
      .filter(([, claimants]) => claimants.length > 1)
      .map(([directory, claimants]) => `${directory}: ${claimants.join(', ')}`);

    expect(shared).toEqual([]);
  });

  it('nests no workstream directory inside another workstream directory', () => {
    const all = Object.entries(WORKSTREAM_OWNERSHIP).flatMap(([workstream, directories]) =>
      directories.map((directory) => ({ workstream, directory })),
    );

    const nested = all.flatMap((outer) =>
      all
        .filter(
          (inner) =>
            inner.workstream !== outer.workstream &&
            inner.directory.startsWith(`${outer.directory}/`),
        )
        .map((inner) => `${inner.workstream}'s ${inner.directory} sits inside ${outer.workstream}'s`),
    );

    expect(nested).toEqual([]);
  });
});
