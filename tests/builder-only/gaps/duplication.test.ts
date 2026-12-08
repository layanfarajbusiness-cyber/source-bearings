/**
 * What is defined twice, and the four things that look like it and are not.
 *
 * Reuse, framework shape, generated output and coincidental resemblance are
 * each more common in a real repository than duplication is, and each one is
 * asserted here as an absence. An analyzer that reports any of them is worse
 * than one that reports nothing: every one of those reports sends somebody to
 * consolidate code that is working exactly as intended.
 */
import { describe, expect, test } from 'vitest';

import { isExcludedFromDuplication } from '../../../packages/analysis/src/builder-only/gaps';
import { buildGapCorpus } from './corpus';

const ANALYSIS = buildGapCorpus().analysis;
const CANDIDATES = ANALYSIS.duplication;

function named(needle: string) {
  return CANDIDATES.filter((candidate) =>
    candidate.members.some((member) => member.humanName.includes(needle)),
  );
}

describe('exact duplication', () => {
  test('two handlers built from two copies of one schema are found', () => {
    const handlers = CANDIDATES.filter(
      (candidate) => candidate.category === 'HANDLER' && candidate.classification === 'EXACT_DUPLICATE',
    );

    expect(handlers.length).toBeGreaterThan(0);
    expect(handlers[0]?.confidence).toBe(1);
    expect(handlers[0]?.differences).toEqual([]);
  });

  test('only an exact duplicate is presented as confirmed', () => {
    for (const finding of ANALYSIS.findings) {
      if (finding.category !== 'DUPLICATION') continue;

      if (finding.classification === 'CONFIRMED_DEFECT') {
        expect(finding.subcategory).toBe('EXACT_DUPLICATE');
      }
    }
  });

  test('every candidate argues both ways about consolidating', () => {
    for (const candidate of CANDIDATES) {
      expect(candidate.consolidationNote.length).toBeGreaterThan(40);
    }
  });
});

describe('what is not duplication', () => {
  test('one component rendered on two pages is reuse', () => {
    const reuse = named('Price tag');

    expect(reuse.length).toBeGreaterThan(0);
    for (const candidate of reuse) {
      expect(candidate.classification).toBe('INTENTIONAL_REUSE');
      expect(candidate.consolidationNote).toContain('Nothing is duplicated');
    }
  });

  test('reuse is shown and never filed as a finding', () => {
    // A reader looking at two identical panels deserves to be told they are
    // one panel. Putting it in their queue would teach them the queue is noise.
    const reuseIds = new Set(
      CANDIDATES.filter((candidate) => candidate.classification === 'INTENTIONAL_REUSE').map(
        (candidate) => candidate.id,
      ),
    );

    expect(reuseIds.size).toBeGreaterThan(0);
    for (const finding of ANALYSIS.findings) {
      if (finding.duplicationId) expect(reuseIds.has(finding.duplicationId)).toBe(false);
    }
  });

  test('two schemas sharing field names and stating different rules are not paired', () => {
    // The refund schema uses the same three field names with a different
    // minimum and a required coupon. Anything matching on names calls it a
    // duplicate; comparing the rules does not.
    const refunds = named('/api/refunds').filter(
      (candidate) =>
        candidate.classification === 'EXACT_DUPLICATE' ||
        candidate.classification === 'STRONG_DUPLICATE_CANDIDATE',
    );

    expect(refunds).toEqual([]);
  });

  test('a layout is never compared against the page inside it', () => {
    const routePatterns = CANDIDATES.filter(
      (candidate) => candidate.category === 'ROUTE_PATTERN',
    );

    expect(routePatterns).toEqual([]);
  });

  test('two small pages with the same default shape are not duplication', () => {
    // A page of a heading and a paragraph is the shape a page has by default,
    // and the layout chain every page shares is excluded before comparison.
    const structures = CANDIDATES.filter(
      (candidate) => candidate.category === 'PAGE_STRUCTURE',
    );

    for (const candidate of structures) {
      expect(candidate.members[0]?.normalizedOutline.length ?? 0).toBeGreaterThanOrEqual(12);
    }
  });
});

describe('exclusions', () => {
  test('generated, vendored and build output never enter a comparison', () => {
    for (const path of [
      'src/lib/__generated__/routes.generated.ts',
      'node_modules/thing/index.js',
      'vendor/lib.js',
      'dist/bundle.js',
      '.next/server/page.js',
      'db/migrations/001_init.sql',
      'pnpm-lock.yaml',
      'src/types.d.ts',
      'src/__snapshots__/page.snap',
      'src/thing.test.ts',
    ]) {
      expect(isExcludedFromDuplication(path)).toBe(true);
    }
  });

  test('ordinary source is not excluded', () => {
    for (const path of [
      'src/app/checkout/page.tsx',
      'src/lib/orders-service.ts',
      'packages/ui/src/Button.tsx',
    ]) {
      expect(isExcludedFromDuplication(path)).toBe(false);
    }
  });

  test('the generated file in the fixture produces no candidate', () => {
    expect(named('routes.generated')).toEqual([]);
    expect(named('ROUTES_COPY')).toEqual([]);
  });
});

describe('the comparison a reader sees', () => {
  test('both sides carry a normalized outline', () => {
    for (const candidate of CANDIDATES) {
      expect(candidate.members.length).toBe(2);
      for (const member of candidate.members) {
        expect(member.humanName.length).toBeGreaterThan(0);
        // Capped, so a comparison stays readable rather than becoming a wall
        // that hides the difference.
        expect(member.normalizedOutline.length).toBeLessThanOrEqual(60);
      }
    }
  });

  test('a page structure is named by the page, not by a subject id', () => {
    for (const candidate of CANDIDATES) {
      if (candidate.category !== 'PAGE_STRUCTURE') continue;
      for (const member of candidate.members) {
        expect(member.humanName).not.toMatch(/sub_[0-9a-f]+/);
      }
    }
  });

  test('a non-exact candidate always states what differs', () => {
    for (const candidate of CANDIDATES) {
      if (candidate.classification === 'EXACT_DUPLICATE') continue;
      if (candidate.classification === 'INTENTIONAL_REUSE') continue;

      expect(candidate.differences.length).toBeGreaterThan(0);
    }
  });

  test('a truncated comparison never reports itself as complete', () => {
    // `compared` used to be incremented before a block was compared, so once
    // the candidate cap was reached every remaining block still counted its
    // members. Coverage then read `AVAILABLE` over a comparison that had
    // stopped, and the findings resting on it were never demoted.
    const bounded = buildGapCorpus(undefined, { limits: { duplicationCandidates: 1 } }).analysis;

    expect(bounded.truncated).toBe(true);
    expect(bounded.duplicationTally.compared).toBeLessThan(bounded.duplicationTally.eligible);
    expect(
      bounded.coverage.find((entry) => entry.domain === 'DUPLICATION')?.state,
    ).toBe('PARTIAL');
  });

  test('comparison is bounded and says so when it stops early', () => {
    const bounded = buildGapCorpus(undefined, undefined);

    // With the default bounds the fixture is comparable end to end, so the
    // analysis must not claim it was cut short.
    expect(bounded.analysis.duplicationTally.compared).toBe(
      bounded.analysis.duplicationTally.eligible,
    );
  });
});
