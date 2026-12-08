import type { Finding } from "../../findings/finding.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import type { RuleDetector } from "../core/_rule-module-core";
import * as h from "./code-quality-legacy-helpers";
const LOCAL_ANY_TEXT = "local-any";
const RULE_SCORE_16 = 16;
const RULE_SCORE_24 = 24;
const RULE_SCORE_28 = 28;
const RULE_SCORE_30 = 30;
const RULE_SCORE_34 = 34;
const RULE_SCORE_40 = 40;
const RULE_SCORE_60 = 60;
const RULE_SCORE_82 = 82;

const EXPORTED_BOUNDARY_ANY = "exported-boundary-any";
const API_BOUNDARY_ANY = "api-boundary-any";

type AnySignal = {
  line: number;
  statement: string;
  kind: "exported-boundary-any" | "api-boundary-any" | "repeated-any" | "local-any";
  anyCount: number;
};

const ANY_RE = /:\s*any\b|\bas\s+any\b|<any>/g;
const TEST_GENERATED_RE =
  /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(__tests__|tests|fixtures|generated|__generated__)\//i;
const API_BOUNDARY_PATH_RE = /\/(api|server|services|clients|data|repositories|routes)\//i;
const INTEROP_PATH_RE = /\/(adapters?|interop|vendor|legacy|migrations?)\//i;
const UNKNOWN_NARROWING_RE = /\bunknown\b[\s\S]{0,180}\b(typeof|Array\.isArray|in\s+|safeParse|parse|validate|is[A-Z])/;

export const c010Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_82,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    exported_boundary_any: RULE_SCORE_34,
    api_boundary_any: RULE_SCORE_28,
    repeated_inline_any: RULE_SCORE_24,
    source_any_signal: RULE_SCORE_16,
  },
  negativeSignalWeights: {
    test_or_generated: RULE_SCORE_60,
    interop_boundary: RULE_SCORE_30,
    local_contained_any: RULE_SCORE_24,
    unknown_narrowing_nearby: RULE_SCORE_28,
  },
  maxVisiblePerFile: 3,
};

export const c010InlineAnyUsage: RuleDetector = {
  id: "C-010",
  name: "Inline any usage",
  category: "codeQuality",
  defaultSeverity: "warning",
  description: "Inline any weakens TypeScript contracts when it appears at important boundaries.",
  recommendation: "Replace boundary any with unknown plus narrowing, a precise type, or a validated schema result.",
  tags: ["code-quality", "typescript", "type-safety"],
  detect(context) {
    return h.eligibleFiles(context).flatMap((file) => {
      const source = h.sourceOf(file);
      const filePath = h.filePathOf(file);
      const signals = findAnySignals(source, filePath);

      return signals.flatMap((signal) => {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignals(signal),
          negativeSignals: collectNegativeSignals(signal, source, filePath),
          calibration: c010Calibration,
          strongContext: signal.kind === EXPORTED_BOUNDARY_ANY || signal.kind === API_BOUNDARY_ANY || signal.anyCount >= 3,
          baseScore: 8,
        });
        const finding = createVisibleFindingOrShadowFinding({
          evaluation,
          ruleId: "C-010",
          ruleName: "Inline any usage",
          category: "codeQuality",
          severity: "warning",
          confidence: "likely",
          maturity: "stable",
          filePath,
          startLine: signal.line,
          startColumn: 1,
          title: "Inline any weakens an important TypeScript boundary",
          problem:
            "This file uses inline `any` where TypeScript would otherwise protect a public, API, reusable, or repeated contract.",
          evidence: [
            `Detected pattern: ${signal.kind}.`,
            `Inline any count in file: ${signal.anyCount}.`,
            `Statement: ${signal.statement}`,
          ],
          whyItMatters:
            "`any` disables useful type checking at the exact boundary where contracts are easiest to drift.",
          recommendation:
            "Replace boundary `any` with a named type, `unknown` plus narrowing, or a validated parser/schema result. Keep interop-local casts tightly contained.",
          impactAreas: ["type-safety", "maintainability", "developer-experience"],
          dedupeKey: `C-010:${filePath}:${signal.line}:${signal.kind}`,
          relatedFiles: [],
          tags: ["code-quality", "typescript", "any"],
        });

        return finding ? [toLegacyFinding(finding)] : [];
      });
    });
  },
};

type LegacyFindingWithQualityMetadata = h.QualityFindingLike &
  Finding & {
    line: number;
    column: number;
    message: string;
  };

function toLegacyFinding(finding: Finding): LegacyFindingWithQualityMetadata {
  return {
    ...finding,
    message: finding.problem,
    line: finding.startLine ?? 1,
    column: finding.startColumn ?? 1,
    fingerprint: finding.id,
  };
}

function findAnySignals(source: string, filePath: string): AnySignal[] {
  if (!ANY_RE.test(source)) return [];
  ANY_RE.lastIndex = 0;

  const anyCount = [...source.matchAll(new RegExp(ANY_RE.source, "g"))].length;
  const lines = source.split(/\r?\n/);
  const signals: AnySignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!ANY_RE.test(line)) continue;
    ANY_RE.lastIndex = 0;

    const statement = collectStatement(lines, index);
    const exported = /\bexport\s+(async\s+)?(function|const|class)\b/.test(statement);
    const apiBoundary = API_BOUNDARY_PATH_RE.test(normalizedPath) || /\b(request|response|payload|Api|DTO|Result)\b/i.test(statement);

    signals.push({
      line: index + 1,
      statement,
      anyCount,
      kind: exported
        ? EXPORTED_BOUNDARY_ANY
        : apiBoundary
          ? API_BOUNDARY_ANY
          : anyCount >= 3
            ? "repeated-any"
            : LOCAL_ANY_TEXT,
    });
  }

  return signals.slice(0, 5);
}

function collectPositiveSignals(signal: AnySignal): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "source_any_signal", evidence: "Inline any was detected in source." },
  ];

  if (signal.kind === EXPORTED_BOUNDARY_ANY) {
    signals.push({ id: "exported_boundary_any", evidence: "Any appears on an exported/public boundary." });
  }
  if (signal.kind === API_BOUNDARY_ANY) {
    signals.push({ id: "api_boundary_any", evidence: "Any appears in an API/data boundary context." });
  }
  if (signal.anyCount >= 3) {
    signals.push({ id: "repeated_inline_any", evidence: `File contains ${signal.anyCount} inline any occurrence(s).` });
  }

  return signals;
}

function collectNegativeSignals(signal: AnySignal, source: string, filePath: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (TEST_GENERATED_RE.test(normalizedPath)) {
    signals.push({ id: "test_or_generated", evidence: "Test, fixture, or generated files are downgraded." });
  }
  if (INTEROP_PATH_RE.test(normalizedPath)) {
    signals.push({ id: "interop_boundary", evidence: "Interop/adapter/migration boundary may intentionally contain casts." });
  }
  if (signal.kind === LOCAL_ANY_TEXT && signal.anyCount === 1) {
    signals.push({ id: "local_contained_any", evidence: "Any appears local and contained rather than public/repeated." });
  }
  if (UNKNOWN_NARROWING_RE.test(source)) {
    signals.push({ id: "unknown_narrowing_nearby", evidence: "Unknown/narrowing pattern is present nearby." });
  }

  return signals;
}

function collectStatement(lines: string[], startIndex: number): string {
  return lines.slice(startIndex, Math.min(lines.length, startIndex + 4)).join(" ").replace(/\s+/g, " ").trim();
}
