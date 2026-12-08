/**
 * Measuring whether a reconstructed page tells the truth.
 *
 * The release gates in the design are all precision gates, and that asymmetry
 * is deliberate. A page that omits something is incomplete, and incompleteness
 * is survivable as long as it is labelled — the coverage machinery exists for
 * exactly that. A page that shows something which is not there is a lie, and a
 * builder who catches one stops believing the other ninety-nine. So precision
 * is gated and recall is reported.
 *
 * Dimensions are measured separately rather than averaged. A single accuracy
 * number would let strong layout detection hide weak navigation resolution,
 * which is precisely the failure a reader cannot see from the outside: every
 * claim on screen looks equally confident.
 *
 * Recall is measured alongside precision on every dimension, and the reason is
 * a specific hole a precision-only gate leaves open. A reconstruction that
 * draws almost nothing invents nothing, so it scores perfectly — and is
 * useless. Precision says "what it claimed was true"; recall says "it claimed
 * enough to be worth reading". The gate needs both numbers to distinguish a
 * careful reconstruction from an empty one.
 *
 * Ground truth is expressed as identities rather than counts. Counting says a
 * page has three components; naming says which three, which is the only
 * version that catches a reconstruction that found the right number of the
 * wrong things.
 */
import type { StaticPageModel, StaticPageNode } from '@procli/contracts';

import type { SourceFile } from '../../workspace/extract/shared';
import { extractStaticPageModel } from '../page-model';

export interface AccuracyBucket {
  readonly expected: number;
  readonly actual: number;
  readonly truePositive: number;
  readonly falsePositive: number;
  readonly falseNegative: number;
  /** TP / (TP + FP). 1 when nothing was asserted. */
  readonly precision: number;
  /** TP / (TP + FN). Reported, never gated. */
  readonly recall: number;
}

export interface PageAccuracyExpectation {
  /** Layout source names, outermost first. The framework's own nesting. */
  readonly layoutChain?: readonly string[];
  /** Component or element source names that must appear on the page. */
  readonly components?: readonly string[];
  /**
   * Source names that must NOT appear.
   *
   * An imported-but-never-rendered component is the canonical case: it is in
   * the file, it is not on the page, and a reconstruction that shows it has
   * invented a visible element.
   */
  readonly absentComponents?: readonly string[];
  /** Action labels paired with the route subject each must resolve to. */
  readonly navigation?: ReadonlyArray<{ readonly label: string; readonly target: string }>;
  /** Action labels that must remain unresolved rather than being guessed. */
  readonly unresolvedNavigation?: readonly string[];
  /** How many regions must be visible as unknown rather than dropped. */
  readonly unknownRegions?: number;
  /** Literal strings the page must show, exactly as the source spells them. */
  readonly visibleText?: readonly string[];
  /**
   * Strings the page must NOT show.
   *
   * The invention check with teeth. A plausible project name, a filled-in
   * count, a colour guessed from a utility class: each is a claim a reader
   * cannot distinguish from a fact, and each is caught here by name.
   */
  readonly absentText?: readonly string[];
  /** State labels the page must offer, one per branch the source establishes. */
  readonly states?: readonly string[];
  /** Style declarations that must resolve, keyed by the element that carries them. */
  readonly styles?: ReadonlyArray<{
    readonly sourceName: string;
    readonly property: string;
    readonly value: string;
    /** Set when the declaration is conditional on a viewport variant. */
    readonly viewportId?: string;
    readonly theme?: string;
  }>;
  /** Asset paths the page must resolve. */
  readonly assets?: readonly string[];
}

export interface PageAccuracyScenario {
  readonly id: string;
  readonly description: string;
  readonly files: readonly SourceFile[];
  readonly routeSubjectId: string;
  readonly pageFile: string;
  readonly expect: PageAccuracyExpectation;
}

export interface ScenarioScore {
  readonly id: string;
  /** Human-readable offences, for a gate failure message worth reading. */
  readonly detail: readonly string[];
}

