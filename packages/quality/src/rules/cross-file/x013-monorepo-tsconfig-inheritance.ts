import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";

const X013_RULE: QualityRule = {
  id: "X-013",
  name: "Monorepo workspace tsconfig does not extend root config",
  category: "crossFile",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["json"],
    roles: ["config"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect: () => [],
  docs: {
    whyItMatters:
      "Monorepos need consistent TypeScript inheritance. Child workspace tsconfig files that do not extend the root config can silently drift from shared strictness, paths, module settings, and build behavior.",
    goodPattern:
      "Each apps/* or packages/* tsconfig extends the root tsconfig or a shared base config.",
    badPattern:
      "apps/web/tsconfig.json defines compilerOptions directly but does not extend ../../tsconfig.json.",
  },
};

export const x013MonorepoTsconfigInheritance: CrossFileDetector = {
  id: X013_RULE.id,
  name: X013_RULE.name,

  detect(context: CrossFileRuleContext): Finding[] {
    const files = Array.isArray(context.files) ? context.files : [];

    if (!isMonorepo(files)) {
      return [];
    }

    const findings: Finding[] = [];

    for (const file of files) {
      const filePath = pathOf(file);

      if (!isWorkspaceTsconfig(filePath)) {
        continue;
      }

      const parsed = parseJson(sourceOf(file));

      if (!parsed.ok) {
        continue;
      }

      if (hasExtends(parsed.value)) {
        continue;
      }

      findings.push(
        createCrossFileFinding({
          rule: X013_RULE,
          filePath,
          source: sourceOf(file),
          startLine: 1,
          startColumn: 1,
          title: "Workspace tsconfig does not extend the root config",
          problem:
            `Child workspace tsconfig ${filePath} does not extend the root tsconfig or a shared base config.`,
          evidence: [
            `Child workspace tsconfig: ${filePath}`,
            "No extends field was found.",
            "Workspace tsconfig inheritance is required to keep monorepo compiler behavior consistent.",
          ],
          recommendation:
            "Add an extends field such as ../../tsconfig.json or a shared base tsconfig so workspace tsconfig files inherit root TypeScript settings.",
          relatedFiles: ["tsconfig.json"],
          tags: ["cross-file", "monorepo", "tsconfig", "workspace-tsconfig", "typescript"],
          dedupeParts: [filePath],
        }),
      );
    }

    return findings;
  },
};

function isMonorepo(files: unknown[]): boolean {
  const rootPackage = files.find((file) => pathOf(file) === "package.json");

  if (!rootPackage) {
    return false;
  }

  const parsed = parseJson(sourceOf(rootPackage));

  if (!parsed.ok) {
    return false;
  }

  const value = parsed.value as Record<string, unknown>;
  const workspaces = value.workspaces;

  return (
    Array.isArray(workspaces) ||
    Boolean(
      workspaces &&
        typeof workspaces === "object" &&
        Array.isArray((workspaces as Record<string, unknown>).packages),
    )
  );
}

function isWorkspaceTsconfig(filePath: string): boolean {
  return /^(apps|packages)\/[^/]+\/tsconfig\.json$/i.test(normalizePath(filePath));
}

function hasExtends(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }

  const record = value as Record<string, unknown>;
  return typeof record.extends === "string" && record.extends.trim().length > 0;
}

function parseJson(source: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(source) };
  } catch {
    return { ok: false };
  }
}

function pathOf(file: unknown): string {
  const value = file as {
    filePath?: unknown;
    relativePath?: unknown;
    path?: unknown;
  };

  return normalizePath(
    String(value.filePath ?? value.relativePath ?? value.path ?? ""),
  );
}

function sourceOf(file: unknown): string {
  const value = file as {
    source?: unknown;
    content?: unknown;
  };

  return String(value.source ?? value.content ?? "");
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/\/+/g, "/");
}

export default x013MonorepoTsconfigInheritance;
