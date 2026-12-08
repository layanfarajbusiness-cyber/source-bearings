import { describe, expect, test } from "vitest";
import {
  UI_QUALITY_RULES,
  createUiRuleContext,
  detectUiFindings,
  getUiRuleById,
  getUiRuleSummary,
  hasUiRule,
  isUiSourcePath,
  normalizeUiRuleContext,
  runUiRules,
} from "@procli/quality/rules/ui";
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

describe("ui-rules", () => {
  test("detects button without accessible text", () => {
    const file = createFileContext({
      source: `
        export function IconButton() {
          return (
            <button>
              <svg aria-hidden="true" />
            </button>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) =>
        /button|accessible|label|aria-label|text/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag button with visible text", () => {
    const file = createFileContext({
      source: `
        export function SaveButton() {
          return <button>Save changes</button>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /button.*accessible|missing.*label|aria-label/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not flag icon button with aria-label", () => {
    const file = createFileContext({
      source: `
        export function CloseButton() {
          return (
            <button aria-label="Close dialog">
              <svg aria-hidden="true" />
            </button>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*label|button.*accessible|aria-label/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects image without alt text", () => {
    const file = createFileContext({
      source: `
        export function HeroImage() {
          return <img src="/hero.jpg" />;
        }
      `,
    });

    const findings = detectUiFindings({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /img|image|alt|accessibility/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag image with alt text", () => {
    const file = createFileContext({
      source: `
        export function HeroImage() {
          return <img src="/hero.jpg" alt="Fresh grocery delivery" />;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*alt|image.*alt|img.*alt/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects anchor without href", () => {
    const file = createFileContext({
      source: `
        export function Navigation() {
          return <a>Go to dashboard</a>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /anchor|link|href|navigation/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects clickable div used as button", () => {
    const file = createFileContext({
      source: `
        export function CardAction() {
          return (
            <div onClick={() => console.log("clicked")}>
              Open details
            </div>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /clickable|div|button|keyboard|accessibility|role/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag semantic button for click action", () => {
    const file = createFileContext({
      source: `
        export function CardAction() {
          return (
            <button type="button" onClick={() => console.log("clicked")}>
              Open details
            </button>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /clickable.*div|non-semantic|keyboard/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects input without label", () => {
    const file = createFileContext({
      source: `
        export function SearchBox() {
          return <input type="search" placeholder="Search users" />;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /input|label|form|accessibility|aria/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag input with html label", () => {
    const file = createFileContext({
      source: `
        export function SearchBox() {
          return (
            <label>
              Search users
              <input type="search" />
            </label>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /input.*label|missing.*label|form.*label/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects form submit button without type", () => {
    const file = createFileContext({
      source: `
        export function UserForm() {
          return (
            <form>
              <input name="email" aria-label="Email" />
              <button>Save</button>
            </form>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /button|type|submit|form/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag form button with explicit type", () => {
    const file = createFileContext({
      source: `
        export function UserForm() {
          return (
            <form>
              <input name="email" aria-label="Email" />
              <button type="submit">Save</button>
              <button type="button">Cancel</button>
            </form>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*button.*type|button.*without.*type/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects missing heading hierarchy", () => {
    const file = createFileContext({
      source: `
        export function PageSection() {
          return (
            <section>
              <h3>Details</h3>
              <p>Content</p>
            </section>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /heading|h1|h2|hierarchy|semantic/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag sensible heading hierarchy", () => {
    const file = createFileContext({
      source: `
        export function PageSection() {
          return (
            <main>
              <h1>Dashboard</h1>
              <section>
                <h2>Details</h2>
                <p>Content</p>
              </section>
            </main>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /heading.*hierarchy|missing.*h1|skipped.*heading/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects non-responsive fixed width layout", () => {
    const file = createFileContext({
      source: `
        export function FixedPanel() {
          return (
            <section style={{ width: "1200px", height: "800px" }}>
              Fixed content
            </section>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /fixed|width|responsive|px|layout/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects hardcoded color styles", () => {
    const file = createFileContext({
      source: `
        export function Alert() {
          return (
            <div style={{ color: "#ff0000", backgroundColor: "rgb(255, 255, 255)" }}>
              Error
            </div>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /color|hardcoded|design token|theme|style/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects excessive inline styles", () => {
    const file = createFileContext({
      source: `
        export function Card() {
          return (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "12px",
                padding: "24px",
                borderRadius: "16px",
                boxShadow: "0 8px 24px rgba(0,0,0,0.2)",
              }}
            >
              Card
            </div>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /inline style|style object|design system|className|maintain/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects repeated className strings", () => {
    const file = createFileContext({
      source: `
        export function Cards() {
          return (
            <section>
              <div className="rounded-xl border p-4 shadow-sm">One</div>
              <div className="rounded-xl border p-4 shadow-sm">Two</div>
              <div className="rounded-xl border p-4 shadow-sm">Three</div>
            </section>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /duplicate|className|repeated|component|style/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects deeply nested JSX structure", () => {
    const file = createFileContext({
      source: `
        export function DeepCard() {
          return (
            <section>
              <div>
                <div>
                  <div>
                    <div>
                      <div>
                        <span>Deep</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </section>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /jsx|nested|nesting|markup|component/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects component with too many JSX elements", () => {
    const items = Array.from(
      {
        length: 80,
      },
      (_, index) => `<div key="${index}">Item ${index}</div>`,
    ).join("\n");

    const file = createFileContext({
      source: `
        export function LargeView() {
          return (
            <section>
              ${items}
            </section>
          );
        }
      `,
      metrics: {
        sizeBytes: 4000,
        lineCount: 90,
        nonEmptyLineCount: 85,
        importCount: 0,
        exportCount: 1,
        functionCount: 1,
        componentCount: 1,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /jsx|too many|large|component|split|elements/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects missing loading state in async UI component", () => {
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

          return <section>{users.map((user) => <p key={user.id}>{user.name}</p>)}</section>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /loading|empty state|async|fetch|user experience|ux/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag async UI with loading and empty states", () => {
    const file = createFileContext({
      source: `
        "use client";

        import { useEffect, useState } from "react";

        export function UsersPanel() {
          const [users, setUsers] = useState<Array<{ id: string; name: string }>>([]);
          const [loading, setLoading] = useState(true);

          useEffect(() => {
            fetch("/api/users")
              .then((response) => response.json())
              .then(setUsers)
              .finally(() => setLoading(false));
          }, []);

          if (loading) return <p>Loading users...</p>;
          if (users.length === 0) return <p>No users found.</p>;

          return <section>{users.map((user) => <p key={user.id}>{user.name}</p>)}</section>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*loading|missing.*empty|async.*state/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects missing error state in async UI component", () => {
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

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /error state|error handling|async|fetch|ux/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects missing key in mapped JSX elements", () => {
    const file = createFileContext({
      source: `
        export function UserList({ users }: { users: Array<{ id: string; name: string }> }) {
          return (
            <ul>
              {users.map((user) => (
                <li>{user.name}</li>
              ))}
            </ul>
          );
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /key|map|list|react|missing/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag mapped JSX elements with stable key", () => {
    const file = createFileContext({
      source: `
        export function UserList({ users }: { users: Array<{ id: string; name: string }> }) {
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

    const findings = runUiRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*key|key.*missing/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not run UI rules on non JSX TypeScript files", () => {
    const file = createFileContext({
      filePath: "src/lib/add.ts",
      relativePath: "src/lib/add.ts",
      extension: ".ts",
      source: `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
      content: `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["TypeScript source"],
      },
      isClientFile: false,
      isServerFile: false,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("does not run UI rules on ignored files", () => {
    const file = createFileContext({
      isIgnored: true,
      source: `
        export function BadButton() {
          return <button><svg /></button>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("does not run UI rules on generated files unless included", () => {
    const file = createFileContext({
      isGenerated: true,
      source: `
        export function GeneratedButton() {
          return <button><svg /></button>;
        }
      `,
    });

    expect(
      runUiRules({
        files: [file],
        includeGenerated: false,
      }),
    ).toEqual([]);

    expect(
      runUiRules({
        files: [file],
        includeGenerated: true,
      }).length,
    ).toBeGreaterThan(0);
  });

  test("does not run UI rules on unsupported asset files", () => {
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

    const findings = runUiRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("detects UI source paths", () => {
    expect(isUiSourcePath("src/app/page.tsx")).toBe(true);
    expect(isUiSourcePath("src/components/Card.tsx")).toBe(true);
    expect(isUiSourcePath("src/components/Card.jsx")).toBe(true);
    expect(isUiSourcePath("tests/components/Card.test.tsx")).toBe(true);

    expect(isUiSourcePath("src/lib/add.ts")).toBe(false);
    expect(isUiSourcePath("public/logo.png")).toBe(false);
    expect(isUiSourcePath("dist/app.min.js")).toBe(false);
    expect(isUiSourcePath("node_modules/react/index.js")).toBe(false);
  });

  test("creates UI rule context", () => {
    const file = createFileContext();

    const context = createUiRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: ["U-001"],
      disabledRuleIds: ["U-002"],
      includeGenerated: true,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["U-001"]);
    expect(context.disabledRuleIds).toEqual(["U-002"]);
    expect(context.includeGenerated).toBe(true);
  });

  test("normalizes UI rule context", () => {
    const file = createFileContext({
      filePath: "./src\\components\\Hero.tsx",
      relativePath: "./src\\components\\Hero.tsx",
    });

    const context = normalizeUiRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" U-001 ", "", "U-001"],
      disabledRuleIds: [" U-002 ", ""],
      includeGenerated: false,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["U-001"]);
    expect(context.disabledRuleIds).toEqual(["U-002"]);
    expect(context.includeGenerated).toBe(false);
  });

  test("hasUiRule checks registered UI rules", () => {
    const firstRule = UI_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(hasUiRule(firstRule.id)).toBe(true);
    expect(hasUiRule("missing-rule")).toBe(false);
  });

  test("gets UI rule by id", () => {
    const firstRule = UI_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(getUiRuleById(firstRule.id)?.id).toBe(firstRule.id);
    expect(getUiRuleById("missing-rule")).toBeUndefined();
  });

  test("registered UI rules have stable required fields", () => {
    expect(UI_QUALITY_RULES.length).toBeGreaterThan(0);

    for (const rule of UI_QUALITY_RULES) {
      expect(rule.id).toMatch(/^[A-Z]-\d{3}$/);
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.category.length).toBeGreaterThan(0);
      expect(["critical", "warning", "info"]).toContain(rule.defaultSeverity);
      expect(typeof rule.detect).toBe("function");
    }
  });

  test("can enable only one UI rule", () => {
    const accessibleButtonRule = UI_QUALITY_RULES.find((rule) =>
      /button|accessible|label|aria/i.test(`${rule.id} ${rule.name}`),
    );

    expect(accessibleButtonRule).toBeDefined();

    const file = createFileContext({
      source: `
        export function IconButton() {
          return <button><svg /></button>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
      enabledRuleIds: [accessibleButtonRule!.id],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.ruleId === accessibleButtonRule!.id)).toBe(
      true,
    );
  });

  test("can disable a UI rule", () => {
    const accessibleButtonRule = UI_QUALITY_RULES.find((rule) =>
      /button|accessible|label|aria/i.test(`${rule.id} ${rule.name}`),
    );

    expect(accessibleButtonRule).toBeDefined();

    const file = createFileContext({
      source: `
        export function IconButton() {
          return <button><svg /></button>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
      disabledRuleIds: [accessibleButtonRule!.id],
    });

    expect(findings.some((finding) => finding.ruleId === accessibleButtonRule!.id)).toBe(
      false,
    );
  });

  test("gets UI rule summary", () => {
    const findings = runUiRules({
      files: [
        createFileContext({
          source: `
            export function IconButton() {
              return <button><svg /></button>;
            }
          `,
        }),
      ],
    });

    const summary = getUiRuleSummary({
      rules: UI_QUALITY_RULES,
      findings,
    });

    expect(summary.totalRules).toBe(UI_QUALITY_RULES.length);
    expect(summary.enabledRules).toBeGreaterThan(0);
    expect(summary.findingsProduced).toBe(findings.length);
    expect(summary.criticalFindings).toBeGreaterThanOrEqual(0);
    expect(summary.warningFindings).toBeGreaterThanOrEqual(0);
    expect(summary.infoFindings).toBeGreaterThanOrEqual(0);
  });

  test("dedupes findings from repeated UI rule execution", () => {
    const file = createFileContext({
      source: `
        export function IconButton() {
          return <button><svg /></button>;
        }
      `,
    });

    const first = runUiRules({
      files: [file],
    });

    const second = runUiRules({
      files: [file],
    });

    expect(second.map((finding) => finding.fingerprint).sort()).toEqual(
      first.map((finding) => finding.fingerprint).sort(),
    );
  });

  test("findings include useful location and recommendation", () => {
    const findings = runUiRules({
      files: [
        createFileContext({
          source: `
            export function IconButton() {
              return <button><svg /></button>;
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

  test("handles broken JSX source without crashing", () => {
    const file = createFileContext({
      filePath: "src/components/Broken.tsx",
      relativePath: "src/components/Broken.tsx",
      source: `
        export function Broken() {
          return <button><svg />
        }
      `,
      errors: ["Parse error"],
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(Array.isArray(findings)).toBe(true);
  });

  test("handles empty files list", () => {
    expect(runUiRules({ files: [] })).toEqual([]);
    expect(detectUiFindings({ files: [] })).toEqual([]);
  });

  test("handles Windows paths in UI findings", () => {
    const file = createFileContext({
      filePath: "src\\components\\IconButton.tsx",
      relativePath: "src\\components\\IconButton.tsx",
      source: `
        export function IconButton() {
          return <button><svg /></button>;
        }
      `,
    });

    const findings = runUiRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.every((finding) =>
        finding.filePath.includes("src/components/IconButton.tsx"),
      ),
    ).toBe(true);
  });

  test("does not mutate input files", () => {
    const file = createFileContext({
      filePath: "src\\components\\IconButton.tsx",
      relativePath: "src\\components\\IconButton.tsx",
      source: `
        export function IconButton() {
          return <button><svg /></button>;
        }
      `,
    });

    const files = [file];

    const findings = runUiRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(file.filePath).toBe("src\\components\\IconButton.tsx");
    expect(file.relativePath).toBe("src\\components\\IconButton.tsx");
    expect(files).toEqual([file]);
  });
});