export interface PageAccuracyReport {
  readonly hierarchy: AccuracyBucket;
  readonly componentPresence: AccuracyBucket;
  readonly navigationTargets: AccuracyBucket;
  /** Regions that had to stay visible as unknown, and did. */
  readonly unknownRegions: AccuracyBucket;
  readonly visibleText: AccuracyBucket;
  readonly states: AccuracyBucket;
  readonly styles: AccuracyBucket;
  readonly assets: AccuracyBucket;
  /**
   * Content the page showed that the source does not contain.
   *
   * Counted on its own as well as inside precision, because this is the number
   * a release decision turns on: one invented string is a different kind of
   * wrong from one missing element, and averaging them into a ratio hides it.
   */
  readonly inventedCount: number;
  /** Content the source contains that the page shows nowhere and does not flag. */
  readonly silentlyDroppedCount: number;
  readonly scenarios: readonly ScenarioScore[];
  readonly scenarioCount: number;
  readonly totalExpected: number;
}

interface Tally {
  expected: number;
  actual: number;
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
}

function emptyTally(): Tally {
  return { expected: 0, actual: 0, truePositive: 0, falsePositive: 0, falseNegative: 0 };
}

function bucket(tally: Tally): AccuracyBucket {
  const positives = tally.truePositive + tally.falsePositive;
  const relevant = tally.truePositive + tally.falseNegative;

  return {
    ...tally,
    // Nothing asserted is not a failure: a scenario that makes no claim about
    // a dimension cannot be wrong about it.
    precision: positives === 0 ? 1 : tally.truePositive / positives,
    recall: relevant === 0 ? 1 : tally.truePositive / relevant,
  };
}

function walk(nodes: readonly StaticPageNode[], into: StaticPageNode[]): StaticPageNode[] {
  for (const node of nodes) {
    into.push(node);
    walk(node.children, into);
  }
  return into;
}

/**
 * Compare two name sets, counting each side's mistakes separately.
 *
 * Order-insensitive on purpose for components: where a component sits on a
 * page is the hierarchy dimension's business, and folding the two together
 * would make one misplaced element fail both.
 */
function scoreNames(
  expected: readonly string[],
  actual: readonly string[],
  tally: Tally,
  detail: string[],
  label: string,
): void {
  const expectedSet = new Set(expected);
  const actualSet = new Set(actual);

  tally.expected += expectedSet.size;
  tally.actual += actualSet.size;

  for (const name of expectedSet) {
    if (actualSet.has(name)) tally.truePositive += 1;
    else {
      tally.falseNegative += 1;
      detail.push(`${label}: missing ${name}`);
    }
  }

  for (const name of actualSet) {
    if (!expectedSet.has(name)) {
      tally.falsePositive += 1;
      detail.push(`${label}: invented ${name}`);
    }
  }
}

/**
 * Evaluate every scenario and report each dimension separately.
 *
 * Pure: the same corpus produces byte-identical numbers, which the determinism
 * assertion in the gate depends on. A gate whose own measurement moved between
 * runs could not tell a regression from noise.
 */
