import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runQualityScan } from "@procli/quality/run-quality-scan";

function createTempRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "procli-x004-nodenext-"));

  mkdirSync(join(root, "src/core"), { recursive: true });
  mkdirSync(join(root, "src/api"), { recursive: true });
  mkdirSync(join(root, "examples"), { recursive: true });
  mkdirSync(join(root, "tests/core"), { recursive: true });

  writeFileSync(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "x004-nodenext-import-resolution-contract",
        type: "module",
        scripts: {
          build: "tsc -p tsconfig.json",
          test: "vitest run",
          typecheck: "tsc --noEmit",
          check: "npm run typecheck && npm run test",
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
          module: "NodeNext",
          moduleResolution: "NodeNext",
          target: "ES2022",
          strict: true,
        },
        include: ["src/**/*.ts", "tests/**/*.ts"],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, "src/core/result.ts"),
    `
export type Result<T> = { ok: true; value: T } | { ok: false; error: Error };

export function ok<T>(value: T): Result<T> {
  return { ok: true, value };
}
`,
  );

  writeFileSync(
    join(root, "src/core/user-service.ts"),
    `
import { ok, type Result } from "./result.js";

export interface UserRecord {
  id: string;
}

export class UserService {
  findUser(id: string): Result<UserRecord> {
    return ok({ id });
  }
}
`,
  );

  writeFileSync(
    join(root, "src/api/public-api.ts"),
    `
import { UserService } from "../core/user-service.js";

const service = new UserService();

export function getUser(id: string) {
  return service.findUser(id);
}
`,
  );

  writeFileSync(
    join(root, "examples/basic-usage.ts"),
    `
import { getUser } from "../src/api/public-api.js";

getUser("u1");
`,
  );

  writeFileSync(
    join(root, "tests/core/user-service.test.ts"),
    `
import { describe, expect, it } from "vitest";
import { UserService } from "../../src/core/user-service.js";

describe("UserService", () => {
  it("finds a user", () => {
    const result = new UserService().findUser("u1");
    expect(result.ok).toBe(true);
  });
});
`,
  );

  return root;
}

describe("X-004 NodeNext import resolution contract", () => {
  it("does not mark TypeScript files as orphaned when imported through NodeNext .js specifiers", async () => {
    const root = createTempRepo();

    const result = await runQualityScan({
      rootPath: root,
      includeRawFindings: true,
    });

    const x004Findings = result.findings.filter((finding) => finding.ruleId === "X-004");
    const x004Files = x004Findings.map((finding) => finding.file);

    expect(x004Files).not.toContain("src/core/result.ts");
    expect(x004Files).not.toContain("src/core/user-service.ts");
    expect(x004Files).not.toContain("src/api/public-api.ts");
    expect(x004Files).not.toContain("examples/basic-usage.ts");
  });
});
