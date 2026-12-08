import { describe, expect, test } from "vitest";
import type { FileContext } from "@procli/quality/context/file-context";
import { runRule } from "@procli/quality/rules/core/run-rules";
import { runConfigurationRules } from "@procli/quality/rules/configuration";
import { runTestingRules } from "@procli/quality/rules/testing";
import { t002PlaceholderTest } from "@procli/quality/rules/testing/t002-placeholder-test";
import { t007SnapshotOnlyTest } from "@procli/quality/rules/testing/t007-snapshot-only-test";
import { t009BrittleTimingBasedTest } from "@procli/quality/rules/testing/t009-brittle-timing-based-test";
import { t010MissingErrorPathTest } from "@procli/quality/rules/testing/t010-missing-error-path-test";
import { t011APIRouteWithoutRouteTest } from "@procli/quality/rules/testing/t011-api-route-without-route-test";
import { g007PackageValidationScriptsMissing } from "@procli/quality/rules/configuration/g007-package-validation-scripts-missing";
import { a004MissingEnvExample } from "@procli/quality/rules/structure/a004-missing-env-example";
import { a005MissingPackageScripts } from "@procli/quality/rules/structure/a005-missing-package-scripts";
import { a009NoTestFiles } from "@procli/quality/rules/structure/a009-no-test-files";
import { a014ConflictingConfigFiles } from "@procli/quality/rules/structure/a014-conflicting-config-files";

describe("Wave 5 testing and configuration quality", () => {
  test("bad testing cases are detected and gated with metadata", () => {
    const placeholder = runRule({
      rule: t002PlaceholderTest,
      context: { files: [testFile("tests/lib/add.test.ts", "test('works', () => { expect(true).toBe(true); });")] },
    }).findings;
    expect(placeholder[0]).toMatchObject({ ruleId: "T-002", visibility: "visible" });
    expect(placeholder[0]?.detectionScore).toBeGreaterThanOrEqual(40);

    const snapshot = runRule({
      rule: t007SnapshotOnlyTest,
      context: { files: [testFile("tests/components/card.test.tsx", "test('renders', () => { expect(view.container).toMatchSnapshot(); });")] },
    }).findings;
    expect(snapshot[0]).toMatchObject({ ruleId: "T-007", severity: "info" });

    const flaky = runRule({
      rule: t009BrittleTimingBasedTest,
      context: { files: [testFile("tests/lib/retry.test.ts", "test('waits', () => new Promise((resolve) => setTimeout(resolve, 100)));")] },
    }).findings;
    expect(flaky[0]).toMatchObject({ ruleId: "T-009", severity: "info" });

    const errorPath = runRule({
      rule: t010MissingErrorPathTest,
      context: { files: [file("src/lib/parser.ts", "export function parse(x: string) { if (!x) throw new Error('bad'); return x; }")] },
    }).findings;
    expect(errorPath[0]?.ruleId).toBe("T-010");

    const routeGap = runRule({
      rule: t011APIRouteWithoutRouteTest,
      context: { files: [file("src/app/api/users/route.ts", "export async function GET() { return Response.json({ ok: true }); }")] },
    }).findings;
    expect(routeGap[0]?.ruleId).toBe("T-011");
  });

  test("good testing cases are silent or downgraded by good patterns", () => {
    const findings = runTestingRules({
      files: [
        file("src/lib/add.ts", "export function add(left: number, right: number) { return left + right; }"),
        testFile("tests/lib/add.test.ts", "import { add } from '../../src/lib/add'; test('adds two numbers', () => { expect(add(1, 2)).toBe(3); });"),
      ],
    });

    expect(findings.filter((finding) => finding.ruleId === "T-001")).toHaveLength(0);
  });

  test("bad configuration cases are detected without security wording", () => {
    const envFinding = runRule({
      rule: a004MissingEnvExample,
      context: { parsedFiles: [parsedFile("src/config/env.ts", "export const url = process.env.API_URL;")] },
    }).findings[0];
    expect(envFinding?.ruleId).toBe("A-004");
    expect(JSON.stringify(envFinding).toLowerCase()).not.toMatch(/vulnerability|exploit|secret leak|security scanner/);

    const missingScripts = runRule({
      rule: a005MissingPackageScripts,
      context: { parsedFiles: [parsedFile("package.json", JSON.stringify({ dependencies: { next: "15.0.0" }, devDependencies: { typescript: "^5.0.0", eslint: "^9.0.0" }, scripts: { test: "vitest" } }))] },
    }).findings;
    expect(missingScripts.length).toBeGreaterThan(0);

    const validationScripts = runConfigurationRules({
      files: [file("package.json", JSON.stringify({ scripts: { dev: "vite" }, dependencies: { vite: "^5.0.0" } }))],
      enabledRuleIds: ["G-007"],
    });
    expect(validationScripts[0]?.ruleId).toBe("G-007");

    const conflictingConfig = runRule({
      rule: a014ConflictingConfigFiles,
      context: {
        files: [
          file("eslint.config.js", "export default []"),
          file("biome.json", "{}"),
          file("package-lock.json", "{}"),
          file("pnpm-lock.yaml", "lockfileVersion: 9"),
        ],
      },
    }).findings;
    expect(conflictingConfig[0]?.ruleId).toBe("A-014");
  });

  test("library/docs-only config cases are not over-reported", () => {
    // A published library legitimately has no dev or start script.
    const libraryScripts = runRule({
      rule: a005MissingPackageScripts,
      context: {
        files: [
          file(
            "package.json",
            JSON.stringify({
              main: "dist/index.js",
              exports: "./dist/index.js",
              devDependencies: { typescript: "^5.0.0" },
              scripts: { build: "tsc", test: "vitest" },
            }),
          ),
        ],
      },
    }).findings;

    expect(
      libraryScripts.some((finding) => /start script|dev script/i.test(finding.message ?? "")),
    ).toBe(false);

    // A docs-only repository has nothing to test, so "no test files" is noise.
    const docsOnly = runRule({
      rule: a009NoTestFiles,
      context: {
        files: [file("docs/guide.md", "# Guide"), file("README.md", "# Readme")],
      },
    }).findings;

    expect(docsOnly).toEqual([]);
  });

  test("shadow and score isolation metadata exists for conservative Wave 5 rules", () => {
    const findings = [
      ...runRule({ rule: t007SnapshotOnlyTest, context: { files: [testFile("tests/card.test.tsx", "test('renders', () => { expect(view.container).toMatchSnapshot(); });")] } }).findings,
      ...runRule({ rule: t009BrittleTimingBasedTest, context: { files: [testFile("tests/async.test.ts", "test('waits', () => { setTimeout(() => {}, 100); expect(true).toBe(true); });")] } }).findings,
      ...runRule({ rule: a014ConflictingConfigFiles, context: { files: [file("eslint.config.js", "export default []"), file("biome.json", "{}")] } }).findings,
    ];

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.severity === "info" || finding.visibility === "shadow")).toBe(true);
    expect(findings.every((finding) => finding.detectionScore === undefined || finding.detectionScore <= 50)).toBe(true);
  });

  test("implemented Wave 5 rules expose quality-gated findings through entrypoints", () => {
    const testingFindings = runTestingRules({
      files: [testFile("tests/placeholder.test.ts", "test('works', () => { expect(true).toBe(true); });")],
      enabledRuleIds: ["T-002"],
    });
    expect(testingFindings[0]?.visibility).toBeDefined();
    expect(testingFindings[0]?.evidenceStrength).toBeDefined();

    const configFindings = runConfigurationRules({
      files: [file("package.json", JSON.stringify({ scripts: { dev: "vite" } }))],
      enabledRuleIds: ["G-007"],
    });
    expect(configFindings[0]?.visibility).toBeDefined();
    expect(configFindings[0]?.evidenceStrength).toBeDefined();
  });

});

