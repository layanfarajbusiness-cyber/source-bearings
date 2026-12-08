import { describe, expect, test } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { runQualityScan } from "@procli/quality/run-quality-scan";

async function createApiCallerProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "procli-api-caller-map-"));

  await mkdir(join(root, "src", "app", "api", "users"), { recursive: true });
  await mkdir(join(root, "src", "features", "users", "components"), { recursive: true });
  await mkdir(join(root, "src", "features", "users", "api"), { recursive: true });

  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "api-caller-map-fixture",
        scripts: {
          test: "vitest",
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

  await writeFile(join(root, ".gitignore"), "node_modules\n.next\ndist\ncoverage\n");

  await writeFile(
    join(root, "src", "app", "api", "users", "route.ts"),
    `
      export async function GET(): Promise<Response> {
        return Response.json([{ id: "1" }]);
      }
    `,
  );

  await writeFile(
    join(root, "src", "features", "users", "components", "UsersClient.tsx"),
    `
      "use client";

      export async function UsersClient(): Promise<JSX.Element> {
        const response = await fetch("/api/users");
        const users = await response.json();

        return <section>{users.length}</section>;
      }
    `,
  );

  await writeFile(
    join(root, "src", "features", "users", "api", "users-client.ts"),
    `
      export async function loadUsers(): Promise<Array<{ id: string }>> {
        const response = await fetch("/api/users");
        return response.json();
      }
    `,
  );

  return root;
}

describe("api caller map contract", () => {
  test("whole-project scan maps frontend fetch callers to internal API routes", async () => {
    const root = await createApiCallerProject();

    try {
      const report = await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: root,
        options: {
          failOn: "none",
        },
      });

      const apiCallerFindings = report.findings.filter((finding) =>
        ["X-011"].includes(finding.ruleId),
      );

      expect(apiCallerFindings.length).toBeGreaterThan(0);

      expect(
        apiCallerFindings.some((finding) =>
          /UsersClient\.tsx/.test(finding.filePath) &&
          /\/api\/users/.test(
            `${finding.problem ?? ""} ${finding.evidence?.join(" ") ?? ""} ${finding.relatedFiles?.join(" ") ?? ""}`,
          ),
        ),
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
