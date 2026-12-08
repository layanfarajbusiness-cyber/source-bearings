import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { x004OrphanSourceFile } from "@procli/quality/rules/cross-file/x004-orphan-source-file";

let tempDir = "";

function createFile(relativePath: string, content: string): void {
  const absolutePath = path.join(tempDir, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, "utf8");
}

function createContext(files: Array<{ path: string; source: string }>): any {
  return {
    rootPath: tempDir,
    includeGenerated: false,
    files: files.map((file) => ({
      path: file.path,
      relativePath: file.path,
      filePath: file.path,
      source: file.source,
      content: file.source,
      text: file.source,
      size: file.source.length,
      lineCount: file.source.split("\n").length,
      extension: path.extname(file.path),
    })),
  };
}

describe("X004 orphan source file test importer regression", () => {
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "procli-x004-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("does not flag a src file imported only by tests", () => {
    createFile(
      "tests/audit/unit/example.test.ts",
      'import { runThing } from "@procli/audit/engine/detector";\n',
    );

    const findings = x004OrphanSourceFile.detect(
      createContext([
        {
          path: "src/audit/engine/detector.ts",
          source: "export function runThing(): string { return 'ok'; }",
        },
        {
          path: "src/audit/command/audit.command.ts",
          source: 'import { runThing } from "../engine/detector";\nrunThing();',
        },
      ]),
    );

    expect(findings.map((finding) => finding.filePath)).not.toContain(
      "src/audit/engine/detector.ts",
    );
  });

  it("still flags a real src file with no production or test importer", () => {
    createFile("tests/audit/unit/example.test.ts", "export const testOnly = true;\n");

    const findings = x004OrphanSourceFile.detect(
      createContext([
        {
          path: "src/audit/engine/detector.ts",
          source: "export function runThing(): string { return 'ok'; }",
        },
        {
          path: "src/audit/command/audit.command.ts",
          source: "export const command = true;",
        },
      ]),
    );

    expect(findings.map((finding) => finding.filePath)).toContain(
      "src/audit/engine/detector.ts",
    );
  });
});
