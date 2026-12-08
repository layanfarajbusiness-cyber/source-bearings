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
const RULE_SCORE_14 = 14;
const RULE_SCORE_18 = 18;
const RULE_SCORE_24 = 24;
const RULE_SCORE_25 = 25;
const RULE_SCORE_28 = 28;
const RULE_SCORE_30 = 30;
const RULE_SCORE_34 = 34;
const RULE_SCORE_40 = 40;
const RULE_SCORE_44 = 44;
const RULE_SCORE_46 = 46;
const RULE_SCORE_50 = 50;
const RULE_SCORE_64 = 64;
const RULE_SCORE_86 = 86;
const RULE_SCORE_140 = 140;
const RULE_SCORE_180 = 180;

const MAINTAINABILITY = "maintainability";

function countImportDeclarations(source: string): number {
  return source
    .split(/\r?\n/)
    .filter((line) => /^\s*import\s+(?:type\s+)?[\s\S]+?\s+from\s+["'][^"']+["'];?\s*$/.test(line))
    .length;
}

function countImportLayerFamilies(source: string): number {
  const families = [
    /from\s+["'`][^"'`]*(components|ui|views|pages|app)[^"'`]*["'`]/,
    /from\s+["'`][^"'`]*(api|services|clients|server|data|repositories)[^"'`]*["'`]/,
    /from\s+["'`][^"'`]*(domain|models|entities|types|contracts)[^"'`]*["'`]/,
    /from\s+["'`][^"'`]*(config|env|settings)[^"'`]*["'`]/,
    /from\s+["'`][^"'`]*(infra|database|db|prisma|supabase)[^"'`]*["'`]/,
    /from\s+["'`][^"'`]*(utils|helpers|shared|lib)[^"'`]*["'`]/,
  ];

  return families.filter((pattern) => pattern.test(source)).length;
}

const TEST_STORY_GENERATED_RE =
  /(\.test|\.spec|\.stories)\.(ts|tsx|js|jsx)$|(^|\/)(__tests__|tests|stories|fixtures|generated|__generated__)\//i;
const PAGE_SHELL_RE = /\/(app|pages|routes|screens|views)\/|\/page\.(tsx|jsx)$/i;
const IMPORTED_SECTION_RE = /import\s+\{?[^;\n]*(Section|Panel|Page|Layout|Header|Footer|Hero|Card)[^;\n]*\}?\s+from/g;

export const m003Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_64,
  shadowThreshold: RULE_SCORE_44,
  positiveSignalWeights: {
    high_import_count: RULE_SCORE_34,
    legacy_import_threshold_crossed: RULE_SCORE_46,
    mixed_import_layers: RULE_SCORE_28,
    large_high_fanout_file: RULE_SCORE_18,
    branching_high_fanout_file: RULE_SCORE_14,
  },
  negativeSignalWeights: {
    test_story_generated: RULE_SCORE_50,
    composed_page_shell: RULE_SCORE_34,
    registry_or_index_file: RULE_SCORE_40,
    focused_integration_file: RULE_SCORE_24,
  },
  maxVisiblePerFile: 2,
};

function isRegistryOrRuleIndexFile(filePath: string, source: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  if (!/(^|\/)index\.(ts|tsx|js|jsx)$/i.test(normalized)) {
    return false;
  }

  if (!/(^|\/)rules\//i.test(normalized)) {
    return false;
  }

  return /export\s+const\s+\w*Rules\s*:\s*QualityRule\[\]/.test(source);
}

export const m003TooManyImportsInOneFile: MaintainabilityDetector = {
    id: "M-003",
    name: "Too many imports in one file",
    detect(context) {
      return activeFiles(context)
        .flatMap((file) => {
          const source = sourceOf(file);
          const importCount = file.metrics?.importCount ?? countImportDeclarations(source);

          if (importCount < RULE_SCORE_25 || isRegistryOrRuleIndexFile(pathOf(file), source)) return [];

          const filePath = pathOf(file);
          const families = countImportLayerFamilies(source);
          const lines = lineCount(source);
          const depth = maxBraceDepth(source);
          const evaluation = evaluateDetection({
            positiveSignals: collectPositiveSignals(importCount, families, lines, depth),
            negativeSignals: collectNegativeSignals(source, filePath, families, lines),
            calibration: m003Calibration,
            strongContext: importCount >= RULE_SCORE_30 && families >= 3 && (lines >= RULE_SCORE_140 || depth >= 5),
            baseScore: 8,
          });
          const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: "M-003",
            ruleName: "Too many imports in one file",
            category: MAINTAINABILITY,
            severity: "warning",
            confidence: "likely",
            maturity: "heuristic",
            filePath,
            startLine: 1,
            startColumn: 1,
            title: "File imports too many unrelated dependencies",
            problem:
              "This file imports many modules across unrelated layers, suggesting high fan-out or mixed responsibility.",
            evidence: [
              `Import declarations: ${importCount}.`,
              `Import layer families: ${families}.`,
              `Line count: ${lines}.`,
              `Maximum brace depth: ${depth}.`,
            ],
            whyItMatters:
              "High import fan-out makes files harder to understand, test, and safely split because many dependencies are coupled in one place.",
            recommendation:
              "Move related behavior behind smaller services/components and reduce direct dependencies. Keep clean page shells and focused integration modules intact.",
            impactAreas: [MAINTAINABILITY, "architecture", "testability"],
            dedupeKey: `M-003:${filePath}:${importCount}:${families}`,
            relatedFiles: [],
            tags: [MAINTAINABILITY, "imports", "fan-out"],
          });

          return finding ? [finding] : [];
        });
    },
  };

function collectPositiveSignals(
  importCount: number,
  families: number,
  lines: number,
  depth: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "high_import_count", evidence: `File has ${importCount} import declaration(s).` },
  ];

  if (families >= 3) signals.push({ id: "mixed_import_layers", evidence: `Imports span ${families} layer family signal(s).` });
  if (importCount >= RULE_SCORE_25) signals.push({ id: "legacy_import_threshold_crossed", evidence: "Import count crosses the legacy review threshold." });
  if (lines >= RULE_SCORE_140) signals.push({ id: "large_high_fanout_file", evidence: `High fan-out file is ${lines} lines long.` });
  if (depth >= 5) signals.push({ id: "branching_high_fanout_file", evidence: `High fan-out file has nesting depth ${depth}.` });

  return signals;
}

function collectNegativeSignals(
  source: string,
  filePath: string,
  families: number,
  lines: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (TEST_STORY_GENERATED_RE.test(normalizedPath)) signals.push({ id: "test_story_generated", evidence: "Test/story/generated files are downgraded." });
  if (PAGE_SHELL_RE.test(normalizedPath) && countMatches(source, IMPORTED_SECTION_RE) >= 4 && families <= 2) {
    signals.push({ id: "composed_page_shell", evidence: "Page shell composes imported sections rather than owning many layers." });
  }
  if (/(^|\/)(index|registry)\.(ts|tsx|js|jsx)$/i.test(normalizedPath)) {
    signals.push({ id: "registry_or_index_file", evidence: "Index/registry files commonly centralize imports." });
  }
  if (families <= 2 && lines < RULE_SCORE_180) {
    signals.push({ id: "focused_integration_file", evidence: "Imports appear focused around one or two layer families." });
  }

  return signals;
}
