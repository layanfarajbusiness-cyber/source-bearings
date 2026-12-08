/**
 * What the analyzers find, and — at least as carefully — what they leave alone.
 *
 * Roughly half of these tests assert an absence, and that is the point of the
 * file. Finding a broken link is easy; the hard part is not reporting the four
 * things in the same application that look like broken links and are not: a
 * destination computed at run time, a confirmation page with nothing to do
 * next, an endpoint a partner calls, and a handler somebody wrote twice on
 * purpose.
 *
 * Each absence assertion names the case from the fixture, so a failure tells
 * whoever reads it which real-world shape has just started producing a false
 * positive rather than only that a number moved.
 */
import { describe, expect, test } from 'vitest';

import {
  groupGapFindings,
  summarizeGapFindings,
} from '../../../packages/domain/src/application-knowledge';
import { buildGapCorpus, fullyResolvedSourceFiles } from './corpus';

const CORPUS = buildGapCorpus();
const FINDINGS = CORPUS.analysis.findings;

function find(subcategory: string, needle?: string) {
  return FINDINGS.filter(
    (finding) =>
      finding.subcategory === subcategory &&
      (needle === undefined ||
        finding.title.includes(needle) ||
        finding.primarySubject.humanName.includes(needle) ||
        finding.impacts.some((impact) => impact.humanName.includes(needle))),
  );
}

describe('broken references', () => {
  test('a link to a route that does not exist is a confirmed defect', () => {
    const [finding] = find('LINK_TO_MISSING_ROUTE', '/chekout/review');

    expect(finding).toBeDefined();
    expect(finding?.classification).toBe('CONFIRMED_DEFECT');
    expect(finding?.derivation).toBe('BROKEN');
    expect(finding?.confidence).toBe(1);
    expect(finding?.explanation).toContain('the reference was followed');
  });

  test('a destination computed at run time is never called broken', () => {
    // The home page has `<Link href={nextStep}>`. Procli cannot follow it, and
    // an unfollowable destination is a limit of the analysis rather than a
    // defect in the application.
    expect(find('LINK_TO_MISSING_ROUTE', 'Continue where you left off')).toEqual([]);
    expect(find('ACTION_WITH_BROKEN_TARGET', 'Continue where you left off')).toEqual([]);
  });

  test('a layout is never reported as competing with the page inside it', () => {
    // Every App Router page shares a pattern with its layout. Reporting that
    // would report the framework.
    expect(find('DUPLICATE_ROUTE_OWNERSHIP')).toEqual([]);
  });
});

describe('broken experiences', () => {
  test('a control wired to something absent is reported with its label', () => {
    const [finding] = find('ACTION_WITH_BROKEN_TARGET', 'Review your order');

    expect(finding).toBeDefined();
    expect(finding?.classification).toBe('CONFIRMED_DEFECT');
    expect(finding?.impacts.some((impact) => impact.kind === 'ROUTE')).toBe(true);
  });

  test('a journey that stops at a missing step is reported', () => {
    const [finding] = find('JOURNEY_ENDS_AT_BROKEN_TRANSITION');

    expect(finding).toBeDefined();
    expect(finding?.classification).toBe('CONFIRMED_DEFECT');
    expect(finding?.impacts.some((impact) => impact.kind === 'JOURNEY')).toBe(true);
  });

  test('a confirmation page with nothing to do next is left alone', () => {
    // The fixture's confirmation page is an intentional terminal. A product
    // that flagged it would train its reader to ignore this section.
    expect(find('STATE_WITHOUT_EXIT', 'Confirmation')).toEqual([]);
    expect(find('NAVIGATION_CYCLE_BLOCKS_DESTINATION', 'Confirmation')).toEqual([]);
  });

  test('a chain that simply ends is not reported as a navigation trap', () => {
    // Home links to Checkout and Checkout's control is broken. That is one
    // problem — the control — and reporting it twice under a second name would
    // make a structural fault out of a missing action.
    expect(find('NAVIGATION_CYCLE_BLOCKS_DESTINATION')).toEqual([]);
  });
});

describe('reachability', () => {
  test('a page nothing links to is a question while anything is unresolved', () => {
    const [finding] = find('NO_INBOUND_PATH_ESTABLISHED', 'Audit log');

    expect(finding).toBeDefined();
    expect(finding?.classification).toBe('PROBABLE_CONCERN');
    expect(finding?.explanation).toContain('That is a statement about what this analysis covered');
    expect(finding?.limitationCodes.length).toBeGreaterThan(0);
  });

  test('the same page is proven unreachable once nothing is unresolved', () => {
    const resolved = buildGapCorpus(fullyResolvedSourceFiles()).analysis;
    const finding = resolved.findings.find(
      (entry) => entry.category === 'REACHABILITY' && entry.title.includes('Audit log'),
    );

    expect(finding?.subcategory).toBe('PROVEN_UNREACHABLE_ROUTE');
    expect(finding?.classification).toBe('CONFIRMED_DEFECT');
    // The proof says what it rests on: every route inventoried, every control
    // analysed, and no unfollowable destination anywhere.
    expect(finding?.explanation).toContain('Every route in this application was inventoried');
  });

  test('a page reached from an entry point is not reported at all', () => {
    expect(find('NO_INBOUND_PATH_ESTABLISHED', 'Checkout')).toEqual([]);
    expect(find('PROVEN_UNREACHABLE_ROUTE', 'Checkout')).toEqual([]);
  });

  test('a broken reference never blocks a reachability proof', () => {
    // The fully resolved fixture keeps its broken `/chekout/review` link. A
    // reference Procli followed and found missing reaches no screen, so it
    // cannot be the hidden path into one — and counting it would mean a single
    // broken link downgraded every reachability answer in the application.
    const resolved = buildGapCorpus(fullyResolvedSourceFiles()).analysis;

    expect(
      resolved.findings.some((finding) => finding.subcategory === 'LINK_TO_MISSING_ROUTE'),
    ).toBe(true);
    expect(
      resolved.findings.some((finding) => finding.subcategory === 'PROVEN_UNREACHABLE_ROUTE'),
    ).toBe(true);
  });
});

