/**
 * Display policy for Quality rules.
 *
 * The Quality engine's job is to detect broadly. A route flowchart's job is to
 * make one route's behaviour legible. Those are different jobs, and conflating
 * them is what makes charts unreadable: a missing README and a database call
 * inside a component are both "quality findings", but only one of them tells
 * you anything about the route you are looking at.
 *
 * This module separates five things that were previously one:
 *
 *   1. Detection            — everything the engine finds. Unchanged.
 *   2. Repository health    — project-wide engineering posture.
 *   3. Route detail         — findings on a route, in its detail view.
 *   4. Chart-visible        — findings that change how a route behaves.
 *   5. Buyer consequence    — what a non-engineer needs to decide.
 *
 * A policy narrows *rendering*, never detection. Every finding stays in the
 * JSON report, the engine history and the technical views regardless of tier;
 * `displayTier` decides only where it is shown.
 */
import type { FindingImpact } from "../../classification";
import type { RuleConfidence } from "../core/rule.types";

/**
 * Where a rule's findings can meaningfully be attributed.
 *
 * - `route`          — attributable to one route's reachable code.
 * - `shared-service` — attributable to code several routes depend on, so the
 *                      finding is real for a route but not caused by it.
 * - `repository`     — a project-wide fact with no route attribution at all
 *                      (a missing README belongs to no route).
 */
export type QualityDisplayScope = "route" | "shared-service" | "repository";

/**
 * Where a rule's findings are rendered.
 *
 * - `chart`             — drawn on the route flowchart itself.
 * - `route-detail`      — the route's finding list, not the chart.
 * - `repository-health` — the project health view.
 * - `off`               — detected and reported, never surfaced in a view.
 *                         Reserved for rules whose precision does not justify
 *                         a person's attention.
 */
export type QualityDisplayTier = "chart" | "route-detail" | "repository-health" | "off";

/** Confidence floor a finding must clear to render at its tier. */
export type QualityMinimumConfidence = "high" | "medium" | "low";

/** Impact floor a finding must clear to render at its tier. */
export type QualityMinimumImpact = "blocker" | "high" | "medium" | "advisory";

/**
 * Whether the engine may offer to change code for this rule.
 *
 * `never` is the default for anything contextual. A rule that flags an
 * architectural boundary, a state pattern, a type decision or a performance
 * characteristic cannot know why the code is that way, and a confident wrong
 * fix is worse than a flagged line.
 */
export type QualityAutoFixPolicy = "never" | "suggest-only" | "preview";

export type QualityDisplayPolicy = {
  readonly scope: QualityDisplayScope;
  readonly displayTier: QualityDisplayTier;
  /**
   * Whether a non-engineer should see this at all. Buyer-visible findings are
   * rendered as consequences ("this screen can show stale data"), never as
   * rule names — the rule id stays available to engineers.
   */
  readonly buyerVisible: boolean;
  /**
   * Whether the finding must be proven reachable from the route before it is
   * shown there. False only for repository-scoped rules, which have no route
   * to be reachable from.
   */
  readonly routeImpactRequired: boolean;
  readonly minimumConfidence: QualityMinimumConfidence;
  readonly minimumImpact: QualityMinimumImpact;
  /**
   * Rules that detect the same underlying problem. Findings within a family
   * are collapsed to the strongest member before rendering, so three rules
   * flagging one oversized component produce one chart mark.
   */
  readonly ruleFamily: string;
  readonly defaultEnabled: boolean;
  /** Whether the rule contributes to the engineering health score. */
  readonly affectsScore: boolean;
  /**
   * Whether the rule can block buyer acceptance.
   *
   * False for every Quality rule. Procli Audit is authoritative for anything
   * that blocks a release; a maintainability observation must never hold up an
   * acceptance decision. Kept as an explicit field rather than an implicit
   * rule so that a future change to it has to be argued for.
   */
  readonly acceptanceBlocking: boolean;
  readonly autoFixPolicy: QualityAutoFixPolicy;
  /**
   * Analysis context a finding needs before this rule's output can be trusted.
   * A rule requiring context the scan did not produce is downgraded rather
   * than shown at full confidence.
   */
  readonly contextRequired: readonly string[];
};

export const CONFIDENCE_RANK: Record<QualityMinimumConfidence, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

export const IMPACT_RANK: Record<QualityMinimumImpact, number> = {
  advisory: 0,
  medium: 1,
  high: 2,
  blocker: 3,
};

/** Maps the engine's finding confidence onto the policy's three-level floor. */
export function confidenceToPolicyLevel(confidence: RuleConfidence): QualityMinimumConfidence {
  switch (confidence) {
    case "confirmed":
      return "high";
    case "likely":
      return "medium";
    default:
      return "low";
  }
}

/** Maps the engine's finding impact onto the policy's four-level floor. */
export function impactToPolicyLevel(
  impact: FindingImpact | null | undefined,
): QualityMinimumImpact {
  switch (impact) {
    case "critical":
      return "blocker";
    case "high":
      return "high";
    case "medium":
      return "medium";
    default:
      return "advisory";
  }
}

export function meetsConfidenceFloor(
  actual: QualityMinimumConfidence,
  floor: QualityMinimumConfidence,
): boolean {
  return CONFIDENCE_RANK[actual] >= CONFIDENCE_RANK[floor];
}

export function meetsImpactFloor(
  actual: QualityMinimumImpact,
  floor: QualityMinimumImpact,
): boolean {
  return IMPACT_RANK[actual] >= IMPACT_RANK[floor];
}
