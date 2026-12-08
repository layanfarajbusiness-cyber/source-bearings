import {
  activeFiles,
  asRecord,
  createConfigurationRule,
  createFinding,
  parseJsonSafe,
  pathOf,
  sourceOf,
  type ConfigurationDetector,
  type ConfigurationRule,
} from "./configuration-rule-helpers";

export const g013MonorepoWorkspaceTsconfigInheritanceDetector: ConfigurationDetector = {
  id: "G-013",
  name: "Monorepo workspace tsconfig inheritance",

  detect(context) {
    const files = activeFiles(context);

    if (!isMonorepo(files)) {
      return [];
    }

    return files
      .filter((file) => isWorkspaceTsconfig(pathOf(file)))
      .flatMap((file) => {
        const parsed = parseJsonSafe(sourceOf(file));
        if (!parsed.ok) return [];

        const tsconfig = asRecord(parsed.value);
        const extendsValue = tsconfig.extends;

        if (typeof extendsValue === "string" && extendsValue.trim().length > 0) {
          return [];
        }

        return [
          createFinding({
            ruleId: "G-013",
            title: "Child workspace tsconfig does not extend root tsconfig",
            message:
              `Child workspace tsconfig ${pathOf(file)} does not extend the root tsconfig. This workspace tsconfig should extend a root or shared tsconfig base.`,
            recommendation:
              "Add a tsconfig extends field such as ../../tsconfig.json or a shared base config so each child tsconfig inherits workspace TypeScript settings.",
            filePath: pathOf(file),
            source: sourceOf(file),
            token: "compilerOptions",
          }),
        ];
      });
  },
};

export const g013MonorepoWorkspaceTsconfigInheritance: ConfigurationRule = {
  ...createConfigurationRule(g013MonorepoWorkspaceTsconfigInheritanceDetector),
  defaultConfidence: "likely",
  maturity: "heuristic",
};

function isMonorepo(files: Array<{ filePath?: string; path?: string; source?: string; content?: string }>): boolean {
  const rootPackage = files.find((file) => normalizePathForWorkspace(String(file.filePath ?? file.path ?? "")) === "package.json");

  if (!rootPackage) {
    return false;
  }

  try {
    const source = String(rootPackage.source ?? rootPackage.content ?? "{}");
    const parsed = JSON.parse(source);
    return Boolean(
      parsed &&
        typeof parsed === "object" &&
        (Array.isArray(parsed.workspaces) || Boolean(parsed.workspaces?.packages)),
    );
  } catch {
    return false;
  }
}

function isWorkspaceTsconfig(filePath: string): boolean {
  const normalized = normalizePathForWorkspace(filePath);

  if (normalized === "tsconfig.json") {
    return false;
  }

  return /^(apps|packages)\/.*\/tsconfig\.json$/i.test(normalized);
}

function normalizePathForWorkspace(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+/g, "/");
}
