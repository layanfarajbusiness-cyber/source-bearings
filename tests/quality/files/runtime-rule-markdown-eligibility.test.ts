import { describe, expect, it } from "vitest";
import {
  isExecutableSourceFile,
  isNonExecutableForRuntimeCodeRules,
} from "@procli/quality/files/source-file-kind";

describe("runtime rule Markdown eligibility", () => {
  it("does not treat Markdown as executable runtime source", () => {
    expect(isExecutableSourceFile("docs/contracts/AUDIT_CONTRACT.md")).toBe(false);
    expect(isExecutableSourceFile("README.md")).toBe(false);
    expect(isExecutableSourceFile("docs/api-contract.mdx")).toBe(false);
  });

  it("marks Markdown as non-executable for runtime code rules", () => {
    expect(isNonExecutableForRuntimeCodeRules("docs/contracts/AUDIT_CONTRACT.md")).toBe(true);
    expect(isNonExecutableForRuntimeCodeRules("README.md")).toBe(true);
    expect(isNonExecutableForRuntimeCodeRules("docs/api-contract.mdx")).toBe(true);
  });

  it("still allows real executable API files", () => {
    expect(isExecutableSourceFile("src/app/api/users/route.ts")).toBe(true);
    expect(isExecutableSourceFile("src/server/api/users.ts")).toBe(true);
    expect(isExecutableSourceFile("scripts/check-api.mjs")).toBe(true);
  });
});
