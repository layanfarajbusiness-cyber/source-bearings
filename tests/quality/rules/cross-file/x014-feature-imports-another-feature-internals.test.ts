import { describe, expect, test } from "vitest";

import { x014FeatureImportsAnotherFeatureInternals } from "@procli/quality/rules/cross-file/x014-feature-imports-another-feature-internals";
import type { FileContext } from "@procli/quality/context/file-context";

function file(filePath: string, source: string): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: filePath.endsWith(".tsx") ? ".tsx" : ".ts",
    status: "ready",
    source,
    content: source,
    classification: {
      role: "service",
      roles: ["service"],
      layer: "features",
      runtime: "shared",
      language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: ["test fixture"],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 1,
      exportCount: 1,
      functionCount: 0,
      componentCount: filePath.endsWith(".tsx") ? 1 : 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    imports: [],
    exports: [],
    dependencies: [],
    dependents: [],
    roles: [],
    language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
    isGenerated: false,
    isIgnored: false,
    isTestFile: false,
    isConfigFile: false,
    isRouteFile: false,
    isApiFile: false,
    isClientFile: false,
    isServerFile: false,
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  };
}

describe("x014FeatureImportsAnotherFeatureInternals", () => {
  test("positive: flags a feature reaching into a sibling's private service", () => {
    const findings = x014FeatureImportsAnotherFeatureInternals.detect({
      rootPath: "repo",
      files: [
        file(
          "src/features/reporting/build-report.ts",
          'import { fetchInvoice } from "../billing/services/invoice-client";\nexport const report = fetchInvoice;',
        ),
        file(
          "src/features/billing/services/invoice-client.ts",
          "export function fetchInvoice() { return null; }",
        ),
      ],
    });

    expect(findings.map((finding) => finding.ruleId)).toContain("X-014");
    expect(findings[0]?.filePath).toBe("src/features/reporting/build-report.ts");
    expect(findings[0]?.relatedFiles).toContain(
      "src/features/billing/services/invoice-client.ts",
    );
  });

  test("negative: allows importing a sibling feature through its public entry point", () => {
    const findings = x014FeatureImportsAnotherFeatureInternals.detect({
      rootPath: "repo",
      files: [
        file(
          "src/features/reporting/build-report.ts",
          'import { fetchInvoice } from "../billing";\nexport const report = fetchInvoice;',
        ),
        file(
          "src/features/billing/index.ts",
          'export { fetchInvoice } from "./services/invoice-client";',
        ),
        file(
          "src/features/billing/services/invoice-client.ts",
          "export function fetchInvoice() { return null; }",
        ),
      ],
    });

    expect(findings).toEqual([]);
  });

  test("negative: allows a feature importing its own internals", () => {
    const findings = x014FeatureImportsAnotherFeatureInternals.detect({
      rootPath: "repo",
      files: [
        file(
          "src/features/billing/build-invoice.ts",
          'import { fetchInvoice } from "./services/invoice-client";\nexport const invoice = fetchInvoice;',
        ),
        file(
          "src/features/billing/services/invoice-client.ts",
          "export function fetchInvoice() { return null; }",
        ),
      ],
    });

    expect(findings).toEqual([]);
  });

  test("edge: does not flag a file sitting directly in a sibling feature root", () => {
    // Only the conventional private subfolders are treated as internal. A file
    // at the feature root is too ambiguous to flag without false positives.
    const findings = x014FeatureImportsAnotherFeatureInternals.detect({
      rootPath: "repo",
      files: [
        file(
          "src/features/reporting/build-report.ts",
          'import { rate } from "../billing/tax-rate";\nexport const report = rate;',
        ),
        file("src/features/billing/tax-rate.ts", "export const rate = 0.2;"),
      ],
    });

    expect(findings).toEqual([]);
  });

  test("edge: ignores imports that leave the feature tree entirely", () => {
    const findings = x014FeatureImportsAnotherFeatureInternals.detect({
      rootPath: "repo",
      files: [
        file(
          "src/features/reporting/build-report.ts",
          'import { formatMoney } from "../../lib/utils/money";\nexport const report = formatMoney;',
        ),
        file(
          "src/lib/utils/money.ts",
          "export function formatMoney() { return \"\"; }",
        ),
      ],
    });

    expect(findings).toEqual([]);
  });
});
