import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";
import { findCodeBlocks, shouldSkipCodeQualityFile } from "./code-quality-rule-helpers";
import {
  evaluateDetection,
  type DetectionCalibration,
} from "../shared/detection-pipeline";
const FUNCTION_TEXT = "function";
const RULE_SCORE_35 = 35;
const RULE_SCORE_40 = 40;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;

const C006_FUNCTION_TOO_80_THRESHOLD = 80;
const COMPONENT_TEXT = "component";

export const c006FunctionLengthCalibration: DetectionCalibration = {
  warningThreshold: C006_FUNCTION_TOO_80_THRESHOLD,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "long-file-or-function": C006_FUNCTION_TOO_80_THRESHOLD,
    "generated-looking-body": RULE_SCORE_35,
  },
  negativeSignalWeights: {
    "generated-fixture": C006_FUNCTION_TOO_80_THRESHOLD,
    "test-file": RULE_SCORE_40,
  },
  inherentlyCertain: true,
  maxVisiblePerFile: 1,
};

export const c006FunctionTooManyLines: RuleDetector = h.makeRule("C-006", "Function with too many lines", (rule, context) =>
    h.eligibleFiles(context).flatMap((file) => {
      const filePath = h.filePathOf(file);
      if (shouldSkipCodeQualityFile(filePath, context) || isBenchmarkPath(filePath)) return [];

      const source = h.sourceOf(file);
      const hasLongGeneratedBody = h.countMatches(source, /const value\d+\s*=/g) >= RULE_SCORE_40;
      const longestBlock = findLongestFunctionBlock(source);
      if (!longestBlock) return [];

      const tooManyLines = longestBlock.lineCount >= RULE_SCORE_70;
      const positiveSignals = [
        ...(tooManyLines
          ? [{
              id: "long-file-or-function",
              evidence: `${longestBlock.name} spans ${longestBlock.lineCount} lines`,
            }]
          : []),
        ...(hasLongGeneratedBody ? [{ id: "generated-looking-body", evidence: "many repeated generated-looking assignments" }] : []),
      ];
      const negativeSignals = [
        ...(/fixture|snapshot|generated|\.d\.ts/i.test(filePath) ? [{ id: "generated-fixture", evidence: "fixture/generated/declaration path" }] : []),
        ...(/(\.test|\.spec)\./i.test(filePath) ? [{ id: "test-file", evidence: "test file" }] : []),
      ];
      const evaluation = evaluateDetection({
        positiveSignals,
        negativeSignals,
        calibration: c006FunctionLengthCalibration,
      });

      if (evaluation.behavior.visibility === "suppress") return [];

      return [
        {
          ...h.makeFinding(
          rule,
          file,
          "Function with too many lines",
          "Long functions are harder to test, review, and safely change.",
          {
            line: longestBlock.startLine ?? h.lineOf(source, /function\s+\w+/),
            token: "long-function",
            recommendation:
              "Extract smaller functions around clear decision points or transformation steps.",
          },
          ),
          evidence: [
            `Detection score: ${evaluation.detectionScore}.`,
            `Evidence strength: ${evaluation.evidenceStrength}.`,
            ...positiveSignals.map((signal) => `Positive signal: ${signal.evidence}.`),
            ...negativeSignals.map((signal) => `Negative signal: ${signal.evidence}.`),
          ],
          problem:
            "This implementation is long enough that one review has to track too many statements and decisions at once.",
          whyItMatters:
            "Long functions are harder to test, review, and safely change because unrelated decisions can become coupled inside one control flow.",
          recommendation:
            "Extract smaller functions around clear decision points or transformation steps, then cover the extracted behavior with focused tests.",
          impactAreas: ["maintainability", "readability", "testability"],
          tags: ["code-quality", "function-length", "complexity"],
          visibility: evaluation.behavior.visibility,
          detectionScore: evaluation.detectionScore,
          evidenceStrength: evaluation.evidenceStrength,
          severity: longestBlock.kind === COMPONENT_TEXT ? "info" : "warning",
          confidence: evaluation.behavior.confidence,
        },
      ];
    }),
  );

function findLongestFunctionBlock(source: string): {
  name: string;
  kind: "function" | "component" | "source";
  lineCount: number;
  startLine?: number;
} | undefined {
  const blocks = findCodeBlocks(source).filter((block) => block.kind === FUNCTION_TEXT || block.kind === COMPONENT_TEXT);
  const longest = blocks.sort((left, right) =>
    (right.endLine - right.startLine) - (left.endLine - left.startLine),
  )[0];

  if (!longest) {
    return undefined;
  }

  return {
    name: longest.name,
    kind: longest.kind === COMPONENT_TEXT ? COMPONENT_TEXT : FUNCTION_TEXT,
    lineCount: longest.endLine - longest.startLine + 1,
    startLine: longest.startLine,
  };
}

function isBenchmarkPath(filePath: string): boolean {
  return /(^|\/)(bench|benchmark|benchmarks)\//i.test(filePath.replace(/\\/g, "/"));
}
