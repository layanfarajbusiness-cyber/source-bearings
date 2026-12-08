import {
  activeFiles,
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
const RULE_SCORE_18 = 18;
const RULE_SCORE_20 = 20;
const RULE_SCORE_24 = 24;
const RULE_SCORE_26 = 26;
const RULE_SCORE_34 = 34;
const RULE_SCORE_35 = 35;
const RULE_SCORE_44 = 44;
const RULE_SCORE_45 = 45;
const RULE_SCORE_48 = 48;
const RULE_SCORE_50 = 50;
const RULE_SCORE_60 = 60;
const RULE_SCORE_64 = 64;
const RULE_SCORE_86 = 86;
const RULE_SCORE_100 = 100;

const M002_TOO_MANY_30_THRESHOLD = 30;
const MAINTAINABILITY = "maintainability";

function normalizeFilePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").toLowerCase();
}

function isDeclarationHeavyExportPath(filePath: string): boolean {
  const normalized = normalizeFilePath(filePath);

  return (
    normalized.endsWith(".d.ts") ||
    normalized.endsWith(".types.ts") ||
    normalized.endsWith(".type.ts") ||
    normalized.endsWith(".schema.ts") ||
    normalized.endsWith(".schemas.ts") ||
    normalized.endsWith(".contract.ts") ||
    normalized.endsWith(".contracts.ts") ||
    normalized.endsWith(".dto.ts") ||
    normalized.includes("/types/") ||
    normalized.includes("/schemas/") ||
    normalized.includes("/contracts/") ||
    normalized.includes("/dto/") ||
    normalized.includes("/dtos/") ||
    normalized.includes("/models/")
  );
}

function isStrictHelperOrRegistryPath(filePath: string): boolean {
  const normalized = normalizeFilePath(filePath);

  return (
    normalized.endsWith("-rule-helper.ts") ||
    normalized.endsWith("-rule-helpers.ts") ||
    normalized.endsWith("/rule-helper.ts") ||
    normalized.endsWith("/rule-helpers.ts") ||
    normalized.endsWith("-helpers.ts") ||
    normalized.endsWith("-utils.ts") ||
    normalized.endsWith("/utils.ts") ||
    normalized.endsWith("-registry.ts") ||
    normalized.endsWith("/rule-registry.ts") ||
    normalized.endsWith("/registry.ts")
  );
}

function isBarrelOrPublicApiPath(filePath: string): boolean {
  const normalized = normalizeFilePath(filePath);

  return (
    normalized.endsWith("/index.ts") ||
    normalized.endsWith("/index.tsx") ||
    normalized.endsWith("/public-api.ts")
  );
}

function countRuntimeExports(source: string): number {
  return (
    (source.match(/\bexport\s+(async\s+)?function\s+\w+/g) ?? []).length +
    (source.match(/\bexport\s+class\s+\w+/g) ?? []).length +
    (source.match(/\bexport\s+(const|let|var)\s+\w+\s*=/g) ?? []).length
  );
}

