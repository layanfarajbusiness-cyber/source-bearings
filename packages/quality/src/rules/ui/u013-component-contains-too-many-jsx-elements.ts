import type { Finding } from "../../findings/finding.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import type { UiDetector } from "./u-rule-helpers";
import {
  activeFiles,
  countMatches,
  findLocation,
  maxJsxDepth,
  pathOf,
  sourceOf,
} from "./u-rule-helpers";

const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_20 = 20;
const RULE_SCORE_24 = 24;
const RULE_SCORE_28 = 28;
const RULE_SCORE_44 = 44;
const RULE_SCORE_48 = 48;
const RULE_SCORE_60 = 60;
const RULE_SCORE_64 = 64;
const RULE_SCORE_80 = 80;
const RULE_SCORE_88 = 88;
const RULE_SCORE_90 = 90;
const RULE_SCORE_120 = 120;
const RULE_SCORE_130 = 130;

const JSX_ELEMENT_RE = /<[A-Za-z][A-Za-z0-9.:-]*\b/g;
const STATEFUL_UI_RE =
  /\b(useState|useReducer|useEffect|useQuery|useMutation|useSWR|fetch\s*\(|axios\.|handle[A-Z][A-Za-z0-9_]*|on[A-Z][A-Za-z0-9_]*)\b/;
const BRANCH_RE = /\b(if|switch|case)\b|\?\s*<|&&\s*</g;
const LIST_RENDER_RE = /\.map\s*\([^)]*=>\s*\(?\s*</;

export const u013Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_88,
  infoThreshold: RULE_SCORE_64,
  shadowThreshold: RULE_SCORE_44,
  positiveSignalWeights: {
    many_jsx_elements: RULE_SCORE_48,
    high_line_count: RULE_SCORE_24,
    nested_jsx_structure: RULE_SCORE_16,
    mixed_component_behavior: RULE_SCORE_28,
    repeated_render_branches: RULE_SCORE_16,
  },
  negativeSignalWeights: {
    mostly_static_layout: RULE_SCORE_24,
    intentional_list_rendering: RULE_SCORE_20,
    low_stateful_behavior: RULE_SCORE_18,
  },
  maxVisiblePerFile: 2,
};

export const u013ComponentContainsTooManyJSXElements: UiDetector = {
  id: "U-013",
  name: "Component contains too many JSX elements",
  detect(context) {
    const findings: Finding[] = [];

    for (const file of activeFiles(context)) {
      const source = sourceOf(file);
      const filePath = pathOf(file);
      const elementCount = countMatches(source, JSX_ELEMENT_RE);
      const lineCount = file.metrics?.lineCount ?? source.split(/\r?\n/).length;
      const depth = maxJsxDepth(source);

      if (elementCount < RULE_SCORE_60 && lineCount < RULE_SCORE_90) {
        continue;
      }

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(source, elementCount, lineCount, depth),
        negativeSignals: collectNegativeSignals(source, elementCount, lineCount),
        calibration: u013Calibration,
        strongContext: STATEFUL_UI_RE.test(source) && (elementCount >= RULE_SCORE_80 || lineCount >= RULE_SCORE_120),
        baseScore: 8,
      });
      const location = findLocation(source, "return");
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "U-013",
        ruleName: "Component contains too many JSX elements",
        category: "ui",
        severity: "warning",
        confidence: "likely",
        maturity: "stable",
        filePath,
        startLine: location.line,
        startColumn: location.column,
        title: "Component renders a large JSX surface",
        problem:
          "This component renders a large JSX surface. The finding is strongest when the same component also owns state, branches, handlers, or async behavior.",
        evidence: [
          `JSX element count: ${elementCount}.`,
          `File/component line count: ${lineCount}.`,
          `Maximum JSX nesting depth: ${depth}.`,
        ],
        whyItMatters:
          "Large JSX surfaces become hard to review and change when rendering, state, and behavior are mixed in one component.",
        recommendation:
          "Extract repeated sections, item rows, or behavior-heavy regions into focused child components, and move stateful behavior into a hook when appropriate.",
        impactAreas: ["maintainability", "readability", "testability"],
        dedupeKey: `U-013:${filePath}:${location.line}:${elementCount}`,
        relatedFiles: [],
        tags: ["ui", "components", "jsx-size"],
      });

      if (finding) findings.push(finding);
    }

    return findings;
  },
};

function collectPositiveSignals(
  source: string,
  elementCount: number,
  lineCount: number,
  depth: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (elementCount >= RULE_SCORE_60) {
    signals.push({
      id: "many_jsx_elements",
      evidence: `Component renders ${elementCount} JSX element(s).`,
    });
  }

  if (lineCount >= RULE_SCORE_90) {
    signals.push({
      id: "high_line_count",
      evidence: `Component spans ${lineCount} line(s).`,
    });
  }

  if (depth >= 6) {
    signals.push({
      id: "nested_jsx_structure",
      evidence: `JSX nesting reaches depth ${depth}.`,
    });
  }

  if (STATEFUL_UI_RE.test(source)) {
    signals.push({
      id: "mixed_component_behavior",
      evidence: "Large JSX is mixed with state, effects, handlers, queries, or transport calls.",
    });
  }

  if (countMatches(source, BRANCH_RE) >= 6) {
    signals.push({
      id: "repeated_render_branches",
      evidence: "Render path contains repeated branch/conditional signals.",
    });
  }

  return signals;
}

function collectNegativeSignals(
  source: string,
  elementCount: number,
  lineCount: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (!STATEFUL_UI_RE.test(source)) {
    signals.push({
      id: "mostly_static_layout",
      evidence: "Large JSX appears mostly static/layout-oriented.",
    });
  }

  if (LIST_RENDER_RE.test(source)) {
    signals.push({
      id: "intentional_list_rendering",
      evidence: "JSX volume appears partly driven by intentional list rendering.",
    });
  }

  if (elementCount < RULE_SCORE_80 && lineCount < RULE_SCORE_130 && !STATEFUL_UI_RE.test(source)) {
    signals.push({
      id: "low_stateful_behavior",
      evidence: "No strong stateful behavior signal was found with this JSX size.",
    });
  }

  return signals;
}
