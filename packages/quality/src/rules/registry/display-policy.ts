/**
 * Display policy assignment.
 *
 * Policy is *derived* from properties the rule already declares — scope,
 * impact, confidence, maturity — rather than hand-listed per rule. Derivation
 * means a new rule gets a defensible policy without anyone remembering to add
 * one, and it means the policy for 165 rules can be reviewed by reading one
 * page of predicates instead of 165 table rows.
 *
 * Where derivation is wrong, an explicit override says so and carries the
 * reason. Every override is a claim someone can disagree with, which is the
 * point of writing them down.
 *
 * Nothing here changes what the engine detects.
 */
import type { RuleDescriptor } from "./rule-descriptor.types";
import { QUALITY_RULE_DESCRIPTORS, findRuleDescriptor } from "./rule-descriptors";
import {
  confidenceToPolicyLevel,
  impactToPolicyLevel,
  type QualityAutoFixPolicy,
  type QualityDisplayPolicy,
  type QualityDisplayScope,
  type QualityDisplayTier,
} from "./display-policy.types";

/**
 * Rules that detect the same underlying problem.
 *
 * These were found by reading detectors, not by comparing names. Findings
 * within a family collapse to the strongest member before rendering: three
 * rules flagging one oversized component is one problem, not three.
 */
export const RULE_FAMILIES: Record<string, readonly string[]> = {
  // C-010 flags `: any` inline; E-001 flags explicit any. Same signal.
  "any-typing": ["C-010", "E-001"],
  // Three rules for "the author silenced the type checker".
  "ts-suppression": ["C-011", "E-014", "E-015"],
  // Four rules reading the same tsconfig compiler options.
  "ts-strictness": ["G-001", "E-006", "E-007", "E-008"],
  // tsconfig inheritance, checked in three places.
  "tsconfig-inheritance": ["G-013", "X-013"],
  // "This unit is too big", counted by component, by function and by file.
  "oversized-unit": ["C-005", "B-001", "M-001"],
  // "This is nested too deeply", in control flow, in logic and in JSX.
  "excessive-nesting": ["C-007", "M-006", "U-012"],
  // Inline style objects, flagged by the UI family and the a11y family.
  "inline-styles": ["B-006", "U-010"],
  "hardcoded-colors": ["B-005", "U-009"],
  "missing-loading-state": ["B-007", "U-014"],
  "missing-error-state": ["B-008", "U-015"],
  // Data access reaching into the view layer.
  "data-access-in-view": ["B-002", "D-008"],
  // Untrusted input crossing a boundary without a schema.
  "validation-boundary": ["D-006", "D-007"],
  "api-error-handling": ["D-001", "D-014"],
  "server-client-boundary": ["B-012", "B-013", "X-006", "X-901"],
  "repeated-markup": ["B-014", "U-011"],
};

/** Reverse index: rule id to the family it belongs to. */
const FAMILY_BY_RULE: Record<string, string> = Object.entries(RULE_FAMILIES).reduce(
  (index, [family, members]) => {
    for (const member of members) {
      index[member] = family;
    }
    return index;
  },
  {} as Record<string, string>,
);

/**
 * The preferred member of each family — the one whose finding survives when
 * several fire on the same code. Chosen for the most specific detector, not
 * the highest severity.
 */
export const FAMILY_PRIMARY: Record<string, string> = {
  "any-typing": "E-001",
  "ts-suppression": "E-015",
  "ts-strictness": "G-001",
  "tsconfig-inheritance": "G-013",
  "oversized-unit": "M-001",
  "excessive-nesting": "M-006",
  "inline-styles": "U-010",
  "hardcoded-colors": "U-009",
  "missing-loading-state": "U-014",
  "missing-error-state": "U-015",
  "data-access-in-view": "D-008",
  "validation-boundary": "D-006",
  "api-error-handling": "D-001",
  "server-client-boundary": "B-012",
  "repeated-markup": "U-011",
};

/**
 * Rules whose findings describe something the running application does
 * differently — as opposed to something a maintainer would rather read
 * differently.
 *
 * This is the line that decides chart visibility. A route chart shows
 * behaviour; a naming convention is not behaviour, however strongly one feels
 * about it.
 */
