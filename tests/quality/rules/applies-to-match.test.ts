import { describe, expect, it } from "vitest";
import {
  isConstrainingAppliesTo,
  ruleAppliesToFile,
} from "@procli/quality/rules/core/applies-to-match";

describe("ruleAppliesToFile — appliesTo enforcement (fail-open)", () => {
  it("excludes a UI (tsx/jsx) rule from a .ts service file", () => {
    const uiRule = { languages: ["tsx", "jsx"], roles: ["ui_component", "page"] };
    expect(
      ruleAppliesToFile(uiRule, {
        path: "src/lib/db.ts",
        language: "typescript",
        roles: ["service"],
      }),
    ).toBe(false);
  });

  it("keeps a UI rule on real .tsx components and pages", () => {
    const uiRule = { languages: ["tsx", "jsx"], roles: ["ui_component", "page"] };
    expect(
      ruleAppliesToFile(uiRule, {
        path: "src/components/Card.tsx",
        language: "typescript-react",
        roles: ["ui_component"],
      }),
    ).toBe(true);
    expect(
      ruleAppliesToFile(uiRule, {
        path: "src/app/page.tsx",
        language: "typescript-react",
        roles: ["page"],
      }),
    ).toBe(true);
  });

  it("treats typescript as covering tsx (rule authors declare it that way)", () => {
    const tsRule = { languages: ["typescript", "javascript"], filePatterns: ["**/*.tsx", "**/*.jsx"] };
    expect(
      ruleAppliesToFile(tsRule, { path: "src/components/Card.tsx", language: "typescript-react" }),
    ).toBe(true);
    expect(
      ruleAppliesToFile(tsRule, { path: "src/lib/db.ts", language: "typescript", roles: ["service"] }),
    ).toBe(false);
  });

  it("maps the utility role to the default source role", () => {
    const rule = { roles: ["utility", "service"] };
    expect(
      ruleAppliesToFile(rule, { path: "src/util.ts", language: "typescript", roles: ["source"] }),
    ).toBe(true);
  });

  it("tolerates incomplete .ts-only filePatterns for .tsx files (no false negative)", () => {
    const testingRule = {
      filePatterns: ["**/*.test.ts", "**/*.spec.ts", "**/src/**/*.ts", "package.json"],
    };
    expect(
      ruleAppliesToFile(testingRule, {
        filePath: "tests/components/card.test.tsx",
        classification: { roles: ["test"], language: "typescript-react" },
      }),
    ).toBe(true);
  });

  it("fails open when a file carries no classifying information", () => {
    const uiRule = { languages: ["tsx"], roles: ["ui_component"] };
    expect(ruleAppliesToFile(uiRule, {})).toBe(true);
  });

  it("fails open on unmappable role/language tokens", () => {
    expect(
      ruleAppliesToFile({ roles: ["some-future-role"] }, {
        path: "src/x.ts",
        roles: ["source"],
      }),
    ).toBe(true);
  });

  it("honors excludePatterns", () => {
    const rule = { languages: ["typescript"], excludePatterns: ["**/*.d.ts"] };
    expect(
      ruleAppliesToFile(rule, { path: "src/types/api.d.ts", language: "typescript" }),
    ).toBe(false);
  });
});

describe("isConstrainingAppliesTo", () => {
  it("treats empty and the catch-all as non-constraining", () => {
    expect(isConstrainingAppliesTo(undefined)).toBe(false);
    expect(isConstrainingAppliesTo({})).toBe(false);
    expect(isConstrainingAppliesTo({ filePatterns: ["**/*"] })).toBe(false);
  });

  it("treats declared languages/roles/patterns as constraining", () => {
    expect(isConstrainingAppliesTo({ languages: ["tsx"] })).toBe(true);
    expect(isConstrainingAppliesTo({ roles: ["page"] })).toBe(true);
    expect(isConstrainingAppliesTo({ filePatterns: ["**/*.test.ts"] })).toBe(true);
    expect(isConstrainingAppliesTo({ excludePatterns: ["**/*.d.ts"] })).toBe(true);
  });
});
