import type { ConfigurationDetector } from "./configuration-rule-helpers";
import {
  activeFiles,
  asRecord,
  basename,
  createFinding,
  parseJsonSafe,
  pathOf,
  sourceOf,
} from "./configuration-rule-helpers";

export const g007PackageValidationScriptsMissing: ConfigurationDetector = {
    id: "G-007",
    name: "Package validation scripts missing",
    detect(context) {
      const files = activeFiles(context);

      return files
        .filter((file) => basename(pathOf(file)) === "package.json")
        .flatMap((file) => {
          if (isWorkspaceChildPackageWithRootValidationScripts(pathOf(file), files)) return [];

          const parsed = parseJsonSafe(sourceOf(file));
          if (!parsed.ok) return [];

          const pkg = asRecord(parsed.value);
          const scripts = asRecord(pkg.scripts);
          const scriptText = Object.keys(scripts).join(" ") + " " + Object.values(scripts).join(" ");

          const hasUsefulValidation =
            /typecheck|tsc|test|vitest|jest|build|lint|eslint/i.test(scriptText);

          if (hasUsefulValidation) return [];

          return [
            createFinding({
              ruleId: "G-007",
              title: "package.json is missing validation scripts",
              message:
                "package.json does not define useful scripts for typecheck, test, build, or lint validation.",
              recommendation:
                "Add scripts such as typecheck, test, build, and lint so quality can be verified consistently.",
              filePath: pathOf(file),
              source: sourceOf(file),
              token: "scripts",
            }),
          ];
        });
    },
  };


function isWorkspaceChildPackageWithRootValidationScripts(filePath: string, files: Array<{ filePath?: string; path?: string; source?: string; content?: string }>): boolean {
  const normalized = normalizePathForWorkspace(filePath);

  if (!/(^|\/)(apps|packages)\/[^/]+\/package\.json$/i.test(normalized)) {
    return false;
  }

  const rootPackage = files.find((file) => {
    const currentPath = normalizePathForWorkspace(String(file.filePath ?? file.path ?? ""));
    return currentPath === "package.json";
  });

  if (!rootPackage) {
    return false;
  }

  try {
    const source = String(rootPackage.source ?? rootPackage.content ?? "{}");
    const parsed = JSON.parse(source);
    const scripts = parsed && typeof parsed === "object" && parsed.scripts && typeof parsed.scripts === "object"
      ? parsed.scripts
      : {};
    const hasWorkspaces = Array.isArray(parsed.workspaces) || Boolean(parsed.workspaces?.packages);

    return Boolean(
      hasWorkspaces &&
        typeof scripts.build === "string" &&
        typeof scripts.test === "string" &&
        typeof scripts.typecheck === "string",
    );
  } catch {
    return false;
  }
}

function normalizePathForWorkspace(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+/g, "/");
}
