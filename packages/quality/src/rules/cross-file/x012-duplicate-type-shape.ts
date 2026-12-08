import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";
import { buildTypeShapeMap } from "./project-model/type-shape-map";

const X012_RULE: QualityRule = {
  id: "X-012",
  name: "Duplicate type shape across files",
  category: "crossFile",
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "tsx"],
    roles: ["service", "api_route", "component", "page"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect: () => [],
  docs: {
    whyItMatters:
      "Repeated type/interface shapes across files create contract drift. One copy may change while another stays stale, causing weak typing and inconsistent API/UI assumptions.",
    goodPattern:
      "Define shared DTOs, response models, and domain types once, then import them where needed.",
    badPattern:
      "The same User response shape is manually redefined in an API route, a client component, and a feature service.",
  },
};

export const x012DuplicateTypeShape: CrossFileDetector = {
  id: X012_RULE.id,
  name: X012_RULE.name,

  detect(context: CrossFileRuleContext): Finding[] {
    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const typeShapeMap = buildTypeShapeMap(model.files);
    const findings: Finding[] = [];

    for (const group of typeShapeMap.duplicateGroups) {
      const first = group[0];

      if (!first) {
        continue;
      }

      const relatedFiles = group
        .map((shape) => shape.filePath)
        .filter((filePath, index, all) => all.indexOf(filePath) === index)
        .sort((left, right) => left.localeCompare(right));

      if (relatedFiles.length < 2) {
        continue;
      }

        if (shouldSkipDuplicateTypeShapeGroup(group, relatedFiles)) {
          continue;
        }

      const duplicateNames = group
        .map((shape) => `${shape.name} (${shape.filePath})`)
        .sort((left, right) => left.localeCompare(right));

      findings.push(
        createCrossFileFinding({
          rule: X012_RULE,
          filePath: first.filePath,
          source: getSourceByPath(model.files, first.filePath),
          startLine: first.line,
          startColumn: first.column,
          title: "Duplicate type shape across files",
          problem:
            `The same exported type/interface shape appears in ${relatedFiles.length} files: ${duplicateNames.join(", ")}. Signature: ${first.signature}. This can create contract drift when one copy changes and another does not.`,
          evidence: [
            `Signature: ${first.signature}`,
            `Duplicates: ${duplicateNames.join(", ")}`,
          ],
          recommendation:
            "Move the shared shape into one exported DTO/domain type module and import it from the API, service, and UI files instead of redefining it.",
          relatedFiles,
          tags: ["cross-file", "type-shape", "duplicate-contract", "typescript"],
          dedupeParts: [first.signature, ...relatedFiles],
        }),
      );
    }

    return findings;
  },
};


function shouldSkipDuplicateTypeShapeGroup(
  group: Array<{ name: string; filePath: string; signature: string }>,
  relatedFiles: string[],
): boolean {
  const first = group[0];

  if (!first) {
    return true;
  }

  const fieldCount = countSignatureFields(first.signature);
  const names = group.map((shape) => shape.name);

  if (isLikelyDomainOrApiDtoGroup(group, relatedFiles)) {
    return false;
  }



  if (fieldCount < 5) {
    return true;
  }

  if (relatedFiles.length < 3 && fieldCount < 7) {
    return true;
  }

  if (names.every(isLocalHelperTypeName)) {
    return true;
  }

  if (names.every(isCompatibilityShapeName)) {
    return true;
  }

  if (relatedFiles.every(isRuleCompatibilityPath)) {
    return true;
  }

  return false;
}


function isLikelyDomainOrApiDtoGroup(
  group: Array<{ name: string; filePath: string; signature: string }>,
  relatedFiles: string[],
): boolean {
  const names = group.map((shape) => shape.name);
  const normalizedFiles = relatedFiles.map((filePath) =>
    filePath.replace(/\\/g, "/").replace(/^\.\//, ""),
  );

  const hasDtoOrResponseName = names.some((name) =>
    /(?:Dto|DTO|Response|Request|Payload|Contract|Model)$/i.test(name),
  );

  const hasDomainOrApiPath = normalizedFiles.some((filePath) =>
    /(^|\/)(src\/app\/api|app\/api|api|features|domain|models|types)(\/|$)/i.test(filePath),
  );

  const hasRealDataFields = countSignatureFields(group[0]?.signature ?? "") >= 3;

  return hasDtoOrResponseName && hasDomainOrApiPath && hasRealDataFields;
}

function countSignatureFields(signature: string): number {
  return signature
    .split("|")
    .map((part) => part.trim())
    .filter(Boolean).length;
}

function isLocalHelperTypeName(name: string): boolean {
  return /(Input|Options|Context|Summary|Warning|Result|Payload|Params|Props)$/i.test(name);
}

function isCompatibilityShapeName(name: string): boolean {
  return /^(SourceLocation|SourcePosition|SourceRange|AstNode|AstLikeNode|.*RuleContext)$/i.test(name);
}

function isRuleCompatibilityPath(filePath: string): boolean {
  return /(^|\/)rules\/(core|shared|api|code-quality|configuration|cross-file|maintainability|performance|state|structure|testing|typescript|ui|.*legacy|.*compat)\//i.test(
    filePath.replace(/\\/g, "/"),
  );
}

function getSourceByPath(files: unknown[], filePath: string): string {
  const file = files.find((candidate) => {
    const value = candidate as { relativePath?: unknown; filePath?: unknown };
    return String(value.relativePath ?? value.filePath ?? "").replace(/\\/g, "/").replace(/^\.\//, "") === filePath;
  });

  const value = file as { source?: unknown; content?: unknown } | undefined;

  return typeof value?.source === "string"
    ? value.source
    : typeof value?.content === "string"
      ? value.content
      : "";
}

export default x012DuplicateTypeShape;
