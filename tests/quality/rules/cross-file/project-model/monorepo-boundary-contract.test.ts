import { describe, expect, test } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { runQualityScan } from "@procli/quality/run-quality-scan";

async function createMonorepoBoundaryProject(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "procli-monorepo-boundary-"));

  await mkdir(join(root, "apps", "web", "src", "app"), { recursive: true });
  await mkdir(join(root, "apps", "admin", "src", "lib"), { recursive: true });
  await mkdir(join(root, "packages", "ui", "src"), { recursive: true });

  await writeFile(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "monorepo-boundary-fixture",
        private: true,
        workspaces: ["apps/*", "packages/*"],
        scripts: {
          test: "vitest",
          typecheck: "tsc --noEmit"
        },
        devDependencies: {
          typescript: "5.0.0",
          vitest: "latest"
        }
      },
      null,
      2,
    ),
  );

  await writeFile(join(root, ".gitignore"), "node_modules\ndist\ncoverage\n");

  await writeFile(
    join(root, "apps", "web", "src", "app", "page.tsx"),
    `
      import { adminSecret } from "../../../admin/src/lib/admin-secret";
      import { Button } from "../../../../packages/ui/src/button";

      export default function Page(): JSX.Element {
        console.log(adminSecret);
        return <Button />;
      }
    `,
  );

  await writeFile(
    join(root, "apps", "admin", "src", "lib", "admin-secret.ts"),
    `
      export const adminSecret = "admin-only";
    `,
  );

  await writeFile(
    join(root, "packages", "ui", "src", "button.tsx"),
    `
      export function Button(): JSX.Element {
        return <button>OK</button>;
      }
    `,
  );

  await writeFile(
    join(root, "packages", "ui", "src", "leaky-admin-import.ts"),
    `
      import { adminSecret } from "../../../apps/admin/src/lib/admin-secret";

      export const leakedAdminSecret = adminSecret;
    `,
  );

  return root;
}

describe("monorepo package boundary contract", () => {
  test("whole-project scan reports app-to-app package boundary violations with X-010", async () => {
    const root = await createMonorepoBoundaryProject();

    try {
      const report = await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: root,
        options: {
          failOn: "none",
        },
      });

      const boundaryFindings = report.findings.filter(
        (finding) => finding.ruleId === "X-010",
      );

      expect(boundaryFindings.length).toBeGreaterThan(0);

      expect(
        boundaryFindings.some((finding) =>
          /apps\/web\/src\/app\/page\.tsx/.test(finding.filePath) &&
          /apps\/admin\/src\/lib\/admin-secret\.ts/.test(
            `${finding.problem ?? ""} ${finding.evidence?.join(" ") ?? ""} ${finding.relatedFiles?.join(" ") ?? ""}`,
          ),
        ),
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("whole-project scan reports package-to-app dependency violations with X-010", async () => {
    const root = await createMonorepoBoundaryProject();

    try {
      const report = await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: root,
        options: {
          failOn: "none",
        },
      });

      const boundaryFindings = report.findings.filter(
        (finding) => finding.ruleId === "X-010",
      );

      expect(
        boundaryFindings.some((finding) =>
          /packages\/ui\/src\/leaky-admin-import\.ts/.test(finding.filePath) &&
          /apps\/admin\/src\/lib\/admin-secret\.ts/.test(
            `${finding.problem ?? ""} ${finding.evidence?.join(" ") ?? ""} ${finding.relatedFiles?.join(" ") ?? ""}`,
          ),
        ),
      ).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("whole-project scan allows app-to-shared-package imports", async () => {
    const root = await createMonorepoBoundaryProject();

    try {
      const report = await runQualityScan({
        includeRaw: true,
        includeRawFindings: true,
        rootPath: root,
        options: {
          failOn: "none",
        },
      });

      const boundaryFindings = report.findings.filter(
        (finding) => finding.ruleId === "X-010",
      );

      expect(
        boundaryFindings.some((finding) =>
          /apps\/web\/src\/app\/page\.tsx/.test(finding.filePath) &&
          /packages\/ui\/src\/button\.tsx/.test(
            `${finding.problem ?? ""} ${finding.evidence?.join(" ") ?? ""} ${finding.relatedFiles?.join(" ") ?? ""}`,
          ),
        ),
      ).toBe(false);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
