import type { Finding } from "../../findings/finding.types";
import { getResolvedImportsForFile } from "../../project-model/import-graph";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";

const X014_RULE: QualityRule = {
  id: "X-014",
  name: "Feature imports another feature's internals",
  category: "crossFile",
  defaultImpact: "medium",
  defaultScope: "cross-file",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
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
      "A feature module that reaches into another feature's internal files depends on code that feature never promised to keep stable. The owning feature can no longer refactor its own internals without breaking a neighbour, which is the coupling feature folders exist to prevent.",
    goodPattern:
      "Import a sibling feature through its public entry point (index.ts or public-api.ts), or move the shared code into a lower-level shared module both features can depend on.",
    badPattern:
      "Import src/features/billing/services/invoice-client from src/features/reporting, bypassing the billing feature's public surface.",
  },
};

/**
 * X-007 covers a feature reaching *up* into the app layer. This covers a
 * feature reaching *sideways* into a sibling's private files, which the layer
 * check cannot see because both sides sit in the same layer.
 */
export const x014FeatureImportsAnotherFeatureInternals: CrossFileDetector = {
  id: X014_RULE.id,
  name: X014_RULE.name,
  detect(context: CrossFileRuleContext): Finding[] {
    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const findings: Finding[] = [];

    for (const node of model.graph.nodes.values()) {
      const fromFeature = featureNameOf(node.filePath);

      if (!fromFeature) {
        continue;
      }

      for (const edge of getResolvedImportsForFile(model.graph, node.filePath)) {
        if (!edge.toPath || !model.graph.nodes.has(edge.toPath)) {
          continue;
        }

        const toFeature = featureNameOf(edge.toPath);

        if (!toFeature || toFeature === fromFeature) {
          continue;
        }

        // Going through the sibling's public entry point is the supported way
        // for one feature to use another.
        if (isPublicFeatureEntry(edge.toPath)) {
          continue;
        }

        if (!isPrivateFeatureFile(edge.toPath)) {
          continue;
        }

        findings.push(
          createCrossFileFinding({
            rule: X014_RULE,
            filePath: node.filePath,
            source: node.file.source ?? "",
            startLine: edge.line,
            startColumn: edge.column,
            title: "Feature imports another feature's internal file",
            problem:
              `The "${fromFeature}" feature imports a private file from the "${toFeature}" feature instead of going through its public entry point. The "${toFeature}" feature cannot change that file without breaking "${fromFeature}".`,
            evidence: [
              `Importing feature: ${fromFeature} (${node.filePath}).`,
              `Imported private file: ${edge.toPath}.`,
              `Import specifier: ${edge.moduleSpecifier}.`,
            ],
            recommendation:
              `Export what "${fromFeature}" needs from the "${toFeature}" feature's index.ts or public-api.ts, or move the shared code into a module both features can depend on.`,
            relatedFiles: [edge.toPath],
            tags: ["cross-file", "layering", "feature-boundary", "encapsulation"],
            dedupeParts: [node.filePath, edge.toPath, edge.moduleSpecifier],
          }),
        );
      }
    }

    return findings;
  },
};

const FEATURE_SEGMENT_RE = /(^|\/)(features|modules)\/([^/]+)\//i;
const PUBLIC_ENTRY_RE = /(^|\/)(features|modules)\/[^/]+\/(index|public-api)\.(ts|tsx|js|jsx)$/i;
const PRIVATE_SEGMENT_RE = /(^|\/)(internal|components|hooks|services|utils)\//i;

function featureNameOf(filePath: string): string | undefined {
  return FEATURE_SEGMENT_RE.exec(normalizePath(filePath))?.[3];
}

function isPublicFeatureEntry(filePath: string): boolean {
  return PUBLIC_ENTRY_RE.test(normalizePath(filePath));
}

/**
 * Only the conventional private subfolders count. A file sitting directly in
 * the feature root is ambiguous enough that flagging it would cost more in
 * false positives than the rule is worth.
 */
function isPrivateFeatureFile(filePath: string): boolean {
  return PRIVATE_SEGMENT_RE.test(normalizePath(filePath));
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
