/**
 * Contracts on the display policy itself.
 *
 * These assert the properties the redesign is accountable for — every rule
 * gets a policy, no Quality rule can block acceptance, contextual categories
 * are never auto-fixed, and the descriptor table has not drifted from the
 * registry — rather than pinning the exact tier of each of 165 rules, which
 * would be a snapshot pretending to be a test.
 */
import { describe, expect, it } from "vitest";
import { getDefaultQualityRules } from "@procli/quality/rules/registry/default-quality-rules";
import {
  FAMILY_EVIDENCE,
  FAMILY_PRIMARY,
  QUALITY_RULE_DESCRIPTORS,
  RULE_FAMILIES,
  displayPolicyForRule,
  isSecondaryInFamily,
  knownPolicyRuleIds,
  primaryForRule,
  resolveDisplayPolicy,
} from "@procli/quality/rules/registry/display-policy";
import {
  meetsConfidenceFloor,
  meetsImpactFloor,
} from "@procli/quality/rules/registry/display-policy.types";

const registryRules = getDefaultQualityRules();

describe("rule descriptor table", () => {
  it("matches the live registry field for field", () => {
    const fromRegistry = [...registryRules]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((rule) => ({
        id: rule.id,
        name: rule.name,
        category: rule.category,
        defaultImpact: rule.defaultImpact ?? null,
        defaultScope: rule.defaultScope ?? null,
        defaultConfidence: rule.defaultConfidence,
        maturity: rule.maturity,
        requiresAst: rule.requiresAst === true,
        supportsCrossFile: rule.supportsCrossFile === true,
      }));

    const fromTable = QUALITY_RULE_DESCRIPTORS.map((descriptor) => ({
      id: descriptor.id,
      name: descriptor.name,
      category: descriptor.category,
      defaultImpact: descriptor.defaultImpact ?? null,
      defaultScope: descriptor.defaultScope ?? null,
      defaultConfidence: descriptor.defaultConfidence,
      maturity: descriptor.maturity,
      requiresAst: descriptor.requiresAst,
      supportsCrossFile: descriptor.supportsCrossFile,
    }));

    // If this fails, run:
    //   npm run build:cli && node scripts/quality/generate-rule-descriptors.mjs
    expect(fromTable).toEqual(fromRegistry);
  });
});

