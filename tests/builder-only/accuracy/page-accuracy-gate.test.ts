/**
 * The release gate for Slice A.
 *
 * The precision thresholds are the higher ones, and that asymmetry is the
 * whole design. A page that omits something is incomplete, and incompleteness
 * is survivable because the coverage machinery labels it. A page that shows
 * something which is not there is a lie, and a builder who catches one stops
 * believing the other ninety-nine — at which point the product is worth
 * nothing regardless of how much of it is right.
 *
 * Recall is gated too, at lower floors, and for one specific reason: a
 * reconstruction that draws almost nothing invents nothing, so a
 * precision-only gate passes it perfectly. Precision says "what it claimed was
 * true"; recall says "it claimed enough to be worth reading". Both are needed
 * to tell a careful reconstruction from an empty one.
 *
 * Every dimension is gated separately rather than averaged, because a single
 * number would let strong layout detection hide weak navigation resolution,
 * and a reader cannot tell those apart from the screen: every claim looks
 * equally confident.
 *
 * One thing this gate does NOT currently prove, stated here so the number is
 * not read for more than it is worth: the extractor resolves no action target
 * to a canonical route subject yet. Navigation precision is therefore 100%
 * because nothing is ever claimed, not because everything claimed is right.
 * What the dimension does prove today is the half that matters most — that a
 * destination Procli cannot follow stays unresolved instead of being guessed.
 * The assertion below pins exactly that, and the gate will need real resolved
 * targets added to the corpus on the day resolution ships.
 *
 * The scale assertion is here rather than with the catalogue because it is a
 * release condition rather than a unit behaviour: a catalogue that renders
 * every route is a catalogue that falls over on the repositories this product
 * is for, and that is a shipping decision.
 */
import { describe, expect, it } from 'vitest';

import {
  evaluatePageAccuracy,
  type PageAccuracyScenario,
} from '../../../packages/analysis/src/builder-only/accuracy/page-accuracy';
import {
  DEFAULT_ROUTE_WINDOW_LIMIT,
  buildRouteIndex,
  selectRouteTree,
} from '../../../packages/analysis/src/builder-only/routes';
import { PAGE_ACCURACY_CORPUS } from './page-corpus';
import { syntheticRouteGraph } from '../routes/fixtures';

/** Design §20.2, per supported-profile dimension. */
const MIN_HIERARCHY_PRECISION = 0.98;
const MIN_COMPONENT_PRECISION = 0.95;
const MIN_NAVIGATION_PRECISION = 0.95;
const MIN_TEXT_PRECISION = 1;
const MIN_STATE_PRECISION = 0.95;
const MIN_STYLE_PRECISION = 0.95;
const MIN_ASSET_PRECISION = 1;

/**
 * Recall floors, which exist for one specific hole a precision-only gate
 * leaves open.
 *
 * A reconstruction that draws almost nothing invents nothing, so it scores a
 * perfect precision on every dimension — and is worthless. Precision says
 * "what it claimed was true"; recall says "it claimed enough to be worth
 * reading". Both numbers are needed to tell a careful reconstruction from an
 * empty one, so recall is now gated too.
 *
 * The floors are deliberately lower than the precision bars. Incompleteness
 * that is labelled is survivable and invention is not, so the asymmetry
 * stays — what changes is that the floor is no longer zero.
 */
const MIN_HIERARCHY_RECALL = 0.95;
const MIN_COMPONENT_RECALL = 0.9;
const MIN_TEXT_RECALL = 0.9;
const MIN_STATE_RECALL = 0.85;
const MIN_STYLE_RECALL = 0.85;
const MIN_ASSET_RECALL = 0.9;

/** The scale the catalogue must survive without rendering everything. */
const SCALE_ROUTES = 2000;
const SCALE_BUDGET_MS = 5000;

function offenders(): string {
  return evaluatePageAccuracy(PAGE_ACCURACY_CORPUS)
    .scenarios.filter((scenario) => scenario.detail.length > 0)
    .map((scenario) => `  [${scenario.id}] ${scenario.detail.join(' | ')}`)
    .join('\n');
}

