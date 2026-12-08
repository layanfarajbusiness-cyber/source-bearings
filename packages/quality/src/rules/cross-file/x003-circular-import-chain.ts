import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";
import { findImportCycles } from "../../project-model/import-graph";

const X003_RULE: QualityRule = {
  id: "X-003",
  name: "Cycle circular import chain",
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
      "Circular imports create fragile module initialization order, make refactoring harder, and can cause runtime bugs when modules depend on partially initialized exports.",
    goodPattern:
      "Dependencies flow in one direction. Shared contracts, constants, and utility functions live in lower-level neutral modules.",
    badPattern:
      "Two or more files import each other directly or through a chain, such as A importing B, B importing C, and C importing A.",
  },
};

export const x003CircularImportChain: CrossFileDetector = {
  id: X003_RULE.id,
  name: X003_RULE.name,
  detect(context: CrossFileRuleContext): Finding[] {
    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    const findings: Finding[] = [];
    const seen = new Set<string>();

    for (const cycle of findImportCycles(model.graph)) {
      if (cycle.files.length < 2) {
        continue;
      }

      const cycleFiles = normalizeCycleFiles(cycle.files);
      const key = cycleFiles.slice().sort().join("|");

      if (seen.has(key)) {
        continue;
      }

      seen.add(key);

      const primaryFile = cycleFiles[0] ?? cycle.files[0];
      const source = getSourceForFile(model.files, primaryFile);

      findings.push(
        createCrossFileFinding({
          rule: X003_RULE,
          filePath: primaryFile,
          source,
          title: "Circular dependency detected",
          problem: `A circular import chain was detected: ${cycleFiles.join(
            " -> ",
          )}. Cycles make modules harder to initialize, test, and refactor.`,
          evidence: [
            `Cycle files: ${cycleFiles.join(" -> ")}.`,
            `Cycle length: ${cycleFiles.length}.`,
            "Detected by project import graph.",
          ],
          recommendation:
            "Break the cycle by extracting shared contracts/utilities into a lower-level module, moving shared types to a neutral file, or reversing the dependency direction.",
          relatedFiles: cycleFiles,
          tags: ["cross-file", "imports", "dependency-graph", "cycle"],
          dedupeParts: cycleFiles,
        }),
      );
    }

    return findings;
  },
};

function normalizeCycleFiles(files: string[]): string[] {
  if (files.length <= 1) {
    return files;
  }

  const withoutClosingDuplicate =
    files[0] === files[files.length - 1] ? files.slice(0, -1) : [...files];

  if (withoutClosingDuplicate.length <= 1) {
    return withoutClosingDuplicate;
  }

  let best = withoutClosingDuplicate;

  for (let index = 1; index < withoutClosingDuplicate.length; index += 1) {
    const rotated = [
      ...withoutClosingDuplicate.slice(index),
      ...withoutClosingDuplicate.slice(0, index),
    ];

    if (rotated.join("|") < best.join("|")) {
      best = rotated;
    }
  }

  return best;
}

function getSourceForFile(
  files: Array<{
    filePath?: string;
    relativePath?: string;
    source?: string;
    content?: string;
  }>,
  filePath: string,
): string {
  const file = files.find((candidate) => {
    return candidate.relativePath === filePath || candidate.filePath === filePath;
  });

  return file?.source ?? file?.content ?? "";
}

export default x003CircularImportChain;