const AFFECTS_RUNTIME_BEHAVIOUR: ReadonlySet<string> = new Set([
  "B-002", // Direct API call in components — changes when and how data loads.
  "B-007", // Missing loading state — the screen shows nothing while fetching.
  "B-008", // Missing error state — a failure renders as a blank or broken view.
  "B-011", // Unnecessary client component — moves work to the browser.
  "B-012", // Server code in client component — leaks or fails at runtime.
  "B-013", // Browser code in server component — throws on the server.
  "C-004", // Debugger statement — halts execution.
  "D-001", // Fetch without error handling — an unhandled rejection.
  "D-002", // Fetch without status check — a failed response used as data.
  "D-006", // Raw input without validation — untrusted data reaches logic.
  "D-007", // Missing schema validation — same.
  "D-008", // Database call inside UI — data access from the render path.
  "D-010", // External request without timeout — a hang becomes a hung screen.
  "R-016", // Direct state mutation — renders that do not happen.
  "R-019", // State update after unmount — a runtime warning or leak.
  "R-020", // Multiple sources of truth — visibly inconsistent screens.
  "U-014", // Async UI missing loading or empty state.
  "U-015", // Data-loading UI missing error handling.
  "U-016", // Mapped JSX missing key — incorrect re-render behaviour.
  "X-006", // Client imports server-only code — bundling or runtime failure.
  "X-901", // Client barrel exposes server-only code — same.
]);

/**
 * Rules a buyer can act on.
 *
 * Deliberately narrow, and deliberately about what someone sees rather than
 * how it was built. A buyer can reasonably ask "why does this screen go blank
 * when the network is slow?"; they cannot act on "this component is 400 lines".
 *
 * Narrower than the obvious candidate list, because a false positive shown to
 * a non-engineer is a false claim they cannot check. Every rule here measured
 * precision 1.00 on the labelled corpus in
 * `tests/quality/display-policy/display-policy-cases.ts`. Three plausible
 * candidates are deliberately absent:
 *
 *   B-007, U-014 — both fired on a component that has explicit loading, empty
 *     and error branches (precision 0.50 and 0.67). They stay detected and
 *     visible in the route detail, where a reader can check them against the
 *     code, but they do not get to tell a buyer a screen is broken.
 *   R-020 — produced no finding on a component holding one value in local
 *     state, a context and localStorage at once. With no measured detection
 *     there is nothing to justify.
 */
const BUYER_CONSEQUENCE: ReadonlySet<string> = new Set([
  "B-008", // Missing error state. Corpus precision 1.00, recall 1.00.
  "D-002", // Fetch without status check. Corpus precision 1.00, recall 1.00.
  "D-010", // External request without timeout. Corpus precision 1.00, recall 1.00.
  "U-015", // Data-loading UI missing error handling. Corpus precision 1.00, recall 1.00.
]);

/**
 * Rules disabled by default.
 *
 * Derived, not listed: every rule the registry declares at `possible`
 * confidence is off by default. That is the engine's own statement that it is
 * guessing, and a guess should not cost a person's attention until someone
 * asks for guesses.
 *
 * As of this writing the derivation selects exactly six rules — E-009, E-018,
 * M-005, M-006, M-008 and M-009 — and one of them is measured rather than
 * merely self-declared: M-006 fired on a function whose nesting mirrors a
 * nested data structure, which is not a defect (corpus precision 0.50). The
 * other five stayed silent on their idiomatic negative cases, so the corpus
 * neither convicts nor clears them; their own declared confidence is the
 * evidence.
 *
 * They remain available behind `--include-heuristic`, still run, and still
 * appear in the JSON report. Nothing is deleted.
 */
function isDisabledByDefault(rule: RuleDescriptor): boolean {
  return rule.defaultConfidence === "possible";
}

/**
 * Mechanical rules where a fix is unambiguous.
 *
 * Everything not listed is `never`: architecture, state, TypeScript and
 * performance findings are contextual by nature, and the engine cannot know
 * why the code is the way it is.
 */
const SUGGESTABLE_FIX: ReadonlySet<string> = new Set([
  "C-001", // TODO / FIXME comment — delete the comment or track it elsewhere.
  "C-002", // Commented-out code — delete the block.
  "C-003", // Console logging — remove the call.
  "C-004", // Debugger statement — remove the statement.
]);

