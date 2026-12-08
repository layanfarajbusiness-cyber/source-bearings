import type { QualityRule } from "../core/rule.types";
import {
  activeFiles,
  basename,
  createFinding,
  defineTestingRule,
  pathOf,
  sourceOf,
  type TestingDetector,
} from "./testing-rule-helpers";

type MinimalPackageFile = {
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
};

export const t012PackageJsonMissingTestScriptDetector: TestingDetector = {
  id: "T-012",
  name: "Package json missing test script",
  detect(context) {
    const files = activeFiles(context);

    return files
      .filter((file) => basename(pathOf(file)) === "package.json")
      .filter((file) => !isWorkspaceChildPackageWithRootTestScript(pathOf(file), files))
      .filter((file) => {
        try {
          const parsed = JSON.parse(sourceOf(file));
          return !parsed.scripts || typeof parsed.scripts.test !== "string";
        } catch {
          return false;
        }
      })
      .map((file) =>
        createFinding({
          ruleId: "T-012",
          title: "package.json is missing a test script",
          message: "The project package.json does not define a test script.",
          recommendation: "Add a test script, for example vitest, jest, or the project test runner.",
          filePath: pathOf(file),
          source: sourceOf(file),
          token: "scripts",
        }),
      );
  },
};

export const t012PackageJsonMissingTestScript: QualityRule = defineTestingRule(
  t012PackageJsonMissingTestScriptDetector,
);

function isWorkspaceChildPackageWithRootTestScript(
  filePath: string,
  files: MinimalPackageFile[],
): boolean {
  const normalizedPath = normalizeWorkspacePath(filePath);

  // Only nested package.json manifests can be covered by a root script; the
  // repository-root manifest itself must still declare a test script.
  if (normalizedPath === "package.json" || !/\/package\.json$/.test(normalizedPath)) {
    return false;
  }

  const rootPackage = files.find((file) => {
    const currentPath = normalizeWorkspacePath(String(file.filePath ?? file.path ?? ""));
    return currentPath === "package.json";
  });

  if (!rootPackage) {
    return false;
  }

  try {
    const source = String(rootPackage.source ?? rootPackage.content ?? "{}");
    const parsed = JSON.parse(source) as {
      workspaces?: unknown;
      scripts?: Record<string, unknown>;
    };

    const scripts =
      parsed.scripts && typeof parsed.scripts === "object" ? parsed.scripts : {};

    const hasRootTest =
      typeof scripts.test === "string" && scripts.test.trim().length > 0;

    const hasRootCheck =
      typeof scripts.check === "string" && scripts.check.trim().length > 0;

    // A monorepo runs its suites from the root (pnpm/turbo/nx/lerna workspaces
    // keep tests out of leaf manifests, and workspace layout is declared in
    // pnpm-workspace.yaml, turbo.json, or the `workspaces` field). When the
    // repository root already defines a test/check script, a leaf package that
    // omits its own is covered, not untested — so it is not a real finding.
    return hasRootTest || hasRootCheck;
  } catch {
    return false;
  }
}

function normalizeWorkspacePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+/g, "/");
}