function countReExports(source: string): number {
  return (
    (source.match(/\bexport\s*\{[^}]+\}\s*from\s*["']/g) ?? []).length +
    (source.match(/\bexport\s+\*\s+from\s*["']/g) ?? []).length +
    (source.match(/\bexport\s+type\s*\{[^}]+\}\s*from\s*["']/g) ?? []).length
  );
}

function countTypeOnlyExports(source: string): number {
  return (
    (source.match(/\bexport\s+(type|interface)\s+\w+/g) ?? []).length +
    (source.match(/\bexport\s+type\s*\{/g) ?? []).length
  );
}

function countConceptFamilies(source: string): number {
  const families = [
    /\b[A-Za-z0-9_]*(User|Account|Order|Product|Project|Task)\b/,
    /\b[A-Za-z0-9_]*(Api|Request|Response|Dto|Result|Payload)\b/,
    /\b[A-Za-z0-9_]*(Config|Options|Settings|Flag)\b/,
    /\b[A-Za-z0-9_]*(Component|View|Panel|Page|Hook)\b/,
    /\b[A-Za-z0-9_]*(Helper|Util|Format|Parse|Build|Create)\b/,
  ];

  return families.filter((pattern) => pattern.test(source)).length;
}

export const m002Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_64,
  shadowThreshold: RULE_SCORE_44,
  positiveSignalWeights: {
    many_runtime_exports: M002_TOO_MANY_30_THRESHOLD,
    mixed_export_families: RULE_SCORE_24,
    mixed_export_kinds: RULE_SCORE_20,
    large_public_surface: RULE_SCORE_18,
    massive_public_surface: RULE_SCORE_48,
  },
  negativeSignalWeights: {
    clean_barrel_or_public_api: RULE_SCORE_34,
    type_only_module: RULE_SCORE_34,
    constants_only_module: RULE_SCORE_26,
    generated_registry: RULE_SCORE_50,
  },
  maxVisiblePerFile: 2,
};

function shouldFlagTooManyExports(
  filePath: string,
  source: string,
  metricExportCount?: number,
): boolean {
  if (isDeclarationHeavyExportPath(filePath)) {
    return false;
  }

  const runtimeExportCount = countRuntimeExports(source);
  const reExportCount = countReExports(source);
  const typeOnlyExportCount = countTypeOnlyExports(source);
  const measuredExportCount = metricExportCount ?? 0;

  if (isBarrelOrPublicApiPath(filePath)) {
    return reExportCount >= M002_TOO_MANY_30_THRESHOLD || measuredExportCount >= M002_TOO_MANY_30_THRESHOLD;
  }

  if (isStrictHelperOrRegistryPath(filePath)) {
    return runtimeExportCount >= RULE_SCORE_60 || reExportCount >= RULE_SCORE_60 || measuredExportCount >= RULE_SCORE_60;
  }

  if (typeOnlyExportCount >= RULE_SCORE_20 && runtimeExportCount < M002_TOO_MANY_30_THRESHOLD && reExportCount < M002_TOO_MANY_30_THRESHOLD) {
    return false;
  }

  return runtimeExportCount >= RULE_SCORE_35 || reExportCount >= RULE_SCORE_35 || measuredExportCount >= RULE_SCORE_45;
}

export const m002TooManyExportsInOneModule: MaintainabilityDetector = {
  id: "M-002",
  name: "Too many exports in one module",
  detect(context) {
    return activeFiles(context)
      .filter((file) => {
        const source = sourceOf(file);
        const filePath = pathOf(file);

        return shouldFlagTooManyExports(filePath, source, file.metrics?.exportCount);
      })
      .flatMap((file) => {
        const source = sourceOf(file);
        const filePath = pathOf(file);
        const runtimeExports = countRuntimeExports(source);
        const reExports = countReExports(source);
        const typeExports = countTypeOnlyExports(source);
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignals(source, runtimeExports, reExports, typeExports, file.metrics?.exportCount ?? 0),
          negativeSignals: collectNegativeSignals(source, filePath, runtimeExports, reExports, typeExports),
          calibration: m002Calibration,
          strongContext: runtimeExports >= RULE_SCORE_35 && countConceptFamilies(source) >= 3,
          baseScore: 8,
        });
        const finding = createVisibleFindingOrShadowFinding({
          evaluation,
          ruleId: "M-002",
          ruleName: "Too many exports in one module",
          category: MAINTAINABILITY,
          severity: "warning",
          confidence: "likely",
          maturity: "heuristic",
          filePath,
          startLine: findExportLine(source),
          startColumn: 1,
          title: "Module exposes too many mixed exports",
          problem:
            "This module exposes a large public surface with enough mixed responsibility evidence to make ownership harder to understand.",
          evidence: [
            `Runtime exports: ${runtimeExports}.`,
            `Re-exports: ${reExports}.`,
            `Type-only exports: ${typeExports}.`,
            `Concept family signals: ${countConceptFamilies(source)}.`,
          ],
          whyItMatters:
            "Large mixed public surfaces make modules harder to review, test, split, and safely reuse.",
          recommendation:
            "Split runtime exports into focused modules or expose a smaller public API. Keep clean barrels, type-only modules, and constants modules intact.",
          impactAreas: [MAINTAINABILITY, "architecture", "developer-experience"],
          dedupeKey: `M-002:${filePath}:${runtimeExports}:${reExports}`,
          relatedFiles: [],
          tags: [MAINTAINABILITY, "exports", "public-surface"],
        });

        return finding ? [finding] : [];
      });
  },
};

function collectPositiveSignals(
  source: string,
  runtimeExports: number,
  reExports: number,
  typeExports: number,
  measuredExportCount: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "many_runtime_exports", evidence: `Module has ${runtimeExports} runtime export(s).` },
  ];
  const conceptFamilies = countConceptFamilies(source);

  if (conceptFamilies >= 3) signals.push({ id: "mixed_export_families", evidence: `Exports span ${conceptFamilies} concept family signal(s).` });
  if ([runtimeExports > 0, reExports > 0, typeExports > 0].filter(Boolean).length >= 2) {
    signals.push({ id: "mixed_export_kinds", evidence: "Runtime, type, and/or re-export kinds are mixed." });
  }
  if (measuredExportCount >= RULE_SCORE_45 || runtimeExports >= RULE_SCORE_35 || reExports >= RULE_SCORE_35) {
    signals.push({ id: "large_public_surface", evidence: "Export count crosses the large public-surface threshold." });
  }
  if (measuredExportCount >= RULE_SCORE_100 || runtimeExports >= RULE_SCORE_100 || reExports >= RULE_SCORE_100) {
    signals.push({ id: "massive_public_surface", evidence: "Export count is high enough to remain review-worthy even when downgraded." });
  }

  return signals;
}

function collectNegativeSignals(
  source: string,
  filePath: string,
  runtimeExports: number,
  reExports: number,
  typeExports: number,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = normalizeFilePath(filePath);

  if (isBarrelOrPublicApiPath(filePath) && runtimeExports === 0 && reExports > 0) {
    signals.push({ id: "clean_barrel_or_public_api", evidence: "File looks like a clean re-export/public API barrel." });
  }
  if (typeExports > 0 && runtimeExports === 0 && reExports === 0) {
    signals.push({ id: "type_only_module", evidence: "Module is type-only." });
  }
  if (/\bexport\s+const\s+[A-Z0-9_]+\s*=/.test(source) && runtimeExports >= 10 && !/\bfunction\b/.test(source)) {
    signals.push({ id: "constants_only_module", evidence: "Exports appear constants-only." });
  }
  if (/generated|registry|__generated__/.test(normalizedPath)) {
    signals.push({ id: "generated_registry", evidence: "Generated/registry modules are downgraded." });
  }

  return signals;
}

function findExportLine(source: string): number {
  const index = source.search(/\bexport\b/);
  if (index < 0) return 1;
  return source.slice(0, index).split(/\r?\n/).length;
}
