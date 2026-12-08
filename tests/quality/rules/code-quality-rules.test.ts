import { describe, expect, test } from "vitest";
import {
  CODE_QUALITY_RULES,
  createCodeQualityRuleContext,
  detectCodeQualityFindings,
  getCodeQualityRuleById,
  getCodeQualityRuleSummary,
  hasCodeQualityRule,
  isCodeQualitySourcePath,
  normalizeCodeQualityRuleContext,
  runCodeQualityRules,
} from "@procli/quality/rules/code-quality";
import type { FileContext } from "@procli/quality/context/file-context";

const TS_IGNORE_COMMENT = "// @ts-" + "ignore";
const TEMPORARY_TS_EXPECT_ERROR_COMMENT =
  "// @ts-expect-" + "error temporary workaround";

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
        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    content:
      overrides.content ??
      `
        export function Hero() {
          return <section>Hero</section>;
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
      sizeBytes: 100,
      lineCount: 5,
      nonEmptyLineCount: 3,
      importCount: 0,
      exportCount: 1,
      functionCount: 1,
      componentCount: 1,
      hookCount: 0,
      typeShapeCount: 0,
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

describe("code-quality-rules", () => {
  test("detects TODO and FIXME comments", () => {
    const file = createFileContext({
      source: `
        // TODO: replace mock implementation
        // FIXME: handle error state

        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) =>
        /todo|fixme|comment/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
    expect(findings.some((finding) => finding.filePath.endsWith(file.relativePath))).toBe(
      true,
    );
  });

  test("detects commented-out code", () => {
    const file = createFileContext({
      source: `
        // const oldClient = createLegacyClient();
        // function oldHandler() {
        //   return true;
        // }

        export function getValue() {
          return true;
        }
      `,
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
    });

    const findings = detectCodeQualityFindings({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /commented|dead code|oldClient|legacy/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects console logging in source files", () => {
    const file = createFileContext({
      source: `
        export function saveUser(user: unknown) {
          console.log("saving user", user);
          console.warn("debug warning");

          return true;
        }
      `,
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /console|log|debug|warn/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects debugger statements", () => {
    const file = createFileContext({
      source: `
        export function inspectUser(user: unknown) {
          debugger;

          return user;
        }
      `,
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /debugger|debug/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects oversized component by metrics", () => {
    const file = createFileContext({
      relativePath: "src/components/MassiveDashboard.tsx",
      filePath: "src/components/MassiveDashboard.tsx",
      metrics: {
        sizeBytes: 12000,
        lineCount: 260,
        nonEmptyLineCount: 220,
        importCount: 12,
        exportCount: 1,
        functionCount: 14,
        componentCount: 1,
        hookCount: 8,
        typeShapeCount: 5,
      },
      source: `
        "use client";

        import { useEffect, useMemo, useState } from "react";

        export function MassiveDashboard() {
          const [users, setUsers] = useState([]);
          const [orders, setOrders] = useState([]);
          const [loading, setLoading] = useState(false);
          const [error, setError] = useState(null);

          useEffect(() => {
            setLoading(true);
          }, []);

          const total = useMemo(() => users.length + orders.length, [users, orders]);

          return <section>{total}</section>;
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /large|oversized|component|too many|responsibil/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects function with too many lines", () => {
    const longBody = Array.from(
      {
        length: 90,
      },
      (_, index) => `const value${index} = ${index};`,
    ).join("\n");

    const file = createFileContext({
      relativePath: "src/lib/report-builder.ts",
      filePath: "src/lib/report-builder.ts",
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "server",
        language: "typescript",
        reasons: ["service file"],
      },
      source: `
        export function buildReport() {
          ${longBody}

          return value1;
        }
      `,
      metrics: {
        sizeBytes: 5000,
        lineCount: 100,
        nonEmptyLineCount: 95,
        importCount: 0,
        exportCount: 1,
        functionCount: 1,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /function|long|large|too many lines/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects deeply nested control flow", () => {
    const file = createFileContext({
      relativePath: "src/lib/decision.ts",
      filePath: "src/lib/decision.ts",
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
      source: `
        export function decide(input: { a?: { b?: { c?: { d?: boolean } } } }) {
          if (input.a) {
            if (input.a.b) {
              if (input.a.b.c) {
                if (input.a.b.c.d) {
                  return "deep";
                }
              }
            }
          }

          return "none";
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /nested|nesting|complex|control flow/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects too many React hooks in one component", () => {
    const file = createFileContext({
      relativePath: "src/components/HookHeavy.tsx",
      filePath: "src/components/HookHeavy.tsx",
      source: `
        "use client";

        import { useEffect, useMemo, useRef, useState } from "react";

        export function HookHeavy() {
          const [a] = useState(1);
          const [b] = useState(2);
          const [c] = useState(3);
          const [d] = useState(4);
          const ref = useRef(null);

          useEffect(() => {}, []);
          useEffect(() => {}, [a]);
          useEffect(() => {}, [b]);

          const value = useMemo(() => a + b + c + d, [a, b, c, d]);

          return <section ref={ref}>{value}</section>;
        }
      `,
      metrics: {
        sizeBytes: 2000,
        lineCount: 26,
        nonEmptyLineCount: 22,
        importCount: 1,
        exportCount: 1,
        functionCount: 1,
        componentCount: 1,
        hookCount: 9,
        typeShapeCount: 0,
      },
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /hook|state|effect|component/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects useEffect with missing dependency array", () => {
    const file = createFileContext({
      source: `
        "use client";

        import { useEffect, useState } from "react";

        export function Counter() {
          const [count, setCount] = useState(0);

          useEffect(() => {
            setCount(count + 1);
          });

          return <button>{count}</button>;
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /useEffect|dependency|dependencies|array/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects inline any usage in source files", () => {
    const file = createFileContext({
      relativePath: "src/lib/parser.ts",
      filePath: "src/lib/parser.ts",
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
      source: `
        export function parse(input: any) {
          const value = input as any;

          return value;
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /any|unsafe|type/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects TypeScript suppression comments", () => {
    const file = createFileContext({
      relativePath: "src/lib/payment.ts",
      filePath: "src/lib/payment.ts",
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
      source: `
        export function read(payload: unknown) {
          ${TS_IGNORE_COMMENT}
          const amount = payload.amount;

          ${TEMPORARY_TS_EXPECT_ERROR_COMMENT}
          const currency: string = payload.currency;

          return { amount, currency };
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /ts-ignore|ts-expect-error|suppression|typescript/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects duplicate string literals", () => {
    const file = createFileContext({
      relativePath: "src/lib/messages.ts",
      filePath: "src/lib/messages.ts",
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
      source: `
        export function getMessages() {
          return [
            "User could not be found",
            "User could not be found",
            "User could not be found",
            "User could not be found",
          ];
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /duplicate|string|literal|constant/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects magic numbers in logic-heavy source", () => {
    const file = createFileContext({
      relativePath: "src/lib/pricing.ts",
      filePath: "src/lib/pricing.ts",
      extension: ".ts",
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["service file"],
      },
      source: `
        export function calculatePrice(total: number) {
          if (total > 137) {
            return total * 0.873 + 42;
          }

          return total + 19;
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /magic number|number|constant|137|0\.873/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag clean small component", () => {
    const file = createFileContext({
      source: `
        type HeroProps = {
          title: string;
          description: string;
        };

        export function Hero({ title, description }: HeroProps) {
          return (
            <section>
              <h1>{title}</h1>
              <p>{description}</p>
            </section>
          );
        }
      `,
      metrics: {
        sizeBytes: 400,
        lineCount: 14,
        nonEmptyLineCount: 12,
        importCount: 0,
        exportCount: 1,
        functionCount: 1,
        componentCount: 1,
        hookCount: 0,
        typeShapeCount: 1,
      },
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /large|oversized|todo|console|debugger|commented/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not run code quality rules on ignored files", () => {
    const file = createFileContext({
      isIgnored: true,
      source: `
        // TODO: ignored
        console.log("ignored");
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("does not run code quality rules on generated files", () => {
    const file = createFileContext({
      isGenerated: true,
      source: `
        // This file is auto-generated. Do not edit.
        // TODO: generated todo
        console.log("generated");
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("can include generated files when context allows it", () => {
    const file = createFileContext({
      isGenerated: true,
      source: `
        // This file is auto-generated. Do not edit.
        // TODO: generated todo
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
      includeGenerated: true,
    });

    expect(findings.length).toBeGreaterThan(0);
  });

  test("does not run source rules on unsupported paths", () => {
    const file = createFileContext({
      relativePath: "public/logo.svg",
      filePath: "public/logo.svg",
      extension: ".svg",
      classification: {
        role: "asset",
        roles: ["asset"],
        layer: "public",
        runtime: "shared",
        language: "unknown",
        reasons: ["asset"],
      },
      source: `<svg><text>TODO</text></svg>`,
      content: `<svg><text>TODO</text></svg>`,
      isClientFile: false,
      isServerFile: false,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("detects source paths", () => {
    expect(isCodeQualitySourcePath("src/app/page.tsx")).toBe(true);
    expect(isCodeQualitySourcePath("src/lib/api.ts")).toBe(true);
    expect(isCodeQualitySourcePath("src/lib/api.js")).toBe(true);
    expect(isCodeQualitySourcePath("src/components/Card.jsx")).toBe(true);
    expect(isCodeQualitySourcePath("README.md")).toBe(true);
    expect(isCodeQualitySourcePath("package.json")).toBe(true);

    expect(isCodeQualitySourcePath("public/logo.png")).toBe(false);
    expect(isCodeQualitySourcePath("dist/app.min.js")).toBe(false);
    expect(isCodeQualitySourcePath("node_modules/react/index.js")).toBe(false);
  });

  test("creates code quality rule context", () => {
    const file = createFileContext();

    const context = createCodeQualityRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: ["B-001"],
      disabledRuleIds: ["C-002"],
      includeGenerated: true,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["B-001"]);
    expect(context.disabledRuleIds).toEqual(["C-002"]);
    expect(context.includeGenerated).toBe(true);
  });

  test("normalizes code quality rule context", () => {
    const file = createFileContext({
      filePath: "./src\\components\\Hero.tsx",
      relativePath: "./src\\components\\Hero.tsx",
    });

    const context = normalizeCodeQualityRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" B-001 ", "", "B-001"],
      disabledRuleIds: [" C-002 ", ""],
      includeGenerated: false,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["B-001"]);
    expect(context.disabledRuleIds).toEqual(["C-002"]);
    expect(context.includeGenerated).toBe(false);
  });

  test("hasCodeQualityRule checks registered code quality rules", () => {
    const firstRule = CODE_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(hasCodeQualityRule(firstRule.id)).toBe(true);
    expect(hasCodeQualityRule("missing-rule")).toBe(false);
  });

  test("gets code quality rule by id", () => {
    const firstRule = CODE_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(getCodeQualityRuleById(firstRule.id)?.id).toBe(firstRule.id);
    expect(getCodeQualityRuleById("missing-rule")).toBeUndefined();
  });

  test("registered code quality rules have stable required fields", () => {
    expect(CODE_QUALITY_RULES.length).toBeGreaterThan(0);

    for (const rule of CODE_QUALITY_RULES) {
      expect(rule.id).toMatch(/^[A-Z]-\d{3}$/);
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.category.length).toBeGreaterThan(0);
      expect(["critical", "warning", "info"]).toContain(rule.defaultSeverity);
      expect(typeof rule.detect).toBe("function");
    }
  });

  test("can enable only one code quality rule", () => {
    const todoRule = CODE_QUALITY_RULES.find((rule) =>
      /todo|comment/i.test(`${rule.id} ${rule.name}`),
    );

    expect(todoRule).toBeDefined();
    if (!todoRule) {
      throw new Error("Expected a TODO/comment code quality rule.");
    }

    const file = createFileContext({
      source: `
        // TODO: fix this later
        console.log("debug");

        export const value = true;
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
      enabledRuleIds: [todoRule.id],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.ruleId === todoRule.id)).toBe(true);
  });

  test("can disable a code quality rule", () => {
    const todoRule = CODE_QUALITY_RULES.find((rule) =>
      /todo|comment/i.test(`${rule.id} ${rule.name}`),
    );

    expect(todoRule).toBeDefined();
    if (!todoRule) {
      throw new Error("Expected a TODO/comment code quality rule.");
    }

    const file = createFileContext({
      source: `
        // TODO: fix this later

        export const value = true;
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
      disabledRuleIds: [todoRule.id],
    });

    expect(findings.some((finding) => finding.ruleId === todoRule.id)).toBe(false);
  });

  test("gets code quality rule summary", () => {
    const findings = runCodeQualityRules({
      files: [
        createFileContext({
          source: `
            // TODO: fix this later
            console.log("debug");

            export const value = true;
          `,
        }),
      ],
    });

    const summary = getCodeQualityRuleSummary({
      rules: CODE_QUALITY_RULES,
      findings,
    });

    expect(summary.totalRules).toBe(CODE_QUALITY_RULES.length);
    expect(summary.enabledRules).toBeGreaterThan(0);
    expect(summary.findingsProduced).toBe(findings.length);
    expect(summary.criticalFindings).toBeGreaterThanOrEqual(0);
    expect(summary.warningFindings).toBeGreaterThanOrEqual(0);
    expect(summary.infoFindings).toBeGreaterThanOrEqual(0);
  });

  test("dedupes findings from repeated code quality rule execution", () => {
    const file = createFileContext({
      source: `
        // TODO: fix this later
        console.log("debug");

        export const value = true;
      `,
    });

    const first = runCodeQualityRules({
      files: [file],
    });

    const second = runCodeQualityRules({
      files: [file],
    });

    expect(second.map((finding) => finding.fingerprint).sort()).toEqual(
      first.map((finding) => finding.fingerprint).sort(),
    );
  });

  test("findings include useful location and recommendation", () => {
    const findings = runCodeQualityRules({
      files: [
        createFileContext({
          source: `
            // TODO: fix this later
            console.log("debug");

            export const value = true;
          `,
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
      relativePath: "src/lib/broken.ts",
      filePath: "src/lib/broken.ts",
      extension: ".ts",
      source: `
        export function broken( {
          // TODO: still should be source-scannable
          console.log("debug");
      `,
      errors: ["Parse error"],
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(Array.isArray(findings)).toBe(true);
    expect(findings.length).toBeGreaterThan(0);
  });

  test("handles empty files list", () => {
    expect(runCodeQualityRules({ files: [] })).toEqual([]);
    expect(detectCodeQualityFindings({ files: [] })).toEqual([]);
  });

  test("handles Windows paths in code quality findings", () => {
    const file = createFileContext({
      filePath: "src\\components\\Hero.tsx",
      relativePath: "src\\components\\Hero.tsx",
      source: `
        // TODO: fix this later
        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    });

    const findings = runCodeQualityRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.every((finding) =>
        finding.filePath.includes("src/components/Hero.tsx"),
      ),
    ).toBe(true);
  });

  test("does not mutate input files", () => {
    const file = createFileContext({
      filePath: "src\\components\\Hero.tsx",
      relativePath: "src\\components\\Hero.tsx",
      source: `
        // TODO: fix this later
        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    });

    const files = [file];

    const findings = runCodeQualityRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(file.filePath).toBe("src\\components\\Hero.tsx");
    expect(file.relativePath).toBe("src\\components\\Hero.tsx");
    expect(files).toEqual([file]);
  });
});