function file(filePath: string, source: string): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: filePath.match(/\.[^.]+$/)?.[0] ?? "",
    status: "ready",
    source,
    content: source,
    classification: {
      role: filePath.includes("test") ? "test" : filePath === "package.json" ? "config" : "source",
      roles: filePath.includes("test") ? ["test"] : ["source"],
      layer: filePath.split("/")[0] ?? "src",
      runtime: "shared",
      language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: [],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 0,
      exportCount: 0,
      functionCount: 1,
      componentCount: 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isIgnored: false,
    isGenerated: false,
    isTestFile: /\.(test|spec)\.(ts|tsx|js|jsx)$/i.test(filePath) || /(^|\/)tests?\//i.test(filePath),
    isClientFile: false,
    isServerFile: false,
    isRouteFile: /\/route\.(ts|tsx|js|jsx)$/i.test(filePath),
    isApiFile: /\/api\//i.test(filePath),
    isConfigFile: /(^|\/)(package\.json|tsconfig\.json|eslint|biome|\.env)/i.test(filePath),
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  } as FileContext;
}

function testFile(filePath: string, source: string): FileContext {
  return file(filePath, source);
}

function parsedFile(filePath: string, source: string): any {
  return {
    ok: true,
    filePath,
    path: filePath,
    source,
    content: source,
    language: filePath.endsWith(".tsx") ? "tsx" : "typescript",
    roles: ["source"],
    lineCount: source.split(/\r?\n/).length,
  };
}
