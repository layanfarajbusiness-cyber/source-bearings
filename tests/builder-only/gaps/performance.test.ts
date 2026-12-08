/**
 * What happens at the size of a repository nobody wants to analyse.
 *
 * Two thousand routes, ten thousand components, ten thousand backend subjects
 * and fifty thousand relationships, built synthetically rather than parsed —
 * this measures the analyzers, not the extractors, and a fixture that had to
 * be parsed first would spend its whole budget before the code under test ran.
 *
 * The thing being asserted is not a wall-clock number. It is a *shape*:
 *
 * - Duplication never compares every pair in the repository. It blocks by
 *   category and by a coarse key, caps each block, and reports the cap. Ten
 *   thousand components in one unbounded block is fifty million comparisons;
 *   the same ten thousand in capped blocks is a rounding error.
 * - Reachability is bounded by nodes visited rather than by depth. A depth
 *   bound on a wide graph stops early while claiming completeness, which is
 *   the failure the whole reachability analyzer exists to avoid.
 * - A bounded run says it was bounded. A truncated analysis reporting itself
 *   as complete would let a reader conclude the rest of the application is
 *   clean, which is the most expensive thing an empty result can mean.
 * - The catalogue window is bounded, and the payload the browser receives is a
 *   page of rows rather than the whole graph.
 *
 * The timings are generous on purpose. A tight bound turns a slow machine into
 * a red build, and this suite is not a benchmark — the benchmark gate is.
 */
import { describe, expect, test } from 'vitest';

import { analyseGapsForSnapshot } from '../../../packages/analysis/src/builder-only/gaps';
import { selectGapWindow } from '../../../packages/analysis/src/builder-only/gaps';
import { groupGapFindings } from '../../../packages/domain/src/application-knowledge';
import type {
  ExperienceModelDto,
  KnowledgeDomainCoverage,
} from '../../../packages/contracts/src';
import type {
  CanonicalSystemRelationship,
  CanonicalSystemSubject,
  SourceEvidenceRef,
} from '../../../packages/domain/src/system-model';

const ROUTES = 2000;
const COMPONENTS = 10000;
const BACKENDS = 10000;
const RELATIONSHIPS = 50000;

function evidence(id: string, path: string): SourceEvidenceRef {
  return {
    id,
    origin: 'REPOSITORY',
    label: 'Synthetic evidence',
    path,
    startLine: 1,
    endLine: 2,
    commitSha: 'c'.repeat(40),
    snapshotId: 'snap_big',
    extractorId: 'test',
    extractorVersion: '1.0.0',
    confidence: 'HIGH',
    limitationCodes: [],
  };
}

function subject(
  id: string,
  subjectType: CanonicalSystemSubject['subjectType'],
  index: number,
  detail?: CanonicalSystemSubject['detail'],
): CanonicalSystemSubject {
  return {
    id,
    subjectType,
    canonicalKey: `${subjectType}:${String(index)}`,
    humanName: `${subjectType} ${String(index)}`,
    origin: 'REPOSITORY',
    confidence: 'HIGH',
    lifecycleState: 'ACTIVE',
    evidence: [evidence(`ev_${id}`, `src/${subjectType.toLowerCase()}/${String(index)}.ts`)],
    limitationCodes: [],
    snapshotId: 'snap_big',
    ownerApplicationId: 'app_1',
    detail,
  };
}

/**
 * A repository-sized model, built once.
 *
 * Deliberately not all distinct: one route pattern in every hundred is
 * repeated, so the address-conflict detector has something real to find, and
 * the component canonical keys repeat every five hundred so duplication has
 * blocks with several members in them. A fixture where everything is unique
 * measures the happy path and nothing else.
 */