describe('Builder Only page accuracy gate', () => {
  const report = evaluatePageAccuracy(PAGE_ACCURACY_CORPUS);

  it('measures a corpus substantial enough for the bar to mean something', () => {
    // Without this, every threshold below is met trivially by an empty corpus.
    expect(report.scenarioCount).toBeGreaterThanOrEqual(8);
    expect(report.totalExpected).toBeGreaterThanOrEqual(10);
  });

  it('keeps route and layout hierarchy precision at or above 98%', () => {
    expect(
      report.hierarchy.precision,
      `hierarchy precision ${(report.hierarchy.precision * 100).toFixed(2)}% ` +
        `(${String(report.hierarchy.truePositive)}/${String(
          report.hierarchy.truePositive + report.hierarchy.falsePositive,
        )}); offenders:\n${offenders()}`,
    ).toBeGreaterThanOrEqual(MIN_HIERARCHY_PRECISION);
  });

  it('keeps component-to-page presence precision at or above 95%', () => {
    expect(
      report.componentPresence.precision,
      `component precision ${(report.componentPresence.precision * 100).toFixed(2)}%; ` +
        `offenders:\n${offenders()}`,
    ).toBeGreaterThanOrEqual(MIN_COMPONENT_PRECISION);
  });

  it('keeps resolved navigation and action target precision at or above 95%', () => {
    expect(
      report.navigationTargets.precision,
      `navigation precision ${(report.navigationTargets.precision * 100).toFixed(2)}%; ` +
        `offenders:\n${offenders()}`,
    ).toBeGreaterThanOrEqual(MIN_NAVIGATION_PRECISION);
  });

  it('invents no component that the source does not render', () => {
    // The single most damaging failure mode, called out separately from the
    // precision figure so a gate failure says which kind of wrong it is.
    const invented = report.scenarios.flatMap((scenario) =>
      scenario.detail.filter((line) => line.includes('invented')),
    );

    expect(invented).toEqual([]);
  });

  it('leaves every unsupported construct visible rather than dropping it', () => {
    const dropped = report.scenarios.flatMap((scenario) =>
      scenario.detail.filter((line) => line.includes('unknown regions')),
    );

    expect(dropped).toEqual([]);
  });

  it('never guesses a destination it could not follow', () => {
    // The half of navigation accuracy that is real today. Action-target
    // resolution is not implemented, so every destination arrives unresolved
    // — and a false positive here would mean the extractor had started
    // inventing them.
    expect(report.navigationTargets.falsePositive).toBe(0);
    expect(report.navigationTargets.expected).toBeGreaterThan(0);
  });

  it('keeps visible-text precision perfect: no invented string, ever', () => {
    expect(
      report.visibleText.precision,
      `text precision ${(report.visibleText.precision * 100).toFixed(2)}%; offenders:\n${offenders()}`,
    ).toBeGreaterThanOrEqual(MIN_TEXT_PRECISION);
  });

  it('keeps state, style and asset precision at or above their bars', () => {
    expect(report.states.precision, `states; offenders:\n${offenders()}`).toBeGreaterThanOrEqual(
      MIN_STATE_PRECISION,
    );
    expect(report.styles.precision, `styles; offenders:\n${offenders()}`).toBeGreaterThanOrEqual(
      MIN_STYLE_PRECISION,
    );
    expect(report.assets.precision, `assets; offenders:\n${offenders()}`).toBeGreaterThanOrEqual(
      MIN_ASSET_PRECISION,
    );
  });

  it('invents nothing at all, counted rather than averaged', () => {
    // A ratio can absorb one invented string among a hundred true ones. This
    // number cannot, which is why the release decision turns on it.
    expect(report.inventedCount, `offenders:\n${offenders()}`).toBe(0);
  });

  it('drops nothing silently', () => {
    expect(report.silentlyDroppedCount, `offenders:\n${offenders()}`).toBe(0);
  });

  it('gates recall too, so a page that reconstructs almost nothing cannot pass', () => {
    // Without this every bar above is met by an extractor that draws an empty
    // page: it invents nothing, so its precision is perfect.
    const floors: ReadonlyArray<[string, number, number]> = [
      ['hierarchy', report.hierarchy.recall, MIN_HIERARCHY_RECALL],
      ['component', report.componentPresence.recall, MIN_COMPONENT_RECALL],
      ['visible text', report.visibleText.recall, MIN_TEXT_RECALL],
      ['state', report.states.recall, MIN_STATE_RECALL],
      ['style', report.styles.recall, MIN_STYLE_RECALL],
      ['asset', report.assets.recall, MIN_ASSET_RECALL],
    ];

    for (const [name, actual, floor] of floors) {
      expect(
        actual,
        `${name} recall ${(actual * 100).toFixed(2)}% is below the ${(floor * 100).toFixed(0)}% floor; offenders:\n${offenders()}`,
      ).toBeGreaterThanOrEqual(floor);
    }
  });

  it('measures something on every dimension rather than gating an empty set', () => {
    // A floor over nothing is not a floor. Each dimension has to have been
    // asked a question before its number means anything.
    for (const bucket of [
      report.hierarchy,
      report.componentPresence,
      report.visibleText,
      report.states,
      report.styles,
      report.assets,
    ]) {
      expect(bucket.expected).toBeGreaterThan(0);
    }
  });

  it('produces identical numbers on a second evaluation', () => {
    const again = evaluatePageAccuracy(PAGE_ACCURACY_CORPUS);

    // A gate whose own measurement moves between runs cannot tell a
    // regression from noise.
    expect(JSON.stringify(again)).toBe(JSON.stringify(report));
  });
});

