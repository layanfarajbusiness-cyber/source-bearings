import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { ImportGraphNode } from "../../project-model/import-graph";
import { getResolvedImportsForFile } from "../../project-model/import-graph";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";
import { shouldRunFrontendBoundaryRules } from "./project-model/frontend-applicability";
const UI_COMPONENT = "ui_component";

const X005_RULE: QualityRule = {
  id: "X-005",
  name: "Component imports API route directly",
  category: "crossFile",
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: [UI_COMPONENT, "page", "service"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  docs: {
    whyItMatters:
      "UI and component files should not import API route handlers directly. API routes are HTTP boundaries, not reusable client modules.",
    goodPattern:
      "Move shared business logic into a service module. Let the component call a client-safe API wrapper or fetch endpoint.",
    badPattern:
      "A React component imports from src/app/api/.../route.ts or pages/api/... and calls route-handler code directly.",
  },
  detect: () => [],
};

export const x005ComponentImportsApiRouteDirectly: CrossFileDetector = {
  id: X005_RULE.id,
  name: X005_RULE.name,
  detect(context: CrossFileRuleContext): Finding[] {
  if (!shouldRunFrontendBoundaryRules({ files: context.files })) {
    return [];
  }

    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const findings: Finding[] = [];
    const seen = new Set<string>();

    for (const file of model.files) {
      const filePath = filePathOf(file);
      const source = sourceOf(file);

      if (!filePath || !source || !isComponentLikeFile(file, source)) {
        continue;
      }

      const imports = getResolvedImportsForFile(model.graph, filePath);

      for (const edge of imports) {
        if (!edge.toPath) {
          continue;
        }

        const targetNode = model.graph.nodes.get(edge.toPath);

        if (!isApiRouteTarget(edge.toPath, targetNode)) {
          continue;
        }

        const key = `${filePath}:${edge.toPath}`;

        if (seen.has(key)) {
          continue;
        }

        seen.add(key);

        findings.push(
          createCrossFileFinding({
            rule: X005_RULE,
            filePath,
            source,
            startLine: edge.line,
            startColumn: edge.column,
            title: "Component imports API route directly",
            problem:
              `Component file imports API route ${edge.toPath}. API route modules should be invoked through HTTP or shared service functions, not imported into UI code.`,
            evidence: [
              `Component file: ${filePath}`,
              `Imported API route: ${edge.toPath}`,
              `Import specifier: ${edge.moduleSpecifier}`,
            ],
            recommendation:
              "Move shared logic into a service module and let the component call a client-safe API/client function.",
            relatedFiles: [edge.toPath],
            tags: ["cross-file", "client-server-boundary", "api-route"],
            dedupeParts: [filePath, edge.toPath],
          }),
        );
      }
    }

    return findings;
  },
};

function filePathOf(file: FileContext): string {
  return normalizePath(file.relativePath ?? file.filePath);
}

function sourceOf(file: FileContext): string {
  const value = file as FileContext & {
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

function isComponentLikeFile(file: FileContext, source: string): boolean {
  const filePath = filePathOf(file);

  if (isInternalQualityImplementationPath(filePath)) {
    return false;
  }

  const classification = file.classification;

  const role = String(classification?.role ?? "");
  const roles = (classification?.roles ?? []).map((value) => String(value));

  if (
    role === "component" ||
    role === UI_COMPONENT ||
    roles.includes("component") ||
    roles.includes(UI_COMPONENT)
  ) {
    return true;
  }

  if (file.isClientFile === true && /\.(tsx|jsx)$/i.test(filePath)) {
    return true;
  }

  if (/(^|\/)(components|ui)\//i.test(filePath) && /\.(tsx|jsx)$/i.test(filePath)) {
    return true;
  }

  return /<[A-Z][A-Za-z0-9]*\b/.test(source) || /^\s*["']use client["'];?/m.test(source);
}

function isInternalQualityImplementationPath(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return (
    /(^|\/)rules\/(entrypoints|api|cross-file|state|ui|maintainability|structure|typescript|testing|configuration|performance|code-quality)\//i.test(normalizedPath) ||
    /(^|\/)(detectors|classifier|parser|graphs|scoring|runtime|findings|ignore)\//i.test(normalizedPath)
  );
}

function isApiRouteTarget(
  filePath: string,
  node: ImportGraphNode | undefined,
): boolean {
  const normalizedPath = normalizePath(filePath);

  return (
    node?.isApiRoute === true ||
    node?.isApiFile === true ||
    /(^|\/)app\/api\/.+\/route\.(ts|tsx|js|jsx)$/i.test(normalizedPath) ||
    /(^|\/)pages\/api\//i.test(normalizedPath)
  );
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
