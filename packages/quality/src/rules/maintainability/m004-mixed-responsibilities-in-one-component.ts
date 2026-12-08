import {
  activeFiles,
  countMatches,
  createFinding,
  isJsxPath,
  lineCount,
  maxBraceDepth,
  nonEmptyLineCount,
  pathOf,
  repeatedStringLiteral,
  sourceOf,
  type MaintainabilityDetector,
} from "./maintainability-rule-helpers";
import {
  evaluateDetection,
  type DetectionCalibration,
} from "../shared/detection-pipeline";
import type { Finding } from "../../findings/finding.types";
const RULE_SCORE_15 = 15;
const RULE_SCORE_25 = 25;
const RULE_SCORE_35 = 35;
const RULE_SCORE_40 = 40;
const RULE_SCORE_45 = 45;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;

const M004_MIXED_RESPONSIBILITIES_20_THRESHOLD = 20;

export const m004MixedResponsibilitiesCalibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "ui-rendering": M004_MIXED_RESPONSIBILITIES_20_THRESHOLD,
    state: M004_MIXED_RESPONSIBILITIES_20_THRESHOLD,
    effect: M004_MIXED_RESPONSIBILITIES_20_THRESHOLD,
    "data-access": RULE_SCORE_25,
    forms: RULE_SCORE_15,
  },
  negativeSignalWeights: {
    "layout-only": RULE_SCORE_45,
    "delegated-hook": RULE_SCORE_35,
  },
  maxVisiblePerFile: 1,
};

export const m004MixedResponsibilitiesInOneComponent: MaintainabilityDetector = {
    id: "M-004",
    name: "Mixed responsibilities in one component",
    defaultConfidence: "likely",
    maturity: "heuristic",
    detect(context) {
      return activeFiles(context)
        .filter((file) => {
          const source = sourceOf(file);
          return isJsxPath(pathOf(file)) &&
            /useState|useEffect|fetch|axios|localStorage|sessionStorage|FormData|onSubmit|await/i.test(source) &&
            /<form|<table|<section|<main|<button|className=/i.test(source) &&
            countMatches(source, /\b(useState|useEffect|fetch|axios|localStorage|sessionStorage|onSubmit)\b/g) >= 3;
        })
        .map((file) => {
          const source = sourceOf(file);
          const evaluation = evaluateDetection({
            positiveSignals: [
              { id: "ui-rendering", evidence: "component renders JSX UI" },
              ...(/\buseState\b/.test(source) ? [{ id: "state", evidence: "component owns state" }] : []),
              ...(/\buseEffect\b/.test(source) ? [{ id: "effect", evidence: "component owns effects" }] : []),
              ...(/\b(fetch|axios|localStorage|sessionStorage|FormData)\b/i.test(source) ? [{ id: "data-access", evidence: "component owns data/browser access" }] : []),
              ...(/\b(onSubmit|<form)\b/i.test(source) ? [{ id: "forms", evidence: "component owns form behavior" }] : []),
            ],
            negativeSignals: [
              ...(/\b(use[A-Z][A-Za-z0-9_]*(Query|Data|Mutation|Form))\b/.test(source) ? [{ id: "delegated-hook", evidence: "logic appears delegated to hook" }] : []),
            ],
            calibration: m004MixedResponsibilitiesCalibration,
            strongContext: true,
          });

          if (evaluation.behavior.visibility === "suppress") {
            return undefined;
          }

          return {
            ...createFinding({
            ruleId: "M-004",
            confidence: evaluation.behavior.confidence,
            maturity: "heuristic",
            filePath: pathOf(file),
            source,
            title: "Component mixes too many responsibilities",
            message:
              "This component appears to mix UI rendering, state, effects, and business/data logic.",
            recommendation:
              "Extract data access, state transitions, or form logic into hooks/services and keep the component focused on rendering.",
            token: "useState",
          }),
            visibility: evaluation.behavior.visibility,
            detectionScore: evaluation.detectionScore,
            evidenceStrength: evaluation.evidenceStrength,
            severity: "warning",
            confidence: evaluation.behavior.confidence,
          };
        }).filter(Boolean) as Finding[];
    },
  };