/**
 * The gate's own teeth.
 *
 * A corpus written after watching what the extractor does will agree with the
 * extractor, and a measurement that cannot fail measures nothing. These
 * scenarios are deliberately unsatisfiable, and each one asserts that the
 * harness notices — so the hundred-percent figures above are a statement about
 * the reconstruction rather than about the corpus.
 */
describe('the accuracy harness detects the failures it exists to detect', () => {
  const page = {
    path: 'app/page.tsx',
    content: [
      'export default function Page() {',
      '  return <main><h1>Real heading</h1></main>;',
      '}',
    ].join('\n'),
  };
  const layout = {
    path: 'app/layout.tsx',
    content: 'export default function RootLayout({ children }) { return <div>{children}</div>; }',
  };

  function evaluateOne(expect_: PageAccuracyScenario['expect']) {
    return evaluatePageAccuracy([
      {
        id: 'self-check',
        description: 'self check',
        routeSubjectId: 'route:self',
        pageFile: 'app/page.tsx',
        files: [layout, page],
        expect: expect_,
      },
    ]);
  }

  it('counts text the page does not show as a silent drop, not a pass', () => {
    const report = evaluateOne({ visibleText: ['A heading nobody wrote'] });

    expect(report.visibleText.recall).toBe(0);
    expect(report.silentlyDroppedCount).toBe(1);
  });

  it('counts a component the page never renders as missing', () => {
    const report = evaluateOne({ components: ['NeverRendered'] });

    expect(report.componentPresence.recall).toBe(0);
  });

  it('counts a style the page does not carry as missing', () => {
    const report = evaluateOne({
      styles: [{ sourceName: 'main', property: 'display', value: 'grid' }],
    });

    expect(report.styles.recall).toBe(0);
  });

  it('counts an asset the page does not resolve as missing', () => {
    const report = evaluateOne({ assets: ['/never.svg'] });

    expect(report.assets.recall).toBe(0);
  });

  it('counts a string the page does show, but should not, as an invention', () => {
    const report = evaluateOne({ absentText: ['Real heading'] });

    expect(report.inventedCount).toBe(1);
    expect(report.visibleText.precision).toBeLessThan(1);
  });

  it('counts an unsupported construct that was dropped rather than bounded', () => {
    const report = evaluateOne({ unknownRegions: 2 });

    expect(report.unknownRegions.recall).toBeLessThan(1);
    expect(
      report.scenarios.some((scenario) =>
        scenario.detail.some((line) => line.includes('unknown regions')),
      ),
    ).toBe(true);
  });
});

describe('Builder Only catalogue scale gate', () => {
  it('stays bounded over 2,000 routes instead of rendering them all', () => {
    const graph = syntheticRouteGraph(SCALE_ROUTES);

    const startedAt = Date.now();
    const index = buildRouteIndex(graph);
    const view = selectRouteTree(index, {
      query: undefined,
      filters: {},
      sort: 'HIERARCHY',
      expandedGroupIds: ['*'],
      offset: 0,
      limit: DEFAULT_ROUTE_WINDOW_LIMIT,
    });
    const elapsed = Date.now() - startedAt;

    expect(index.routes.length).toBe(SCALE_ROUTES);
    // The rows that exist are the rows a render pays for. `totalRows` counts
    // the rest without materialising them, which is the property that makes
    // the catalogue survivable at this size.
    expect(view.rows.length).toBeLessThanOrEqual(DEFAULT_ROUTE_WINDOW_LIMIT);
    expect(view.totalRows).toBeGreaterThan(DEFAULT_ROUTE_WINDOW_LIMIT);

    expect(
      elapsed,
      `catalogue interaction over ${String(SCALE_ROUTES)} routes took ${String(elapsed)}ms, ` +
        `limit ${String(SCALE_BUDGET_MS)}ms`,
    ).toBeLessThan(SCALE_BUDGET_MS);
  });
});
