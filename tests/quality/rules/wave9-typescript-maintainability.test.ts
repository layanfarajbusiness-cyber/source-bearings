import { describe, expect, test } from "vitest";
import type { ClassifiedFile } from "@procli/quality/classifier/file-classification.types";
import type { Finding } from "@procli/quality/findings/finding.types";
import type { RuleContextLike } from "@procli/quality/rules/core/rule.types";
import { c010InlineAnyUsage } from "@procli/quality/rules/code-quality/c010-inline-any-usage";
import { e005DuplicateInlineTypeShapes } from "@procli/quality/rules/typescript/e005-duplicate-inline-type-shapes";
import { e009ExcessiveOptionalChaining } from "@procli/quality/rules/typescript/e009-excessive-optional-chaining";
import { e012UnsafeGenericFallback } from "@procli/quality/rules/typescript/e012-unsafe-generic-fallback";
import { e016TypesMixedIntoImplementations } from "@procli/quality/rules/typescript/e016-types-mixed-into-implementation";
import { m002TooManyExportsInOneModule } from "@procli/quality/rules/maintainability/m002-too-many-exports-in-one-module";
import { m003TooManyImportsInOneFile } from "@procli/quality/rules/maintainability/m003-too-many-imports-in-one-file";
import { m005HighBranchingComplexity } from "@procli/quality/rules/maintainability/m005-high-branching-complexity";

