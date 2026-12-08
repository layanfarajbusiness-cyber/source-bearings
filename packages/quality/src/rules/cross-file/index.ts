import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import { applyFindingQualityGate } from "../shared/finding-quality-gate";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import {
  createCrossFileQualityRule,
  createCrossFileRuleContext,
  dedupeFindings,
  detectCircularImportFallback,
  detectClientBarrelServerOnlyFallback,
  detectClientBarrelServerOnlyScanSafeFallback,
  normalizeCrossFileRuleContext,
} from "./cross-file-legacy-helpers";

import { x001DuplicateComponentDefinitions } from "./x001-duplicate-component-definitions";
import { x002DuplicateUtilityFunctions } from "./x002-duplicate-utility-functions";
import { x003CircularImportChain } from "./x003-circular-import-chain";
import { x004OrphanSourceFile } from "./x004-orphan-source-file";
import { x005ComponentImportsApiRouteDirectly } from "./x005-component-imports-api-route-directly";
import { x006ClientImportsServerOnlyThroughBarrel } from "./x006-client-imports-server-only-through-barrel";
import { x007FeatureLayerImportsAppLayer } from "./x007-feature-layer-imports-app-layer";
import { x014FeatureImportsAnotherFeatureInternals } from "./x014-feature-imports-another-feature-internals";
import { x008DuplicateValidationSchemas } from "./x008-duplicate-validation-schemas";
import { x009InconsistentEnvironmentVariableAccess } from "./x009-inconsistent-environment-variable-access";
import { x010MonorepoPackageBoundaryViolation } from "./x010-monorepo-package-boundary-violation";
import { x011DirectInternalApiFetch } from "./x011-direct-internal-api-fetch";
import { x012DuplicateTypeShape } from "./x012-duplicate-type-shape";
import { x013MonorepoTsconfigInheritance } from "./x013-monorepo-tsconfig-inheritance";
import { x901ClientBarrelExposesServerOnlyCode } from "./x901-client-barrel-exposes-server-only-code";
const CROSSFILE_TEXT = "crossFile";

export type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";

export {
  createCrossFileRuleContext,
  normalizeCrossFileRuleContext,
} from "./cross-file-legacy-helpers";

export {
  buildCrossFileDedupeKey,
  buildDependencyGraph,
  buildEvidenceFromSignals,
  classifyLayer,
  createCrossFileFinding,
  dirname,
  findCircularDependencies,
  findCrossLayerImports,
  findExportSignals,
  findImportEdges,
  firstSignalLocation,
  getFanIn,
  getFanOut,
  getFilePath,
  getHighFanInFiles,
  getHighFanOutFiles,
  getIncomingEdges,
  getOutgoingEdges,
  getParsedCrossFileSourceFiles,
  getSource,
  normalizePath,
  reduceExportSignals,
  reduceImportEdges,
  reduceSignals,
  resolveImportPath,
  shouldSkipCrossFile,
  splitLines,
  stableHash,
  stripLineComment,
  toPosixPath,
  uniqueSorted,
  type CrossFileFindingInput,
  type CrossFileRuleHelperInput,
  type CrossFileSignal,
  type DependencyGraph,
  type ExportSignal,
  type FileDependencyNode,
  type ImportEdge,
  type MinimalCrossFileRuleContext,
  type MinimalParsedFileForCrossFile,
} from "./cross-file-rule-helpers";

export const CROSS_FILE_DETECTORS: CrossFileDetector[] = [
  x001DuplicateComponentDefinitions, x002DuplicateUtilityFunctions, x003CircularImportChain, x004OrphanSourceFile, x005ComponentImportsApiRouteDirectly, x006ClientImportsServerOnlyThroughBarrel, x007FeatureLayerImportsAppLayer, x008DuplicateValidationSchemas, x009InconsistentEnvironmentVariableAccess, x010MonorepoPackageBoundaryViolation, x011DirectInternalApiFetch, x012DuplicateTypeShape, x013MonorepoTsconfigInheritance, x014FeatureImportsAnotherFeatureInternals, x901ClientBarrelExposesServerOnlyCode
];

export const crossFileRules: QualityRule[] = [...CROSS_FILE_DETECTORS]
  .sort((left, right) => {
    const leftSupplemental = /^X9/.test(left.id);
    const rightSupplemental = /^X9/.test(right.id);
    if (leftSupplemental !== rightSupplemental) return leftSupplemental ? 1 : -1;
    return left.id.localeCompare(right.id);
  })
  .map((detector) => createCrossFileQualityRule(detector.id, detector.name));

export const CROSS_FILE_QUALITY_RULES: QualityRule[] = crossFileRules;

export {
  x001DuplicateComponentDefinitions, x002DuplicateUtilityFunctions, x003CircularImportChain, x004OrphanSourceFile, x005ComponentImportsApiRouteDirectly, x006ClientImportsServerOnlyThroughBarrel, x007FeatureLayerImportsAppLayer, x008DuplicateValidationSchemas, x009InconsistentEnvironmentVariableAccess, x010MonorepoPackageBoundaryViolation, x011DirectInternalApiFetch, x012DuplicateTypeShape, x013MonorepoTsconfigInheritance, x014FeatureImportsAnotherFeatureInternals, x901ClientBarrelExposesServerOnlyCode
};

