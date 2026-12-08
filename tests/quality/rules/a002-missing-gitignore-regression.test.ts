import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { a002MissingGitignore } from "@procli/quality/rules/structure/a002-missing-gitignore";

const tempDirs: string[] = [];

function makeTempProject(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "procli-a002-"));
  tempDirs.push(root);
  return root;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("A-002 missing .gitignore regression", () => {
  it("does not report missing root .gitignore when it exists on disk but was skipped by discovery", () => {
    const rootPath = makeTempProject();

    fs.writeFileSync(path.join(rootPath, ".gitignore"), "node_modules\ndist\n.env\n");
    fs.writeFileSync(path.join(rootPath, "package.json"), "{}\n");

    const findings = a002MissingGitignore.detect({
      rootPath,
      parsedFiles: [
        {
          ok: true,
          filePath: "package.json",
          source: "{}",
          language: "json",
        },
      ],
      classifiedFiles: [
        {
          filePath: "package.json",
          path: "package.json",
          language: "json",
          roles: ["configuration"],
        },
      ],
    } as never);

    expect(findings).toEqual([]);
  });

  it("reports missing root .gitignore when neither discovery nor disk can find one", () => {
    const rootPath = makeTempProject();

    fs.writeFileSync(path.join(rootPath, "package.json"), "{}\n");

    const findings = a002MissingGitignore.detect({
      rootPath,
      parsedFiles: [
        {
          ok: true,
          filePath: "package.json",
          source: "{}",
          language: "json",
        },
      ],
      classifiedFiles: [
        {
          filePath: "package.json",
          path: "package.json",
          language: "json",
          roles: ["configuration"],
        },
      ],
    } as never);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.ruleId).toBe("A-002");
  });
});
