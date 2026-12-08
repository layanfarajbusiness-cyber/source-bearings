import { describe, expect, it } from "vitest";

import { createFileContext } from "@procli/quality/context/file-context";
import { x013MonorepoTsconfigInheritance } from "@procli/quality/rules/cross-file/x013-monorepo-tsconfig-inheritance";

describe("X-013 monorepo tsconfig inheritance", () => {
  it("detects child workspace tsconfig files that do not extend the root config", () => {
    const findings = x013MonorepoTsconfigInheritance.detect({
      files: [
        createFileContext({
          filePath: "package.json",
          source: JSON.stringify({
            private: true,
            workspaces: ["apps/*", "packages/*"],
          }),
        }),
        createFileContext({
          filePath: "tsconfig.json",
          source: JSON.stringify({
            compilerOptions: {
              strict: true,
            },
          }),
        }),
        createFileContext({
          filePath: "apps/web/tsconfig.json",
          source: JSON.stringify({
            compilerOptions: {
              jsx: "preserve",
            },
          }),
        }),
      ],
    });

    expect(findings.map((finding) => finding.ruleId)).toContain("X-013");

    const text = JSON.stringify(findings);
    expect(text).toMatch(/child workspace tsconfig|workspace tsconfig|extend.*root|root tsconfig/i);
  });

  it("does not flag child workspace tsconfig files that extend a root or base config", () => {
    const findings = x013MonorepoTsconfigInheritance.detect({
      files: [
        createFileContext({
          filePath: "package.json",
          source: JSON.stringify({
            private: true,
            workspaces: ["apps/*", "packages/*"],
          }),
        }),
        createFileContext({
          filePath: "tsconfig.json",
          source: JSON.stringify({
            compilerOptions: {
              strict: true,
            },
          }),
        }),
        createFileContext({
          filePath: "apps/web/tsconfig.json",
          source: JSON.stringify({
            extends: "../../tsconfig.json",
            compilerOptions: {
              jsx: "preserve",
            },
          }),
        }),
      ],
    });

    expect(findings.map((finding) => finding.ruleId)).not.toContain("X-013");
  });
});
