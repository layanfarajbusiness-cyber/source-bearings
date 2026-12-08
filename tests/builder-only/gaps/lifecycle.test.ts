/**
 * What changed between two commits, and what merely stopped being visible.
 *
 * The expensive error here has a direction, and the tests are weighted the
 * same way. Reporting a fixed problem as still open wastes somebody's
 * afternoon; reporting an open problem as fixed sends them to production with
 * it. Four of these tests exist to make sure the second never happens quietly:
 * a finding that vanished under weaker coverage stays on screen, a finding
 * that vanished under a different analyzer stays on screen, a first analysis
 * says it cannot compare rather than calling everything new, and nothing is
 * ever matched by its title.
 */
import { describe, expect, test } from 'vitest';

import {
  compareGapSnapshots,
  coverageSupportsResolution,
  materiallyChanged,
} from '../../../packages/domain/src/application-knowledge';
import type { GapFindingDto, KnowledgeDomainCoverage } from '../../../packages/contracts/src';

function finding(overrides: Partial<GapFindingDto> = {}): GapFindingDto {
  return {
    id: 'snap_1:aaaaaaaaaaaaaaaa',
    fingerprint: 'aaaaaaaaaaaaaaaa',
    rootCauseFingerprint: 'bbbbbbbbbbbbbbbb',
    category: 'BROKEN_REFERENCE',
    subcategory: 'LINK_TO_MISSING_ROUTE',
    classification: 'CONFIRMED_DEFECT',
    derivation: 'BROKEN',
    confidence: 1,
    primarySubject: { kind: 'NAVIGATES', humanName: 'Checkout' },
    relatedSubjects: [],
    impacts: [{ kind: 'ROUTE', id: 'sub_route', humanName: 'Checkout' }],
    evidence: [],
    title: 'Checkout points at something that is not here',
    explanation: 'A link on Checkout names a page that is not in this commit.',
    technicalExplanation: 'NAVIGATES from sub_a is broken.',
    impactExplanation: 'Anyone following this link gets nothing.',
    limitationCodes: [],
    lifecycle: 'UNAVAILABLE_FOR_COMPARISON',
    analyzerId: 'builder-only.gaps',
    analyzerVersion: '1.0.0',
    requiredCoverage: ['ROUTES'],
    ...overrides,
  };
}

const FULL: KnowledgeDomainCoverage[] = [
  { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
];
const PARTIAL: KnowledgeDomainCoverage[] = [
  { domain: 'ROUTES', state: 'PARTIAL', limitationCodes: ['TRUNCATED'] },
];

const previous = (findings: readonly GapFindingDto[], coverage = FULL) => ({
  snapshotId: 'snap_0',
  findings,
  coverage,
  analyzerVersion: '1.0.0',
});

const current = (findings: readonly GapFindingDto[], coverage = FULL) => ({
  snapshotId: 'snap_1',
  findings,
  coverage,
  analyzerVersion: '1.0.0',
});

describe('comparing two snapshots', () => {
  test('a finding present in both is continuing', () => {
    const result = compareGapSnapshots({
      current: current([finding()]),
      previous: previous([finding()]),
    });

    expect(result.findings[0]?.lifecycle).toBe('CONTINUING');
    expect(result.comparable).toBe(true);
  });

  test('a finding only in the newer snapshot is new', () => {
    const result = compareGapSnapshots({
      current: current([finding()]),
      previous: previous([]),
    });

    expect(result.findings[0]?.lifecycle).toBe('NEW');
    expect(result.findings[0]?.firstSeenSnapshotId).toBe('snap_1');
  });

  test('a finding gone under equal coverage is resolved', () => {
    const result = compareGapSnapshots({
      current: current([]),
      previous: previous([finding()]),
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.lifecycle).toBe('RESOLVED');
  });

  test('a finding gone under weaker coverage is not resolved', () => {
    // The expensive direction. Its absence is a fact about the analysis, so it
    // stays on screen with a reason rather than being reported as fixed.
    const result = compareGapSnapshots({
      current: current([], PARTIAL),
      previous: previous([finding()], FULL),
    });

    expect(result.findings[0]?.lifecycle).toBe('UNAVAILABLE_FOR_COMPARISON');
    expect(result.findings[0]?.limitationCodes).toContain(
      'COVERAGE_REGRESSED_SINCE_PREVIOUS_SNAPSHOT',
    );
    expect(result.limitationCodes).toContain('COVERAGE_REGRESSED_SINCE_PREVIOUS_SNAPSHOT');
  });

  test('a finding never disappears without a word', () => {
    const result = compareGapSnapshots({
      current: current([], PARTIAL),
      previous: previous([finding()], FULL),
    });

    expect(result.findings).toHaveLength(1);
  });

  test('a different analyzer makes the whole comparison unavailable', () => {
    const result = compareGapSnapshots({
      current: { ...current([finding()]), analyzerVersion: '2.0.0' },
      previous: previous([finding()]),
    });

    expect(result.comparable).toBe(false);
    expect(result.findings[0]?.lifecycle).toBe('UNAVAILABLE_FOR_COMPARISON');
    expect(result.limitationCodes).toContain('EXTRACTOR_VERSION_CHANGED_BETWEEN_SNAPSHOTS');
  });

  test('a first analysis says it cannot compare rather than calling everything new', () => {
    // Marking every finding `NEW` here would be a claim that each of them
    // appeared with this commit, made entirely out of the absence of history.
    const result = compareGapSnapshots({ current: current([finding()]) });

    expect(result.comparable).toBe(false);
    expect(result.findings[0]?.lifecycle).toBe('UNAVAILABLE_FOR_COMPARISON');
    expect(result.limitationCodes).toContain('NO_PREVIOUS_SNAPSHOT_TO_COMPARE');
  });

  test('findings are matched by fingerprint and never by title', () => {
    const before = finding({ title: 'One wording' });
    const after = finding({ title: 'A completely different wording' });

    const result = compareGapSnapshots({
      current: current([after]),
      previous: previous([before]),
    });

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]?.lifecycle).toBe('CONTINUING');
  });

  test('first-seen survives more than one comparison', () => {
    const before = finding({ firstSeenSnapshotId: 'snap_minus_1' });

    const result = compareGapSnapshots({
      current: current([finding()]),
      previous: previous([before]),
    });

    expect(result.findings[0]?.firstSeenSnapshotId).toBe('snap_minus_1');
  });
});

