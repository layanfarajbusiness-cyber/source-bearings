import { describe, expect, test } from "vitest";

import { getDefaultQualityRules } from "@procli/quality/rules/registry/default-quality-rules";
import { selectQualityRules } from "@procli/quality/rules/selection/beta-rule-selection";

const SUBJECTIVE_RULE_NAME_RE =
  /mixed|responsibilit|unclear|duplicate|repeated|scattered|large|complex|naming|prop|layout|transformation|orphan|optional|heuristic/i;

const OBJECTIVE_CONFIRMED_RULE_RE =
  /missing readme|missing \.gitignore|explicit any|ts-ignore|ts-expect-error|suppressed typescript|skipped test|focused test|empty test|missing test script|circular import|component imports api route|client imports server-only|server code in client component|browser code in server component|strict mode disabled|noimplicitany disabled|strictnullchecks disabled|non-null assertion|type-only import not used|loose typescript strict mode|allowjs is enabled|skiplibcheck disabled|missing tsconfig|reactstrictmode disabled|invalid json configuration|package validation scripts missing|wildcard or latest dependency version|package name missing/i;

describe("rule maturity policy contract", () => {
  test("every default rule declares maturity and default confidence honestly", () => {
    const rules = getDefaultQualityRules();

    expect(rules.length).toBeGreaterThan(0);

    for (const rule of rules) {
      expect(
        ["stable", "heuristic", "experimental"],
        `${rule.id} must use a valid maturity`,
      ).toContain(rule.maturity);

      expect(
        ["confirmed", "likely", "possible"],
        `${rule.id} must use a valid defaultConfidence`,
      ).toContain(rule.defaultConfidence);
    }
  });

  test("experimental rules are excluded from beta/default selection", () => {
    const selection = selectQualityRules(getDefaultQualityRules(), {
      mode: "beta",
    });

    const selectedExperimental = selection.selected.filter(
      (rule) => rule.maturity === "experimental",
    );

    expect(selectedExperimental.map((rule) => rule.id)).toEqual([]);
  });

  test("subjective rules are not allowed to claim confirmed default confidence", () => {
    const rules = getDefaultQualityRules();

    const violations = rules
      .filter((rule) =>
        SUBJECTIVE_RULE_NAME_RE.test(`${rule.id} ${rule.name}`),
      )
      .filter((rule) => rule.defaultConfidence === "confirmed")
      .map((rule) => `${rule.id} ${rule.name}`);

    expect(violations).toEqual([]);
  });

  test("heuristic and experimental rules do not use confirmed default confidence", () => {
    const rules = getDefaultQualityRules();

    const violations = rules
      .filter((rule) => rule.maturity !== "stable")
      .filter((rule) => rule.defaultConfidence === "confirmed")
      .map((rule) => `${rule.id} ${rule.name} ${rule.maturity}`);

    expect(violations).toEqual([]);
  });

  test("confirmed confidence is reserved for objective rules", () => {
    const confirmedRules = getDefaultQualityRules().filter(
      (rule) => rule.defaultConfidence === "confirmed",
    );

    const suspicious = confirmedRules
      .filter((rule) => !OBJECTIVE_CONFIRMED_RULE_RE.test(`${rule.id} ${rule.name}`))
      .map((rule) => `${rule.id} ${rule.name}`);

    expect(suspicious).toEqual([]);
  });

  test("beta selection keeps stable and calibrated heuristic rules but excludes noisy experimental rules", () => {
    const rules = getDefaultQualityRules();
    const selection = selectQualityRules(rules, { mode: "beta" });

    expect(selection.summary.totalRules).toBe(rules.length);
    expect(selection.selected.length).toBeGreaterThan(0);

    const selectedIds = new Set(selection.selected.map((rule) => rule.id));

    for (const rule of rules) {
      if (rule.maturity === "experimental") {
        expect(selectedIds.has(rule.id), `${rule.id} must not run in beta/default`).toBe(false);
      }
    }
  });
});
