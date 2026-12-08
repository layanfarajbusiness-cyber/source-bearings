import type { QualityRule } from "../core/rule.types";
import type { Finding } from "../../findings/finding.types";
import {
  classifyFindingRisk,
  toLegacySeverity,
} from "../../classification";
import {
  activeFiles,
  basename,
  countMatches,
  createFinding,
  defineTestingRule,
  describeMatchingTestSignals,
  hasAssertion,
  hasErrorPathTest,
  hasMatchingTest,
  isApiRoutePath,
  isProductionSource,
  isTestFilePath,
  pathOf,
  sourceOf,
  testFiles,
  type TestingDetector,
} from "./testing-rule-helpers";
import {
  evaluateDetection,
  type DetectionCalibration,
} from "../shared/detection-pipeline";

const RULE_SCORE_20 = 20;
const RULE_SCORE_35 = 35;
const RULE_SCORE_40 = 40;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const RULE_SCORE_80 = 80;

export const t001MissingTestCoverageCalibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "production-source": RULE_SCORE_35,
    "no-matching-test": RULE_SCORE_35,
    "behavioral-source": RULE_SCORE_20,
  },
  negativeSignalWeights: {
    "barrel-export": RULE_SCORE_70,
    "matching-test": RULE_SCORE_80,
    "type-only-file": RULE_SCORE_60,
  },
  maxVisiblePerFile: 1,
};

export const t001MissingTestCoverageDetector: TestingDetector = {
    id: "T-001",
    name: "Missing test coverage",
    detect(context) {
      const files = activeFiles(context);
      const tests = files.filter(isTestFilePath);

      return files
        .filter((file) => isProductionSource(file) && !isSimpleBarrelSourceFile(pathOf(file), sourceOf(file)) && !hasMatchingTest(file, tests))
        .map((file) => {
          const matchingSignals = describeMatchingTestSignals(file);
          const source = sourceOf(file);
          const evaluation = evaluateDetection({
            positiveSignals: [
              { id: "production-source", evidence: "file is production source" },
              { id: "no-matching-test", evidence: "no matching nearby/importing test file found" },
              ...(/\b(function|class|=>|return|if|switch|fetch|use[A-Z])\b/.test(source)
                ? [{ id: "behavioral-source", evidence: "file contains behavior-bearing implementation signals" }]
                : []),
            ],
            negativeSignals: [
              ...(isSimpleBarrelSourceFile(pathOf(file), source) ? [{ id: "barrel-export", evidence: "simple barrel export" }] : []),
              ...(/\.d\.ts$|(^|\/)(types|schemas)\//i.test(pathOf(file)) ? [{ id: "type-only-file", evidence: "type-only/declaration path" }] : []),
            ],
            calibration: t001MissingTestCoverageCalibration,
          });

          if (evaluation.behavior.visibility === "suppress") {
            return undefined;
          }

          const risk = classifyFindingRisk({
            impact: "low",
            confidence: evaluation.behavior.confidence,
            evidenceStrength: evaluation.evidenceStrength,
            scope: "project",
            source: "rule-threshold",
            reasons: [
              "Missing test coverage reduces project confidence, but it does not prove production behavior is broken.",
              `Detection score ${evaluation.detectionScore} produced ${evaluation.behavior.visibility} visibility and ${evaluation.behavior.confidence} confidence.`,
            ],
          });

          return {
            ...createFinding({
            ruleId: "T-001",
            title: "Production source file is missing test coverage",
            message: `Production source file ${pathOf(file)} does not have a matching test file.`,
            recommendation: "Add a focused unit test or integration test for this source file.",
            filePath: pathOf(file),
            source: sourceOf(file),
            token: basename(pathOf(file)).replace(/\.(tsx?|jsx?)$/, ""),
            evidence: [
              {
                pattern: `No matching test was found for ${matchingSignals.sourcePath}. Expected nearby test paths checked: ${matchingSignals.expectedNearbyTestPaths.join(", ")}.`,
                reason:
                  "The detector checked nearby test path conventions, matching source stem, compact source path, and import references from test files.",
                affectedRole: "Test owner / reviewer",
                recommendation:
                  "Add a focused test for the exported or user-visible behavior of this source file.",
                location: {
                  filePath: matchingSignals.sourcePath,
                },
                snippet: `Matching signals checked: source stem "${matchingSignals.sourceStem}", compact path "${matchingSignals.compactSourcePath}", import references ${matchingSignals.importReferenceCandidates.join(" or ")}.`,
              },
            ],
          }),
            visibility: evaluation.behavior.visibility,
            detectionScore: evaluation.detectionScore,
            evidenceStrength: evaluation.evidenceStrength,
            severity: toLegacySeverity(risk.impact),
            confidence: evaluation.behavior.confidence,
            risk,
          };
        }).filter(Boolean) as Finding[];
    },
  };

export const t001MissingTestCoverage: QualityRule = defineTestingRule(t001MissingTestCoverageDetector);


function isBarrelExportFile(filePath: string, source: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  if (!/(^|\/)index\.(ts|tsx|js|jsx)$/i.test(normalized)) {
    return false;
  }

  const meaningfulLines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//"));

  if (meaningfulLines.length === 0) {
    return false;
  }

  return meaningfulLines.every((line) =>
    /^export\s+(\*|\{|\w)/.test(line) &&
    !/\bfunction\b|\bclass\b|=>|\bconst\b|\blet\b|\bvar\b/.test(line),
  );
}


function isSimpleBarrelSourceFile(filePath: string, source: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (!/(^|\/)index\.(ts|tsx|js|jsx)$/i.test(normalizedPath)) {
    return false;
  }

  const meaningfulLines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//"));

  if (meaningfulLines.length === 0) {
    return false;
  }

  return meaningfulLines.every((line) =>
    /^export\s+(\*|\{[^}]*\})\s+from\s+["'][^"']+["'];?$/.test(line) ||
    /^export\s+type\s+\{[^}]*\}\s+from\s+["'][^"']+["'];?$/.test(line),
  );
}