export function evaluatePageAccuracy(
  scenarios: readonly PageAccuracyScenario[],
): PageAccuracyReport {
  const hierarchy = emptyTally();
  const componentPresence = emptyTally();
  const navigationTargets = emptyTally();
  const unknownRegions = emptyTally();
  const visibleText = emptyTally();
  const states = emptyTally();
  const styles = emptyTally();
  const assets = emptyTally();
  const scores: ScenarioScore[] = [];
  let inventedCount = 0;
  let silentlyDroppedCount = 0;

  for (const scenario of scenarios) {
    const detail: string[] = [];

    let model: StaticPageModel;
    try {
      model = extractStaticPageModel({
        routeSubjectId: scenario.routeSubjectId,
        pageFile: scenario.pageFile,
        files: scenario.files,
        snapshotId: 'accuracy',
      });
    } catch (error) {
      // A scenario that throws is counted as having missed everything it
      // expected, rather than being skipped. A corpus that quietly drops its
      // hardest cases reports a precision nobody can act on.
      detail.push(`extraction threw: ${error instanceof Error ? error.name : 'unknown'}`);
      hierarchy.falseNegative += scenario.expect.layoutChain?.length ?? 0;
      hierarchy.expected += scenario.expect.layoutChain?.length ?? 0;
      componentPresence.falseNegative += scenario.expect.components?.length ?? 0;
      componentPresence.expected += scenario.expect.components?.length ?? 0;
      navigationTargets.falseNegative += scenario.expect.navigation?.length ?? 0;
      navigationTargets.expected += scenario.expect.navigation?.length ?? 0;
      visibleText.falseNegative += scenario.expect.visibleText?.length ?? 0;
      visibleText.expected += scenario.expect.visibleText?.length ?? 0;
      silentlyDroppedCount += scenario.expect.visibleText?.length ?? 0;
      scores.push({ id: scenario.id, detail });
      continue;
    }

    const nodes = walk(model.roots, []);

    if (scenario.expect.layoutChain) {
      // Layouts nest, so the chain is read in document order through the
      // tree rather than from the top-level roots.
      const actualLayouts = nodes
        .filter((node) => node.kind === 'LAYOUT')
        .map((node) => node.sourceName ?? node.id);
      scoreNames(scenario.expect.layoutChain, actualLayouts, hierarchy, detail, 'layout');

      // Order is part of the claim: a layout chain in the wrong order
      // describes a page nested differently from the one the framework builds.
      const expectedOrder = scenario.expect.layoutChain.join(' > ');
      const actualOrder = actualLayouts.join(' > ');
      if (expectedOrder !== actualOrder && actualLayouts.length > 0) {
        hierarchy.falsePositive += 1;
        detail.push(`layout order: expected ${expectedOrder}, got ${actualOrder}`);
      }
    }

    if (scenario.expect.components) {
      const present = nodes
        .map((node) => node.sourceName)
        .filter((name): name is string => name !== undefined);
      const claimed = scenario.expect.components;
      const absent = new Set(scenario.expect.absentComponents ?? []);

      // Only names the scenario has an opinion about are scored. A fixture
      // cannot be expected to enumerate every `div` a page contains.
      const relevant = present.filter((name) => claimed.includes(name) || absent.has(name));
      const before = componentPresence.falsePositive;
      scoreNames(claimed, relevant, componentPresence, detail, 'component');
      inventedCount += componentPresence.falsePositive - before;
    }

    if (scenario.expect.navigation) {
      for (const expectation of scenario.expect.navigation) {
        navigationTargets.expected += 1;
        const action = (model.actions ?? []).find(
          (candidate) => candidate.label === expectation.label,
        );

        if (action?.targetRouteSubjectId === expectation.target) {
          navigationTargets.actual += 1;
          navigationTargets.truePositive += 1;
        } else if (action?.targetRouteSubjectId) {
          navigationTargets.actual += 1;
          navigationTargets.falsePositive += 1;
          detail.push(
            `navigation: ${expectation.label} resolved to ${action.targetRouteSubjectId}, expected ${expectation.target}`,
          );
        } else {
          navigationTargets.falseNegative += 1;
          detail.push(`navigation: ${expectation.label} did not resolve`);
        }
      }
    }

    for (const label of scenario.expect.unresolvedNavigation ?? []) {
      navigationTargets.expected += 1;
      const action = (model.actions ?? []).find((candidate) => candidate.label === label);

      if (action && !action.targetRouteSubjectId) {
        navigationTargets.actual += 1;
        navigationTargets.truePositive += 1;
      } else if (action?.targetRouteSubjectId) {
        // A guess counted as a resolution is the worst outcome here: it is a
        // confident answer that happens to be invented.
        navigationTargets.actual += 1;
        navigationTargets.falsePositive += 1;
        detail.push(`navigation: ${label} was guessed as ${action.targetRouteSubjectId}`);
      } else {
        navigationTargets.falseNegative += 1;
        detail.push(`navigation: ${label} is absent entirely`);
      }
    }

    if (scenario.expect.unknownRegions !== undefined) {
      const visible = nodes.filter(
        (node) => node.kind === 'UNKNOWN' || node.kind === 'COMPONENT',
      ).length;
      unknownRegions.expected += scenario.expect.unknownRegions;
      unknownRegions.actual += visible;

      const matched = Math.min(scenario.expect.unknownRegions, visible);
      unknownRegions.truePositive += matched;
      unknownRegions.falseNegative += scenario.expect.unknownRegions - matched;
      unknownRegions.falsePositive += Math.max(0, visible - scenario.expect.unknownRegions);

      if (visible < scenario.expect.unknownRegions) {
        detail.push(
          `unknown regions: ${String(visible)} visible, ${String(scenario.expect.unknownRegions)} expected — an unsupported construct was dropped rather than shown`,
        );
      }
    }

    /* ------------------------------------------------------ visible content */

    const literals = nodes
      .map((node) => node.text?.literal)
      .filter((value): value is string => value !== undefined);
    const placeholders = nodes
      .map((node) => node.text?.dynamicDescription)
      .filter((value): value is string => value !== undefined);

    for (const expected of scenario.expect.visibleText ?? []) {
      visibleText.expected += 1;
      if (literals.includes(expected)) {
        visibleText.actual += 1;
        visibleText.truePositive += 1;
      } else {
        visibleText.falseNegative += 1;
        silentlyDroppedCount += 1;
        detail.push(`text: "${expected}" is nowhere on the page`);
      }
    }

    for (const forbidden of scenario.expect.absentText ?? []) {
      // Placeholders are searched too. A description that quotes a plausible
      // value back to the reader is the same invention as a literal, wearing
      // a label that makes it look considered.
      if (literals.includes(forbidden) || placeholders.some((text) => text.includes(forbidden))) {
        visibleText.actual += 1;
        visibleText.falsePositive += 1;
        inventedCount += 1;
        detail.push(`text: invented "${forbidden}"`);
      }
    }

    /* --------------------------------------------------------------- states */

    if (scenario.expect.states) {
      const actual = (model.states ?? []).map((state) => state.label);
      const before = states.falsePositive;
      scoreNames(scenario.expect.states, actual, states, detail, 'state');
      inventedCount += states.falsePositive - before;
    }

    /* --------------------------------------------------------------- styles */

    for (const expected of scenario.expect.styles ?? []) {
      styles.expected += 1;
      const carrier = nodes.filter((node) => node.sourceName === expected.sourceName);
      const found = carrier.some((node) =>
        node.styles.some(
          (token) =>
            token.property === expected.property &&
            token.value === expected.value &&
            token.viewportId === expected.viewportId &&
            token.theme === expected.theme,
        ),
      );

      if (found) {
        styles.actual += 1;
        styles.truePositive += 1;
      } else {
        styles.falseNegative += 1;
        detail.push(
          `style: ${expected.sourceName} is missing ${expected.property}: ${expected.value}`,
        );
      }
    }

    /* --------------------------------------------------------------- assets */

    if (scenario.expect.assets) {
      const actual = nodes
        .map((node) => node.asset?.path)
        .filter((path): path is string => path !== undefined);
      const before = assets.falsePositive;
      scoreNames(scenario.expect.assets, actual, assets, detail, 'asset');
      inventedCount += assets.falsePositive - before;
    }

    scores.push({ id: scenario.id, detail });
  }

  return {
    hierarchy: bucket(hierarchy),
    componentPresence: bucket(componentPresence),
    navigationTargets: bucket(navigationTargets),
    unknownRegions: bucket(unknownRegions),
    visibleText: bucket(visibleText),
    states: bucket(states),
    styles: bucket(styles),
    assets: bucket(assets),
    inventedCount,
    silentlyDroppedCount,
    scenarios: scores,
    scenarioCount: scenarios.length,
    totalExpected:
      hierarchy.expected +
      componentPresence.expected +
      navigationTargets.expected +
      visibleText.expected +
      states.expected +
      styles.expected +
      assets.expected,
  };
}