// A-002 (.gitignore), A-004 (env example) and A-007 (formatter config) look
// equally mechanical, and they are — but they are `structure`, which is banned
// outright below. Listing them here would be dead entries the category ban
// overrides, which reads as policy while doing nothing. Left out deliberately.

/** Categories where a fix is always contextual, whatever the individual rule. */
const NEVER_AUTOFIX_CATEGORIES: ReadonlySet<string> = new Set([
  "structure",
  "crossFile",
  "state",
  "typescript",
  "performance",
]);

/**
 * Explicit scope corrections.
 *
 * The cross-file rules are repository-scoped by default because they compare
 * files. These two are different: a client importing server-only code is a
 * concrete defect in the importing route's bundle, so it belongs to the routes
 * that import it rather than to the project as a whole.
 */
const SCOPE_OVERRIDES: Record<string, QualityDisplayScope> = {
  "X-006": "shared-service",
  "X-901": "shared-service",
};

/** Maps the rule's declared scope onto a display scope. */
function deriveScope(rule: RuleDescriptor): QualityDisplayScope {
  const override = SCOPE_OVERRIDES[rule.id];
  if (override) {
    return override;
  }

  switch (rule.defaultScope) {
    case "project":
    case "cross-file":
      return "repository";
    case "component":
    case "local":
      return "route";
    default:
      // An undeclared scope is treated as repository-level: showing a finding
      // on a route it may not belong to is the worse error.
      return "repository";
  }
}

function deriveTier(rule: RuleDescriptor, scope: QualityDisplayScope): QualityDisplayTier {
  if (isDisabledByDefault(rule)) {
    return "off";
  }

  if (scope === "repository") {
    return "repository-health";
  }

  // The chart bar: the finding must describe runtime behaviour, the engine
  // must not be guessing, and the impact must be high enough to be worth
  // interrupting someone reading a flowchart.
  const behavioural = AFFECTS_RUNTIME_BEHAVIOUR.has(rule.id);
  const impact = impactToPolicyLevel(rule.defaultImpact);
  const confident = rule.maturity === "stable" && rule.defaultConfidence !== "possible";

  if (behavioural && confident && (impact === "high" || impact === "blocker")) {
    return "chart";
  }

  return "route-detail";
}

function deriveAutoFix(rule: RuleDescriptor): QualityAutoFixPolicy {
  if (NEVER_AUTOFIX_CATEGORIES.has(rule.category)) {
    return "never";
  }
  return SUGGESTABLE_FIX.has(rule.id) ? "suggest-only" : "never";
}

function deriveContext(rule: RuleDescriptor, scope: QualityDisplayScope): string[] {
  const context: string[] = ["file-classification"];

  if (scope !== "repository") {
    context.push("route-reachability");
  }
  if (rule.supportsCrossFile) {
    context.push("import-graph");
  }
  if (rule.category === "ui" || rule.category === "state") {
    context.push("component-boundary");
  }

  return context;
}

/**
 * Derives the display policy for a rule.
 *
 * Pure and total: every rule gets a policy, and the same rule always gets the
 * same one.
 */
export function resolveDisplayPolicy(rule: RuleDescriptor): QualityDisplayPolicy {
  const scope = deriveScope(rule);
  const displayTier = deriveTier(rule, scope);
  const enabled = !isDisabledByDefault(rule);

  return {
    scope,
    displayTier,
    // Buyer visibility is its own axis, not a consequence of chart visibility.
    // The chart answers "what is wrong with this route's behaviour"; the buyer
    // view answers "what will I experience". Those overlap but neither
    // contains the other — a missing error branch is squarely a buyer
    // consequence and squarely not chart-tier. What both share is that the
    // rule has to be shown somewhere and be enabled.
    buyerVisible:
      enabled && displayTier !== "off" && displayTier !== "repository-health" &&
      BUYER_CONSEQUENCE.has(rule.id),
    routeImpactRequired: scope !== "repository",
    // The chart's confidence floor is `medium`, not `high`, on purpose. The
    // rule-level bar in `deriveTier` already demands stable maturity and a
    // non-possible declared confidence; this floor exists to catch a *finding*
    // whose confidence was downgraded below its rule's default. Requiring
    // `high` here would mean only the two `confirmed` rules could ever reach a
    // flowchart, which is a second copy of the rule-level gate rather than a
    // complement to it.
    minimumConfidence: displayTier === "off" ? "low" : "medium",
    minimumImpact:
      displayTier === "chart" ? "high" : displayTier === "route-detail" ? "advisory" : "advisory",
    ruleFamily: FAMILY_BY_RULE[rule.id] ?? rule.id,
    defaultEnabled: enabled,
    // A rule nobody is shown should not move a number either.
    affectsScore: enabled && displayTier !== "off",
    // Procli Audit is authoritative for anything that blocks a release.
    acceptanceBlocking: false,
    autoFixPolicy: deriveAutoFix(rule),
    contextRequired: deriveContext(rule, scope),
  };
}

