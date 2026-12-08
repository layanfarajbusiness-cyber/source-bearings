import type { GroupedFinding } from "../findings/finding.types";
import type { PublicFindingExplanation } from "./public-finding-explanation";
import { extractRuleId, getPublicRuleGuidance } from "./public-rule-guidance-catalog";
import {
  assertValidPublicFindingExplanation,
  createPublicFindingExplanation,
} from "./public-finding-explanation";

type ExplainedGroupedFinding = GroupedFinding & {
  publicExplanation?: PublicFindingExplanation;
};

type GroupRecord = GroupedFinding & {
  publicExplanation?: PublicFindingExplanation;
  ruleId?: string;
  category?: string;
  severity?: string;
  recommendation?: string;
  affectedFiles?: number;
};

export function addPublicExplanationsToGroupedFindings(
  groups: GroupedFinding[],
): ExplainedGroupedFinding[] {
  return groups.map((group): ExplainedGroupedFinding => {
    const record: GroupRecord = group;

    if (record.publicExplanation) {
      return record;
    }

    return {
      ...group,
      publicExplanation: buildGroupedPublicExplanation(record),
    };
  });
}

function buildGroupedPublicExplanation(
  group: GroupRecord,
): PublicFindingExplanation {
  const title = cleanText(group.title) || "Quality finding";
  const category = cleanText(group.category) || "quality";
  const ruleId = cleanText(group.ruleId) || extractRuleId(title);
  const count = Math.max(1, Number(group.count) || 1);
  const affectedFiles = Math.max(
    1,
    Number(group.affectedFiles) ||
      (Array.isArray(group.findings) ? group.findings.length : count),
  );

  const guidance = getPublicRuleGuidance({
    ruleId,
    title,
    category,
  });

  const explanation = createPublicFindingExplanation({
    problem: guidance.problem,
    evidence: buildGroupedEvidence({
      title,
      ruleId,
      count,
      affectedFiles,
    }),
    whyItMatters: guidance.whyItMatters,
    recommendedFix: guidance.recommendedFix,
    safeFixOrder: guidance.safeFixOrder,
    doNotDo: guidance.doNotDo,
    confidence: guidance.confidence,
    falsePositiveGuidance: guidance.falsePositiveGuidance,
    expectedResult: guidance.expectedResult,
  });

  assertValidPublicFindingExplanation(explanation);
  return explanation;
}

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function buildGroupedEvidence(input: {
  title: string;
  ruleId: string;
  count: number;
  affectedFiles: number;
}): string[] {
  const isFileSizeFinding =
    input.ruleId === "M-001" ||
    input.title.toLowerCase().includes("source file is too large") ||
    input.title.toLowerCase().includes("approaching risky size");

  return [
    isFileSizeFinding
      ? `${input.affectedFiles} files are reported under this file-size maintainability pattern.`
      : `${input.count} finding${input.count === 1 ? "" : "s"} were grouped under ${input.title}.`,
    `Affected files: ${input.affectedFiles}.`,
  ];
}
