import { describe, expect, test } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { runQualityScan } from "@procli/quality/run-quality-scan";

async function createAliasProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "procli-tsconfig-alias-"));

  await mkdir(join(root, "src", "app", "dashboard"), { recursive: true });
  await mkdir(join(root, "src", "domain", "users", "server"), { recursive: true });
  await mkdir(join(root, "src", "domain", "users", "components"), { recursive: true });
  await mkdir(join(root, "src", "shared", "ui"), { recursive: true });

  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "tsconfig-alias-fixture",
        scripts: {
          test: "vitest",
          build: "next build",
          typecheck: "tsc --noEmit"
        },
        dependencies: {
          next: "15.0.0",
          react: "19.0.0",
          "react-dom": "19.0.0"
        },
        devDependencies: {
          typescript: "5.0.0",
          vitest: "1.0.0"
        }
      },
      null,
      2
    )
  );

  await writeFile(
    join(root, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          baseUrl: ".",
          paths: {
            "@domain/*": ["src/domain/*"],
            "@ui/*": ["src/shared/ui/*"],
            "~/*": ["src/*"]
          },
          strict: true,
          noImplicitAny: true,
          strictNullChecks: true
        }
      },
      null,
      2
    )
  );

  await writeFile(join(root, ".gitignore"), "node_modules\n.next\ndist\ncoverage\n.env\n");
  await writeFile(join(root, "README.md"), "# Alias fixture\n");

  await writeFile(
    join(root, "src", "domain", "users", "server", "load-users.ts"),
    `
      import "server-only";

      export async function loadUsers(): Promise<Array<{ id: string }>> {
        return [{ id: "1" }];
      }
    `
  );

  await writeFile(
    join(root, "src", "domain", "users", "server", "index.ts"),
    `
      export { loadUsers } from "./load-users";
    `
  );

  await writeFile(
    join(root, "src", "domain", "users", "index.ts"),
    `
      export { loadUsers } from "./server";
    `
  );

  await writeFile(
    join(root, "src", "domain", "users", "components", "UsersClient.tsx"),
    `
      "use client";

      import { loadUsers } from "@domain/users";

      export function UsersClient(): JSX.Element {
        void loadUsers();
        return <section>Users</section>;
      }
    `
  );

  await writeFile(
    join(root, "src", "app", "dashboard", "page.tsx"),
    `
      import { UsersClient } from "@domain/users/components/UsersClient";

      export default function DashboardPage(): JSX.Element {
        return <UsersClient />;
      }
    `
  );

  return root;
}

describe("tsconfig path resolution contract", () => {
  test("whole-project scan resolves aliases declared in tsconfig paths", async () => {
    const root = await createAliasProject();

    try {
      const report = await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: root,
        options: {
          failOn: "none"
        }
      });

      const ids = report.findings.map((finding) => finding.ruleId);

      expect(ids).toEqual(expect.arrayContaining(["X-006"]));

      expect(
        report.findings.some((finding) =>
          finding.ruleId === "X-006" &&
          /server-only|barrel|client/i.test(
            `${finding.title} ${finding.problem} ${finding.recommendation}`
          )
        )
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
