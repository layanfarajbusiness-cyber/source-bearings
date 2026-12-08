import {
  activeFiles,
  countMatches,
  lineCount,
  maxBraceDepth,
  pathOf,
  sourceOf,
  type MaintainabilityDetector,
} from "./maintainability-rule-helpers";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const RULE_SCORE_12 = 12;
const RULE_SCORE_14 = 14;
const RULE_SCORE_20 = 20;
const RULE_SCORE_22 = 22;
const RULE_SCORE_28 = 28;
const RULE_SCORE_34 = 34;
const RULE_SCORE_36 = 36;
const RULE_SCORE_42 = 42;
const RULE_SCORE_50 = 50;
const RULE_SCORE_62 = 62;
const RULE_SCORE_84 = 84;
const RULE_SCORE_120 = 120;
const RULE_SCORE_140 = 140;

const M005_HIGH_BRANCHING_18_THRESHOLD = 18;
const MAINTAINABILITY = "maintainability";

const BRANCH_RE = /\b(if|else if|switch|case|for|while|catch)\b|\?[^:]+:/g;
const BUSINESS_DECISION_RE = /\b(status|role|permission|type|kind|state|plan|tier|mode|action|result|error)\b/i;
const EXPECTED_BRANCHING_RE = /\b(parser|visitor|stateMachine|createMachine|reducer|tokenizer|lexer|grammar|walk[A-Z]|visit[A-Z])\b/i;
const TEST_GENERATED_RE =
  /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(__tests__|tests|fixtures|generated|__generated__)\//i;

export const m005Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_84,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    high_branch_count: RULE_SCORE_34,
    legacy_branch_threshold_crossed: RULE_SCORE_20,
    high_nesting_depth: RULE_SCORE_22,
    long_branching_file: M005_HIGH_BRANCHING_18_THRESHOLD,
    mixed_decision_families: M005_HIGH_BRANCHING_18_THRESHOLD,
  },
  negativeSignalWeights: {
    parser_or_state_machine: RULE_SCORE_36,
    test_or_generated: RULE_SCORE_50,
    small_switch_mapping: RULE_SCORE_28,
  },
  maxVisiblePerFile: 2,
};

export const m005HighBranchingComplexity: MaintainabilityDetector = {
    id: "M-005",
    defaultConfidence: "possible",
    maturity: "heuristic",
    name: "High branching complexity",
    detect(context) {
      return activeFiles(context)
        .flatMap((file) => {
          const source = sourceOf(file);
          const filePath = pathOf(file);
          const branchCount = countMatches(source, BRANCH_RE);

          if (branchCount < RULE_SCORE_12) return [];

          const depth = maxBraceDepth(source);
          const lines = lineCount(source);
          const evaluation = evaluateDetection({
            positiveSignals: collectPositiveSignals(source, branchCount, depth, lines),
            negativeSignals: collectNegativeSignals(source, filePath, branchCount, lines),
            calibration: m005Calibration,
            strongContext: branchCount >= M005_HIGH_BRANCHING_18_THRESHOLD || depth >= 7 || (branchCount >= RULE_SCORE_12 && lines >= RULE_SCORE_140 && BUSINESS_DECISION_RE.test(source)),
            baseScore: 8,
          });
          const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: "M-005",
            ruleName: "High branching complexity",
            category: MAINTAINABILITY,
            severity: "warning",
            confidence: "possible",
            maturity: "heuristic",
            filePath,
            startLine: findBranchLine(source),
            startColumn: 1,
            title: "Source has high branching complexity",
            problem:
              "This file has enough branching and nesting evidence to make paths harder to review and test.",
            evidence: [
              `Branch signals: ${branchCount}.`,
              `Maximum brace depth: ${depth}.`,
              `Line count: ${lines}.`,
            ],
            whyItMatters:
              "High branching makes it easier to miss behavior paths during review, testing, and future changes.",
            recommendation:
              "Split complex logic into smaller functions, guard clauses, lookup maps, or strategy-style handlers when the branches represent different responsibilities.",
            impactAreas: [MAINTAINABILITY, "testability", "readability"],
            dedupeKey: `M-005:${filePath}:${branchCount}:${depth}`,
            relatedFiles: [],
            tags: [MAINTAINABILITY, "branching", "complexity"],
          });

          return finding ? [finding] : [];
        });
    },
  };

function collectPositiveSignals(
  source: string,
  branchCount: number,
  depth: number,
  lines: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "high_branch_count", evidence: `File has ${branchCount} branch signal(s).` },
  ];

  if (depth >= 6) signals.push({ id: "high_nesting_depth", evidence: `Brace nesting reaches depth ${depth}.` });
  if (branchCount >= RULE_SCORE_12) signals.push({ id: "legacy_branch_threshold_crossed", evidence: "Branch count crosses the legacy review threshold." });
  if (lines >= RULE_SCORE_140) signals.push({ id: "long_branching_file", evidence: `Branching appears in a ${lines}-line file.` });
  if (BUSINESS_DECISION_RE.test(source)) signals.push({ id: "mixed_decision_families", evidence: "Branches reference business/render/result decision terms." });

  return signals;
}

function collectNegativeSignals(
  source: string,
  filePath: string,
  branchCount: number,
  lines: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (TEST_GENERATED_RE.test(normalizedPath)) signals.push({ id: "test_or_generated", evidence: "Test/generated files are downgraded." });
  if (EXPECTED_BRANCHING_RE.test(source) || EXPECTED_BRANCHING_RE.test(normalizedPath)) {
    signals.push({ id: "parser_or_state_machine", evidence: "Parser/visitor/state-machine code commonly owns branching." });
  }
  if (branchCount <= RULE_SCORE_14 && lines < RULE_SCORE_120 && /\bswitch\s*\(/.test(source)) {
    signals.push({ id: "small_switch_mapping", evidence: "Branching looks like a small switch/mapping table." });
  }

  return signals;
}

function findBranchLine(source: string): number {
  const index = source.search(/\b(if|switch|case|for|while|catch)\b|\?[^:]+:/);
  if (index < 0) return 1;
  return source.slice(0, index).split(/\r?\n/).length;
}