describe("display policy", () => {
  it("gives every registry rule a policy", () => {
    const missing = registryRules
      .map((rule) => rule.id)
      .filter((ruleId) => displayPolicyForRule(ruleId) === undefined);

    expect(missing).toEqual([]);
    expect(knownPolicyRuleIds()).toHaveLength(registryRules.length);
  });

  it("is deterministic", () => {
    for (const descriptor of QUALITY_RULE_DESCRIPTORS) {
      expect(resolveDisplayPolicy(descriptor)).toEqual(resolveDisplayPolicy(descriptor));
    }
  });

  it("never lets a Quality rule block acceptance", () => {
    // Procli Audit is authoritative for anything that blocks a release. A
    // maintainability observation must not hold up an acceptance decision,
    // whatever its severity or how confident the engine is.
    const blocking = QUALITY_RULE_DESCRIPTORS.filter(
      (descriptor) => resolveDisplayPolicy(descriptor).acceptanceBlocking,
    );

    expect(blocking).toEqual([]);
  });

  it("never offers to auto-fix a contextual category", () => {
    const contextual = new Set([
      "structure",
      "crossFile",
      "state",
      "typescript",
      "performance",
    ]);

    const offenders = QUALITY_RULE_DESCRIPTORS.filter(
      (descriptor) =>
        contextual.has(descriptor.category) &&
        resolveDisplayPolicy(descriptor).autoFixPolicy !== "never",
    ).map((descriptor) => descriptor.id);

    expect(offenders).toEqual([]);
  });

  it("never previews an automatic fix for any rule", () => {
    // `preview` exists in the type so a future decision has somewhere to go.
    // Nothing claims it today, and a rule acquiring it should be a deliberate
    // change someone argues for rather than a default drifting into place.
    const previewing = QUALITY_RULE_DESCRIPTORS.filter(
      (descriptor) => resolveDisplayPolicy(descriptor).autoFixPolicy === "preview",
    );

    expect(previewing).toEqual([]);
  });

  it("keeps repository-scoped rules off route surfaces", () => {
    const wrong = QUALITY_RULE_DESCRIPTORS.filter((descriptor) => {
      const policy = resolveDisplayPolicy(descriptor);
      return policy.scope === "repository" && policy.displayTier === "chart";
    }).map((descriptor) => descriptor.id);

    expect(wrong).toEqual([]);
  });

  it("requires route impact of everything that is not repository-scoped", () => {
    for (const descriptor of QUALITY_RULE_DESCRIPTORS) {
      const policy = resolveDisplayPolicy(descriptor);
      expect(policy.routeImpactRequired).toBe(policy.scope !== "repository");
    }
  });

  it("disables exactly the rules the engine declares it is guessing at", () => {
    const disabled = QUALITY_RULE_DESCRIPTORS.filter(
      (descriptor) => !resolveDisplayPolicy(descriptor).defaultEnabled,
    ).map((descriptor) => descriptor.id);

    const possible = QUALITY_RULE_DESCRIPTORS.filter(
      (descriptor) => descriptor.defaultConfidence === "possible",
    ).map((descriptor) => descriptor.id);

    expect(disabled.sort()).toEqual(possible.sort());
    // Documented in the module and in docs/quality/rule-catalog.md. If a rule
    // is added or reclassified this changes, which is the point of asserting
    // the derivation rather than the list.
    expect(disabled.sort()).toEqual(["E-009", "E-018", "M-005", "M-006", "M-008", "M-009"]);
  });

  it("does not score a rule it does not show", () => {
    for (const descriptor of QUALITY_RULE_DESCRIPTORS) {
      const policy = resolveDisplayPolicy(descriptor);
      if (policy.displayTier === "off" || !policy.defaultEnabled) {
        expect(policy.affectsScore).toBe(false);
      }
    }
  });

  it("only marks a rule buyer-visible when it is shown on a route surface", () => {
    for (const descriptor of QUALITY_RULE_DESCRIPTORS) {
      const policy = resolveDisplayPolicy(descriptor);
      if (!policy.buyerVisible) continue;
      expect(policy.defaultEnabled).toBe(true);
      expect(["chart", "route-detail"]).toContain(policy.displayTier);
    }
  });

  it("keeps the buyer-visible set narrow and measured", () => {
    const buyerVisible = QUALITY_RULE_DESCRIPTORS.filter(
      (descriptor) => resolveDisplayPolicy(descriptor).buyerVisible,
    ).map((descriptor) => descriptor.id);

    // Every one of these measured precision 1.00 on the labelled corpus.
    // B-007, U-014 and R-020 are deliberately absent; see the module comment.
    expect(buyerVisible.sort()).toEqual(["B-008", "D-002", "D-010", "U-015"]);
  });

  it("states a floor no finding can be admitted below", () => {
    for (const descriptor of QUALITY_RULE_DESCRIPTORS) {
      const policy = resolveDisplayPolicy(descriptor);
      // A floor is only meaningful if something can fail it.
      expect(meetsConfidenceFloor("low", policy.minimumConfidence)).toBe(
        policy.minimumConfidence === "low",
      );
      expect(meetsImpactFloor("advisory", policy.minimumImpact)).toBe(
        policy.minimumImpact === "advisory",
      );
    }
  });
});

describe("rule families", () => {
  it("names only rules that exist", () => {
    const known = new Set(registryRules.map((rule) => rule.id));
    const unknown = Object.values(RULE_FAMILIES)
      .flat()
      .filter((ruleId) => !known.has(ruleId));

    expect(unknown).toEqual([]);
  });

  it("gives every family a primary that is a member of it", () => {
    for (const [family, members] of Object.entries(RULE_FAMILIES)) {
      expect(FAMILY_PRIMARY[family], `family ${family} has no primary`).toBeDefined();
      expect(members).toContain(FAMILY_PRIMARY[family]);
    }
  });

  it("puts each rule in at most one family", () => {
    const seen = new Map<string, string>();
    for (const [family, members] of Object.entries(RULE_FAMILIES)) {
      for (const member of members) {
        expect(seen.has(member), `${member} is in two families`).toBe(false);
        seen.set(member, family);
      }
    }
  });

  it("records the evidence for every declared family", () => {
    for (const family of Object.keys(RULE_FAMILIES)) {
      expect(FAMILY_EVIDENCE[family], `family ${family} has no evidence`).toBeDefined();
    }
    expect(Object.keys(FAMILY_EVIDENCE).sort()).toEqual(Object.keys(RULE_FAMILIES).sort());
  });

  it("resolves secondaries to their primary and leaves lone rules alone", () => {
    for (const [family, members] of Object.entries(RULE_FAMILIES)) {
      const primary = FAMILY_PRIMARY[family];
      for (const member of members) {
        expect(primaryForRule(member)).toBe(primary);
        expect(isSecondaryInFamily(member)).toBe(member !== primary);
      }
    }

    // A rule in no family is its own family and is never a secondary.
    expect(isSecondaryInFamily("A-001")).toBe(false);
    expect(primaryForRule("A-001")).toBe("A-001");
    expect(displayPolicyForRule("A-001")?.ruleFamily).toBe("A-001");
  });
});
