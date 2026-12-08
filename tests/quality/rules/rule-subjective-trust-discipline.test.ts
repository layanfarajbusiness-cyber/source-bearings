import { describe, expect, test } from "vitest";

import { runMaintainabilityRules } from "@procli/quality/rules/maintainability";
import { runUiRules } from "@procli/quality/rules/ui";
import { runTypescriptRules } from "@procli/quality/rules/typescript";
import { runCrossFileRules } from "@procli/quality/rules/cross-file";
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
      functionCount: (source.match(/\bfunction\b|=>/g) ?? []).length,
      componentCount: /<[A-Za-z]/.test(source) ? 1 : 0,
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

/**
 * The E-rules read parsed files, the same shape the scan pipeline hands them.
 * Tests that start from a FileContext have to supply both views.
 */
function runTypescriptRulesOn(file: FileContext) {
  return runTypescriptRules({
    files: [file],
    parsedFiles: [
      {
        ok: true,
        filePath: file.filePath,
        language: file.extension === ".tsx" ? "tsx" : "typescript",
        source: file.source,
      },
    ] as never,
  });
}

function hasRule(findings: Array<{ ruleId?: string; title?: string; message?: string; ruleName?: string }>, ruleId: string): boolean {
  return findings.some((finding) => finding.ruleId === ruleId);
}

function hasText(findings: Array<{ ruleId?: string; title?: string; message?: string; ruleName?: string }>, pattern: RegExp): boolean {
  return findings.some((finding) =>
    pattern.test(`${finding.ruleId ?? ""} ${finding.ruleName ?? ""} ${finding.title ?? ""} ${finding.message ?? ""}`),
  );
}

