import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { runQualityScan } from "@procli/quality/run-quality-scan";

const tempDirs: string[] = [];

function writeFile(root: string, relativePath: string, content: string): void {
  const fullPath = path.join(root, relativePath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content);
}

function makeTempProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "procli-monorepo-depth-"));
  tempDirs.push(root);

  writeFile(root, "package.json", JSON.stringify({
    name: "monorepo-depth-fixture",
    private: true,
    type: "module",
    workspaces: ["apps/*", "packages/*"],
    scripts: {
      build: "tsc -b",
      typecheck: "tsc -b --noEmit",
      test: "vitest run"
    },
    devDependencies: {
      typescript: "^5.9.3",
      vitest: "^4.1.6"
    }
  }, null, 2));

  writeFile(root, "tsconfig.json", JSON.stringify({
    files: [],
    references: [
      { path: "apps/web" },
      { path: "apps/admin" },
      { path: "packages/ui" },
      { path: "packages/shared" },
      { path: "packages/data" }
    ],
    compilerOptions: {
      strict: true,
      noImplicitAny: true,
      strictNullChecks: true
    }
  }, null, 2));

  writeFile(root, "apps/web/package.json", JSON.stringify({
    name: "@repo/web",
    type: "module",
    dependencies: {
      "@repo/ui": "workspace:*"
    }
  }, null, 2));

  writeFile(root, "apps/web/tsconfig.json", JSON.stringify({
    compilerOptions: {
      jsx: "react-jsx"
    }
  }, null, 2));

  writeFile(root, "apps/admin/tsconfig.json", JSON.stringify({
    compilerOptions: {
      strict: false
    }
  }, null, 2));

  writeFile(root, "packages/ui/tsconfig.json", JSON.stringify({
    compilerOptions: {
      jsx: "react-jsx"
    }
  }, null, 2));

  writeFile(root, "packages/shared/tsconfig.json", JSON.stringify({
    compilerOptions: {
      strict: false
    }
  }, null, 2));

  writeFile(root, "packages/data/tsconfig.json", JSON.stringify({
    compilerOptions: {
      strict: false
    }
  }, null, 2));

  writeFile(root, "apps/web/src/app/page.tsx", `
import { Button } from "@repo/ui";
import { deleteUser } from "@repo/admin/server";

export default function Page() {
  return <Button onClick={() => deleteUser("1")}>Delete</Button>;
}
`);

  writeFile(root, "apps/admin/package.json", JSON.stringify({
    name: "@repo/admin",
    type: "module"
  }, null, 2));

  writeFile(root, "apps/admin/src/server.ts", `
export function deleteUser(id: string) {
  return { ok: true, id };
}
`);

  writeFile(root, "packages/ui/package.json", JSON.stringify({
    name: "@repo/ui",
    type: "module",
    dependencies: {
      "@repo/shared": "workspace:*"
    }
  }, null, 2));

  writeFile(root, "packages/ui/src/Button.tsx", `
import { formatUserName } from "@repo/shared";
import { getUser } from "@repo/data";

export function Button({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  const user = getUser("1");
  return <div onClick={onClick}>{formatUserName(user)} {children}</div>;
}
`);

  writeFile(root, "packages/shared/package.json", JSON.stringify({
    name: "@repo/shared",
    type: "module"
  }, null, 2));

  writeFile(root, "packages/shared/src/index.ts", `
export { formatUserName } from "./user";
`);

  writeFile(root, "packages/shared/src/user.ts", `
import { Button } from "@repo/ui";

export type User = { firstName?: string; lastName?: string };

export function formatUserName(user: User) {
  return \`\${user.firstName ?? "Unknown"} \${user.lastName ?? ""}\`.trim();
}

export const ExampleButton = Button;
`);

  writeFile(root, "packages/data/package.json", JSON.stringify({
    name: "@repo/data",
    type: "module"
  }, null, 2));

  writeFile(root, "packages/data/src/index.ts", `
export function getUser(id: string) {
  return { firstName: "Sam", lastName: id };
}
`);

  writeFile(root, "tests/smoke.test.ts", `
import { expect, test } from "vitest";

test("smoke", () => {
  expect(true).toBe(true);
});
`);

  return root;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("monorepo depth recall contract", () => {
  it("detects deep monorepo architecture, package, and tsconfig issues", async () => {
    const rootPath = makeTempProject();

    const result = await runQualityScan({
      rootPath,
      includeRaw: true,
      includeRawFindings: true,
      options: {
        includeRaw: true,
        includeRawFindings: true,
      },
    } as never);

    const text = JSON.stringify({
      findings: result.findings,
      recommendations: result.recommendations,
      groupedFindings: result.groupedFindings,
      summary: result.summary,
    });

    expect(text).toMatch(/monorepo|workspace|package/i);

    expect(text).toMatch(
      /wrong package layer|forbidden package layer|app.*admin|workspace boundary|package boundary|cross-workspace/i,
    );

    expect(text).toMatch(
      /undeclared dependency|missing dependency|package\.json.*dependency|workspace dependency/i,
    );

    expect(text).toMatch(
      /tsconfig.*extend|child tsconfig|workspace tsconfig|does not extend/i,
    );

    expect(text).toMatch(
      /circular|cycle|dependency cycle|import cycle/i,
    );

    expect(text).toMatch(
      /exports|public api|package entry|export contract/i,
    );
  });
});
