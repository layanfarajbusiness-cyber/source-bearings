import { describe, expect, test } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { runQualityScan } from "@procli/quality/run-quality-scan";

async function createDuplicateTypeShapeProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "procli-type-shape-"));

  await mkdir(join(root, "src", "app", "api", "users"), { recursive: true });
  await mkdir(join(root, "src", "features", "users"), { recursive: true });

  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "type-shape-fixture",
        scripts: {
          test: "vitest",
          typecheck: "tsc --noEmit",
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

  await writeFile(join(root, ".gitignore"), "node_modules\ndist\ncoverage\n");

  await writeFile(
    join(root, "src", "features", "users", "user.types.ts"),
    `
      export interface UserDto {
        id: string;
        name: string;
        email?: string;
      }
    `,
  );

  await writeFile(
    join(root, "src", "app", "api", "users", "route.ts"),
    `
      export type UserResponse = {
        email?: string;
        name: string;
        id: string;
      };

      export async function GET(): Promise<Response> {
        return Response.json([]);
      }
    `,
  );

  return root;
}

describe("type shape map contract", () => {
  test("whole-project scan reports duplicated exported type shapes with X-012", async () => {
    const root = await createDuplicateTypeShapeProject();

    try {
      const report = await runQualityScan({
        
        includeRaw: true,
        includeRawFindings: true,rootPath: root,
        options: {
          failOn: "none",
        },
      });

      const typeShapeFindings = report.findings.filter(
        (finding) => finding.ruleId === "X-012",
      );

      expect(typeShapeFindings.length).toBeGreaterThan(0);

      expect(
        typeShapeFindings.some((finding) =>
          /src\/features\/users\/user\.types\.ts|src\/app\/api\/users\/route\.ts/.test(
            `${finding.filePath} ${finding.relatedFiles?.join(" ") ?? ""}`,
          ),
        ),
      ).toBe(true);

      expect(
        typeShapeFindings.some((finding) =>
          /UserDto|UserResponse|Signature/i.test(
            `${finding.problem ?? ""} ${finding.evidence?.join(" ") ?? ""}`,
          ),
        ),
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