describe("subjective rule trust discipline", () => {
  describe("M-004 mixed responsibilities", () => {
    test("positive: flags component mixing fetch, state, forms, and rendering", () => {
      const file = createFileContext({
        filePath: "src/components/UserAdminPanel.tsx",
        source: `
          "use client";

          import { useEffect, useState } from "react";

          export function UserAdminPanel() {
            const [users, setUsers] = useState([]);
            const [name, setName] = useState("");
            const [role, setRole] = useState("user");

            useEffect(() => {
              fetch("/api/users")
                .then((response) => response.json())
                .then(setUsers);
            }, []);

            async function saveUser() {
              await fetch("/api/users", {
                method: "POST",
                body: JSON.stringify({ name, role }),
              });
            }

            return (
              <section>
                <form onSubmit={saveUser}>
                  <input value={name} onChange={(event) => setName(event.target.value)} />
                  <select value={role} onChange={(event) => setRole(event.target.value)}>
                    <option value="user">User</option>
                    <option value="admin">Admin</option>
                  </select>
                  <button type="submit">Save</button>
                </form>
                <ul>
                  {users.map((user: any) => (
                    <li key={user.id}>{user.name}</li>
                  ))}
                </ul>
              </section>
            );
          }
        `,
      });

      const findings = runMaintainabilityRules({ files: [file] });

      expect(hasRule(findings, "M-004") || hasText(findings, /mixed responsibilities|too many responsibilities/i)).toBe(true);
    });

    test("negative: does not flag small presentational component", () => {
      const file = createFileContext({
        filePath: "src/components/UserCard.tsx",
        source: `
          type UserCardProps = {
            name: string;
            email: string;
          };

          export function UserCard({ name, email }: UserCardProps) {
            return (
              <article>
                <h2>{name}</h2>
                <p>{email}</p>
              </article>
            );
          }
        `,
      });

      const findings = runMaintainabilityRules({ files: [file] });

      expect(hasRule(findings, "M-004")).toBe(false);
    });

    test("edge: does not punish a component that only composes child components", () => {
      const file = createFileContext({
        filePath: "src/features/dashboard/DashboardPage.tsx",
        source: `
          import { Header } from "./Header";
          import { MetricsGrid } from "./MetricsGrid";
          import { ActivityFeed } from "./ActivityFeed";

          export function DashboardPage() {
            return (
              <main>
                <Header />
                <MetricsGrid />
                <ActivityFeed />
              </main>
            );
          }
        `,
      });

      const findings = runMaintainabilityRules({ files: [file] });

      expect(hasRule(findings, "M-004")).toBe(false);
    });
  });

  describe("B-007/B-008 async UI states", () => {
    test("positive: flags async UI with no loading or error state", () => {
      const file = createFileContext({
        filePath: "src/components/OrdersPanel.tsx",
        source: `
          "use client";

          import { useEffect, useState } from "react";

          export function OrdersPanel() {
            const [orders, setOrders] = useState([]);

            useEffect(() => {
              fetch("/api/orders")
                .then((response) => response.json())
                .then(setOrders);
            }, []);

            return (
              <ul>
                {orders.map((order: any) => (
                  <li key={order.id}>{order.name}</li>
                ))}
              </ul>
            );
          }
        `,
      });

      const findings = runUiRules({ files: [file] });

      expect(hasRule(findings, "B-007") || hasRule(findings, "B-008") || hasText(findings, /loading|error/i)).toBe(true);
    });

    test("negative: does not flag async UI with explicit loading and error state", () => {
      const file = createFileContext({
        filePath: "src/components/OrdersPanel.tsx",
        source: `
          "use client";

          import { useEffect, useState } from "react";

          export function OrdersPanel() {
            const [orders, setOrders] = useState([]);
            const [isLoading, setIsLoading] = useState(true);
            const [error, setError] = useState<string | null>(null);

            useEffect(() => {
              fetch("/api/orders")
                .then((response) => response.json())
                .then(setOrders)
                .catch(() => setError("Could not load orders"))
                .finally(() => setIsLoading(false));
            }, []);

            if (isLoading) return <p>Loading orders...</p>;
            if (error) return <p role="alert">{error}</p>;

            return (
              <ul>
                {orders.map((order: { id: string; name: string }) => (
                  <li key={order.id}>{order.name}</li>
                ))}
              </ul>
            );
          }
        `,
      });

      const findings = runUiRules({ files: [file] });

      expect(hasRule(findings, "B-007")).toBe(false);
      expect(hasRule(findings, "B-008")).toBe(false);
    });

    test("edge: does not flag server component that awaits data before rendering", () => {
      const file = createFileContext({
        filePath: "src/app/orders/page.tsx",
        isClientFile: false,
        isServerFile: true,
        source: `
          async function getOrders(): Promise<Array<{ id: string; name: string }>> {
            return [];
          }

          export default async function OrdersPage() {
            const orders = await getOrders();

            return (
              <ul>
                {orders.map((order) => (
                  <li key={order.id}>{order.name}</li>
                ))}
              </ul>
            );
          }
        `,
      });

      const findings = runUiRules({ files: [file] });

      expect(hasRule(findings, "B-007")).toBe(false);
      expect(hasRule(findings, "B-008")).toBe(false);
    });
  });

  describe("E-004/E-013 TypeScript API trust", () => {
    test("positive: flags untyped API response and public function missing explicit types", () => {
      const file = createFileContext({
        filePath: "src/lib/api.ts",
        extension: ".ts",
        isClientFile: false,
        source: `
          export async function getUsers() {
            const response = await fetch("/api/users");
            return response.json();
          }
        `,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "lib",
          runtime: "shared",
          language: "typescript",
          reasons: ["api helper"],
        },
      });

      const findings = runTypescriptRulesOn(file);

      expect(hasRule(findings, "E-004") || hasText(findings, /api response|response.*type|json/i)).toBe(true);
      expect(hasRule(findings, "E-013") || hasText(findings, /public function|explicit types|return type/i)).toBe(true);
    });

    test("negative: does not flag typed API response helper", () => {
      const file = createFileContext({
        filePath: "src/lib/api.ts",
        extension: ".ts",
        isClientFile: false,
        source: `
          type User = {
            id: string;
            name: string;
          };

          export async function getUsers(): Promise<User[]> {
            const response = await fetch("/api/users");
            const data = (await response.json()) as User[];
            return data;
          }
        `,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "lib",
          runtime: "shared",
          language: "typescript",
          reasons: ["typed api helper"],
        },
      });

      const findings = runTypescriptRulesOn(file);

      expect(hasRule(findings, "E-013")).toBe(false);
    });

    test("edge: allows explicitly typed pure exported utility", () => {
      const file = createFileContext({
        filePath: "src/lib/calculate-total.ts",
        extension: ".ts",
        source: `
          export function calculateTotal(items: Array<{ price: number; quantity: number }>): number {
            return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
          }
        `,
        classification: {
          role: "utility",
          roles: ["utility"],
          layer: "lib",
          runtime: "shared",
          language: "typescript",
          reasons: ["pure utility"],
        },
      });

      const findings = runTypescriptRulesOn(file);

      expect(hasRule(findings, "E-013")).toBe(false);
    });
  });

  describe("X-002/X-005 cross-file trust", () => {
    test("positive: flags duplicated utility logic across files", () => {
      const files = [
        createFileContext({
          filePath: "src/lib/format-user.ts",
          extension: ".ts",
          source: `
            export function formatUserName(name: string): string {
              return name.trim().toLowerCase();
            }
          `,
          classification: {
            role: "utility",
            roles: ["utility"],
            layer: "lib",
            runtime: "shared",
            language: "typescript",
            reasons: ["utility"],
          },
        }),
        createFileContext({
          filePath: "src/features/users/format-user.ts",
          extension: ".ts",
          source: `
            export function formatUserName(name: string): string {
              return name.trim().toLowerCase();
            }
          `,
          classification: {
            role: "utility",
            roles: ["utility"],
            layer: "features",
            runtime: "shared",
            language: "typescript",
            reasons: ["utility"],
          },
        }),
      ];

      const findings = runCrossFileRules({ files });

      expect(hasRule(findings, "X-002") || hasText(findings, /duplicate utility|duplicated logic|shared utility/i)).toBe(true);
    });

    test("negative: does not flag similar names with different behavior", () => {
      const files = [
        createFileContext({
          filePath: "src/lib/format-user.ts",
          extension: ".ts",
          source: `
            export function formatUserName(name: string): string {
              return name.trim().toLowerCase();
            }
          `,
        }),
        createFileContext({
          filePath: "src/features/users/format-display-name.ts",
          extension: ".ts",
          source: `
            export function formatDisplayName(first: string, last: string): string {
              return [first, last].filter(Boolean).join(" ");
            }
          `,
        }),
      ];

      const findings = runCrossFileRules({ files });

      expect(hasRule(findings, "X-002")).toBe(false);
    });

    test("positive: flags component importing API route directly", () => {
      const files = [
        createFileContext({
          filePath: "src/components/UserList.tsx",
          source: `
            import { GET } from "../app/api/users/route";

            export function UserList() {
              return <button onClick={() => GET()}>Load</button>;
            }
          `,
        }),
        createFileContext({
          filePath: "src/app/api/users/route.ts",
          extension: ".ts",
          isApiFile: true,
          isRouteFile: true,
          isClientFile: false,
          isServerFile: true,
          source: `
            export async function GET() {
              return Response.json([]);
            }
          `,
          classification: {
            role: "api",
            roles: ["api"],
            layer: "app",
            runtime: "server",
            language: "typescript",
            reasons: ["route handler"],
          },
        }),
      ];

      const findings = runCrossFileRules({ files });

      expect(hasRule(findings, "X-005") || hasText(findings, /component imports api route|api route directly/i)).toBe(true);
    });

    test("edge: allows component calling API over fetch instead of importing route handler", () => {
      const files = [
        createFileContext({
          filePath: "src/components/UserList.tsx",
          source: `
            export function UserList() {
              async function loadUsers() {
                await fetch("/api/users");
              }

              return <button onClick={loadUsers}>Load</button>;
            }
          `,
        }),
        createFileContext({
          filePath: "src/app/api/users/route.ts",
          extension: ".ts",
          isApiFile: true,
          isRouteFile: true,
          isClientFile: false,
          isServerFile: true,
          source: `
            export async function GET() {
              return Response.json([]);
            }
          `,
        }),
      ];

      const findings = runCrossFileRules({ files });

      expect(hasRule(findings, "X-005")).toBe(false);
    });
  });
});
