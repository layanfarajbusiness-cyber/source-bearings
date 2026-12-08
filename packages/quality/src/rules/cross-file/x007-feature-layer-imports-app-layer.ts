import type { Finding } from "../../findings/finding.types";
import type { ImportGraphNode } from "../../project-model/import-graph";
import { getResolvedImportsForFile } from "../../project-model/import-graph";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";

const X007_RULE: QualityRule = {
  id: "X-007",
  name: "Feature layer imports app layer",
  category: "crossFile",
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["utility", "service", "ui_component", "page", "state"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect: () => [],
  docs: {
    whyItMatters:
      "Feature modules should remain reusable and independent from application routing and shell code. When a feature imports from the app layer, dependency direction is reversed and the feature becomes coupled to routing structure.",
    goodPattern:
      "Let app routes/pages import features. Move shared logic into features, lib, components, services, or another lower-level module.",
    badPattern:
      "Import src/app modules from src/features modules, coupling reusable feature code to the application shell.",
  },
};

export const x007FeatureLayerImportsAppLayer: CrossFileDetector = {
  id: X007_RULE.id,
  name: X007_RULE.name,
  detect(context: CrossFileRuleContext): Finding[] {
    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const findings: Finding[] = [];

    for (const node of model.graph.nodes.values()) {
      if (!isFeatureLayerNode(node)) {
        continue;
      }

      const imports = getResolvedImportsForFile(model.graph, node.filePath);

      for (const edge of imports) {
        if (!edge.toPath) {
          continue;
        }

        const targetNode = model.graph.nodes.get(edge.toPath);

        if (!targetNode || !isAppLayerNode(targetNode)) {
          continue;
        }

        findings.push(
          createCrossFileFinding({
            rule: X007_RULE,
            filePath: node.filePath,
            source: node.file.source ?? "",
            startLine: edge.line,
            startColumn: edge.column,
            title: "Feature layer imports from app layer",
            problem:
              "A feature module imports from the app layer. This reverses dependency direction and couples reusable feature code to routing or application shell code.",
            evidence: [
              `Feature file: ${node.filePath}.`,
              `Imports app-layer file: ${targetNode.filePath}.`,
              `Import specifier: ${edge.moduleSpecifier}.`,
            ],
            recommendation:
              "Move the shared code into a lower-level feature/lib/component/service module and let the app layer import the feature, not the reverse.",
            relatedFiles: [targetNode.filePath],
            tags: ["cross-file", "layering", "dependency-direction", "app-layer"],
            dedupeParts: [node.filePath, targetNode.filePath, edge.moduleSpecifier],
          }),
        );
      }
    }

    return findings;
  },
};

function isFeatureLayerNode(node: ImportGraphNode): boolean {
  return node.layer === "features" || /^src\/features\//i.test(normalizePath(node.filePath));
}

function isAppLayerNode(node: ImportGraphNode): boolean {
  return node.layer === "app" || /^src\/app\//i.test(normalizePath(node.filePath));
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
