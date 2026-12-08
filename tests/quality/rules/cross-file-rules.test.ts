import { describe, expect, test } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  CROSS_FILE_QUALITY_RULES,
  createCrossFileRuleContext,
  detectCrossFileQualityFindings,
  getCrossFileRuleById,
  getCrossFileRuleSummary,
  hasCrossFileRule,
  normalizeCrossFileRuleContext,
  runCrossFileRules,
} from "@procli/quality/rules/cross-file";
import type { FileContext } from "@procli/quality/context/file-context";

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: overrides.filePath ?? "src/app/page.tsx",
    absolutePath:
      overrides.absolutePath ?? "/repo/procli/src/app/page.tsx",
    relativePath: overrides.relativePath ?? "src/app/page.tsx",
    extension: overrides.extension ?? ".tsx",
    status: overrides.status ?? "ready",
    source:
      overrides.source ??
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    content:
      overrides.content ??
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    classification: overrides.classification ?? {
      role: "page",
      roles: ["page"],
      layer: "app",
      runtime: "server",
      language: "typescript-react",
      reasons: ["Next.js app page"],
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
    isClientFile: overrides.isClientFile ?? false,
    isServerFile: overrides.isServerFile ?? true,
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

describe("cross-file-rules", () => {
  test("detects duplicate component definitions across files", () => {
    const files = [
      createFileContext({
        filePath: "src/components/Hero.tsx",
        relativePath: "src/components/Hero.tsx",
        source: `
          export function Hero() {
            return <section>Hero</section>;
          }
        `,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "components",
          runtime: "client",
          language: "typescript-react",
          reasons: ["React component"],
        },
        isClientFile: true,
        isServerFile: false,
      }),
      createFileContext({
        filePath: "src/features/home/Hero.tsx",
        relativePath: "src/features/home/Hero.tsx",
        source: `
          export function Hero() {
            return <section>Hero</section>;
          }
        `,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "features",
          runtime: "client",
          language: "typescript-react",
          reasons: ["React component"],
        },
        isClientFile: true,
        isServerFile: false,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) =>
        /duplicate|same component|repeated|Hero/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects duplicate utility functions across files", () => {
    const files = [
      createFileContext({
        filePath: "src/lib/format-user.ts",
        relativePath: "src/lib/format-user.ts",
        extension: ".ts",
        source: `
          export function formatUserName(name: string): string {
            return name.trim().toLowerCase();
          }
        `,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "lib",
          runtime: "shared",
          language: "typescript",
          reasons: ["utility function"],
        },
      }),
      createFileContext({
        filePath: "src/features/users/format-user.ts",
        relativePath: "src/features/users/format-user.ts",
        extension: ".ts",
        source: `
          export function formatUserName(name: string): string {
            return name.trim().toLowerCase();
          }
        `,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "features",
          runtime: "shared",
          language: "typescript",
          reasons: ["utility function"],
        },
      }),
    ];

    const findings = detectCrossFileQualityFindings({
      files,
    });

    expect(
      findings.some((finding) =>
        /duplicate|copy|formatUserName|shared utility/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects circular imports between files", () => {
    const files = [
      createFileContext({
        filePath: "src/lib/a.ts",
        relativePath: "src/lib/a.ts",
        extension: ".ts",
        source: `
          import { b } from "./b";

          export const a = b + 1;
        `,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "lib",
          runtime: "shared",
          language: "typescript",
          reasons: ["module"],
        },
      }),
      createFileContext({
        filePath: "src/lib/b.ts",
        relativePath: "src/lib/b.ts",
        extension: ".ts",
        source: `
          import { a } from "./a";

          export const b = a + 1;
        `,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "lib",
          runtime: "shared",
          language: "typescript",
          reasons: ["module"],
        },
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /cycle|circular|import|dependency/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects deep circular import chain", () => {
    const files = [
      createFileContext({
        filePath: "src/domain/user.ts",
        relativePath: "src/domain/user.ts",
        extension: ".ts",
        source: `
          import { createUser } from "../application/create-user";

          export type User = {
            id: string;
          };

          export const userFactory = createUser;
        `,
      }),
      createFileContext({
        filePath: "src/application/create-user.ts",
        relativePath: "src/application/create-user.ts",
        extension: ".ts",
        source: `
          import { saveUser } from "../infrastructure/user-repository";

          export function createUser() {
            return saveUser();
          }
        `,
      }),
      createFileContext({
        filePath: "src/infrastructure/user-repository.ts",
        relativePath: "src/infrastructure/user-repository.ts",
        extension: ".ts",
        source: `
          import type { User } from "../domain/user";

          export function saveUser(): User {
            return { id: "1" };
          }
        `,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /cycle|circular|dependency|domain|application|infrastructure/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects orphan source file that is never imported or routed", () => {
    const files = [
      createFileContext({
        filePath: "src/app/page.tsx",
        relativePath: "src/app/page.tsx",
        source: `
          import { Hero } from "../components/Hero";

          export default function Page() {
            return <Hero />;
          }
        `,
      }),
      createFileContext({
        filePath: "src/components/Hero.tsx",
        relativePath: "src/components/Hero.tsx",
        source: `
          export function Hero() {
            return <section>Hero</section>;
          }
        `,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "components",
          runtime: "client",
          language: "typescript-react",
          reasons: ["React component"],
        },
      }),
      createFileContext({
        filePath: "src/lib/dead-helper.ts",
        relativePath: "src/lib/dead-helper.ts",
        extension: ".ts",
        source: `
          export function deadHelper() {
            return true;
          }
        `,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "lib",
          runtime: "shared",
          language: "typescript",
          reasons: ["utility"],
        },
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /orphan|unused|not imported|dead-helper|dead code/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag app routes and pages as orphan files", () => {
    const files = [
      createFileContext({
        filePath: "src/app/page.tsx",
        relativePath: "src/app/page.tsx",
        classification: {
          role: "page",
          roles: ["page"],
          layer: "app",
          runtime: "server",
          language: "typescript-react",
          reasons: ["Next.js page"],
        },
      }),
      createFileContext({
        filePath: "src/app/api/health/route.ts",
        relativePath: "src/app/api/health/route.ts",
        extension: ".ts",
        source: `
          export async function GET() {
            return Response.json({ ok: true });
          }
        `,
        classification: {
          role: "route_handler",
          roles: ["route_handler", "api_route"],
          layer: "app",
          runtime: "server",
          language: "typescript",
          reasons: ["Next.js route handler"],
        },
        isRouteFile: true,
        isApiFile: true,
      }),
      createFileContext({
        filePath: "scripts/audit/repo-hygiene.mjs",
        relativePath: "scripts/audit/repo-hygiene.mjs",
        extension: ".mjs",
        source: `
          export async function main() {
            return true;
          }
        `,
        classification: {
          role: "script",
          roles: ["script"],
          layer: "scripts",
          runtime: "node",
          language: "javascript",
          reasons: ["standalone script"],
        },
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /orphan|unused|not imported/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not flag package script entrypoints or type-only contracts as orphan files", () => {
    const files = [
      createFileContext({
        filePath: "package.json",
        relativePath: "package.json",
        extension: ".json",
        source: JSON.stringify({
          scripts: {
            "server:dev": "ts-node server/src/http/dev-server.ts",
            start: "node dist-server/server/src/http/dev-server.js",
          },
        }),
        classification: {
          role: "config",
          roles: ["config"],
          layer: "root",
          runtime: "node",
          language: "json",
          reasons: ["package manifest"],
        },
      }),
      createFileContext({
        filePath: "server/src/http/dev-server.ts",
        relativePath: "server/src/http/dev-server.ts",
        extension: ".ts",
        source: `
          export async function main() {
            return true;
          }
        `,
        classification: {
          role: "script",
          roles: ["script"],
          layer: "server",
          runtime: "node",
          language: "typescript",
          reasons: ["package script entrypoint"],
        },
      }),
      createFileContext({
        filePath: "server/src/database/database-store-contract.ts",
        relativePath: "server/src/database/database-store-contract.ts",
        extension: ".ts",
        source: `
          import type { UserRecord } from "../types/server-records";

          export type CreateUserInput = {
            email: string;
          };

          export type DatabaseStoreContract = {
            createUser(input: CreateUserInput): Promise<UserRecord>;
          };
        `,
        classification: {
          role: "type",
          roles: ["type"],
          layer: "server",
          runtime: "shared",
          language: "typescript",
          reasons: ["type contract"],
        },
      }),
      createFileContext({
        filePath: "server/src/types/server-records.ts",
        relativePath: "server/src/types/server-records.ts",
        extension: ".ts",
        source: `
          export type UserRecord = {
            id: string;
          };
        `,
        classification: {
          role: "type",
          roles: ["type"],
          layer: "server",
          runtime: "shared",
          language: "typescript",
          reasons: ["type contract"],
        },
      }),
    ];

    const findings = runCrossFileRules({
      files,
      enabledRuleIds: ["X-004"],
    });

    expect(
      findings.some((finding) =>
        /orphan|unused|not imported/i.test(`${finding.title} ${finding.message}`),
      ),
    ).toBe(false);
  });

  test("detects component importing from API route directly", () => {
    const files = [
      createFileContext({
        filePath: "src/components/UserPanel.tsx",
        relativePath: "src/components/UserPanel.tsx",
        source: `
          "use client";

          import { POST } from "../app/api/users/route";

          export function UserPanel() {
            return <button onClick={() => POST(new Request("/api/users"))}>Save</button>;
          }
        `,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "components",
          runtime: "client",
          language: "typescript-react",
          reasons: ["client component"],
        },
        isClientFile: true,
        isServerFile: false,
      }),
      createFileContext({
        filePath: "src/app/api/users/route.ts",
        relativePath: "src/app/api/users/route.ts",
        extension: ".ts",
        source: `
          export async function POST(request: Request) {
            return Response.json(await request.json());
          }
        `,
        classification: {
          role: "route_handler",
          roles: ["route_handler", "api_route"],
          layer: "app",
          runtime: "server",
          language: "typescript",
          reasons: ["route handler"],
        },
        isApiFile: true,
        isRouteFile: true,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /api route|route handler|client|boundary|import/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects server-only module imported into client component through barrel file", () => {
    const files = [
      createFileContext({
        filePath: "src/components/ProfileCard.tsx",
        relativePath: "src/components/ProfileCard.tsx",
        source: `
          "use client";

          import { getUserFromCookies } from "../server";

          export function ProfileCard() {
            return <section>{String(getUserFromCookies())}</section>;
          }
        `,
        isClientFile: true,
        isServerFile: false,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "components",
          runtime: "client",
          language: "typescript-react",
          reasons: ["client component"],
        },
      }),
      createFileContext({
        filePath: "src/server/index.ts",
        relativePath: "src/server/index.ts",
        extension: ".ts",
        source: `
          export { getUserFromCookies } from "./auth";
        `,
        isServerFile: true,
        isClientFile: false,
        classification: {
          role: "barrel",
          roles: ["barrel"],
          layer: "server",
          runtime: "server",
          language: "typescript",
          reasons: ["server barrel"],
        },
      }),
      createFileContext({
        filePath: "src/server/auth.ts",
        relativePath: "src/server/auth.ts",
        extension: ".ts",
        source: `
          import { cookies } from "next/headers";

          export function getUserFromCookies() {
            return cookies().get("user");
          }
        `,
        isServerFile: true,
        isClientFile: false,
        classification: {
          role: "service",
          roles: ["service"],
          layer: "server",
          runtime: "server",
          language: "typescript",
          reasons: ["server helper"],
        },
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /server-only|client|boundary|barrel|next\/headers|cookies/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects feature layer importing from app layer", () => {
    const files = [
      createFileContext({
        filePath: "src/features/users/UserList.tsx",
        relativePath: "src/features/users/UserList.tsx",
        source: `
          import Page from "../../app/users/page";

          export function UserList() {
            return <Page />;
          }
        `,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "features",
          runtime: "client",
          language: "typescript-react",
          reasons: ["feature component"],
        },
      }),
      createFileContext({
        filePath: "src/app/users/page.tsx",
        relativePath: "src/app/users/page.tsx",
        source: `
          export default function Page() {
            return <main>Users</main>;
          }
        `,
        classification: {
          role: "page",
          roles: ["page"],
          layer: "app",
          runtime: "server",
          language: "typescript-react",
          reasons: ["page"],
        },
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /architecture|layer|feature|app|dependency direction/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag valid app importing from feature layer", () => {
    const files = [
      createFileContext({
        filePath: "src/app/users/page.tsx",
        relativePath: "src/app/users/page.tsx",
        source: `
          import { UserList } from "../../features/users/UserList";

          export default function Page() {
            return <UserList />;
          }
        `,
      }),
      createFileContext({
        filePath: "src/features/users/UserList.tsx",
        relativePath: "src/features/users/UserList.tsx",
        source: `
          export function UserList() {
            return <section>Users</section>;
          }
        `,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "features",
          runtime: "client",
          language: "typescript-react",
          reasons: ["feature component"],
        },
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /feature.*import.*app|dependency direction|invalid layer/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects duplicated validation schemas across API routes", () => {
    const files = [
      createFileContext({
        filePath: "src/app/api/users/route.ts",
        relativePath: "src/app/api/users/route.ts",
        extension: ".ts",
        source: `
          import { z } from "zod";

          const UserSchema = z.object({
            name: z.string(),
            email: z.string().email(),
          });

          export async function POST(request: Request) {
            const body = UserSchema.parse(await request.json());
            return Response.json(body);
          }
        `,
        isApiFile: true,
        isRouteFile: true,
      }),
      createFileContext({
        filePath: "src/app/api/admin/users/route.ts",
        relativePath: "src/app/api/admin/users/route.ts",
        extension: ".ts",
        source: `
          import { z } from "zod";

          const UserSchema = z.object({
            name: z.string(),
            email: z.string().email(),
          });

          export async function POST(request: Request) {
            const body = UserSchema.parse(await request.json());
            return Response.json(body);
          }
        `,
        isApiFile: true,
        isRouteFile: true,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /duplicate|schema|validation|zod|shared/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects inconsistent environment variable access patterns", () => {
    const files = [
      createFileContext({
        filePath: "src/lib/env.ts",
        relativePath: "src/lib/env.ts",
        extension: ".ts",
        source: `
          export const DATABASE_URL = process.env.DATABASE_URL;
        `,
      }),
      createFileContext({
        filePath: "src/lib/db.ts",
        relativePath: "src/lib/db.ts",
        extension: ".ts",
        source: `
          export const dbUrl = process.env["DATABASE_URL"];
        `,
      }),
      createFileContext({
        filePath: "src/app/api/health/route.ts",
        relativePath: "src/app/api/health/route.ts",
        extension: ".ts",
        source: `
          export async function GET() {
            return Response.json({
              hasDb: Boolean(process.env.DATABASE_URL),
            });
          }
        `,
        isApiFile: true,
        isRouteFile: true,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /environment|env|process\.env|centralize|inconsistent/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag centralized environment access only", () => {
    const files = [
      createFileContext({
        filePath: "src/lib/env.ts",
        relativePath: "src/lib/env.ts",
        extension: ".ts",
        source: `
          export const env = {
            databaseUrl: process.env.DATABASE_URL,
          };
        `,
      }),
      createFileContext({
        filePath: "src/lib/db.ts",
        relativePath: "src/lib/db.ts",
        extension: ".ts",
        source: `
          import { env } from "./env";

          export const dbUrl = env.databaseUrl;
        `,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(
      findings.some((finding) =>
        /environment|process\.env|centralize|inconsistent/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not run cross-file rules on ignored files only", () => {
    const files = [
      createFileContext({
        filePath: "src/lib/a.ts",
        relativePath: "src/lib/a.ts",
        extension: ".ts",
        isIgnored: true,
        source: `
          import { b } from "./b";
          export const a = b;
        `,
      }),
      createFileContext({
        filePath: "src/lib/b.ts",
        relativePath: "src/lib/b.ts",
        extension: ".ts",
        isIgnored: true,
        source: `
          import { a } from "./a";
          export const b = a;
        `,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(findings).toEqual([]);
  });

  test("does not run cross-file rules on generated files unless included", () => {
    const files = [
      createFileContext({
        filePath: "src/generated/a.ts",
        relativePath: "src/generated/a.ts",
        extension: ".ts",
        isGenerated: true,
        source: `
          import { b } from "./b";
          export const a = b;
        `,
      }),
      createFileContext({
        filePath: "src/generated/b.ts",
        relativePath: "src/generated/b.ts",
        extension: ".ts",
        isGenerated: true,
        source: `
          import { a } from "./a";
          export const b = a;
        `,
      }),
    ];

    expect(
      runCrossFileRules({
        files,
        includeGenerated: false,
      }),
    ).toEqual([]);

    expect(
      runCrossFileRules({
        files,
        includeGenerated: true,
      }).length,
    ).toBeGreaterThan(0);
  });

  test("creates cross-file rule context", () => {
    const file = createFileContext();

    const context = createCrossFileRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: ["X-001"],
      disabledRuleIds: ["X-002"],
      includeGenerated: true,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["X-001"]);
    expect(context.disabledRuleIds).toEqual(["X-002"]);
    expect(context.includeGenerated).toBe(true);
  });

  test("normalizes cross-file rule context", () => {
    const file = createFileContext({
      filePath: "./src\\app\\page.tsx",
      relativePath: "./src\\app\\page.tsx",
    });

    const context = normalizeCrossFileRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" X-001 ", "", "X-001"],
      disabledRuleIds: [" X-002 ", ""],
      includeGenerated: false,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["X-001"]);
    expect(context.disabledRuleIds).toEqual(["X-002"]);
    expect(context.includeGenerated).toBe(false);
  });

  test("hasCrossFileRule checks registered cross-file rules", () => {
    const firstRule = CROSS_FILE_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(hasCrossFileRule(firstRule.id)).toBe(true);
    expect(hasCrossFileRule("missing-rule")).toBe(false);
  });

  test("gets cross-file rule by id", () => {
    const firstRule = CROSS_FILE_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(getCrossFileRuleById(firstRule.id)?.id).toBe(firstRule.id);
    expect(getCrossFileRuleById("missing-rule")).toBeUndefined();
  });

  test("registered cross-file rules have stable required fields", () => {
    expect(CROSS_FILE_QUALITY_RULES.length).toBeGreaterThan(0);

    for (const rule of CROSS_FILE_QUALITY_RULES) {
      expect(rule.id).toMatch(/^[A-Z]-\d{3}$/);
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.category.length).toBeGreaterThan(0);
      expect(["critical", "warning", "info"]).toContain(rule.defaultSeverity);
      expect(typeof rule.detect).toBe("function");
    }
  });

  test("can enable only one cross-file rule", () => {
    const cycleRule = CROSS_FILE_QUALITY_RULES.find((rule) =>
      /cycle|circular|dependency/i.test(`${rule.id} ${rule.name}`),
    );

    expect(cycleRule).toBeDefined();

    const files = [
      createFileContext({
        filePath: "src/lib/a.ts",
        relativePath: "src/lib/a.ts",
        extension: ".ts",
        source: `
          import { b } from "./b";
          export const a = b;
        `,
      }),
      createFileContext({
        filePath: "src/lib/b.ts",
        relativePath: "src/lib/b.ts",
        extension: ".ts",
        source: `
          import { a } from "./a";
          export const b = a;
        `,
      }),
    ];

    const findings = runCrossFileRules({
      files,
      enabledRuleIds: [cycleRule!.id],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.ruleId === cycleRule!.id)).toBe(
      true,
    );
  });

  test("can disable a cross-file rule", () => {
    const cycleRule = CROSS_FILE_QUALITY_RULES.find((rule) =>
      /cycle|circular|dependency/i.test(`${rule.id} ${rule.name}`),
    );

    expect(cycleRule).toBeDefined();

    const files = [
      createFileContext({
        filePath: "src/lib/a.ts",
        relativePath: "src/lib/a.ts",
        extension: ".ts",
        source: `
          import { b } from "./b";
          export const a = b;
        `,
      }),
      createFileContext({
        filePath: "src/lib/b.ts",
        relativePath: "src/lib/b.ts",
        extension: ".ts",
        source: `
          import { a } from "./a";
          export const b = a;
        `,
      }),
    ];

    const findings = runCrossFileRules({
      files,
      disabledRuleIds: [cycleRule!.id],
    });

    expect(findings.some((finding) => finding.ruleId === cycleRule!.id)).toBe(
      false,
    );
  });

  test("gets cross-file rule summary", () => {
    const findings = runCrossFileRules({
      files: [
        createFileContext({
          filePath: "src/lib/a.ts",
          relativePath: "src/lib/a.ts",
          extension: ".ts",
          source: `
            import { b } from "./b";
            export const a = b;
          `,
        }),
        createFileContext({
          filePath: "src/lib/b.ts",
          relativePath: "src/lib/b.ts",
          extension: ".ts",
          source: `
            import { a } from "./a";
            export const b = a;
          `,
        }),
      ],
    });

    const summary = getCrossFileRuleSummary({
      rules: CROSS_FILE_QUALITY_RULES,
      findings,
    });

    expect(summary.totalRules).toBe(CROSS_FILE_QUALITY_RULES.length);
    expect(summary.enabledRules).toBeGreaterThan(0);
    expect(summary.findingsProduced).toBe(findings.length);
    expect(summary.criticalFindings).toBeGreaterThanOrEqual(0);
    expect(summary.warningFindings).toBeGreaterThanOrEqual(0);
    expect(summary.infoFindings).toBeGreaterThanOrEqual(0);
  });

  test("dedupes findings from repeated cross-file rule execution", () => {
    const files = [
      createFileContext({
        filePath: "src/lib/a.ts",
        relativePath: "src/lib/a.ts",
        extension: ".ts",
        source: `
          import { b } from "./b";
          export const a = b;
        `,
      }),
      createFileContext({
        filePath: "src/lib/b.ts",
        relativePath: "src/lib/b.ts",
        extension: ".ts",
        source: `
          import { a } from "./a";
          export const b = a;
        `,
      }),
    ];

    const first = runCrossFileRules({
      files,
    });

    const second = runCrossFileRules({
      files,
    });

    expect(second.map((finding) => finding.fingerprint).sort()).toEqual(
      first.map((finding) => finding.fingerprint).sort(),
    );
  });

  test("findings include useful location and recommendation", () => {
    const findings = runCrossFileRules({
      files: [
        createFileContext({
          filePath: "src/lib/a.ts",
          relativePath: "src/lib/a.ts",
          extension: ".ts",
          source: `
            import { b } from "./b";
            export const a = b;
          `,
        }),
        createFileContext({
          filePath: "src/lib/b.ts",
          relativePath: "src/lib/b.ts",
          extension: ".ts",
          source: `
            import { a } from "./a";
            export const b = a;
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
    const files = [
      createFileContext({
        filePath: "src/lib/broken-a.ts",
        relativePath: "src/lib/broken-a.ts",
        extension: ".ts",
        source: `
          import { brokenB } from "./broken-b";

          export function brokenA( {
            return brokenB;
        `,
        errors: ["Parse error"],
      }),
      createFileContext({
        filePath: "src/lib/broken-b.ts",
        relativePath: "src/lib/broken-b.ts",
        extension: ".ts",
        source: `
          import { brokenA } from "./broken-a";

          export const brokenB =
        `,
        errors: ["Parse error"],
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(Array.isArray(findings)).toBe(true);
  });

  test("handles empty files list", () => {
    expect(runCrossFileRules({ files: [] })).toEqual([]);
    expect(detectCrossFileQualityFindings({ files: [] })).toEqual([]);
  });

  test("handles Windows paths in cross-file findings", () => {
    const files = [
      createFileContext({
        filePath: "src\\lib\\a.ts",
        relativePath: "src\\lib\\a.ts",
        extension: ".ts",
        source: `
          import { b } from "./b";
          export const a = b;
        `,
      }),
      createFileContext({
        filePath: "src\\lib\\b.ts",
        relativePath: "src\\lib\\b.ts",
        extension: ".ts",
        source: `
          import { a } from "./a";
          export const b = a;
        `,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.every((finding) =>
        finding.filePath.includes("src/lib/"),
      ),
    ).toBe(true);
  });

  test("does not mutate input files", () => {
    const file = createFileContext({
      filePath: "src\\lib\\a.ts",
      relativePath: "src\\lib\\a.ts",
      extension: ".ts",
      source: `
        import { b } from "./b";
        export const a = b;
      `,
    });

    const files = [
      file,
      createFileContext({
        filePath: "src\\lib\\b.ts",
        relativePath: "src\\lib\\b.ts",
        extension: ".ts",
        source: `
          import { a } from "./a";
          export const b = a;
        `,
      }),
    ];

    const findings = runCrossFileRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(file.filePath).toBe("src\\lib\\a.ts");
    expect(file.relativePath).toBe("src\\lib\\a.ts");
    expect(files[0]).toBe(file);
  });

  test("X-004 detects a normal disconnected implementation file", () => {
    const findings = runCrossFileRules({
      files: [
        createFileContext({
          filePath: "src/index.ts",
          relativePath: "src/index.ts",
          extension: ".ts",
          source: `import { used } from "./used"; export const app = used;`,
          classification: { role: "service", roles: ["service"], layer: "src", runtime: "shared", language: "typescript", reasons: [] },
        }),
        createFileContext({
          filePath: "src/used.ts",
          relativePath: "src/used.ts",
          extension: ".ts",
          source: `export const used = "ok";`,
          classification: { role: "service", roles: ["service"], layer: "src", runtime: "shared", language: "typescript", reasons: [] },
        }),
        createFileContext({
          filePath: "src/unused-feature.ts",
          relativePath: "src/unused-feature.ts",
          extension: ".ts",
          source: `export function runUnusedFeature() { return "unused"; }`,
          classification: { role: "service", roles: ["service"], layer: "src", runtime: "shared", language: "typescript", reasons: [] },
        }),
      ],
    });

    expect(findings.some((finding) => finding.ruleId === "X-004" && finding.filePath === "src/unused-feature.ts")).toBe(true);
  });

  test("X-004 does not report package manifest entrypoints", () => {
    const root = mkdtempSync(path.join(tmpdir(), "procli-x004-package-"));

    try {
      writeFileSync(
        path.join(root, "package.json"),
        JSON.stringify({
          main: "lib/command.js",
          module: "dist/module-entry.js",
          types: "dist/types/public-contract.d.ts",
          bin: { tool: "lib/command.js" },
          exports: {
            ".": "./src/index.ts",
            "./feature": "./src/feature-entry.ts",
          },
          files: ["dist/types/public-contract.d.ts"],
          scripts: {
            start: "node lib/command.js",
            "report:quality": "node scripts/generate-quality-report.js",
          },
        }),
        "utf8",
      );

      const findings = runCrossFileRules({
        rootPath: root,
        files: [
          createFileContext({
            filePath: "lib/command.js",
            relativePath: "lib/command.js",
            extension: ".js",
            source: `module.exports = { run() { return "ok"; } };`,
          }),
          createFileContext({
            filePath: "src/index.ts",
            relativePath: "src/index.ts",
            extension: ".ts",
            source: `export const publicApi = true;`,
          }),
          createFileContext({
            filePath: "src/feature-entry.ts",
            relativePath: "src/feature-entry.ts",
            extension: ".ts",
            source: `export const feature = true;`,
          }),
          createFileContext({
            filePath: "src/module-entry.ts",
            relativePath: "src/module-entry.ts",
            extension: ".ts",
            source: `export const moduleEntry = true;`,
          }),
          createFileContext({
            filePath: "src/types/public-contract.ts",
            relativePath: "src/types/public-contract.ts",
            extension: ".ts",
            source: `export interface PublicContract { id: string }`,
          }),
          createFileContext({
            filePath: "scripts/generate-quality-report.js",
            relativePath: "scripts/generate-quality-report.js",
            extension: ".js",
            source: `module.exports = function generate() { return true; };`,
          }),
        ],
      });

      expect(findings.some((finding) => finding.ruleId === "X-004")).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("X-004 respects CLI command entrypoints, dynamic runtime references, and real orphan source", () => {
    const root = mkdtempSync(path.join(tmpdir(), "procli-x004-dynamic-"));

    try {
      writeFileSync(
        path.join(root, "package.json"),
        JSON.stringify({
          bin: { tool: "src/commands/run.ts" },
          scripts: { "generate:evidence": "tsx reports/build-evidence.ts" },
        }),
        "utf8",
      );

      const findings = runCrossFileRules({
        rootPath: root,
        files: [
          createFileContext({
            filePath: "src/index.ts",
            relativePath: "src/index.ts",
            extension: ".ts",
            source: `export async function boot() { return import("./features/lazy-feature"); }`,
            classification: { role: "service", roles: ["service"], layer: "src", runtime: "shared", language: "typescript", reasons: [] },
          }),
          createFileContext({
            filePath: "src/features/lazy-feature.ts",
            relativePath: "src/features/lazy-feature.ts",
            extension: ".ts",
            source: `export const lazyFeature = true;`,
            classification: { role: "service", roles: ["service"], layer: "src", runtime: "shared", language: "typescript", reasons: [] },
          }),
          createFileContext({
            filePath: "src/commands/run.ts",
            relativePath: "src/commands/run.ts",
            extension: ".ts",
            source: `export function run() { return "ok"; }`,
            classification: { role: "service", roles: ["service"], layer: "src", runtime: "shared", language: "typescript", reasons: [] },
          }),
          createFileContext({
            filePath: "reports/build-evidence.ts",
            relativePath: "reports/build-evidence.ts",
            extension: ".ts",
            source: `export function buildEvidence() { return "report"; }`,
            classification: { role: "service", roles: ["service"], layer: "reports", runtime: "node", language: "typescript", reasons: [] },
          }),
          createFileContext({
            filePath: "src/unused-implementation.ts",
            relativePath: "src/unused-implementation.ts",
            extension: ".ts",
            source: `export function unusedImplementation() { return "unused"; }`,
            classification: { role: "service", roles: ["service"], layer: "src", runtime: "shared", language: "typescript", reasons: [] },
          }),
        ],
      });

      expect(findings.some((finding) => finding.ruleId === "X-004" && finding.filePath === "src/features/lazy-feature.ts")).toBe(false);
      expect(findings.some((finding) => finding.ruleId === "X-004" && finding.filePath === "src/commands/run.ts")).toBe(false);
      expect(findings.some((finding) => finding.ruleId === "X-004" && finding.filePath === "reports/build-evidence.ts")).toBe(false);
      expect(findings.some((finding) => finding.ruleId === "X-004" && finding.filePath === "src/unused-implementation.ts")).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("X-004 ignores convention, generated, test, demo, and type-test files", () => {
    const findings = runCrossFileRules({
      files: [
        createFileContext({
          filePath: "src/index.ts",
          relativePath: "src/index.ts",
          extension: ".ts",
          source: `export const app = true;`,
        }),
        createFileContext({
          filePath: "src/app/users/page.tsx",
          relativePath: "src/app/users/page.tsx",
          extension: ".tsx",
          source: `export default function Page() { return <main>Users</main>; }`,
          classification: { role: "page", roles: ["page"], layer: "app", runtime: "server", language: "typescript-react", reasons: [] },
        }),
        createFileContext({
          filePath: "src/app/api/users/route.ts",
          relativePath: "src/app/api/users/route.ts",
          extension: ".ts",
          source: `export async function GET() { return Response.json({ ok: true }); }`,
          isApiFile: true,
          isRouteFile: true,
          classification: { role: "api_route", roles: ["api_route"], layer: "api", runtime: "server", language: "typescript", reasons: [] },
        }),
        createFileContext({
          filePath: "src/app/users/template.tsx",
          relativePath: "src/app/users/template.tsx",
          extension: ".tsx",
          source: `export default function Template({ children }: { children: React.ReactNode }) { return children; }`,
          classification: { role: "page", roles: ["page"], layer: "app", runtime: "server", language: "typescript-react", reasons: [] },
        }),
        createFileContext({
          filePath: "src/pages/_app.tsx",
          relativePath: "src/pages/_app.tsx",
          extension: ".tsx",
          source: `export default function App({ Component, pageProps }: any) { return <Component {...pageProps} />; }`,
          classification: { role: "page", roles: ["page"], layer: "pages", runtime: "server", language: "typescript-react", reasons: [] },
        }),
        createFileContext({
          filePath: "test-d/index.test-d.ts",
          relativePath: "test-d/index.test-d.ts",
          extension: ".ts",
          source: `export type TypeTest = string;`,
          isTestFile: true,
        }),
        createFileContext({
          filePath: "src/components/Button.stories.tsx",
          relativePath: "src/components/Button.stories.tsx",
          extension: ".tsx",
          source: `export const Primary = {};`,
        }),
        createFileContext({
          filePath: "examples/demo.ts",
          relativePath: "examples/demo.ts",
          extension: ".ts",
          source: `export const demo = true;`,
        }),
        createFileContext({
          filePath: "generated/client.ts",
          relativePath: "generated/client.ts",
          extension: ".ts",
          source: `export type Generated = { id: string };`,
          isGenerated: true,
        }),
      ],
      includeGenerated: false,
    });

    expect(findings.some((finding) => finding.ruleId === "X-004")).toBe(false);
  });
});
