import { describe, expect, test } from "vitest";

import { x010MonorepoPackageBoundaryViolation } from "@procli/quality/rules/cross-file/x010-monorepo-package-boundary-violation";
import type { FileContext } from "@procli/quality/context/file-context";

function file(filePath: string, source: string): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: filePath.endsWith(".tsx") ? ".tsx" : ".ts",
    status: "ready",
    source,
    content: source,
    classification: {
      role: filePath.includes("/app/") ? "page" : "service",
      roles: [filePath.includes("/app/") ? "page" : "service"],
      layer: filePath.startsWith("apps/") ? "app" : "lib",
      runtime: "shared",
      language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: ["test fixture"],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 1,
      exportCount: 1,
      functionCount: 0,
      componentCount: filePath.endsWith(".tsx") ? 1 : 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    imports: [],
    exports: [],
    dependencies: [],
    dependents: [],
    roles: [],
    language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
    isGenerated: false,
    isIgnored: false,
    isTestFile: false,
    isConfigFile: false,
    isRouteFile: /\/app\/.+\.(ts|tsx)$/.test(filePath),
    isApiFile: false,
    isClientFile: false,
    isServerFile: false,
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  };
}

describe("x010MonorepoPackageBoundaryViolation", () => {
  test("detects app-to-app direct source imports", () => {
    const findings = x010MonorepoPackageBoundaryViolation.detect({
      rootPath: "repo",
      files: [
        file(
          "apps/web/src/app/page.tsx",
          'import { adminSecret } from "../../../admin/src/lib/admin-secret";\nexport default function Page() { return null; }',
        ),
        file(
          "apps/admin/src/lib/admin-secret.ts",
          'export const adminSecret = "admin-only";',
        ),
      ],
    });

    expect(findings.map((finding) => finding.ruleId)).toContain("X-010");
    expect(findings[0]?.filePath).toBe("apps/web/src/app/page.tsx");
  });

  test("detects package-to-app direct source imports", () => {
    const findings = x010MonorepoPackageBoundaryViolation.detect({
      rootPath: "repo",
      files: [
        file(
          "packages/ui/src/leaky-admin-import.ts",
          'import { adminSecret } from "../../../apps/admin/src/lib/admin-secret";\nexport const leaked = adminSecret;',
        ),
        file(
          "apps/admin/src/lib/admin-secret.ts",
          'export const adminSecret = "admin-only";',
        ),
      ],
    });

    expect(findings.map((finding) => finding.ruleId)).toContain("X-010");
    expect(findings[0]?.filePath).toBe("packages/ui/src/leaky-admin-import.ts");
  });

  test("allows app-to-package shared imports", () => {
    const findings = x010MonorepoPackageBoundaryViolation.detect({
      rootPath: "repo",
      files: [
        file(
          "apps/web/src/app/page.tsx",
          'import { Button } from "../../../../packages/ui/src/button";\nexport default function Page() { return Button(); }',
        ),
        file(
          "packages/ui/src/button.tsx",
          'export function Button() { return <button>OK</button>; }',
        ),
      ],
    });

    expect(findings).toEqual([]);
  });
});
