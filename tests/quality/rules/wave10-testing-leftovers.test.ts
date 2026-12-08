import { describe, expect, test } from "vitest";
import type { FileContext } from "@procli/quality/context/file-context";
import type { Finding } from "@procli/quality/findings/finding.types";
import { runRule } from "@procli/quality/rules/core/run-rules";
import { a009NoTestFiles } from "@procli/quality/rules/structure/a009-no-test-files";
import { runTestingRules } from "@procli/quality/rules/testing";

describe("Wave 10 testing leftovers deep migration", () => {
  test("A-009 detects app source with no tests and downgrades non-product contexts", () => {
    const bad = runRule({
      rule: a009NoTestFiles,
      context: {
        parsedFiles: [
          parsedFile("package.json", JSON.stringify({ scripts: { test: "vitest" }, devDependencies: { vitest: "^4.0.0" } })),
          parsedFile("src/app/page.tsx", "export default function Page() { return <main />; }"),
          parsedFile("src/lib/pricing.ts", "export function price(value: number) { return value * 1.2; }"),
          parsedFile("src/server/users.ts", "export async function listUsers() { return []; }"),
          parsedFile("src/services/api.ts", "export async function request() { return fetch('/api'); }"),
        ],
      },
    }).findings;
    const finding = first(bad, "A-009");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(80);
    expect(finding?.evidenceStrength).toBe("strong");

    const docsOnly = runRule({
      rule: a009NoTestFiles,
      context: {
        parsedFiles: [
          parsedFile("README.md", "# Docs"),
          parsedFile("docs/guide.md", "# Guide"),
          parsedFile("package.json", JSON.stringify({ private: true })),
        ],
      },
    }).findings;
    expect(docsOnly.filter((item) => item.visibility === "visible")).toHaveLength(0);

    const scriptsOnly = runRule({
      rule: a009NoTestFiles,
      context: {
        parsedFiles: [
          parsedFile("scripts/one.ts", "export function one() {}"),
          parsedFile("scripts/two.ts", "export function two() {}"),
          parsedFile("package.json", JSON.stringify({ private: true })),
        ],
      },
    }).findings;
    expect(scriptsOnly.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("T-004 detects assertion-free tests and suppresses meaningful assertions", () => {
    const bad = runTestingRules({
      files: [testFile("tests/lib/parser.test.ts", "test('parses input', () => { parse('value'); });")],
      enabledRuleIds: ["T-004"],
    });
    const finding = first(bad, "T-004");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.severity).toBe("info");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(40);

    const good = runTestingRules({
      files: [testFile("tests/lib/parser.test.ts", "test('parses input', () => { expect(parse('value')).toEqual({ value: 'value' }); });")],
      enabledRuleIds: ["T-004"],
    });
    expect(good.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("T-007 keeps snapshot-only conservative and suppresses snapshot plus behavior checks", () => {
    const weakSnapshot = runTestingRules({
      files: [testFile("tests/components/Card.test.tsx", "test('renders card', () => { expect(view.container).toMatchSnapshot(); });")],
      enabledRuleIds: ["T-007"],
    });
    const weakFinding = first(weakSnapshot, "T-007");
    expect(weakFinding).toBeDefined();
    expect(weakFinding?.severity).toBe("info");
    expect(["visible", "shadow"]).toContain(weakFinding?.visibility);
    expect(weakFinding?.detectionScore).toBeLessThan(80);

    const repeatedSnapshot = runTestingRules({
      files: [testFile("tests/components/Dashboard.test.tsx", `
        test('one', () => { expect(view.container).toMatchSnapshot(); });
        test('two', () => { expect(view.container).toMatchSnapshot(); });
        test('three', () => { expect(view.container).toMatchSnapshot(); });
      `)],
      enabledRuleIds: ["T-007"],
    });
    expect(first(repeatedSnapshot, "T-007")).toBeDefined();

    const good = runTestingRules({
      files: [testFile("tests/components/Card.test.tsx", "test('renders card', () => { expect(view.container).toMatchSnapshot(); expect(screen.getByText('Save')).toBeInTheDocument(); });")],
      enabledRuleIds: ["T-007"],
    });
    expect(good.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("T-008 detects behavior-hiding mocks and suppresses normal boundary mocks", () => {
    const bad = runTestingRules({
      files: [testFile("tests/services/user-service.test.ts", `
        vi.mock('../../src/services/user-service');
        vi.mock('../../src/auth');
        vi.mock('../../src/logger');
        vi.mock('../../src/analytics');
        vi.fn().mockResolvedValue({ ok: true });
        test('creates user', async () => { expect(true).toBe(true); });
      `)],
      enabledRuleIds: ["T-008"],
    });
    const finding = first(bad, "T-008");
    expect(finding).toBeDefined();
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(40);
    expect(finding?.severity === "info" || finding?.visibility === "shadow").toBe(true);

    const boundary = runTestingRules({
      files: [testFile("tests/services/payment.test.ts", `
        vi.mock('../../src/db');
        vi.mock('../../src/email');
        test('charges through public contract', async () => {
          expect(await charge()).toMatchObject({ ok: true });
        });
      `)],
      enabledRuleIds: ["T-008"],
    });
    expect(boundary.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("T-009 detects brittle timing and suppresses proper async waiting", () => {
    const bad = runTestingRules({
      files: [testFile("tests/lib/retry.test.ts", "test('waits', async () => { await new Promise((resolve) => setTimeout(resolve, 100)); expect(done()).toBe(true); });")],
      enabledRuleIds: ["T-009"],
    });
    const finding = first(bad, "T-009");
    expect(finding).toBeDefined();
    expect(finding?.severity).toBe("info");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(40);

    const good = runTestingRules({
      files: [testFile("tests/ui/save.test.tsx", "test('saves', async () => { await userEvent.click(screen.getByRole('button')); await waitFor(() => expect(screen.getByText('Saved')).toBeInTheDocument()); });")],
      enabledRuleIds: ["T-009"],
    });
    expect(good.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("Wave 10 findings include pipeline metadata and shadow-capable conservative behavior", () => {
    const findings = runTestingRules({
      files: [
        testFile("tests/components/Card.test.tsx", "test('renders', () => { expect(view.container).toMatchSnapshot(); });"),
        testFile("tests/lib/retry.test.ts", "test('waits', async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });"),
      ],
      enabledRuleIds: ["T-007", "T-009"],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.detectionScore !== undefined)).toBe(true);
    expect(findings.every((finding) => finding.evidenceStrength !== undefined)).toBe(true);
    expect(findings.every((finding) => finding.severity === "info" || finding.visibility === "shadow")).toBe(true);
  });
});

function parsedFile(filePath: string, source: string): any {
  return {
    ok: true,
    filePath,
    path: filePath,
    source,
    content: source,
    language: filePath.endsWith(".tsx") ? "tsx" : filePath.endsWith(".json") ? "json" : "typescript",
    roles: filePath === "package.json" ? ["configuration"] : ["source"],
    lineCount: source.split(/\r?\n/).length,
  };
}

function testFile(filePath: string, source: string): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: filePath.match(/\.[^.]+$/)?.[0] ?? "",
    status: "ready",
    source,
    content: source,
    classification: {
      role: "test",
      roles: ["test"],
      layer: "tests",
      runtime: "shared",
      language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: ["test file"],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 0,
      exportCount: 0,
      functionCount: 1,
      componentCount: filePath.endsWith(".tsx") ? 1 : 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isIgnored: false,
    isGenerated: false,
    isTestFile: true,
    isClientFile: false,
    isServerFile: false,
    isRouteFile: false,
    isApiFile: false,
    isConfigFile: false,
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  } as FileContext;
}

function first(findings: Finding[], ruleId: string): Finding | undefined {
  return findings.find((finding) => finding.ruleId === ruleId);
}