describe("Wave 9 TypeScript and maintainability deep migration", () => {
  test("C-010 detects public/API any and downgrades local or test any", () => {
    const risky = c010InlineAnyUsage.detect(codeContext(file(
      "src/api/users.ts",
      "export function createUser(input: any): any { return apiClient.post('/users', input as any); }",
    )));
    const finding = first(risky, "C-010");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(80);

    const local = c010InlineAnyUsage.detect(codeContext(file(
      "src/components/LocalInterop.test.ts",
      "const value: any = fixture(); expect(value).toBeTruthy();",
    )));
    expect((local as unknown as Finding[]).filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("E-005 groups duplicate meaningful type shapes and ignores small local shapes", () => {
    const duplicates = e005DuplicateInlineTypeShapes.detect(parsedContext(
      parsedFile("src/api/users.ts", "export function create(input: { id: string; email: string; role: string; status?: string }) { return input; }"),
      parsedFile("src/services/users.ts", "export function save(input: { id: string; email: string; role: string; status?: string }) { return input; }"),
    ));
    const finding = first(duplicates, "E-005");
    expect(finding).toBeDefined();
    expect(finding?.relatedFiles.length).toBeGreaterThanOrEqual(2);

    const small = e005DuplicateInlineTypeShapes.detect(parsedContext(
      parsedFile("src/ui/a.ts", "const a: { id: string; name: string } = value;"),
      parsedFile("src/ui/b.ts", "const b: { id: string; name: string } = value;"),
    ));
    expect(small.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("E-009 requires contract evidence for optional chaining and downgrades safe UI rendering", () => {
    const risky = e009ExcessiveOptionalChaining.detect(parsedContext(parsedFile(
      "src/services/users.ts",
      `
        export function mapApiResponse(response) {
          const name = response?.data?.user?.profile?.account?.plan?.name ?? "";
          const tier = response?.data?.user?.profile?.account?.plan?.tier ?? "free";
          const id = response?.data?.user?.profile?.id ?? "missing";
          return { id, name, tier };
        }
      `,
    )));
    expect(first(risky, "E-009")).toBeDefined();

    const ui = e009ExcessiveOptionalChaining.detect(parsedContext(parsedFile(
      "src/components/UserName.tsx",
      "export function UserName({ user }) { return <span>{user?.profile?.name}</span>; }",
      "tsx",
    )));
    expect(ui.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("E-012 detects unsafe generic fallbacks and suppresses constrained generics", () => {
    const risky = e012UnsafeGenericFallback.detect(parsedContext(parsedFile(
      "src/api/result.ts",
      "export type ApiResponse<T = any> = { ok: true; data: T } | { ok: false; error: string };",
    )));
    expect(first(risky, "E-012")?.visibility).toBe("visible");

    const safe = e012UnsafeGenericFallback.detect(parsedContext(parsedFile(
      "src/lib/keys.ts",
      "export function pick<T extends Record<string, unknown> = Record<string, never>>(value: T): T { return value; }",
    )));
    expect(safe.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("E-016 detects substantial exported types mixed with behavior and ignores small colocated types", () => {
    const mixed = e016TypesMixedIntoImplementations.detect(parsedContext(parsedFile(
      "src/components/UserPanel.tsx",
      `
        export type UserDto = { id: string; email: string; role: string };
        export type UserRequest = { email: string; role: string; status: string };
        export type UserResponse = { data: UserDto; ok: boolean };
        export interface UserPolicy { role: string; permission: string; }
        export function UserPanel() {
          const [users, setUsers] = useState([]);
          useEffect(() => { fetch("/api/users").then((r) => r.json()).then(setUsers); }, []);
          if (users.length === 0) return <EmptyState />;
          return <section>{users.map((user) => <p>{user.email}</p>)}</section>;
        }
      `,
      "tsx",
    )));
    expect(first(mixed, "E-016")).toBeDefined();

    const local = e016TypesMixedIntoImplementations.detect(parsedContext(parsedFile(
      "src/components/Button.tsx",
      "type ButtonProps = { label: string }; export function Button(props: ButtonProps) { return <button>{props.label}</button>; }",
      "tsx",
    )));
    expect(local.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("M-005 detects harmful branching and downgrades parser/state-machine branching", () => {
    const branches = Array.from({ length: 16 }, (_, index) => `if (status === "s${index}") { result.push(${index}); }`).join("\n");
    const risky = m005HighBranchingComplexity.detect(maintainabilityContext(file(
      "src/services/workflow.ts",
      `export function decide(status: string, role: string) { const result = []; ${branches} if (role === "admin") result.push(99); return result; }`,
    )));
    expect(first(risky, "M-005")).toBeDefined();

    const parserBranches = Array.from({ length: 14 }, (_, index) => `case "TOKEN_${index}": return visitToken(node);`).join("\n");
    const parser = m005HighBranchingComplexity.detect(maintainabilityContext(file(
      "src/parser/token-visitor.ts",
      `export function visitToken(node) { switch (node.type) { ${parserBranches} default: return null; } }`,
    )));
    expect(parser.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("M-002 requires mixed export responsibility and ignores clean public barrels", () => {
    const mixedExports = Array.from({ length: 36 }, (_, index) =>
      `export function ${index % 3 === 0 ? "createUser" : index % 3 === 1 ? "buildApiResponse" : "formatConfig"}${index}() { return ${index}; }`,
    ).join("\n");
    const risky = m002TooManyExportsInOneModule.detect(maintainabilityContext(file("src/lib/everything.ts", mixedExports, { exportCount: 36 })));
    expect(first(risky, "M-002")).toBeDefined();

    const barrel = Array.from({ length: 35 }, (_, index) => `export { Section${index} } from "./section-${index}";`).join("\n");
    const clean = m002TooManyExportsInOneModule.detect(maintainabilityContext(file("src/features/public-api.ts", barrel, { exportCount: 35 })));
    expect(clean.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("M-003 requires mixed import fan-out and ignores composed page shells", () => {
    const imports = [
      ...Array.from({ length: 8 }, (_, index) => `import { C${index} } from "@/components/c${index}";`),
      ...Array.from({ length: 6 }, (_, index) => `import { api${index} } from "@/api/a${index}";`),
      ...Array.from({ length: 6 }, (_, index) => `import { domain${index} } from "@/domain/d${index}";`),
      ...Array.from({ length: 5 }, (_, index) => `import { config${index} } from "@/config/c${index}";`),
      ...Array.from({ length: 5 }, (_, index) => `import { db${index} } from "@/infra/db${index}";`),
    ].join("\n");
    const risky = m003TooManyImportsInOneFile.detect(maintainabilityContext(file(
      "src/features/users/manager.ts",
      `${imports}\nexport function manager() { if (true) { return C1; } }`,
      { importCount: 30, lineCount: 160 },
    )));
    expect(first(risky, "M-003")).toBeDefined();

    const shellImports = Array.from({ length: 28 }, (_, index) => `import { Section${index} } from "@/components/sections/s${index}";`).join("\n");
    const shell = m003TooManyImportsInOneFile.detect(maintainabilityContext(file(
      "src/app/page.tsx",
      `${shellImports}\nexport default function Page() { return <main><Section1 /><Section2 /></main>; }`,
      { importCount: 28, lineCount: 80 },
    )));
    expect(shell.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });
});

type TestParsedFile = {
  ok: true;
  filePath: string;
  path: string;
  source: string;
  content: string;
  language: string;
  roles: string[];
  lineCount: number;
};

type TestQualityFile = ClassifiedFile & {
  extension: string;
  content: string;
  isIgnored: boolean;
  isGenerated: boolean;
  metrics: {
    sizeBytes: number;
    lineCount: number;
    nonEmptyLineCount: number;
    importCount: number;
    exportCount: number;
    functionCount: number;
    componentCount: number;
    hookCount: number;
    typeShapeCount: number;
  };
};

function parsedFile(
  filePath: string,
  source: string,
  language = "typescript",
): TestParsedFile {
  return {
    ok: true,
    filePath,
    path: filePath,
    source,
    content: source,
    language,
    roles: language === "tsx" ? ["ui_component"] : ["service"],
    lineCount: source.split(/\r?\n/).length,
  };
}

function parsedContext(...parsedFiles: TestParsedFile[]): RuleContextLike {
  return { parsedFiles, options: {}, rootPath: "." };
}

function file(
  filePath: string,
  source: string,
  metrics: Record<string, number> = {},
): TestQualityFile {
  const isComponent = filePath.endsWith(".tsx");

  return {
    filePath,
    relativePath: filePath,
    absolutePath: `/repo/${filePath}`,
    extension: filePath.slice(filePath.lastIndexOf(".")),
    source,
    content: source,
    roles: [isComponent ? "component" : "service"],
    primaryRole: isComponent ? "component" : "service",
    layer: isComponent ? "components" : "services",
    runtime: "shared",
    language: isComponent ? "typescript-react" : "typescript",
    confidence: "confirmed",
    signals: [],
    reasons: [],
    isIgnored: false,
    isGenerated: false,
    metrics: {
      sizeBytes: source.length,
      lineCount: metrics.lineCount ?? source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: metrics.importCount ?? 0,
      exportCount: metrics.exportCount ?? 0,
      functionCount: 1,
      componentCount: isComponent ? 1 : 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
  };
}

function codeContext(...files: TestQualityFile[]): RuleContextLike {
  return { rootPath: ".", files, enabledRuleIds: [], disabledRuleIds: [], includeGenerated: false };
}

function maintainabilityContext(...files: TestQualityFile[]): RuleContextLike {
  return { rootPath: ".", files, enabledRuleIds: [], disabledRuleIds: [], includeGenerated: false };
}

function first(findings: Finding[], ruleId: string): Finding | undefined {
  return findings.find((finding) => finding.ruleId === ruleId);
}
