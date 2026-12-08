import { describe, expect, it } from "vitest";
import {
  getLowercaseFileExtension,
  isExecutableSourceFile,
  isNonExecutableForRuntimeCodeRules,
} from "@procli/quality/files/source-file-kind";

describe("source file kind helpers", () => {
  it("detects lowercase file extensions safely", () => {
    expect(getLowercaseFileExtension("src/app/api/route.ts")).toBe(".ts");
    expect(getLowercaseFileExtension("src/page.TSX")).toBe(".tsx");
    expect(getLowercaseFileExtension("package.json")).toBe(".json");
    expect(getLowercaseFileExtension("README")).toBe("");
  });

  it("allows executable source files for runtime code rules", () => {
    expect(isExecutableSourceFile("src/app/api/route.ts")).toBe(true);
    expect(isExecutableSourceFile("src/components/Button.tsx")).toBe(true);
    expect(isExecutableSourceFile("scripts/check.mjs")).toBe(true);
    expect(isExecutableSourceFile("scripts/check.cjs")).toBe(true);
    expect(isExecutableSourceFile("src/index.js")).toBe(true);
    expect(isExecutableSourceFile("src/index.jsx")).toBe(true);
  });

  it("rejects non-executable files for runtime code rules", () => {
    expect(isExecutableSourceFile("report.json")).toBe(false);
    expect(isExecutableSourceFile("docs/contracts/AUDIT_CONTRACT.md")).toBe(false);
    expect(isExecutableSourceFile("snapshot.snap")).toBe(false);
    expect(isExecutableSourceFile("package-lock.json")).toBe(false);
    expect(isExecutableSourceFile("notes.txt")).toBe(false);
  });

  it("classifies common non-executable runtime-rule extensions", () => {
    expect(isNonExecutableForRuntimeCodeRules("report.json")).toBe(true);
    expect(isNonExecutableForRuntimeCodeRules("README.md")).toBe(true);
    expect(isNonExecutableForRuntimeCodeRules("package-lock.json")).toBe(true);
    expect(isNonExecutableForRuntimeCodeRules("src/app/api/route.ts")).toBe(false);
  });
});
