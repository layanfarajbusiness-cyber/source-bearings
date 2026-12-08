import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runQualityScan } from "@procli/quality/run-quality-scan";

function createApiBoundaryRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "procli-x004-api-boundary-"));

  mkdirSync(join(root, "src/api"), { recursive: true });
  mkdirSync(join(root, "tests"), { recursive: true });

  writeFileSync(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "x004-api-boundary-entrypoint-contract",
        type: "module",
        scripts: {
          build: "tsc -p tsconfig.json",
          test: "vitest run",
          typecheck: "tsc --noEmit",
        },
        devDependencies: {
          typescript: "^5.6.3",
          vitest: "^2.1.1",
        },
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "NodeNext",
          moduleResolution: "NodeNext",
          strict: true,
        },
        include: ["src/**/*.ts", "tests/**/*.ts"],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, "src/api/create-user.ts"),
    `
export async function createUserHandler(req: Request): Promise<Response> {
  const body = await req.json();

  return Response.json({
    id: "u1",
    email: body.email,
  });
}
`,
  );

  writeFileSync(
    join(root, "tests/create-user.test.ts"),
    `
import { describe, expect, it } from "vitest";

describe("api handler placeholder", () => {
  it("keeps the test runner wired", () => {
    expect(true).toBe(true);
  });
});
`,
  );

  return root;
}

describe("X-004 API boundary entrypoint contract", () => {
  it("does not mark exported API handler files as orphaned", async () => {
    const root = createApiBoundaryRepo();

    const result = await runQualityScan({
      rootPath: root,
      includeRawFindings: true,
    });

    const x004Files = result.findings
      .filter((finding) => finding.ruleId === "X-004")
      .map((finding) => finding.filePath ?? finding.file);

    expect(x004Files).not.toContain("src/api/create-user.ts");
  });
});
