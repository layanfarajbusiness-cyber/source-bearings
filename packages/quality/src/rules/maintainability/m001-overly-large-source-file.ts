import {
  activeFiles,
  createFinding,
  lineCount,
  nonEmptyLineCount,
  pathOf,
  sourceOf,
  type MaintainabilityDetector,
} from "./maintainability-rule-helpers";
import {
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const CONFIRMED_TEXT = "confirmed";
const RULE_SCORE_18 = 18;
const RULE_SCORE_35 = 35;
const RULE_SCORE_40 = 40;
const RULE_SCORE_55 = 55;
const RULE_SCORE_60 = 60;
const RULE_SCORE_70 = 70;
const RULE_SCORE_80 = 80;
const RULE_SCORE_100 = 100;
const HTTP_STATUS_400 = 400;
const RULE_SCORE_600 = 600;
const RULE_SCORE_900 = 900;
const RULE_SCORE_18000 = 18000;
const RULE_SCORE_24000 = 24000;
const RULE_SCORE_36000 = 36000;

const M001_OVERLY_LARGE_25_THRESHOLD = 25;
const TYPES_TS_TEXT = ".types.ts";
const SCHEMA_TS_TEXT = ".schema.ts";

type LargeFileBand = {
  severity: "warning" | "info";
  confidence: "confirmed" | "likely" | "possible";
  message: string;
  recommendation: string;
};

export const m001LargeFileCalibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    "large-line-count": RULE_SCORE_35,
    "very-large-line-count": RULE_SCORE_55,
    "large-byte-size": M001_OVERLY_LARGE_25_THRESHOLD,
    "implementation-weight": M001_OVERLY_LARGE_25_THRESHOLD,
    "mixed-domains": M001_OVERLY_LARGE_25_THRESHOLD,
  },
  negativeSignalWeights: {
    "generated-or-declaration": RULE_SCORE_100,
    "type-or-schema-file": RULE_SCORE_80,
    "registry-or-dictionary": RULE_SCORE_70,
    "low-risk-rule-helper": RULE_SCORE_40,
  },
  maxVisiblePerFile: 1,
};

function isSoftenedLargeFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  return (
    normalized.endsWith(TYPES_TS_TEXT) ||
    normalized.endsWith(SCHEMA_TS_TEXT) ||
    normalized.endsWith("/index.ts") ||
    /(^|\/)default-[^/]+\.ts$/i.test(normalized) ||
    /(^|\/)[^/]+-registry\.ts$/i.test(normalized) ||
    /(^|\/)rule-registry\.ts$/i.test(normalized) ||
    /(^|\/)entrypoints\/[^/]+-rules\.ts$/i.test(normalized)
  );
}


