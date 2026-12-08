import { describe, expect, test } from "vitest";
import { readFileSync } from "node:fs";

const MIGRATED_RULES = [
  {
    filePath: "packages/quality/src/rules/cross-file/x003-circular-import-chain.ts",
    requiredTokens: ["buildCrossFileProjectModel", "findImportCycles"],
  },
  {
    filePath: "packages/quality/src/rules/cross-file/x004-orphan-source-file.ts",
    requiredTokens: ["buildCrossFileProjectModel", "getOrphanCandidates"],
  },
  {
    filePath: "packages/quality/src/rules/cross-file/x005-component-imports-api-route-directly.ts",
    requiredTokens: ["buildCrossFileProjectModel", "getResolvedImportsForFile"],
  },
  {
    filePath: "packages/quality/src/rules/cross-file/x006-client-imports-server-only-through-barrel.ts",
    requiredTokens: ["buildCrossFileProjectModel", "getResolvedImportsForFile"],
  },
  {
    filePath: "packages/quality/src/rules/cross-file/x007-feature-layer-imports-app-layer.ts",
    requiredTokens: ["buildCrossFileProjectModel", "getResolvedImportsForFile"],
  },
  {
    filePath: "packages/quality/src/rules/cross-file/x901-client-barrel-exposes-server-only-code.ts",
    requiredTokens: ["buildCrossFileProjectModel", "getResolvedImportsForFile"],
  },
];

const FORBIDDEN_LEGACY_TOKENS = [
  "cross-file-legacy-helpers",
  "h.extractImports",
  "h.resolveImport",
  "h.buildImportGraph",
  "h.findCycle",
];

describe("cross-file project-model migration contract", () => {
  test("migrated graph-dependent rules use the reusable project model", () => {
    for (const rule of MIGRATED_RULES) {
      const source = readFileSync(rule.filePath, "utf8");

      for (const token of rule.requiredTokens) {
        expect(source, `${rule.filePath} should include ${token}`).toContain(token);
      }
    }
  });

  test("migrated graph-dependent rules do not use legacy import graph helpers", () => {
    for (const rule of MIGRATED_RULES) {
      const source = readFileSync(rule.filePath, "utf8");

      for (const token of FORBIDDEN_LEGACY_TOKENS) {
        expect(source, `${rule.filePath} should not use ${token}`).not.toContain(token);
      }
    }
  });
});
