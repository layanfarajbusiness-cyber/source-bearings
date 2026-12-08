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

export const g001LooseTypeScriptStrictMode: ConfigurationDetector = {
    id: "G-001",
    name: "Loose TypeScript strict mode / tsconfig extends inheritance",
    detect(context) {
      if (!hasMonorepoContext(context)) {
        return [];
      }

      return activeFiles(context)
        .filter((file) => basename(pathOf(file)) === "tsconfig.json")
        .flatMap((file) => {
          const parsed = parseJsonSafe(sourceOf(file));
          if (!parsed.ok) {
            return [
              createFinding({
                ruleId: "G-001",
                title: "Invalid JSON configuration",
                message: "The configuration file is not valid JSON and cannot be safely interpreted.",
                recommendation: "Fix the JSON syntax so tooling and quality checks can read this configuration.",
                filePath: pathOf(file),
                source: sourceOf(file),
                token: "{",
              }),
            ];
          }

          const compilerOptions = asRecord(parsed.value.compilerOptions);
          const loose =
            compilerOptions.strict === false ||
            compilerOptions.noImplicitAny === false ||
            compilerOptions.strictNullChecks === false;

          if (!loose) return [];

          return [
            createFinding({
              ruleId: "G-001",
              title: "TypeScript strict mode / tsconfig extends inheritance is loose; child workspace tsconfig does not extend root tsconfig",
              message:
                "tsconfig.json disables strict typing options such as strict, noImplicitAny, or strictNullChecks.",
              recommendation:
                "Enable strict TypeScript settings and ensure each child workspace tsconfig extends the root tsconfig so unsafe values are caught during development.",
              filePath: pathOf(file),
              source: sourceOf(file),
              token: "strict",
            }),
          ];
        });
    },
  };

function hasMonorepoContext(context: unknown): boolean {
  const record = context as {
    project?: {
      hasMonorepoSignals?: boolean;
      hasWorkspaces?: boolean;
      packageJsonFiles?: unknown[];
      workspaceFiles?: unknown[];
      monorepo?: unknown;
    };
    profile?: {
      hasMonorepoSignals?: boolean;
      hasWorkspaces?: boolean;
      packageJsonFiles?: unknown[];
      workspaceFiles?: unknown[];
      monorepo?: unknown;
    };
    files?: Array<{
      relativePath?: string;
      filePath?: string;
    }>;
  };

  const project = record.project ?? record.profile;

  if (project?.hasMonorepoSignals === true) return true;
  if (project?.hasWorkspaces === true) return true;
  if (project?.monorepo) return true;

  if (Array.isArray(project?.workspaceFiles) && project.workspaceFiles.length > 0) {
    return true;
  }

  if (Array.isArray(project?.packageJsonFiles) && project.packageJsonFiles.length > 1) {
    return true;
  }

  const filePaths = (record.files ?? [])
    .map((file) => (file.relativePath ?? file.filePath ?? "").replace(/\\/g, "/"))
    .filter(Boolean);

  if (filePaths.some((filePath) => /(^|\/)(pnpm-workspace\.yaml|rush\.json|lerna\.json|nx\.json|turbo\.json)$/i.test(filePath))) {
    return true;
  }

  const packageJsonCount = filePaths.filter((filePath) => /(^|\/)package\.json$/i.test(filePath)).length;
  return packageJsonCount > 1;
}
