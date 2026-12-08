import { describe, expect, test } from "vitest";

import { runMaintainabilityRules } from "@procli/quality/rules/maintainability";
import { runUiRules } from "@procli/quality/rules/ui";
import { runTestingRules } from "@procli/quality/rules/testing";
import type { FileContext } from "@procli/quality/context/file-context";

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  const source =
    overrides.source ??
    `
      export function Example() {
        return <section>Example</section>;
      }
    `;

  return {
    filePath: overrides.filePath ?? "src/components/Example.tsx",
    absolutePath: overrides.absolutePath ?? `/repo/${overrides.filePath ?? "src/components/Example.tsx"}`,
    relativePath: overrides.relativePath ?? overrides.filePath ?? "src/components/Example.tsx",
    extension: overrides.extension ?? ".tsx",
    status: overrides.status ?? "ready",
    source,
    content: overrides.content ?? source,
    classification: overrides.classification ?? {
      role: "component",
      roles: ["component"],
      layer: "components",
      runtime: "client",
      language: "typescript-react",
      reasons: ["React component"],
    },
    metrics: overrides.metrics ?? {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: (source.match(/\bimport\b/g) ?? []).length,
      exportCount: (source.match(/\bexport\b/g) ?? []).length,
      functionCount: (source.match(/\bfunction\b/g) ?? []).length,
      componentCount: source.includes("return <") || source.includes("return (") ? 1 : 0,
      hookCount: (source.match(/\buse[A-Z]\w*\s*\(/g) ?? []).length,
      typeShapeCount: (source.match(/\btype\b|\binterface\b/g) ?? []).length,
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

function hasRule(findings: Array<{ ruleId?: string }>, ruleId: string): boolean {
  return findings.some((finding) => finding.ruleId === ruleId);
}

describe("rule false-positive / false-negative discipline", () => {
  describe("M-001 overly large source file", () => {
    test("positive: flags genuinely huge implementation file", () => {
      const source = Array.from(
        { length: 430 },
        (_, index) => `export function helper${index}() { return ${index}; }`,
      ).join("\n");

      const findings = runMaintainabilityRules({
        files: [
          createFileContext({
            filePath: "src/lib/huge-service.ts",
            relativePath: "src/lib/huge-service.ts",
            extension: ".ts",
            source,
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
              lineCount: 430,
              nonEmptyLineCount: 430,
              importCount: 0,
              exportCount: 430,
              functionCount: 430,
              componentCount: 0,
              hookCount: 0,
              typeShapeCount: 0,
            },
          }),
        ],
      });

      expect(hasRule(findings, "M-001")).toBe(true);
    });

    test("negative: does not flag small focused source file", () => {
      const source = `
        export function formatPrice(value: number): string {
          return new Intl.NumberFormat("en", {
            style: "currency",
            currency: "USD",
          }).format(value);
        }
      `;

      const findings = runMaintainabilityRules({
        files: [
          createFileContext({
            filePath: "src/lib/format-price.ts",
            relativePath: "src/lib/format-price.ts",
            extension: ".ts",
            source,
            classification: {
              role: "utility",
              roles: ["utility"],
              layer: "lib",
              runtime: "shared",
              language: "typescript",
              reasons: ["small utility"],
            },
          }),
        ],
      });

      expect(hasRule(findings, "M-001")).toBe(false);
    });

    test("edge: does not punish large registry-style file", () => {
      const source = Array.from(
        { length: 430 },
        (_, index) => `  item${index}: "value-${index}",`,
      ).join("\n");

      const findings = runMaintainabilityRules({
        files: [
          createFileContext({
            filePath: "src/config/feature-registry.ts",
            relativePath: "src/config/feature-registry.ts",
            extension: ".ts",
            source: `export const FEATURE_REGISTRY = {\n${source}\n};`,
            classification: {
              role: "config",
              roles: ["config"],
              layer: "config",
              runtime: "shared",
              language: "typescript",
              reasons: ["stable registry file"],
            },
            metrics: {
              sizeBytes: source.length,
              lineCount: 432,
              nonEmptyLineCount: 432,
              importCount: 0,
              exportCount: 1,
              functionCount: 0,
              componentCount: 0,
              hookCount: 0,
              typeShapeCount: 0,
            },
          }),
        ],
      });

      expect(hasRule(findings, "M-001")).toBe(false);
    });
  });

  describe("B-015 accessibility risk elements", () => {
    test("positive: flags clickable div used as an action", () => {
      const findings = runUiRules({
        files: [
          createFileContext({
            source: `
              export function CardAction() {
                return <div onClick={() => alert("open")}>Open details</div>;
              }
            `,
          }),
        ],
      });

      expect(hasRule(findings, "B-015") || hasRule(findings, "U-004")).toBe(true);
    });

    test("negative: does not flag semantic button with visible text", () => {
      const findings = runUiRules({
        files: [
          createFileContext({
            source: `
              export function CardAction() {
                return <button type="button">Open details</button>;
              }
            `,
          }),
        ],
      });

      expect(hasRule(findings, "B-015")).toBe(false);
      expect(hasRule(findings, "U-004")).toBe(false);
    });

    test("edge: does not flag decorative svg inside labelled icon button", () => {
      const findings = runUiRules({
        files: [
          createFileContext({
            source: `
              export function CloseButton() {
                return (
                  <button type="button" aria-label="Close dialog">
                    <svg aria-hidden="true" />
                  </button>
                );
              }
            `,
          }),
        ],
      });

      expect(hasRule(findings, "B-015")).toBe(false);
      expect(hasRule(findings, "U-001")).toBe(false);
    });
  });

  describe("B-007/B-008 async UI state", () => {
    test("positive: flags async UI without loading or error state", () => {
      const findings = runUiRules({
        files: [
          createFileContext({
            source: `
              export function UsersPanel() {
                const users = fetch("/api/users").then((response) => response.json());

                return <section>{String(users)}</section>;
              }
            `,
          }),
        ],
      });

      expect(hasRule(findings, "B-007") || hasRule(findings, "U-014")).toBe(true);
      expect(hasRule(findings, "B-008") || hasRule(findings, "U-015")).toBe(true);
    });

    test("negative: does not flag async UI with explicit loading and error states", () => {
      const findings = runUiRules({
        files: [
          createFileContext({
            source: `
              export function UsersPanel({
                isLoading,
                error,
                users,
              }: {
                isLoading: boolean;
                error: Error | null;
                users: Array<{ id: string; name: string }>;
              }) {
                if (isLoading) return <p>Loading users...</p>;
                if (error) return <p role="alert">Could not load users.</p>;

                return (
                  <section>
                    {users.map((user) => (
                      <article key={user.id}>{user.name}</article>
                    ))}
                  </section>
                );
              }
            `,
          }),
        ],
      });

      expect(hasRule(findings, "B-007")).toBe(false);
      expect(hasRule(findings, "B-008")).toBe(false);
      expect(hasRule(findings, "U-014")).toBe(false);
      expect(hasRule(findings, "U-015")).toBe(false);
    });
  });

  describe("T-001/T-002 testing trust", () => {
    test("positive: flags production source without matching test", () => {
      const findings = runTestingRules({
        files: [
          createFileContext({
            filePath: "src/lib/calculate-total.ts",
            relativePath: "src/lib/calculate-total.ts",
            extension: ".ts",
            isClientFile: false,
            source: `
              export function calculateTotal(items: number[]): number {
                return items.reduce((sum, item) => sum + item, 0);
              }
            `,
            classification: {
              role: "service",
              roles: ["service"],
              layer: "lib",
              runtime: "shared",
              language: "typescript",
              reasons: ["production source"],
            },
          }),
        ],
      });

      expect(hasRule(findings, "T-001")).toBe(true);
    });

    test("negative: does not flag production source when matching test exists", () => {
      const findings = runTestingRules({
        files: [
          createFileContext({
            filePath: "src/lib/calculate-total.ts",
            relativePath: "src/lib/calculate-total.ts",
            extension: ".ts",
            isClientFile: false,
            source: `
              export function calculateTotal(items: number[]): number {
                return items.reduce((sum, item) => sum + item, 0);
              }
            `,
            classification: {
              role: "service",
              roles: ["service"],
              layer: "lib",
              runtime: "shared",
              language: "typescript",
              reasons: ["production source"],
            },
          }),
          createFileContext({
            filePath: "tests/lib/calculate-total.test.ts",
            relativePath: "tests/lib/calculate-total.test.ts",
            extension: ".ts",
            isTestFile: true,
            isClientFile: false,
            source: `
              import { describe, expect, test } from "vitest";
              import { calculateTotal } from "../../src/lib/calculate-total";

              describe("calculateTotal", () => {
                test("adds item values", () => {
                  expect(calculateTotal([1, 2, 3])).toBe(6);
                });
              });
            `,
            classification: {
              role: "test",
              roles: ["test"],
              layer: "tests",
              runtime: "shared",
              language: "typescript",
              reasons: ["test file"],
            },
          }),
        ],
      });

      expect(hasRule(findings, "T-001")).toBe(false);
    });

    test("positive: flags placeholder test", () => {
      const findings = runTestingRules({
        files: [
          createFileContext({
            filePath: "tests/lib/calculate-total.test.ts",
            relativePath: "tests/lib/calculate-total.test.ts",
            extension: ".ts",
            isTestFile: true,
            isClientFile: false,
            source: `
              import { expect, test } from "vitest";

              test("placeholder", () => {
                expect(true).toBe(true);
              });
            `,
            classification: {
              role: "test",
              roles: ["test"],
              layer: "tests",
              runtime: "shared",
              language: "typescript",
              reasons: ["test file"],
            },
          }),
        ],
      });

      expect(hasRule(findings, "T-002")).toBe(true);
    });

    test("negative: does not flag meaningful assertion as placeholder", () => {
      const findings = runTestingRules({
        files: [
          createFileContext({
            filePath: "tests/lib/calculate-total.test.ts",
            relativePath: "tests/lib/calculate-total.test.ts",
            extension: ".ts",
            isTestFile: true,
            isClientFile: false,
            source: `
              import { expect, test } from "vitest";

              test("calculates a real total", () => {
                const result = [1, 2, 3].reduce((sum, item) => sum + item, 0);
                expect(result).toBe(6);
              });
            `,
            classification: {
              role: "test",
              roles: ["test"],
              layer: "tests",
              runtime: "shared",
              language: "typescript",
              reasons: ["test file"],
            },
          }),
        ],
      });

      expect(hasRule(findings, "T-002")).toBe(false);
    });
  });
});
