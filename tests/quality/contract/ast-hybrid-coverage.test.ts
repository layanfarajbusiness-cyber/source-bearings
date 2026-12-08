import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

type HybridRuleExpectation = {
  label: string;
  filePath: string;
  supportingFilePaths?: string[];
  astIndicators: string[];
  fallbackIndicators: string[];
  legacyDetector?: boolean;
};

const HYBRID_RULES: HybridRuleExpectation[] = [
  {
    label: "TypeScript explicit any",
    filePath: "packages/quality/src/rules/typescript/e001-explicit-any.ts",
    astIndicators: ["findAstNodes"],
    fallbackIndicators: ["EXPLICIT_ANY_PATTERNS", "findExplicitAnySignals", "matchAll", "RegExp"],
  },
  {
    label: "TypeScript type assertion without validation",
    filePath: "packages/quality/src/rules/typescript/e003-type-assertion-without-validation.ts",
    astIndicators: ["findAstNodes"],
    fallbackIndicators: ["AS_ASSERTION_RE", "DOUBLE_ASSERTION_RE", "findUnsafeAssertionSignals"],
  },
  {
    label: "TypeScript non-null assertion",
    filePath: "packages/quality/src/rules/typescript/e010-non-null-assertion.ts",
    astIndicators: ["findAstNodes"],
    fallbackIndicators: ["NON_NULL_RE", "findNonNull", "matchAll"],
  },
  {
    label: "API fetch without status check",
    filePath: "packages/quality/src/rules/api/d002-fetch-without-status-check.ts",
    astIndicators: ["findAstNodes"],
    fallbackIndicators: ["findRequestTextSignals", "FETCH_CALL_RE", "AXIOS_CALL_RE"],
  },
  {
    label: "API raw input without validation boundary",
    filePath: "packages/quality/src/rules/api/d006-raw-input-without-validation-boundary.ts",
    supportingFilePaths: ["packages/quality/src/rules/api/d006-raw-input-ast-signals.ts"],
    astIndicators: ["findAstNodes", "findRawInputAstSignals"],
    fallbackIndicators: ["findRawInputTextSignals", "RAW_INPUT_PATTERNS"],
  },
  {
    label: "API missing schema validation",
    filePath: "packages/quality/src/rules/api/d007-missing-schema-validation.ts",
    supportingFilePaths: ["packages/quality/src/rules/api/d007-schema-ast-signals.ts"],
    astIndicators: ["findAstNodes", "findBoundaryAstFunctions"],
    fallbackIndicators: ["findBoundaryTextFunctions", "findSchemaTextSignals"],
  },
  {
    label: "UI mapped JSX missing key",
    filePath: "packages/quality/src/rules/ui/u016-mapped-jsx-element-is-missing-key.ts",
    astIndicators: ["findAstNodes", "findMappedJsxMissingKeyAstSignals"],
    fallbackIndicators: ["findMappedJsxMissingKeyTextSignals"],
    legacyDetector: true,
  },
  {
    label: "UI complex JSX logic",
    filePath: "packages/quality/src/rules/ui/b003-complex-jsx-logic.ts",
    astIndicators: ["findAstNodes", "findComplexJsxAstSignals"],
    fallbackIndicators: ["findComplexJsxTextSignals"],
  },
  {
    label: "State too many useState calls",
    filePath: "packages/quality/src/rules/state/c011-too-many-usestate-calls.ts",
    astIndicators: ["findAstNodes", "findUseStateAstSignals"],
    fallbackIndicators: ["findUseStateTextSignals", "USE_STATE_RE"],
  },
  {
    label: "Performance heavy render computation",
    filePath: "packages/quality/src/rules/performance/p005-heavy-computation-inside-render.ts",
    astIndicators: ["findAstNodes", "findHeavyRenderAstSignal"],
    fallbackIndicators: ["findHeavyRenderTextSignal"],
    legacyDetector: true,
  },
];

function readSource(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), "utf8");
}

function containsAny(source: string, tokens: string[]): boolean {
  return tokens.some((token) => source.includes(token));
}

describe("Phase 7 AST/hybrid coverage contract", () => {
  test.each(HYBRID_RULES)("$label uses AST plus text fallback", (rule) => {
    const source = [
      readSource(rule.filePath),
      ...(rule.supportingFilePaths ?? []).map(readSource),
    ].join("\n");

    for (const token of rule.astIndicators) {
      expect(source, `${rule.filePath} should include AST indicator ${token}`).toContain(token);
    }

    expect(
      containsAny(source, rule.fallbackIndicators),
      `${rule.filePath} should include at least one fallback indicator: ${rule.fallbackIndicators.join(", ")}`,
    ).toBe(true);
  });

  test.each(HYBRID_RULES)("$label is not AST-only", (rule) => {
    const source = readSource(rule.filePath);

    if (rule.legacyDetector) {
      expect(source, `${rule.filePath} should not declare requiresAst true`).not.toMatch(
        /requiresAst:\s*true/,
      );
      return;
    }

    expect(source, `${rule.filePath} should explicitly remain hybrid`).toContain(
      "requiresAst: false",
    );
  });

  test("shared AST utilities live in one shared module", () => {
    const source = readSource("packages/quality/src/rules/shared/ast-utils.ts");

    expect(source).toMatch(/export (function|const|type)/);
  });

  test("critical hybrid rules include AST imports or shared AST usage", () => {
    const missingAst = HYBRID_RULES.filter(({ filePath, astIndicators }) => {
      const rule = HYBRID_RULES.find((item) => item.filePath === filePath);
      const source = [
        readSource(filePath),
        ...(rule?.supportingFilePaths ?? []).map(readSource),
      ].join("\n");
      return !containsAny(source, astIndicators);
    });

    expect(missingAst).toEqual([]);
  });

  test("critical hybrid rules include fallback indicators", () => {
    const missingFallback = HYBRID_RULES.filter(({ filePath, fallbackIndicators }) => {
      const source = readSource(filePath);
      return !containsAny(source, fallbackIndicators);
    });

    expect(missingFallback).toEqual([]);
  });

  test("critical hybrid rules do not opt into AST-only mode", () => {
    const astOnlyRules = HYBRID_RULES.filter(({ filePath }) => {
      const source = readSource(filePath);
      return /requiresAst:\s*true/.test(source);
    });

    expect(astOnlyRules).toEqual([]);
  });
});
