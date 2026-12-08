import type { Finding } from "../../findings/finding.types";
import { getResolvedImportsForFile } from "../../project-model/import-graph";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";

const PACKAGES_TEXT_2 = "packages";

const PACKAGES_TEXT = PACKAGES_TEXT_2;

const X010_RULE: QualityRule = {
  id: "X-010",
  name: "Monorepo package boundary violation",
  category: "crossFile",
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["service", "page", "ui_component", "component"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect: () => [],
  docs: {
    whyItMatters:
      "Monorepo projects need clear package boundaries. Direct imports from one app into another app create hidden coupling, unstable deployments, and ownership confusion.",
    goodPattern:
      "Apps may depend on shared packages, but one app should not import source files from another app. Move shared code into packages/* or a declared shared workspace package.",
    badPattern:
      "apps/web imports directly from apps/admin/src/lib/admin-secret instead of depending on a shared package.",
  },
};

export const x010MonorepoPackageBoundaryViolation: CrossFileDetector = {
  id: X010_RULE.id,
  name: X010_RULE.name,

  detect(context: CrossFileRuleContext): Finding[] {
    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const findings: Finding[] = [];
    const seen = new Set<string>();

    for (const node of model.graph.nodes.values()) {
      const fromPackage = getWorkspacePackage(node.filePath);

      if (!fromPackage) {
        continue;
      }

      for (const edge of getResolvedImportsForFile(model.graph, node.filePath)) {
        if (!edge.toPath) {
          continue;
        }

        const toPackage = getWorkspacePackage(edge.toPath);

        if (!toPackage) {
          continue;
        }

        if (!isBoundaryViolation(fromPackage, toPackage)) {
          continue;
        }

        const key = `${edge.fromPath}:${edge.toPath}`;

        if (seen.has(key)) {
          continue;
        }

        seen.add(key);

        const source = sourceOf(node.file);

        findings.push(
          createCrossFileFinding({
            rule: X010_RULE,
            filePath: edge.fromPath,
            source,
            startLine: edge.line,
            startColumn: edge.column,
            title: "Monorepo package boundary violation",
            problem:
              `File ${edge.fromPath} imports ${edge.toPath}. ${fromPackage.kind}/${fromPackage.name} must not import source directly from ${toPackage.kind}/${toPackage.name}.`,
            evidence: [
              `Importer: ${edge.fromPath}`,
              `Imported file: ${edge.toPath}`,
              `Import specifier: ${edge.moduleSpecifier}`,
              `From workspace: ${fromPackage.kind}/${fromPackage.name}`,
              `To workspace: ${toPackage.kind}/${toPackage.name}`,
            ],
            recommendation:
              "Move shared code into packages/*, expose it through a stable workspace package, or keep app-private code inside its owning app.",
            relatedFiles: [edge.toPath],
            tags: ["cross-file", "monorepo", "package-boundary", "architecture"],
            dedupeParts: [edge.fromPath, edge.toPath],
          }),
        );
      }
    }

    return findings;
  },
};

type WorkspacePackage = {
  kind: "apps" | "packages";
  name: string;
};

function getWorkspacePackage(filePath: string): WorkspacePackage | undefined {
  const normalized = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  const match = /^(apps|packages)\/([^/]+)\//.exec(normalized);

  if (!match) {
    return undefined;
  }

  return {
    kind: match[1] as "apps" | "packages",
    name: match[2],
  };
}

function isBoundaryViolation(
  fromPackage: WorkspacePackage,
  toPackage: WorkspacePackage,
): boolean {
  if (fromPackage.kind === "apps" && toPackage.kind === "apps") {
    return fromPackage.name !== toPackage.name;
  }

  if (fromPackage.kind === PACKAGES_TEXT && toPackage.kind === "apps") {
    return true;
  }

  return false;
}

function sourceOf(file: unknown): string {
  const value = file as {
    source?: unknown;
    content?: unknown;
  };

  if (typeof value.source === "string") {
    return value.source;
  }

  if (typeof value.content === "string") {
    return value.content;
  }

  return "";
}

export default x010MonorepoPackageBoundaryViolation;