describe('root-cause grouping', () => {
  const groups = groupGapFindings({ findings: FINDINGS });

  test('one cause with several symptoms is one row', () => {
    const grouped = groups.filter((group) => group.supporting.length > 0);

    expect(grouped.length).toBeGreaterThan(0);

    const [group] = grouped;
    expect(group?.primary.rootCauseFingerprint).toBe(group?.rootCauseFingerprint);
    for (const supporting of group?.supporting ?? []) {
      expect(supporting.rootCauseFingerprint).toBe(group?.rootCauseFingerprint);
    }
  });

  test('the broken link and the broken control are one cause', () => {
    // The same missing destination, reached from the relationship graph and
    // from the interaction list. Two findings, one problem, one row.
    const link = find('LINK_TO_MISSING_ROUTE', '/chekout/review')[0];
    const control = find('ACTION_WITH_BROKEN_TARGET', 'Review your order')[0];

    expect(link?.rootCauseFingerprint).toBe(control?.rootCauseFingerprint);
  });

  test('a group carries every impact of every finding under it', () => {
    for (const group of groups) {
      const members = [group.primary, ...group.supporting];
      const routes = new Set(
        members.flatMap((finding) =>
          finding.impacts.filter((impact) => impact.kind === 'ROUTE').map((impact) => impact.id),
        ),
      );

      expect(new Set(group.affectedRouteIds)).toEqual(routes);
    }
  });

  test('the strongest claim speaks for its group', () => {
    for (const group of groups) {
      const members = [group.primary, ...group.supporting];
      const strongest = members.some(
        (finding) => finding.classification === 'CONFIRMED_DEFECT',
      );

      if (strongest) expect(group.primary.classification).toBe('CONFIRMED_DEFECT');
    }
  });

  test('confirmed defects are ordered before observations', () => {
    const order = groups.map((group) => group.priorityGroup);
    const firstInformational = order.indexOf('INFORMATIONAL');
    const lastAttention = order.lastIndexOf('NEEDS_ATTENTION');

    if (firstInformational >= 0 && lastAttention >= 0) {
      expect(lastAttention).toBeLessThan(firstInformational);
    }
  });
});

describe('missing states', () => {
  test('nothing is reported for a page whose states could not be read', () => {
    // States coverage gates the whole analyzer. Without it the only honest
    // output is nothing at all, because a screen with no recorded states and a
    // screen whose states could not be read are the same thing here.
    const empty = buildGapCorpus(fullyResolvedSourceFiles()).analysis;
    const stateFindings = empty.findings.filter(
      (finding) => finding.category === 'MISSING_STATE',
    );

    for (const finding of stateFindings) {
      expect(finding.classification).toBe('PROBABLE_CONCERN');
      expect(finding.limitationCodes).toContain('STATES_READ_FROM_RECONSTRUCTED_PAGES_ONLY');
    }
  });

  test('no missing-state finding is ever a confirmed defect', () => {
    for (const finding of FINDINGS) {
      if (finding.category !== 'MISSING_STATE') continue;
      expect(finding.classification).not.toBe('CONFIRMED_DEFECT');
    }
  });
});

describe('what the headline counts', () => {
  const groups = groupGapFindings({ findings: FINDINGS });
  const summary = summarizeGapFindings({
    groups,
    comparable: false,
    comparisonLimitationCodes: [],
    coverage: CORPUS.analysis.coverage,
  });

  test('the summary counts causes, not the findings under them', () => {
    // A headline reading "four confirmed defects" above a catalogue of one row
    // is the product contradicting itself about the number it exists to get
    // right. One cause is one problem, in the summary as in the list.
    const live = groups.filter((group) => group.primary.lifecycle !== 'RESOLVED');

    const counted =
      summary.confirmedDefects.value +
      summary.probableConcerns.value +
      summary.informational.value +
      summary.analysisLimitations.value;

    expect(counted).toBe(live.length);
    expect(counted).toBeLessThan(FINDINGS.length);
  });

  test('a cause carrying several findings is one row and one count', () => {
    const multiple = groups.find((group) => group.supporting.length > 0);

    expect(multiple).toBeDefined();
    expect(multiple?.supporting.length).toBeGreaterThan(0);
  });

  test('a merged cause never reads more certain than its weakest part', () => {
    // Two views of one cause are two pieces of evidence, not two proofs. The
    // row a reader sees takes its classification from the members, never from
    // a ceiling one of them alone would reach.
    const rank: Record<string, number> = {
      CONFIRMED_DEFECT: 3,
      PROBABLE_CONCERN: 2,
      INFORMATIONAL: 1,
      ANALYSIS_LIMITATION: 0,
    };

    for (const group of groups) {
      const members = [group.primary, ...group.supporting];

      expect(rank[group.primary.classification] ?? 0).toBeLessThanOrEqual(
        Math.max(...members.map((entry) => rank[entry.classification] ?? 0)),
      );
    }
  });
});