export function getCrossFileRules(): QualityRule[] {
  return [...crossFileRules];
}

export function runCrossFileRules(
  input: Partial<CrossFileRuleContext> = {},
): Finding[] {
  const context = normalizeCrossFileRuleContext(input);
  const enabled = new Set(context.enabledRuleIds ?? []);
  const disabled = new Set(context.disabledRuleIds ?? []);

  const detectorFindings = CROSS_FILE_DETECTORS.flatMap((detector) => {
    if (disabled.has(detector.id)) return [];
    if (enabled.size > 0 && !enabled.has(detector.id)) return [];
    return detector.detect(context)
      .map((finding) => {
        if (context.includeGenerated && /(^|\/)(__generated__|generated)\//i.test(finding.filePath.replace(/\\/g, "/"))) {
          return finding;
        }

        return applyFindingQualityGate(finding, {
          ruleId: detector.id,
          ruleName: detector.name,
          category: CROSSFILE_TEXT,
          maturity: "stable",
        }).finding;
      })
      .filter((finding): finding is Finding => Boolean(finding));
  });

  const supplementalFindings = [
    ...detectCircularImportFallback(context),
    ...detectClientBarrelServerOnlyFallback(context),
    ...detectClientBarrelServerOnlyScanSafeFallback(context),
  ]
    .map((finding) =>
      applyFindingQualityGate(finding, {
        ruleId: finding.ruleId,
        category: CROSSFILE_TEXT,
        maturity: finding.maturity,
      }).finding,
    )
    .filter((finding): finding is Finding => Boolean(finding));

  const findings = [...detectorFindings, ...supplementalFindings];

  return dedupeFindings(findings).filter((finding) => {
    if (disabled.has(finding.ruleId)) return false;
    if (enabled.size > 0 && !enabled.has(finding.ruleId)) return false;
    return true;
  });
}

export function detectCrossFileQualityFindings(
  input: Partial<CrossFileRuleContext> = {},
): Finding[] {
  return runCrossFileRules(input);
}

export function getCrossFileRuleById(ruleId: string): QualityRule | undefined {
  return crossFileRules.find((rule) => rule.id === ruleId);
}

export function hasCrossFileRule(ruleId: string): boolean {
  return Boolean(getCrossFileRuleById(ruleId));
}

export type CrossFileRuleSummary = {
  count: number;
  totalRules: number;
  enabledRules: number;
  disabledRules: number;
  findingsProduced: number;
  criticalFindings: number;
  warningFindings: number;
  infoFindings: number;
  ruleIds: string[];
  categories: string[];
};

export function getCrossFileRuleSummary(
  input: { rules?: QualityRule[]; findings?: Finding[] } | Finding[] = {},
): CrossFileRuleSummary {
  const rules = Array.isArray(input) ? crossFileRules : input.rules ?? crossFileRules;
  const findings = Array.isArray(input) ? input : input.findings ?? [];

  return {
    count: rules.length,
    totalRules: rules.length,
    enabledRules: rules.length,
    disabledRules: 0,
    findingsProduced: findings.length,
    criticalFindings: findings.filter((finding) => finding.severity === "critical").length,
    warningFindings: findings.filter((finding) => finding.severity === "warning").length,
    infoFindings: findings.filter((finding) => finding.severity === "info").length,
    ruleIds: rules.map((rule) => rule.id),
    categories: [CROSSFILE_TEXT],
  };
}

export function assertCrossFileRulesAreValid(
  rules: QualityRule[] = crossFileRules,
): void {
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (!rule.id.trim()) {
      throw new Error("Cross-file rule is missing an id.");
    }

    if (seenIds.has(rule.id)) {
      throw new Error(`Duplicate cross-file rule id: ${rule.id}`);
    }

    seenIds.add(rule.id);

    if (rule.category !== CROSSFILE_TEXT) {
      throw new Error(
        `Cross-file rule ${rule.id} must use category "crossFile", got "${rule.category}".`,
      );
    }

    if (!rule.name.trim()) {
      throw new Error(`Cross-file rule ${rule.id} is missing a name.`);
    }

    if (typeof rule.detect !== "function") {
      throw new Error(`Cross-file rule ${rule.id} is missing detect().`);
    }

    if (!rule.supportsCrossFile) {
      throw new Error(
        `Cross-file rule ${rule.id} must set supportsCrossFile to true.`,
      );
    }

    if (!rule.docs.whyItMatters.trim()) {
      throw new Error(
        `Cross-file rule ${rule.id} is missing docs.whyItMatters.`,
      );
    }

    if (!rule.docs.goodPattern.trim()) {
      throw new Error(`Cross-file rule ${rule.id} is missing docs.goodPattern.`);
    }

    if (!rule.docs.badPattern.trim()) {
      throw new Error(`Cross-file rule ${rule.id} is missing docs.badPattern.`);
    }
  }
}

// assertCrossFileRulesAreValid(crossFileRules); // disabled: no top-level validation during import