function isStableRegistryOrDataFile(filePath: string, source: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();

  const looksLikeRegistryPath =
    /(^|\/)([^/]+-)?(registry|dictionary|catalog|tokens|constants|config|defaults|fixtures|schema|types)\.(ts|tsx|js|jsx)$/.test(
      normalized,
    ) ||
    /(^|\/)(registries|dictionaries|catalogs|constants|config|configs|schemas|types)\//.test(
      normalized,
    );

  if (!looksLikeRegistryPath) return false;

  const functionLikeCount = (
    source.match(/\b(function|class\s+|if\s*\(|for\s*\(|while\s*\(|switch\s*\()/g) ?? []
  ).length;

  const arrowFunctionCount = (source.match(/=>/g) ?? []).length;
  const objectDataSignals = (
    source.match(/:\s*["'`{\[]|as const|Record<|readonly|const\s+[A-Z0-9_]+\s*=/g) ?? []
  ).length;

  return functionLikeCount <= 3 && arrowFunctionCount <= 3 && objectDataSignals >= 3;
}


function countImplementationSignals(source: string): number {
  return (
    (source.match(/\b(function|class\s+|if\s*\(|for\s*\(|while\s*\(|switch\s*\(|try\s*\{|catch\s*\()/g) ?? []).length +
    (source.match(/=>/g) ?? []).length
  );
}

function countDeclarationSignals(source: string): number {
  return (
    (source.match(/\b(export\s+)?(type|interface)\s+\w+/g) ?? []).length +
    (source.match(/\breadonly\b/g) ?? []).length +
    (source.match(/\bas\s+const\b/g) ?? []).length
  );
}

function isMostlyDeclarationOrTypeFile(filePath: string, source: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();

  const declarationPath =
    normalized.endsWith(".d.ts") ||
    normalized.endsWith(TYPES_TS_TEXT) ||
    normalized.endsWith(".type.ts") ||
    normalized.endsWith(SCHEMA_TS_TEXT) ||
    normalized.endsWith(".schemas.ts") ||
    normalized.endsWith(".contract.ts") ||
    normalized.endsWith(".contracts.ts") ||
    normalized.endsWith(".dto.ts") ||
    /(^|\/)(types|schemas|contracts|dto|dtos|models)\//.test(normalized) ||
    /(^|\/)[^/]+\.(types?|schemas?|contracts?|dto)\.ts$/i.test(normalized);

  if (!declarationPath) {
    return false;
  }

  // Declaration/type/schema/contract files are often large by design.
  // Do not use keyword counts here because documentation and type names can
  // contain words like "function", "if", or arrows without being runtime logic.
  return declarationPath;
}

function hasRealImplementationWeight(source: string): boolean {
  return countImplementationSignals(source) >= 8;
}

function isLowRiskLargeFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();

  return (
    /(^|\/)(types|schemas|contracts|dto|dtos|models|constants|fixtures)\//.test(normalized) ||
    /(^|\/)(parser\/ast|detectors|graphs|profiler|profile|findings|output|utils)\//.test(normalized) ||
    /(^|\/)rules\/[^/]+\/[^/]+\.ts$/i.test(normalized) ||
    normalized.endsWith(TYPES_TS_TEXT) ||
    normalized.endsWith(SCHEMA_TS_TEXT) ||
    normalized.endsWith(".types.js") ||
    normalized.endsWith(".schema.js")
  );
}

function hasVeryHighImplementationWeight(source: string): boolean {
  return countImplementationSignals(source) >= RULE_SCORE_18;
}

function countResponsibilityDomains(source: string): number {
  const domains = [
    /\b(fs|readFile|writeFile|mkdir|readdir|stat)\b/,
    /\b(path|join|resolve|relative|dirname|basename)\b/,
    /\b(process\.env|process\.cwd|argv|exitCode)\b/,
    /\b(JSON\.parse|JSON\.stringify|parseJson|schema|validate|validator)\b/i,
    /\b(fetch|Response|NextResponse|request|headers|status)\b/,
    /\b(render|format|terminal|color|ansi|html|markdown)\b/i,
    /\b(score|scoring|grade|priority|weight|subscore)\b/i,
    /\b(rule|finding|detect|evidence|recommendation)\b/i,
    /\b(importGraph|graph|cycle|orphan|dependency|edge|node)\b/i,
    /\b(classify|profile|framework|ecosystem|language|runtime)\b/i,
  ];

  return domains.filter((pattern) => pattern.test(source)).length;
}

function hasMixedResponsibilityRisk(source: string): boolean {
  return countResponsibilityDomains(source) >= 4;
}


function getLargeFileBand(input: {
  filePath: string;
  source: string;
  totalLines: number;
  nonEmptyLines: number;
  sourceLength: number;
}): LargeFileBand | null {
  const softened = isSoftenedLargeFilePath(input.filePath);

  if (isMostlyDeclarationOrTypeFile(input.filePath, input.source)) {
    return null;
  }

  const effectiveLines = Math.max(input.totalLines, input.nonEmptyLines);
  const lowRiskPath = isLowRiskLargeFilePath(input.filePath);
  const hasHeavyImplementationWeight = hasVeryHighImplementationWeight(input.source);
  const responsibilityDomainCount = countResponsibilityDomains(input.source);
  const hasMixedResponsibilities = responsibilityDomainCount >= 4;

  // Engine/helper/rule files are large by nature. Do not flag them unless they
  // are both very large and clearly cross several responsibility domains.
  if (lowRiskPath) {
    const isVeryLarge = effectiveLines >= RULE_SCORE_900 || input.sourceLength >= RULE_SCORE_36000;
    const hasStrongMixedDomainEvidence = responsibilityDomainCount >= 6;

    if (!isVeryLarge || !hasStrongMixedDomainEvidence) {
      return null;
    }
  }

  // For normal application paths, a genuinely huge implementation file is still useful,
  // but size alone is not enough for medium-size files.
  if (!hasMixedResponsibilities && !hasHeavyImplementationWeight) {
    return null;
  }

  if (effectiveLines >= RULE_SCORE_900 || input.sourceLength >= RULE_SCORE_36000) {
    return {
      severity: "warning",
      confidence: CONFIRMED_TEXT,
      message:
        "This file is very large and mixes enough responsibility domains to justify review.",
      recommendation:
        "Split this file around the responsibility domains it mixes, such as IO, parsing, scoring, rendering, graph logic, configuration, or rule execution.",
    };
  }

  if (effectiveLines >= RULE_SCORE_600 || input.sourceLength >= RULE_SCORE_24000) {
    return {
      severity: "warning",
      confidence: softened ? "likely" : CONFIRMED_TEXT,
      message:
        "This file is large and appears to mix multiple responsibility domains.",
      recommendation:
        "Review whether the file can be split by responsibility. Keep it as-is only when it is intentionally focused and stable.",
    };
  }

  if (effectiveLines >= HTTP_STATUS_400 || input.sourceLength >= RULE_SCORE_18000) {
    if (!hasHeavyImplementationWeight) {
      return null;
    }

    return {
      severity: "info",
      confidence: softened ? "possible" : "likely",
      message:
        "This file is approaching risky size and appears to mix multiple responsibility domains.",
      recommendation:
        "Monitor this file and split it only if the mixed responsibilities make review or change unsafe.",
    };
  }

  return null;
}

export const m001OverlyLargeSourceFile: MaintainabilityDetector = {
  id: "M-001",
  name: "Overly large source file",
  detect(context) {
    return activeFiles(context)
      .map((file) => {
        const source = sourceOf(file);
        const filePath = pathOf(file);

        if (isStableRegistryOrDataFile(filePath, source)) {
          return null;
        }

        const totalLines = file.metrics?.lineCount ?? lineCount(source);
        const nonEmptyLines =
          file.metrics?.nonEmptyLineCount ?? nonEmptyLineCount(source);

        const band = getLargeFileBand({
          filePath,
          source,
          totalLines,
          nonEmptyLines,
          sourceLength: source.length,
        });

        if (!band) return null;
        const evaluation = evaluateDetection({
          positiveSignals: collectLargeFilePositiveSignals({
            source,
            totalLines,
            sourceLength: source.length,
          }),
          negativeSignals: collectLargeFileNegativeSignals(filePath, source),
          calibration: m001LargeFileCalibration,
          strongContext: !isLowRiskLargeFilePath(filePath),
        });

        return {
          ...createFinding({
            ruleId: "M-001",
            filePath,
            source,
            title:
              band.severity === "info"
                ? "Source file is approaching risky size"
                : "Source file is too large",
            message: band.message,
            recommendation: band.recommendation,
            confidence: band.confidence,
            maturity: "stable",
            token: "export",
          }),
          visibility: evaluation.behavior.visibility === "suppress" ? "shadow" : evaluation.behavior.visibility,
          detectionScore: evaluation.detectionScore,
          evidenceStrength: evaluation.evidenceStrength,
          severity: band.severity,
        };
      })
      .filter((finding): finding is NonNullable<typeof finding> => Boolean(finding));
  },
};

function collectLargeFilePositiveSignals(input: {
  source: string;
  totalLines: number;
  sourceLength: number;
}): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  if (input.totalLines >= RULE_SCORE_900) signals.push({ id: "very-large-line-count", evidence: `${input.totalLines} lines` });
  else if (input.totalLines >= HTTP_STATUS_400) signals.push({ id: "large-line-count", evidence: `${input.totalLines} lines` });
  if (input.sourceLength >= RULE_SCORE_18000) signals.push({ id: "large-byte-size", evidence: `${input.sourceLength} source characters` });
  if (hasRealImplementationWeight(input.source)) signals.push({ id: "implementation-weight", evidence: "file has runtime implementation weight" });
  if (hasMixedResponsibilityRisk(input.source)) signals.push({ id: "mixed-domains", evidence: "file mixes several responsibility domains" });
  return signals;
}

function collectLargeFileNegativeSignals(filePath: string, source: string): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  if (isMostlyDeclarationOrTypeFile(filePath, source)) signals.push({ id: "type-or-schema-file", evidence: "type/schema/declaration file" });
  if (isStableRegistryOrDataFile(filePath, source)) signals.push({ id: "registry-or-dictionary", evidence: "registry/dictionary/constant data file" });
  if (isLowRiskLargeFilePath(filePath)) signals.push({ id: "low-risk-rule-helper", evidence: "known low-risk helper/rule path" });
  return signals;
}
