import { describe, expect, test } from "vitest";
import { join } from "node:path";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";

import { runQualityScan } from "@procli/quality/run-quality-scan";

async function createTempProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "procli-whole-project-"));

  await mkdir(join(root, "src", "app", "dashboard"), { recursive: true });
  await mkdir(join(root, "src", "app", "api", "users"), { recursive: true });
  await mkdir(join(root, "src", "features", "users", "components"), { recursive: true });
  await mkdir(join(root, "src", "features", "users", "server"), { recursive: true });
  await mkdir(join(root, "src", "features", "users", "lib"), { recursive: true });
  await mkdir(join(root, "src", "shared", "ui"), { recursive: true });

  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "whole-project-analysis-fixture",
        scripts: {
          test: "vitest",
          build: "next build",
          lint: "eslint .",
          typecheck: "tsc --noEmit",
        },
        dependencies: {
          next: "15.0.0",
          react: "19.0.0",
          "react-dom": "19.0.0",
        },
        devDependencies: {
          typescript: "5.0.0",
          vitest: "latest",
        },
      },
      null,
      2,
    ),
  );

  await writeFile(
    join(root, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "@/*": ["src/*"],
            "@features/*": ["src/features/*"],
            "@ui/*": ["src/shared/ui/*"],
          },
          strict: true,
          noImplicitAny: true,
          strictNullChecks: true,
        },
      },
      null,
      2,
    ),
  );

  await writeFile(join(root, "README.md"), "# Whole project analysis fixture\n");
  await writeFile(join(root, ".gitignore"), "node_modules\n.next\ndist\ncoverage\n.env\n");

  await writeFile(
    join(root, "src", "features", "users", "server", "load-users.ts"),
    `
      import "server-only";

      export async function loadUsers(): Promise<Array<{ id: string; name: string }>> {
        return [{ id: "1", name: "Samir" }];
      }
    `,
  );

  await writeFile(
    join(root, "src", "features", "users", "server", "index.ts"),
    `
      export { loadUsers } from "./load-users";
    `,
  );

  await writeFile(
    join(root, "src", "features", "users", "index.ts"),
    `
      export { loadUsers } from "./server";
    `,
  );

  await writeFile(
    join(root, "src", "features", "users", "components", "UsersClient.tsx"),
    `
      "use client";

      import { loadUsers } from "@features/users";

      export function UsersClient(): JSX.Element {
        void loadUsers();

        return <section>Users</section>;
      }
    `,
  );

  await writeFile(
    join(root, "src", "app", "dashboard", "page.tsx"),
    `
      import { UsersClient } from "@/features/users/components/UsersClient";

      export default function DashboardPage(): JSX.Element {
        return <UsersClient />;
      }
    `,
  );

  await writeFile(
    join(root, "src", "app", "api", "users", "route.ts"),
    `
      import { loadUsers } from "@/features/users/server";

      export async function GET(): Promise<Response> {
        const users = await loadUsers();
        return Response.json(users);
      }
    `,
  );

  await writeFile(
    join(root, "src", "features", "users", "lib", "format-user.ts"),
    `
      export function formatUserName(name: string): string {
        return name.trim().toLowerCase();
      }
    `,
  );

  return root;
}

describe("whole-project analysis contract", () => {
  test("resolves tsconfig aliases through barrels and detects client/server boundary leaks", async () => {
    const root = await createTempProject();

    try {
      const report = await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: root,
        options: {
          failOn: "none",
        },
      });

      const ids = report.findings.map((finding) => finding.ruleId);
      expect(ids).toEqual(
        expect.arrayContaining([
          "X-006",
        ]),
      );

      expect(
        report.findings.some((finding) =>
          /client|server|barrel|boundary|server-only/i.test(
            `${finding.ruleId} ${finding.title} ${finding.message} ${finding.recommendation}`,
          ),
        ),
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("does not mark routed pages, API routes, and alias-imported files as orphaned", async () => {
    const root = await createTempProject();

    try {
      const report = await runQualityScan({
        rootPath: root,
        options: {
          failOn: "none",
        },
      });

      const orphanFindings = report.findings.filter((finding) => finding.ruleId === "X-004");

      expect(
        orphanFindings.some((finding) =>
          /dashboard\/page\.tsx|api\/users\/route\.ts|UsersClient\.tsx|load-users\.ts/.test(
            finding.filePath,
          ),
        ),
      ).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
