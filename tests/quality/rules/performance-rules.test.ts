import { describe, expect, test } from "vitest";
import {
  PERFORMANCE_QUALITY_RULES,
  createPerformanceRuleContext,
  detectPerformanceFindings,
  getPerformanceRuleById,
  getPerformanceRuleSummary,
  hasPerformanceRule,
  isPerformanceSourcePath,
  normalizePerformanceRuleContext,
  runPerformanceRules,
} from "@procli/quality/rules/performance";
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

describe("performance-rules", () => {
  test("detects client component fetching data in useEffect", () => {
    const file = createFileContext({
      source: `
        "use client";

        import { useEffect, useState } from "react";

        export function UsersPanel() {
          const [users, setUsers] = useState([]);

          useEffect(() => {
            fetch("/api/users")
              .then((response) => response.json())
              .then(setUsers);
          }, []);

          return <section>{users.length}</section>;
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) =>
        /fetch|useEffect|client|server|waterfall|performance/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects sequential awaits that could run in parallel", () => {
    const file = createFileContext({
      filePath: "src/app/dashboard/page.tsx",
      relativePath: "src/app/dashboard/page.tsx",
      isClientFile: false,
      isServerFile: true,
      source: `
        async function getUsers() {
          return fetch("https://api.example.com/users");
        }

        async function getOrders() {
          return fetch("https://api.example.com/orders");
        }

        async function getStats() {
          return fetch("https://api.example.com/stats");
        }

        export default async function DashboardPage() {
          const users = await getUsers();
          const orders = await getOrders();
          const stats = await getStats();

          return <main>{String(users)}{String(orders)}{String(stats)}</main>;
        }
      `,
    });

    const findings = detectPerformanceFindings({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /sequential|await|parallel|Promise\.all|waterfall/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag parallel Promise.all data loading", () => {
    const file = createFileContext({
      filePath: "src/app/dashboard/page.tsx",
      relativePath: "src/app/dashboard/page.tsx",
      isClientFile: false,
      isServerFile: true,
      source: `
        async function getUsers() {
          return fetch("https://api.example.com/users");
        }

        async function getOrders() {
          return fetch("https://api.example.com/orders");
        }

        export default async function DashboardPage() {
          const [users, orders] = await Promise.all([
            getUsers(),
            getOrders(),
          ]);

          return <main>{String(users)}{String(orders)}</main>;
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /sequential|Promise\.all|parallel|waterfall/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects unbounded list rendering without pagination or virtualization", () => {
    const file = createFileContext({
      filePath: "src/components/UserList.tsx",
      relativePath: "src/components/UserList.tsx",
      source: `
        type User = {
          id: string;
          name: string;
        };

        export function UserList({ users }: { users: User[] }) {
          return (
            <ul>
              {users.map((user) => (
                <li key={user.id}>{user.name}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /list|map|pagination|virtual|large|render/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag small explicitly sliced list rendering", () => {
    const file = createFileContext({
      filePath: "src/components/UserList.tsx",
      relativePath: "src/components/UserList.tsx",
      source: `
        type User = {
          id: string;
          name: string;
        };

        export function UserList({ users }: { users: User[] }) {
          return (
            <ul>
              {users.slice(0, 10).map((user) => (
                <li key={user.id}>{user.name}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /unbounded|pagination|virtual|large list/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects array index as React key", () => {
    const file = createFileContext({
      source: `
        export function Items({ items }: { items: string[] }) {
          return (
            <ul>
              {items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /key|index|re-render|list|react/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects heavy computation directly in render", () => {
    const file = createFileContext({
      source: `
        export function Report({ values }: { values: number[] }) {
          const sorted = values
            .filter((value) => value > 10)
            .map((value) => value * 2)
            .sort((left, right) => right - left)
            .reduce((items, value) => {
              items.push(value);
              return items;
            }, [] as number[]);

          return <section>{sorted.join(",")}</section>;
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /heavy|render|useMemo|sort|reduce|computation/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag memoized heavy computation", () => {
    const file = createFileContext({
      source: `
        import { useMemo } from "react";

        export function Report({ values }: { values: number[] }) {
          const sorted = useMemo(() => {
            return values
              .filter((value) => value > 10)
              .map((value) => value * 2)
              .sort((left, right) => right - left);
          }, [values]);

          return <section>{sorted.join(",")}</section>;
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /heavy.*render|missing.*useMemo|memoize/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects inline object and function props in large lists", () => {
    const file = createFileContext({
      source: `
        type User = {
          id: string;
          name: string;
        };

        function UserRow(props: {
          user: User;
          style: Record<string, string>;
          onSelect: () => void;
        }) {
          return <li style={props.style}>{props.user.name}</li>;
        }

        export function UserList({ users }: { users: User[] }) {
          return (
            <ul>
              {users.map((user) => (
                <UserRow
                  key={user.id}
                  user={user}
                  style={{ display: "flex" }}
                  onSelect={() => console.log(user.id)}
                />
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /inline|object|function|prop|memo|re-render/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects missing next image optimization for img tag", () => {
    const file = createFileContext({
      filePath: "src/components/HeroImage.tsx",
      relativePath: "src/components/HeroImage.tsx",
      source: `
        export function HeroImage() {
          return (
            <section>
              <img src="/hero.jpg" alt="Hero" width="1200" height="800" />
            </section>
          );
        }
      `,
    });

    const nextConfig = createFileContext({
      filePath: "next.config.ts",
      relativePath: "next.config.ts",
      source: "const nextConfig = {}; export default nextConfig;",
    });

    const findings = runPerformanceRules({
      files: [nextConfig, file],
    });

    expect(
      findings.some((finding) =>
        /img|next\/image|image|optimization|lazy/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag Next Image usage", () => {
    const file = createFileContext({
      filePath: "src/components/HeroImage.tsx",
      relativePath: "src/components/HeroImage.tsx",
      source: `
        import Image from "next/image";

        export function HeroImage() {
          return (
            <section>
              <Image src="/hero.jpg" alt="Hero" width={1200} height={800} priority />
            </section>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /use.*next\/image|img.*optimization|plain.*img/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects dynamic import opportunity for heavy client component imports", () => {
    const file = createFileContext({
      filePath: "src/app/dashboard/page.tsx",
      relativePath: "src/app/dashboard/page.tsx",
      source: `
        import { Chart } from "../components/Chart";
        import { DataGrid } from "../components/DataGrid";
        import { RichTextEditor } from "../components/RichTextEditor";

        export default function DashboardPage() {
          return (
            <main>
              <Chart />
              <DataGrid />
              <RichTextEditor />
            </main>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /dynamic|import|bundle|heavy|lazy|code split/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag explicit dynamic imports", () => {
    const file = createFileContext({
      filePath: "src/app/dashboard/page.tsx",
      relativePath: "src/app/dashboard/page.tsx",
      source: `
        import dynamic from "next/dynamic";

        const Chart = dynamic(() => import("../components/Chart"));
        const DataGrid = dynamic(() => import("../components/DataGrid"));

        export default function DashboardPage() {
          return (
            <main>
              <Chart />
              <DataGrid />
            </main>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /dynamic.*import.*opportunity|missing.*dynamic|code split/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects fetch without cache strategy in server component", () => {
    const file = createFileContext({
      filePath: "src/app/products/page.tsx",
      relativePath: "src/app/products/page.tsx",
      isClientFile: false,
      isServerFile: true,
      source: `
        export default async function ProductsPage() {
          const response = await fetch("https://api.example.com/products");
          const products = await response.json();

          return <main>{products.length}</main>;
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /cache|revalidate|fetch|server|next/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag fetch with revalidate cache strategy", () => {
    const file = createFileContext({
      filePath: "src/app/products/page.tsx",
      relativePath: "src/app/products/page.tsx",
      isClientFile: false,
      isServerFile: true,
      source: `
        export default async function ProductsPage() {
          const response = await fetch("https://api.example.com/products", {
            next: {
              revalidate: 60,
            },
          });

          const products = await response.json();

          return <main>{products.length}</main>;
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*cache|missing.*revalidate|without.*cache/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects repeated expensive Date or Intl creation in render", () => {
    const file = createFileContext({
      source: `
        export function Orders({ orders }: { orders: Array<{ id: string; createdAt: string }> }) {
          return (
            <ul>
              {orders.map((order) => (
                <li key={order.id}>
                  {new Intl.DateTimeFormat("en-US").format(new Date(order.createdAt))}
                </li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /Intl|DateTimeFormat|Date|map|expensive|render/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects repeated JSON parsing inside render", () => {
    const file = createFileContext({
      source: `
        export function ConfigPreview({ configs }: { configs: string[] }) {
          return (
            <ul>
              {configs.map((config) => (
                <li key={config}>{JSON.parse(config).name}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /JSON\.parse|render|map|expensive|memo/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not run performance rules on ignored files", () => {
    const file = createFileContext({
      isIgnored: true,
      source: `
        "use client";

        import { useEffect } from "react";

        export function Ignored() {
          useEffect(() => {
            fetch("/api/users");
          }, []);

          return <section>Ignored</section>;
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("does not run performance rules on generated files unless included", () => {
    const file = createFileContext({
      isGenerated: true,
      source: `
        // This file is auto-generated. Do not edit.

        export function GeneratedList({ items }: { items: string[] }) {
          return <ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul>;
        }
      `,
    });

    expect(
      runPerformanceRules({
        files: [file],
        includeGenerated: false,
      }),
    ).toEqual([]);

    expect(
      runPerformanceRules({
        files: [file],
        includeGenerated: true,
      }).length,
    ).toBeGreaterThan(0);
  });

  test("does not run performance rules on unsupported asset files", () => {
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

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("detects performance source paths", () => {
    expect(isPerformanceSourcePath("src/app/page.tsx")).toBe(true);
    expect(isPerformanceSourcePath("src/lib/api.ts")).toBe(true);
    expect(isPerformanceSourcePath("src/lib/api.js")).toBe(true);
    expect(isPerformanceSourcePath("src/components/Card.jsx")).toBe(true);
    expect(isPerformanceSourcePath("package.json")).toBe(true);
    expect(isPerformanceSourcePath("README.md")).toBe(true);

    expect(isPerformanceSourcePath("public/logo.png")).toBe(false);
    expect(isPerformanceSourcePath("dist/app.min.js")).toBe(false);
    expect(isPerformanceSourcePath("node_modules/react/index.js")).toBe(false);
  });

  test("creates performance rule context", () => {
    const file = createFileContext();

    const context = createPerformanceRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: ["P-001"],
      disabledRuleIds: ["P-002"],
      includeGenerated: true,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["P-001"]);
    expect(context.disabledRuleIds).toEqual(["P-002"]);
    expect(context.includeGenerated).toBe(true);
  });

  test("normalizes performance rule context", () => {
    const file = createFileContext({
      filePath: "./src\\components\\Hero.tsx",
      relativePath: "./src\\components\\Hero.tsx",
    });

    const context = normalizePerformanceRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" P-001 ", "", "P-001"],
      disabledRuleIds: [" P-002 ", ""],
      includeGenerated: false,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["P-001"]);
    expect(context.disabledRuleIds).toEqual(["P-002"]);
    expect(context.includeGenerated).toBe(false);
  });

  test("hasPerformanceRule checks registered performance rules", () => {
    const firstRule = PERFORMANCE_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(hasPerformanceRule(firstRule.id)).toBe(true);
    expect(hasPerformanceRule("missing-rule")).toBe(false);
  });

  test("gets performance rule by id", () => {
    const firstRule = PERFORMANCE_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(getPerformanceRuleById(firstRule.id)?.id).toBe(firstRule.id);
    expect(getPerformanceRuleById("missing-rule")).toBeUndefined();
  });

  test("registered performance rules have stable required fields", () => {
    expect(PERFORMANCE_QUALITY_RULES.length).toBeGreaterThan(0);

    for (const rule of PERFORMANCE_QUALITY_RULES) {
      expect(rule.id).toMatch(/^[A-Z]-\d{3}$/);
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.category.length).toBeGreaterThan(0);
      expect(["critical", "warning", "info"]).toContain(rule.defaultSeverity);
      expect(typeof rule.detect).toBe("function");
    }
  });

  test("can enable only one performance rule", () => {
    const listRule = PERFORMANCE_QUALITY_RULES.find((rule) =>
      /list|key|render|virtual|pagination/i.test(`${rule.id} ${rule.name}`),
    );

    expect(listRule).toBeDefined();

    const file = createFileContext({
      source: `
        export function Items({ items }: { items: string[] }) {
          return (
            <ul>
              {items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
      enabledRuleIds: [listRule!.id],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.ruleId === listRule!.id)).toBe(true);
  });

  test("can disable a performance rule", () => {
    const listRule = PERFORMANCE_QUALITY_RULES.find((rule) =>
      /list|key|render|virtual|pagination/i.test(`${rule.id} ${rule.name}`),
    );

    expect(listRule).toBeDefined();

    const file = createFileContext({
      source: `
        export function Items({ items }: { items: string[] }) {
          return (
            <ul>
              {items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
      disabledRuleIds: [listRule!.id],
    });

    expect(findings.some((finding) => finding.ruleId === listRule!.id)).toBe(false);
  });

  test("gets performance rule summary", () => {
    const findings = runPerformanceRules({
      files: [
        createFileContext({
          source: `
            export function Items({ items }: { items: string[] }) {
              return (
                <ul>
                  {items.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              );
            }
          `,
        }),
      ],
    });

    const summary = getPerformanceRuleSummary({
      rules: PERFORMANCE_QUALITY_RULES,
      findings,
    });

    expect(summary.totalRules).toBe(PERFORMANCE_QUALITY_RULES.length);
    expect(summary.enabledRules).toBeGreaterThan(0);
    expect(summary.findingsProduced).toBe(findings.length);
    expect(summary.criticalFindings).toBeGreaterThanOrEqual(0);
    expect(summary.warningFindings).toBeGreaterThanOrEqual(0);
    expect(summary.infoFindings).toBeGreaterThanOrEqual(0);
  });

  test("dedupes findings from repeated performance rule execution", () => {
    const file = createFileContext({
      source: `
        export function Items({ items }: { items: string[] }) {
          return (
            <ul>
              {items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const first = runPerformanceRules({
      files: [file],
    });

    const second = runPerformanceRules({
      files: [file],
    });

    expect(second.map((finding) => finding.fingerprint).sort()).toEqual(
      first.map((finding) => finding.fingerprint).sort(),
    );
  });

  test("findings include useful location and recommendation", () => {
    const findings = runPerformanceRules({
      files: [
        createFileContext({
          source: `
            export function Items({ items }: { items: string[] }) {
              return (
                <ul>
                  {items.map((item, index) => (
                    <li key={index}>{item}</li>
                  ))}
                </ul>
              );
            }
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
      filePath: "src/components/BrokenList.tsx",
      relativePath: "src/components/BrokenList.tsx",
      source: `
        export function BrokenList({ items }: { items: string[] }) {
          return (
            <ul>
              {items.map((item, index) => (
                <li key={index}>{item}</li>
          );
        }
      `,
      errors: ["Parse error"],
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(Array.isArray(findings)).toBe(true);
  });

  test("handles empty files list", () => {
    expect(runPerformanceRules({ files: [] })).toEqual([]);
    expect(detectPerformanceFindings({ files: [] })).toEqual([]);
  });

  test("handles Windows paths in performance findings", () => {
    const file = createFileContext({
      filePath: "src\\components\\Items.tsx",
      relativePath: "src\\components\\Items.tsx",
      source: `
        export function Items({ items }: { items: string[] }) {
          return (
            <ul>
              {items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runPerformanceRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.every((finding) =>
        finding.filePath.includes("src/components/Items.tsx"),
      ),
    ).toBe(true);
  });

  test("does not mutate input files", () => {
    const file = createFileContext({
      filePath: "src\\components\\Items.tsx",
      relativePath: "src\\components\\Items.tsx",
      source: `
        export function Items({ items }: { items: string[] }) {
          return (
            <ul>
              {items.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const files = [file];

    const findings = runPerformanceRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(file.filePath).toBe("src\\components\\Items.tsx");
    expect(file.relativePath).toBe("src\\components\\Items.tsx");
    expect(files).toEqual([file]);
  });
});