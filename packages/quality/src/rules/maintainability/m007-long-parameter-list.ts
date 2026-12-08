import type { Finding } from "../../findings/finding.types";
import { createRuleFinding } from "../shared/finding-utils";
import { pathOf, sourceOf } from "../shared/source-utils";
import type { MaintainabilityDetector } from "./maintainability-rule-helpers";

const RULE_ID = "M-007";
const RULE_NAME = "Long parameter list";
const MAX_PARAMS = 5;
const MAX_SOURCE_BYTES = 300_000;

const FUNCTION_PATTERNS: RegExp[] = [
  /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(([^()]*)\)/g,
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*\(([^()]*)\)\s*=>/g,
  /\b([A-Za-z_$][\w$]*)\s*\(([^()]*)\)\s*\{/g,
];

function isCodeFile(filePath: string): boolean {
  return /\.(ts|tsx|js|jsx|mts|cts|mjs|cjs)$/.test(filePath);
}

function countParameters(paramsText: string): number {
  const trimmed = paramsText.trim();
  if (!trimmed) return 0;

  return trimmed
    .split(",")
    .map((param) => param.trim())
    .filter(Boolean)
    .length;
}


function isIgnoredFile(file: unknown): boolean {
  const value = file as Record<string, unknown>;
  return (
    value.status === "ignored" ||
    value.status === "skipped" ||
    value.ignored === true ||
    value.isIgnored === true ||
    value.skip === true ||
    value.skipped === true
  );
}

function isGeneratedFile(file: unknown, filePath: string): boolean {
  const value = file as Record<string, unknown>;

  if (value.generated === true || value.isGenerated === true) {
    return true;
  }

  return /(^|\/)(dist|build|coverage|\.next|node_modules)(\/|$)/.test(filePath) ||
    /\.generated\.|\.gen\.|generated/i.test(filePath);
}

function shouldScanFile(file: unknown, filePath: string, context: { includeGenerated?: boolean }): boolean {
  if (isIgnoredFile(file)) return false;
  if (!context.includeGenerated && isGeneratedFile(file, filePath)) return false;
  return true;
}

export const m007LongParameterList: MaintainabilityDetector = {
  id: RULE_ID,
  name: RULE_NAME,
  detect(context): Finding[] {
    const findings: Finding[] = [];

    for (const file of context.files ?? []) {
      const filePath = pathOf(file);
      const source = sourceOf(file);

      if (!filePath || !isCodeFile(filePath)) continue;
      if (!shouldScanFile(file, filePath, context)) continue;
      if (!source || source.length > MAX_SOURCE_BYTES) continue;

      for (const pattern of FUNCTION_PATTERNS) {
        pattern.lastIndex = 0;

        let match: RegExpExecArray | null;

        while ((match = pattern.exec(source)) !== null) {
          const functionName = match[1] || "anonymous function";
          const paramsText = match[2] || "";
          const paramCount = countParameters(paramsText);

          if (paramCount > MAX_PARAMS) {
            findings.push(
              createRuleFinding({
                ruleId: RULE_ID,
                ruleName: RULE_NAME,
                category: "maintainability",
                severity: "warning",
                confidence: "likely",
                filePath,
                source,
                token: match[0],
                title: "Function has too many parameters",
                message: `${functionName} has ${paramCount} parameters. This makes the function harder to understand, test, and reuse.`,
                recommendation:
                  "Group related parameters into an options object, split responsibilities, or introduce a small domain object.",
                evidence: [paramsText.slice(0, 180)],
                tags: ["maintainability", "complexity", "functions"],
              }),
            );
          }

          if (pattern.lastIndex <= match.index) {
            pattern.lastIndex = match.index + 1;
          }
        }
      }
    }

    return findings;
  },
};

export default m007LongParameterList;
