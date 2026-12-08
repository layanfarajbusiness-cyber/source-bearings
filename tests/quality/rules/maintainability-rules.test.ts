import { describe, expect, test } from "vitest";
import {
  MAINTAINABILITY_QUALITY_RULES,
  createMaintainabilityRuleContext,
  detectMaintainabilityFindings,
  getMaintainabilityRuleById,
  getMaintainabilityRuleSummary,
  hasMaintainabilityRule,
  isMaintainabilitySourcePath,
  normalizeMaintainabilityRuleContext,
  runMaintainabilityRules,
} from "@procli/quality/rules/maintainability";
import type { FileContext } from "@procli/quality/context/file-context";

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    absolutePath:
      overrides.absolutePath ?? "/repo/procli/src/components/Hero.tsx",
    relativePath: overrides.relativePath ?? "src/components/Hero.tsx",
    extension: overrides.extension ?? ".tsx",
    status: overrides.status ?? "ready",
    source:
      overrides.source ??
      `
        type HeroProps = {
          title: string;
        };

        export function Hero({ title }: HeroProps) {
          return <section>{title}</section>;
        }
      `,
    content:
      overrides.content ??
      `
        type HeroProps = {
          title: string;
        };

        export function Hero({ title }: HeroProps) {
          return <section>{title}</section>;
        }
      `,
    classification: overrides.classification ?? {
      role: "component",
      roles: ["component"],
      layer: "components",
      runtime: "client",
      language: "typescript-react",
      reasons: ["React component"],
    },
    metrics: overrides.metrics ?? {
      sizeBytes: 180,
      lineCount: 9,
      nonEmptyLineCount: 7,
      importCount: 0,
      exportCount: 1,
      functionCount: 1,
      componentCount: 1,
      hookCount: 0,
      typeShapeCount: 1,
    },
    isIgnored: overrides.isIgnored ?? false,
    isGenerated: overrides.isGenerated ?? false,
    isTestFile: overrides.isTestFile ?? false,
    isClientFile: overrides.isClientFile ?? true,
    isServerFile: overrides.isServerFile ?? false,
    isRouteFile: overrides.isRouteFile ?? false,
    isApiFile: overrides.isApiFile ?? false,
    isConfigFile: overrides.isConfigFile ?? false,
    isEmpty: overrides.isEmpty ?? false,
    errors: overrides.errors ?? [],
    warnings: overrides.warnings ?? [],
    metadata: overrides.metadata ?? {},
    ...overrides,
  } as FileContext;
}