/** True when this rule's finding loses to a stronger member of its family. */
export function isSecondaryInFamily(ruleId: string): boolean {
  const family = FAMILY_BY_RULE[ruleId];
  if (!family) {
    return false;
  }
  return FAMILY_PRIMARY[family] !== ruleId;
}

/** The rule whose finding survives collapse for this rule's family. */
export function primaryForRule(ruleId: string): string {
  const family = FAMILY_BY_RULE[ruleId];
  return family ? (FAMILY_PRIMARY[family] ?? ruleId) : ruleId;
}

/**
 * Whether a family's members were observed firing together on one problem.
 *
 * Declaring a family is a claim, and the claims are not all equally supported.
 * `co-fired` means two or more members produced visible findings on the same
 * single-problem file in the corpus. `declared` means the members read the
 * same signal but the corpus case did not trip both thresholds, so collapse is
 * a no-op there rather than a proven deduplication.
 *
 * Recorded because the difference matters to anyone re-reading this decision,
 * and because the honest form of "these are duplicates" is "here is where we
 * saw it happen".
 */
export type FamilyEvidence = "co-fired" | "declared";

export const FAMILY_EVIDENCE: Record<string, FamilyEvidence> = {
  "any-typing": "co-fired", // C-010 + E-001
  "ts-suppression": "co-fired", // C-011 + E-014 + E-015
  "ts-strictness": "declared",
  "tsconfig-inheritance": "declared",
  "oversized-unit": "declared", // only B-001 tripped its threshold
  "excessive-nesting": "co-fired", // C-007 + M-006 + U-012
  "inline-styles": "declared", // only B-006 tripped its threshold
  "hardcoded-colors": "declared", // only U-009 tripped its threshold
  "missing-loading-state": "co-fired", // B-007 + U-014
  "missing-error-state": "declared",
  "data-access-in-view": "co-fired", // B-002 + D-008
  "validation-boundary": "co-fired", // D-006 + D-007
  "api-error-handling": "declared",
  "server-client-boundary": "co-fired", // B-012 + X-006 + X-901
  "repeated-markup": "declared",
};

/**
 * Every rule's policy, keyed by rule id.
 *
 * Built once from the descriptor table so consumers — including the route
 * chart, which lives outside `src/quality` — can look a policy up by rule id
 * without importing detectors or holding a rule object. Findings recorded by
 * an older scan resolve the same way, because the key is the rule id and
 * nothing else.
 */
const POLICY_BY_RULE: ReadonlyMap<string, QualityDisplayPolicy> = new Map(
  QUALITY_RULE_DESCRIPTORS.map((descriptor) => [
    descriptor.id,
    resolveDisplayPolicy(descriptor),
  ]),
);

/**
 * The display policy for a rule id, or undefined for an id no longer in the
 * registry.
 *
 * Undefined is a real answer, not an error: engine history holds findings from
 * rules that have since been renamed or removed, and the caller decides how to
 * treat them. The route chart treats them as not chart-visible, which keeps an
 * unknown rule off the flowchart without deleting it from anything.
 */
export function displayPolicyForRule(ruleId: string): QualityDisplayPolicy | undefined {
  return POLICY_BY_RULE.get(ruleId);
}

/** Every rule id the policy layer knows, sorted. */
export function knownPolicyRuleIds(): string[] {
  return [...POLICY_BY_RULE.keys()].sort();
}

export { findRuleDescriptor, QUALITY_RULE_DESCRIPTORS };