describe('what counts as changed', () => {
  test('a different classification is a change', () => {
    expect(
      materiallyChanged(finding(), finding({ classification: 'PROBABLE_CONCERN' })),
    ).toBe(true);
  });

  test('a different set of impacts is a change', () => {
    expect(
      materiallyChanged(
        finding(),
        finding({
          impacts: [
            { kind: 'ROUTE', id: 'sub_route', humanName: 'Checkout' },
            { kind: 'ROUTE', id: 'sub_other', humanName: 'Orders' },
          ],
        }),
      ),
    ).toBe(true);
  });

  test('a different confidence alone is not a change', () => {
    // A walk that got marginally more certain about the same broken link has
    // not changed the problem, and flagging it would fill the changed section
    // with arithmetic.
    expect(materiallyChanged(finding({ confidence: 0.9 }), finding({ confidence: 1 }))).toBe(
      false,
    );
  });

  test('a reworded title alone is not a change', () => {
    expect(materiallyChanged(finding({ title: 'a' }), finding({ title: 'b' }))).toBe(false);
  });
});

describe('coverage and resolution', () => {
  test('equal coverage supports a resolution', () => {
    expect(
      coverageSupportsResolution({ requiredCoverage: ['ROUTES'], previous: FULL, current: FULL }),
    ).toBe(true);
  });

  test('stronger coverage supports a resolution', () => {
    expect(
      coverageSupportsResolution({
        requiredCoverage: ['ROUTES'],
        previous: PARTIAL,
        current: FULL,
      }),
    ).toBe(true);
  });

  test('weaker coverage does not', () => {
    expect(
      coverageSupportsResolution({
        requiredCoverage: ['ROUTES'],
        previous: FULL,
        current: PARTIAL,
      }),
    ).toBe(false);
  });

  test('coverage is judged per domain rather than globally', () => {
    // A run whose page reconstruction was truncated can still have read every
    // route, and a broken-link finding that needs only routes is still safely
    // comparable. A global check would throw away every honest resolution in
    // the snapshot to protect the findings of one weakened domain.
    const before: KnowledgeDomainCoverage[] = [
      { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'PAGE_STRUCTURE', state: 'AVAILABLE', limitationCodes: [] },
    ];
    const after: KnowledgeDomainCoverage[] = [
      { domain: 'ROUTES', state: 'AVAILABLE', limitationCodes: [] },
      { domain: 'PAGE_STRUCTURE', state: 'PARTIAL', limitationCodes: ['TRUNCATED'] },
    ];

    expect(
      coverageSupportsResolution({
        requiredCoverage: ['ROUTES'],
        previous: before,
        current: after,
      }),
    ).toBe(true);
    expect(
      coverageSupportsResolution({
        requiredCoverage: ['PAGE_STRUCTURE'],
        previous: before,
        current: after,
      }),
    ).toBe(false);
  });
});