describe("maintainability-rules", () => {
  test("detects overly large source file", () => {
    const source = Array.from(
      {
        length: 950,
      },
      (_, index) => `
        export async function hugeWorkflow${index}(value: number): Promise<number> {
          const raw = JSON.stringify({ enabled: value > ${index}, score: value });
          const parsed = JSON.parse(raw);

          if (parsed.enabled) {
            const response = await fetch("https://example.com/api/" + value);

            if (!response.ok) {
              throw new Error("Bad response");
            }

            return parsed.score + ${index};
          }

          return value - ${index};
        }
      `,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src/lib/huge-file.ts",
      relativePath: "src/lib/huge-file.ts",
      extension: ".ts",
      source,
      content: source,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["large service file"],
      },
      metrics: {
        sizeBytes: source.length,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) =>
        /large|file|split|maintainability|too many lines/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });


  test("does not flag large focused helper catalog as M-001 noise", () => {
    const source = Array.from(
      { length: 950 },
      (_, index) => `export const TOKEN_${index} = "token-${index}";`,
    ).join("\n");

    const file = createFileContext({
      filePath: "src/lib/constants/tokens.ts",
      relativePath: "src/lib/constants/tokens.ts",
      extension: ".ts",
      source,
      content: source,
      classification: {
        role: "utility",
        roles: ["utility"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["large constant catalog"],
      },
      metrics: {
        sizeBytes: source.length,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 0,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
      enabledRuleIds: ["M-001"],
    });

    expect(findings.some((finding) => finding.ruleId === "M-001")).toBe(false);
  });

  test("flags very large mixed-responsibility implementation as M-001", () => {
    const source = Array.from(
      { length: 950 },
      (_, index) => `
        export async function processWorkflow${index}(input: string): Promise<Response> {
          const file = await fs.promises.readFile(input, "utf8");
          const parsed = JSON.parse(file);
          const score = parsed.enabled ? ${index} : 0;
          const response = await fetch("https://example.com/api/" + score);

          if (!response.ok) {
            throw new Error("Bad upstream response");
          }

          return Response.json({
            id: path.basename(input),
            score,
            result: await response.json(),
          });
        }
      `,
    ).join("\n");

    const file = createFileContext({
      filePath: "src/lib/process-workflow.ts",
      relativePath: "src/lib/process-workflow.ts",
      extension: ".ts",
      source,
      content: source,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "server",
        language: "typescript",
        reasons: ["large mixed implementation"],
      },
      metrics: {
        sizeBytes: source.length,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
      enabledRuleIds: ["M-001"],
    });

    expect(findings.some((finding) => finding.ruleId === "M-001")).toBe(true);
  });


  test("detects too many exports in one module", () => {
    const source = Array.from(
      {
        length: 45,
      },
      (_, index) => `export function helper${index}() { return ${index}; }`,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src/lib/helpers.ts",
      relativePath: "src/lib/helpers.ts",
      extension: ".ts",
      source,
      content: source,
      classification: {
        role: "utility",
        roles: ["utility", "service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["utility module"],
      },
      metrics: {
        sizeBytes: source.length,
        lineCount: 45,
        nonEmptyLineCount: 45,
        importCount: 0,
        exportCount: 45,
        functionCount: 45,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = detectMaintainabilityFindings({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /export|module|too many|surface|split/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects too many imports in one file", () => {
    const imports = Array.from(
      {
        length: 35,
      },
      (_, index) => `import { value${index} } from "./module-${index}";`,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src/features/dashboard/Dashboard.tsx",
      relativePath: "src/features/dashboard/Dashboard.tsx",
      source: `
        ${imports}

        export function Dashboard() {
          return <section>Dashboard</section>;
        }
      `,
      content: `
        ${imports}

        export function Dashboard() {
          return <section>Dashboard</section>;
        }
      `,
      metrics: {
        sizeBytes: imports.length + 120,
        lineCount: 42,
        nonEmptyLineCount: 38,
        importCount: 35,
        exportCount: 1,
        functionCount: 1,
        componentCount: 1,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /import|dependency|too many|coupling|module/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects mixed responsibilities in one component", () => {
    const file = createFileContext({
      filePath: "src/components/UserDashboard.tsx",
      relativePath: "src/components/UserDashboard.tsx",
      source: `
        "use client";

        import { useEffect, useMemo, useState } from "react";

        type User = {
          id: string;
          name: string;
          email: string;
        };

        export function UserDashboard() {
          const [users, setUsers] = useState<User[]>([]);
          const [loading, setLoading] = useState(false);
          const [error, setError] = useState<string | null>(null);
          const [query, setQuery] = useState("");
          const [selectedUserId, setSelectedUserId] = useState<string | null>(null);

          useEffect(() => {
            setLoading(true);

            fetch("/api/users")
              .then((response) => response.json())
              .then((data) => {
                setUsers(data);
                setLoading(false);
              })
              .catch((caughtError) => {
                setError(String(caughtError));
                setLoading(false);
              });
          }, []);

          const filteredUsers = useMemo(() => {
            return users.filter((user) => user.name.includes(query));
          }, [users, query]);

          async function deleteUser(id: string) {
            await fetch("/api/users/" + id, {
              method: "DELETE",
            });

            setUsers(users.filter((user) => user.id !== id));
          }

          function renderUser(user: User) {
            return (
              <li key={user.id}>
                <button onClick={() => setSelectedUserId(user.id)}>
                  {user.name}
                </button>
                <button onClick={() => deleteUser(user.id)}>Delete</button>
              </li>
            );
          }

          return (
            <section>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              {loading ? <p>Loading</p> : null}
              {error ? <p>{error}</p> : null}
              {selectedUserId ? <p>{selectedUserId}</p> : null}
              <ul>{filteredUsers.map(renderUser)}</ul>
            </section>
          );
        }
      `,
      metrics: {
        sizeBytes: 2600,
        lineCount: 70,
        nonEmptyLineCount: 58,
        importCount: 1,
        exportCount: 1,
        functionCount: 3,
        componentCount: 1,
        hookCount: 7,
        typeShapeCount: 1,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /responsibil|component|state|fetch|split|maintain/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects high branching complexity", () => {
    const file = createFileContext({
      filePath: "src/lib/status.ts",
      relativePath: "src/lib/status.ts",
      extension: ".ts",
      source: `
        export function getStatus(input: {
          role: string;
          active: boolean;
          paid: boolean;
          verified: boolean;
          risk: number;
        }) {
          if (input.role === "admin") {
            if (input.active) {
              return "admin-active";
            }

            return "admin-inactive";
          }

          if (input.role === "manager") {
            if (input.verified && input.paid) {
              return "manager-ready";
            }

            if (input.risk > 80) {
              return "manager-risk";
            }

            return "manager-pending";
          }

          if (input.role === "user") {
            if (input.active && input.verified && input.paid) {
              return "user-ready";
            }

            if (!input.active) {
              return "user-inactive";
            }

            if (!input.verified) {
              return "user-unverified";
            }

            if (!input.paid) {
              return "user-unpaid";
            }
          }

          switch (input.role) {
            case "guest":
              return "guest";
            case "blocked":
              return "blocked";
            default:
              return "unknown";
          }
        }
      `,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["status logic"],
      },
      metrics: {
        sizeBytes: 1700,
        lineCount: 55,
        nonEmptyLineCount: 46,
        importCount: 0,
        exportCount: 1,
        functionCount: 1,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 1,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /complex|branch|condition|decision|simplify/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects deeply nested logic", () => {
    const file = createFileContext({
      filePath: "src/lib/nested.ts",
      relativePath: "src/lib/nested.ts",
      extension: ".ts",
      source: `
        export function readDeep(input: { a?: { b?: { c?: { d?: string } } } }) {
          if (input.a) {
            if (input.a.b) {
              if (input.a.b.c) {
                if (input.a.b.c.d) {
                  return input.a.b.c.d;
                }
              }
            }
          }

          return "fallback";
        }
      `,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["nested logic"],
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /nested|nesting|complexity|flatten|guard clause/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects long parameter list", () => {
    const file = createFileContext({
      filePath: "src/lib/create-user.ts",
      relativePath: "src/lib/create-user.ts",
      extension: ".ts",
      source: `
        export function createUser(
          id: string,
          name: string,
          email: string,
          role: string,
          status: string,
          createdAt: string,
          updatedAt: string,
          organizationId: string,
        ) {
          return {
            id,
            name,
            email,
            role,
            status,
            createdAt,
            updatedAt,
            organizationId,
          };
        }
      `,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["factory function"],
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /parameter|argument|too many|object|options/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects repeated literal blocks that should become constants", () => {
    const file = createFileContext({
      filePath: "src/lib/messages.ts",
      relativePath: "src/lib/messages.ts",
      extension: ".ts",
      source: `
        export function getErrorMessage(type: string) {
          if (type === "create") {
            return "User could not be processed because the request is invalid.";
          }

          if (type === "update") {
            return "User could not be processed because the request is invalid.";
          }

          if (type === "delete") {
            return "User could not be processed because the request is invalid.";
          }

          return "User could not be processed because the request is invalid.";
        }
      `,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["message helper"],
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /duplicate|literal|string|constant|reuse/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects boolean flag argument pattern", () => {
    const file = createFileContext({
      filePath: "src/lib/render.ts",
      relativePath: "src/lib/render.ts",
      extension: ".ts",
      source: `
        export function renderUser(name: string, isAdmin: boolean, compact: boolean) {
          if (isAdmin) {
            return compact ? name : "Admin: " + name;
          }

          return compact ? name : "User: " + name;
        }
      `,
      classification: {
        role: "utility",
        roles: ["utility"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["render helper"],
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /boolean|flag|argument|split|explicit/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects barrel file that exports too much", () => {
    const source = Array.from(
      {
        length: 30,
      },
      (_, index) => `export { Module${index} } from "./Module${index}";`,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src/components/index.ts",
      relativePath: "src/components/index.ts",
      extension: ".ts",
      source,
      content: source,
      classification: {
        role: "barrel",
        roles: ["barrel"],
        layer: "components",
        runtime: "shared",
        language: "typescript",
        reasons: ["barrel file"],
      },
      metrics: {
        sizeBytes: source.length,
        lineCount: 30,
        nonEmptyLineCount: 30,
        importCount: 0,
        exportCount: 30,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /barrel|export|too much|dependency|surface/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag clean small module", () => {
    const file = createFileContext({
      filePath: "src/lib/format-title.ts",
      relativePath: "src/lib/format-title.ts",
      extension: ".ts",
      source: `
        export function formatTitle(value: string): string {
          return value.trim();
        }
      `,
      classification: {
        role: "utility",
        roles: ["utility"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["small utility"],
      },
      metrics: {
        sizeBytes: 90,
        lineCount: 3,
        nonEmptyLineCount: 3,
        importCount: 0,
        exportCount: 1,
        functionCount: 1,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /large|too many|complex|nested|duplicate|barrel|parameter/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not run maintainability rules on ignored files", () => {
    const file = createFileContext({
      isIgnored: true,
      source: `
        export function ignored(a: string, b: string, c: string, d: string, e: string, f: string) {
          if (a) {
            if (b) {
              if (c) {
                if (d) {
                  return e + f;
                }
              }
            }
          }

          return "";
        }
      `,
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("does not run maintainability rules on generated files unless included", () => {
    const file = createFileContext({
      isGenerated: true,
      source: `
        // This file is auto-generated. Do not edit.

        export function generated(a: string, b: string, c: string, d: string, e: string, f: string) {
          return a + b + c + d + e + f;
        }
      `,
    });

    expect(
      runMaintainabilityRules({
        files: [file],
        includeGenerated: false,
      }),
    ).toEqual([]);

    expect(
      runMaintainabilityRules({
        files: [file],
        includeGenerated: true,
      }).length,
    ).toBeGreaterThan(0);
  });

  test("does not run maintainability rules on unsupported asset files", () => {
    const file = createFileContext({
      filePath: "public/logo.svg",
      relativePath: "public/logo.svg",
      extension: ".svg",
      source: "<svg></svg>",
      content: "<svg></svg>",
      classification: {
        role: "asset",
        roles: ["asset"],
        layer: "public",
        runtime: "shared",
        language: "unknown",
        reasons: ["asset"],
      },
      isClientFile: false,
      isServerFile: false,
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("detects maintainability source paths", () => {
    expect(isMaintainabilitySourcePath("src/app/page.tsx")).toBe(true);
    expect(isMaintainabilitySourcePath("src/lib/api.ts")).toBe(true);
    expect(isMaintainabilitySourcePath("src/lib/api.js")).toBe(true);
    expect(isMaintainabilitySourcePath("src/components/Card.jsx")).toBe(true);
    expect(isMaintainabilitySourcePath("package.json")).toBe(true);
    expect(isMaintainabilitySourcePath("README.md")).toBe(true);

    expect(isMaintainabilitySourcePath("public/logo.png")).toBe(false);
    expect(isMaintainabilitySourcePath("dist/app.min.js")).toBe(false);
    expect(isMaintainabilitySourcePath("node_modules/react/index.js")).toBe(false);
  });

  test("creates maintainability rule context", () => {
    const file = createFileContext();

    const context = createMaintainabilityRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: ["M-001"],
      disabledRuleIds: ["M-002"],
      includeGenerated: true,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["M-001"]);
    expect(context.disabledRuleIds).toEqual(["M-002"]);
    expect(context.includeGenerated).toBe(true);
  });

  test("normalizes maintainability rule context", () => {
    const file = createFileContext({
      filePath: "./src\\components\\Hero.tsx",
      relativePath: "./src\\components\\Hero.tsx",
    });

    const context = normalizeMaintainabilityRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" M-001 ", "", "M-001"],
      disabledRuleIds: [" M-002 ", ""],
      includeGenerated: false,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["M-001"]);
    expect(context.disabledRuleIds).toEqual(["M-002"]);
    expect(context.includeGenerated).toBe(false);
  });

  test("hasMaintainabilityRule checks registered maintainability rules", () => {
    const firstRule = MAINTAINABILITY_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(hasMaintainabilityRule(firstRule.id)).toBe(true);
    expect(hasMaintainabilityRule("missing-rule")).toBe(false);
  });

  test("gets maintainability rule by id", () => {
    const firstRule = MAINTAINABILITY_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(getMaintainabilityRuleById(firstRule.id)?.id).toBe(firstRule.id);
    expect(getMaintainabilityRuleById("missing-rule")).toBeUndefined();
  });

  test("registered maintainability rules have stable required fields", () => {
    expect(MAINTAINABILITY_QUALITY_RULES.length).toBeGreaterThan(0);

    for (const rule of MAINTAINABILITY_QUALITY_RULES) {
      expect(rule.id).toMatch(/^[A-Z]-\d{3}$/);
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.category.length).toBeGreaterThan(0);
      expect(["critical", "warning", "info"]).toContain(rule.defaultSeverity);
      expect(typeof rule.detect).toBe("function");
    }
  });

  test("can enable only one maintainability rule", () => {
    const largeFileRule = MAINTAINABILITY_QUALITY_RULES.find((rule) =>
      /large|file|size|lines/i.test(`${rule.id} ${rule.name}`),
    );

    expect(largeFileRule).toBeDefined();

    const source = Array.from(
      { length: 430 },
      (_, index) => `
        export function enabledOnlyLargeFunction${index}(value: number): number {
          if (value > ${index}) {
            return value + ${index};
          }

          return value - ${index};
        }
      `,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src/lib/huge.ts",
      relativePath: "src/lib/huge.ts",
      extension: ".ts",
      source,
      content: source,
      metrics: {
        sizeBytes: source.length,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
      enabledRuleIds: [largeFileRule!.id],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.ruleId === largeFileRule!.id)).toBe(
      true,
    );
  });

  test("can disable a maintainability rule", () => {
    const largeFileRule = MAINTAINABILITY_QUALITY_RULES.find((rule) =>
      /large|file|size|lines/i.test(`${rule.id} ${rule.name}`),
    );

    expect(largeFileRule).toBeDefined();

    const source = Array.from(
      {
        length: 950,
      },
      (_, index) => `
        export async function hugeWorkflow${index}(value: number): Promise<number> {
          const raw = JSON.stringify({ enabled: value > ${index}, score: value });
          const parsed = JSON.parse(raw);

          if (parsed.enabled) {
            const response = await fetch("https://example.com/api/" + value);

            if (!response.ok) {
              throw new Error("Bad response");
            }

            return parsed.score + ${index};
          }

          return value - ${index};
        }
      `,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src/lib/huge.ts",
      relativePath: "src/lib/huge.ts",
      extension: ".ts",
      source,
      content: source,
      metrics: {
        sizeBytes: source.length,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
      disabledRuleIds: [largeFileRule!.id],
    });

    expect(findings.some((finding) => finding.ruleId === largeFileRule!.id)).toBe(
      false,
    );
  });

  test("gets maintainability rule summary", () => {
    const source = Array.from(
      {
        length: 950,
      },
      (_, index) => `
        export async function hugeWorkflow${index}(value: number): Promise<number> {
          const raw = JSON.stringify({ enabled: value > ${index}, score: value });
          const parsed = JSON.parse(raw);

          if (parsed.enabled) {
            const response = await fetch("https://example.com/api/" + value);

            if (!response.ok) {
              throw new Error("Bad response");
            }

            return parsed.score + ${index};
          }

          return value - ${index};
        }
      `,
    ).join("\\n");

    const findings = runMaintainabilityRules({
      files: [
        createFileContext({
          filePath: "src/lib/huge.ts",
          relativePath: "src/lib/huge.ts",
          extension: ".ts",
          source,
          content: source,
          metrics: {
            sizeBytes: source.length,
            lineCount: 950,
            nonEmptyLineCount: 950,
            importCount: 0,
            exportCount: 950,
            functionCount: 950,
            componentCount: 0,
            hookCount: 0,
            typeShapeCount: 0,
          },
        }),
      ],
    });

    const summary = getMaintainabilityRuleSummary({
      rules: MAINTAINABILITY_QUALITY_RULES,
      findings,
    });

    expect(summary.totalRules).toBe(MAINTAINABILITY_QUALITY_RULES.length);
    expect(summary.enabledRules).toBeGreaterThan(0);
    expect(summary.findingsProduced).toBe(findings.length);
    expect(summary.criticalFindings).toBeGreaterThanOrEqual(0);
    expect(summary.warningFindings).toBeGreaterThanOrEqual(0);
    expect(summary.infoFindings).toBeGreaterThanOrEqual(0);
  });

  test("dedupes findings from repeated maintainability rule execution", () => {
    const source = Array.from(
      {
        length: 950,
      },
      (_, index) => `
        export async function hugeWorkflow${index}(value: number): Promise<number> {
          const raw = JSON.stringify({ enabled: value > ${index}, score: value });
          const parsed = JSON.parse(raw);

          if (parsed.enabled) {
            const response = await fetch("https://example.com/api/" + value);

            if (!response.ok) {
              throw new Error("Bad response");
            }

            return parsed.score + ${index};
          }

          return value - ${index};
        }
      `,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src/lib/huge.ts",
      relativePath: "src/lib/huge.ts",
      extension: ".ts",
      source,
      content: source,
      metrics: {
        sizeBytes: source.length,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const first = runMaintainabilityRules({
      files: [file],
    });

    const second = runMaintainabilityRules({
      files: [file],
    });

    expect(second.map((finding) => finding.fingerprint).sort()).toEqual(
      first.map((finding) => finding.fingerprint).sort(),
    );
  });

  test("findings include useful location and recommendation", () => {
    const source = Array.from(
      {
        length: 950,
      },
      (_, index) => `
        export async function hugeWorkflow${index}(value: number): Promise<number> {
          const raw = JSON.stringify({ enabled: value > ${index}, score: value });
          const parsed = JSON.parse(raw);

          if (parsed.enabled) {
            const response = await fetch("https://example.com/api/" + value);

            if (!response.ok) {
              throw new Error("Bad response");
            }

            return parsed.score + ${index};
          }

          return value - ${index};
        }
      `,
    ).join("\\n");

    const findings = runMaintainabilityRules({
      files: [
        createFileContext({
          filePath: "src/lib/huge.ts",
          relativePath: "src/lib/huge.ts",
          extension: ".ts",
          source,
          content: source,
          metrics: {
            sizeBytes: source.length,
            lineCount: 950,
            nonEmptyLineCount: 950,
            importCount: 0,
            exportCount: 950,
            functionCount: 950,
            componentCount: 0,
            hookCount: 0,
            typeShapeCount: 0,
          },
        }),
      ],
    });

    expect(findings.length).toBeGreaterThan(0);

    for (const finding of findings) {
      expect(finding.filePath.length).toBeGreaterThan(0);
      expect(finding.line).toBeGreaterThanOrEqual(1);
      expect(finding.column).toBeGreaterThanOrEqual(1);
      expect(finding.title.length).toBeGreaterThan(0);
      expect(finding.message.length).toBeGreaterThan(0);
      expect(finding.recommendation?.length ?? 0).toBeGreaterThan(0);
      expect(finding.fingerprint.length).toBeGreaterThan(0);
    }
  });

  test("handles broken source without crashing", () => {
    const file = createFileContext({
      filePath: "src/lib/broken.ts",
      relativePath: "src/lib/broken.ts",
      extension: ".ts",
      source: `
        export function broken(a: string, b: string, c: string, d: string, e: string, f: string) {
          if (a) {
            if (b) {
              if (c) {
                return d + e + f;
        }
      `,
      errors: ["Parse error"],
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(Array.isArray(findings)).toBe(true);
  });

  test("handles empty files list", () => {
    expect(runMaintainabilityRules({ files: [] })).toEqual([]);
    expect(detectMaintainabilityFindings({ files: [] })).toEqual([]);
  });

  test("handles Windows paths in maintainability findings", () => {
    const source = Array.from(
      {
        length: 950,
      },
      (_, index) => `
        export async function hugeWorkflow${index}(value: number): Promise<number> {
          const raw = JSON.stringify({ enabled: value > ${index}, score: value });
          const parsed = JSON.parse(raw);

          if (parsed.enabled) {
            const response = await fetch("https://example.com/api/" + value);

            if (!response.ok) {
              throw new Error("Bad response");
            }

            return parsed.score + ${index};
          }

          return value - ${index};
        }
      `,
    ).join("\\n");

    const file = createFileContext({
      filePath: "src\\lib\\huge.ts",
      relativePath: "src\\lib\\huge.ts",
      extension: ".ts",
      source,
      content: source,
      metrics: {
        sizeBytes: source.length,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runMaintainabilityRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.every((finding) => finding.filePath.includes("src/lib/huge.ts")),
    ).toBe(true);
  });

  test("does not mutate input files", () => {
    const file = createFileContext({
      filePath: "src\\lib\\huge.ts",
      relativePath: "src\\lib\\huge.ts",
      extension: ".ts",
      source: Array.from(
        {
          length: 420,
        },
        (_, index) => `export const value${index} = ${index};`,
      ).join("\n"),
      metrics: {
        sizeBytes: 10000,
        lineCount: 950,
        nonEmptyLineCount: 950,
        importCount: 0,
        exportCount: 950,
        functionCount: 950,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const files = [file];

    const findings = runMaintainabilityRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(file.filePath).toBe("src\\lib\\huge.ts");
    expect(file.relativePath).toBe("src\\lib\\huge.ts");
    expect(files).toEqual([file]);
  });
});