function bigModel(): {
  subjects: CanonicalSystemSubject[];
  relationships: CanonicalSystemRelationship[];
  experience: ExperienceModelDto;
  coverage: KnowledgeDomainCoverage[];
} {
  const subjects: CanonicalSystemSubject[] = [
    subject('app_1', 'APPLICATION', 0),
  ];

  for (let index = 0; index < ROUTES; index += 1) {
    subjects.push(
      subject(`route_${String(index)}`, 'ROUTE', index, {
        routePattern: `/section/${String(index % 1900)}/page`,
        routeKind: 'PAGE',
      }),
    );
  }

  for (let index = 0; index < COMPONENTS; index += 1) {
    subjects.push(subject(`cmp_${String(index)}`, 'COMPONENT', index % 500));
  }

  for (let index = 0; index < BACKENDS; index += 1) {
    subjects.push(
      subject(`api_${String(index)}`, 'API_ENDPOINT', index, {
        routePattern: `/api/thing/${String(index)}`,
        method: 'GET',
      }),
    );
  }

  const relationships: CanonicalSystemRelationship[] = [];

  for (let index = 0; index < RELATIONSHIPS; index += 1) {
    const from = `route_${String(index % ROUTES)}`;
    const to =
      index % 3 === 0
        ? `cmp_${String(index % COMPONENTS)}`
        : `api_${String(index % BACKENDS)}`;

    relationships.push({
      id: `rel_${String(index)}`,
      sourceSubjectId: from,
      targetSubjectId: to,
      relationshipType: index % 3 === 0 ? 'RENDERS' : 'CALLS',
      origin: 'REPOSITORY',
      confidence: 'HIGH',
      evidence: [evidence(`ev_rel_${String(index)}`, `src/route/${String(index % ROUTES)}.ts`)],
      direction: 'DIRECTED',
      runtimeObserved: false,
      inferred: false,
      limitationCodes: [],
    });
  }

  const screens = Array.from({ length: ROUTES }, (unused, index) => ({
    id: `screen_${String(index)}`,
    routeSubjectId: `route_${String(index)}`,
    humanName: `Screen ${String(index)}`,
    routePattern: `/section/${String(index % 1900)}/page`,
    dynamic: false,
    accessSubjectIds: [],
    reconstructed: true,
    derivation: 'RESOLVED' as const,
    evidence: [],
    limitationCodes: [],
  }));

  const interactions = Array.from({ length: ROUTES - 1 }, (unused, index) => ({
    id: `int_${String(index)}`,
    screenId: `screen_${String(index)}`,
    label: `Go to ${String(index + 1)}`,
    kind: 'NAVIGATE' as const,
    eventType: 'CLICK' as const,
    targetKind: 'INTERNAL_SCREEN' as const,
    targetScreenId: `screen_${String(index + 1)}`,
    candidateScreenIds: [],
    asynchronous: false,
    derivation: 'RESOLVED' as const,
    evidence: [],
    limitationCodes: [],
  }));

  const experience: ExperienceModelDto = {
    version: '1.0.0',
    projectId: 'prj_big',
    snapshotId: 'snap_big',
    screens,
    states: [],
    interactions,
    transitions: [],
    entryPoints: [{ screenId: 'screen_0', reason: 'ROOT_ROUTE', derivation: 'RESOLVED', limitationCodes: [] }],
    terminals: [],
    declaredJourneys: [],
    coverage: [],
    truncation: {
      screensTruncated: false,
      interactionsTruncated: false,
      transitionsTruncated: false,
      screenLimit: 100000,
      interactionLimit: 100000,
      transitionLimit: 100000,
    },
    limitationCodes: [],
  };

  const coverage: KnowledgeDomainCoverage[] = [
    { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
    { domain: 'PAGE_STRUCTURE', state: 'AVAILABLE', limitationCodes: [] },
    { domain: 'STYLES', state: 'AVAILABLE', limitationCodes: [] },
    { domain: 'ACTIONS', state: 'AVAILABLE', limitationCodes: [] },
    { domain: 'STATES', state: 'AVAILABLE', limitationCodes: [] },
    { domain: 'JOURNEYS', state: 'AVAILABLE', limitationCodes: [] },
    { domain: 'DATA_FLOW', state: 'AVAILABLE', limitationCodes: [] },
  ];

  return { subjects, relationships, experience, coverage };
}

const MODEL = bigModel();

function analyse() {
  return analyseGapsForSnapshot({
    tenantId: 'ten_1',
    projectId: 'prj_big',
    snapshotId: 'snap_big',
    subjects: MODEL.subjects,
    relationships: MODEL.relationships,
    experience: MODEL.experience,
    dataFlows: [],
    pages: [],
    baseCoverage: MODEL.coverage,
  });
}

describe('a repository-sized model', () => {
  test('the fixture really is that big', () => {
    expect(MODEL.subjects.length).toBeGreaterThan(ROUTES + COMPONENTS + BACKENDS - 1);
    expect(MODEL.relationships).toHaveLength(RELATIONSHIPS);
  });

  test('the whole analysis completes inside a generous budget', () => {
    const started = Date.now();
    const result = analyse();
    const elapsed = Date.now() - started;

    expect(result.findings.length).toBeGreaterThan(0);
    // Generous on purpose: a tight bound turns a slow machine into a red
    // build, and what this is really asserting is that nothing here is
    // quadratic in the size of the repository.
    expect(elapsed).toBeLessThan(30000);
  });

  test('duplication never compares every pair in the repository', () => {
    const result = analyse();

    // Ten thousand components in one unbounded block is fifty million
    // comparisons. Blocked and capped, the candidate count stays bounded.
    expect(result.duplication.length).toBeLessThanOrEqual(2000);
  });

  test('a bounded run says it was bounded', () => {
    const result = analyse();

    if (result.truncated) {
      expect(result.limitationCodes.length).toBeGreaterThan(0);
    }

    // The tallies say what was compared against what could have been, whether
    // or not anything was cut short.
    expect(result.duplicationTally.eligible).toBeGreaterThan(0);
    expect(result.duplicationTally.compared).toBeLessThanOrEqual(
      result.duplicationTally.eligible,
    );
  });

  test('the address-conflict detector finds the repeated patterns', () => {
    const result = analyse();
    const conflicts = result.findings.filter(
      (finding) => finding.subcategory === 'DUPLICATE_ROUTE_OWNERSHIP',
    );

    // One pattern in every hundred repeats in the fixture.
    expect(conflicts.length).toBeGreaterThan(0);
  });

  test('reachability is bounded by nodes visited rather than by depth', () => {
    // A two-thousand-screen chain is two thousand deep. A depth bound would
    // stop part-way and report the rest as unreachable, which is the exact
    // failure the reachability analyzer exists to avoid.
    const result = analyse();
    const unreachable = result.findings.filter(
      (finding) =>
        finding.subcategory === 'PROVEN_UNREACHABLE_ROUTE' ||
        finding.subcategory === 'NO_INBOUND_PATH_ESTABLISHED',
    );

    expect(unreachable).toEqual([]);
  });

  test('grouping and windowing stay bounded', () => {
    const result = analyse();
    const started = Date.now();

    const groups = groupGapFindings({ findings: result.findings });
    const window = selectGapWindow(groups, { limit: 25 }, () => 'app_1');

    expect(Date.now() - started).toBeLessThan(5000);
    // The browser receives a page of rows, never the whole graph.
    expect(window.groups.length).toBeLessThanOrEqual(25);
    expect(window.total).toBe(groups.length);
  });

  test('the same model analysed twice produces the same answer', () => {
    // Determinism at scale, where a map iteration order or an unstable sort
    // would show up. Snapshot comparison depends on this: a reordering would
    // be reported as change in the application.
    const first = analyse();
    const second = analyse();

    expect(second.findings.map((finding) => finding.fingerprint)).toEqual(
      first.findings.map((finding) => finding.fingerprint),
    );
    expect(second.duplication.map((candidate) => candidate.id)).toEqual(
      first.duplication.map((candidate) => candidate.id),
    );
  });
});
