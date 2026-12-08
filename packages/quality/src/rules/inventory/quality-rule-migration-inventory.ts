import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { QualityRule } from "../core/rule.types";
import { getDefaultQualityRules } from "../registry/default-quality-rules";
import {
  HIGH_RISK_SHADOW_RULE_IDS,
  PRIORITY_ENHANCED_RULE_IDS,
  WAVE2_ENHANCED_RULE_IDS,
} from "../shared/finding-quality-gate";

const ENHANCED_TEXT = "enhanced";

export type RuleMigrationStatus = "enhanced" | "wrapped" | "pending" | "deprecated";
export type RuleMigrationRisk = "low" | "medium" | "high";

export type RuleFixtureCoverage = {
  bad: boolean;
  good: boolean;
  edge: boolean;
  falsePositive: boolean;
  falseNegative: boolean;
};

export type QualityRuleMigrationInventoryEntry = {
  ruleId: string;
  ruleName: string;
  category: string;
  implementationFile: string;
  usesDetectionPipeline: boolean;
  hasEvidenceStrength: boolean;
  hasDetectionScore: boolean;
  hasVisibilityMetadata: boolean;
  supportsShadowFindings: boolean;
  hasContextGates: boolean;
  usesNegativeEvidence: boolean;
  fixtures: RuleFixtureCoverage;
  migrationStatus: RuleMigrationStatus;
  migrationRisk: RuleMigrationRisk;
};

export type QualityRuleMigrationInventorySummary = {
  totalImplementedRules: number;
  enhancedRules: number;
  wrappedRules: number;
  pendingRules: number;
  deprecatedRules: number;
  categoryBreakdown: Record<string, number>;
  nextRecommendedMigrationWave: string[];
  riskyRulesShadowOrInfo: string[];
};

export type QualityRuleMigrationInventory = {
  entries: QualityRuleMigrationInventoryEntry[];
  summary: QualityRuleMigrationInventorySummary;
};

const NEXT_RECOMMENDED_WAVE = [
  "A-001",
  "A-002",
  "A-004",
  "A-006",
  "A-007",
  "G-001",
  "G-002",
  "G-003",
  "G-004",
  "G-006",
  "T-002",
  "T-003",
  "T-004",
  "T-005",
  "T-006",
];

export function createQualityRuleMigrationInventory(input: {
  repoRoot?: string;
  rules?: QualityRule[];
} = {}): QualityRuleMigrationInventory {
  const repoRoot = input.repoRoot ?? process.cwd();
  const rules = [...(input.rules ?? getDefaultQualityRules())].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  const sourceFiles = collectSourceFiles(join(repoRoot, "src", "quality", "rules"));
  const testFiles = collectSourceFiles(join(repoRoot, "tests", "quality"));
  const sourceTextByFile = readFileTextMap(sourceFiles);
  const testTextByFile = readFileTextMap(testFiles);

  const entries = rules.map((rule) => {
    const implementationFile = findImplementationFile(
      rule,
      sourceFiles,
      sourceTextByFile,
      repoRoot,
    );
    const source = implementationFile === "unknown"
      ? ""
      : sourceTextByFile.get(join(repoRoot, implementationFile)) ?? "";
    const fixtureText = collectFixtureText(rule.id, testTextByFile);
    const migrationStatus = getMigrationStatus(rule.id);
    const migrationRisk = getMigrationRisk(rule, source);

    return {
      ruleId: rule.id,
      ruleName: rule.name,
      category: rule.category,
      implementationFile,
      usesDetectionPipeline: /evaluateDetection|createVisibleFindingOrShadowFinding|detection-pipeline/.test(source),
      hasEvidenceStrength: /evidenceStrength/.test(source),
      hasDetectionScore: /detectionScore/.test(source),
      hasVisibilityMetadata: /visibility/.test(source),
      supportsShadowFindings: /visibility\s*:\s*["']shadow|createVisibleFindingOrShadowFinding|applyFindingQualityGate/.test(source) ||
        migrationStatus === "wrapped",
      hasContextGates: /checkRuleContext|shouldSkipFile|appliesTo|requiresAst|TEST_FILE_RE|GENERATED_OR_VENDOR_RE|isGenerated|isTest/i.test(source),
      usesNegativeEvidence: /negativeSignals|Negative signal|safe|goodPattern|hasNearby|validation|wrapper|generated|test-file|layout-only/i.test(source),
      fixtures: getFixtureCoverage(fixtureText),
      migrationStatus,
      migrationRisk,
    };
  });

  return {
    entries,
    summary: summarizeInventory(entries),
  };
}

export function renderQualityRuleMigrationInventoryMarkdown(
  inventory: QualityRuleMigrationInventory,
): string {
  const lines: string[] = [];

  lines.push("# Quality Rule Migration Inventory");
  lines.push("");
  lines.push("This inventory is generated from the live `procli quality` rule registry. It is internal implementation guidance, not public CLI output.");
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(`- Total implemented rules: ${inventory.summary.totalImplementedRules}`);
  lines.push(`- Enhanced rules: ${inventory.summary.enhancedRules}`);
  lines.push(`- Wrapped rules: ${inventory.summary.wrappedRules}`);
  lines.push(`- Pending rules: ${inventory.summary.pendingRules}`);
  lines.push(`- Deprecated rules: ${inventory.summary.deprecatedRules}`);
  lines.push("");
  lines.push("## Category Breakdown");
  lines.push("");

  for (const [category, count] of Object.entries(inventory.summary.categoryBreakdown).sort()) {
    lines.push(`- ${category}: ${count}`);
  }

  lines.push("");
  lines.push("## Next Recommended Migration Wave");
  lines.push("");
  lines.push(inventory.summary.nextRecommendedMigrationWave.map((ruleId) => `- ${ruleId}`).join("\n"));
  lines.push("");
  lines.push("## Risky Rules Kept Shadow/Info Until Proven");
  lines.push("");
  lines.push(inventory.summary.riskyRulesShadowOrInfo.map((ruleId) => `- ${ruleId}`).join("\n"));
  lines.push("");
  lines.push("## Rule Inventory");
  lines.push("");
  lines.push("| Rule | Name | Category | File | Pipeline | Evidence Strength | Score | Visibility | Shadow | Context Gates | Negative Evidence | Fixtures | Status | Risk |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");

  for (const entry of inventory.entries) {
    lines.push([
      entry.ruleId,
      escapeTable(entry.ruleName),
      entry.category,
      `\`${entry.implementationFile}\``,
      yesNo(entry.usesDetectionPipeline),
      yesNo(entry.hasEvidenceStrength),
      yesNo(entry.hasDetectionScore),
      yesNo(entry.hasVisibilityMetadata),
      yesNo(entry.supportsShadowFindings),
      yesNo(entry.hasContextGates),
      yesNo(entry.usesNegativeEvidence),
      formatFixtures(entry.fixtures),
      entry.migrationStatus,
      entry.migrationRisk,
    ].join(" | ").replace(/^/, "| ").replace(/$/, " |"));
  }

  lines.push("");
  return `${lines.join("\n")}\n`;
}

function summarizeInventory(entries: QualityRuleMigrationInventoryEntry[]): QualityRuleMigrationInventorySummary {
  return {
    totalImplementedRules: entries.length,
    enhancedRules: entries.filter((entry) => entry.migrationStatus === ENHANCED_TEXT).length,
    wrappedRules: entries.filter((entry) => entry.migrationStatus === "wrapped").length,
    pendingRules: entries.filter((entry) => entry.migrationStatus === "pending").length,
    deprecatedRules: entries.filter((entry) => entry.migrationStatus === "deprecated").length,
    categoryBreakdown: countBy(entries, (entry) => entry.category),
    nextRecommendedMigrationWave: NEXT_RECOMMENDED_WAVE,
    riskyRulesShadowOrInfo: entries
      .filter((entry) => HIGH_RISK_SHADOW_RULE_IDS.has(entry.ruleId))
      .map((entry) => entry.ruleId),
  };
}

function getMigrationStatus(ruleId: string): RuleMigrationStatus {
  if (PRIORITY_ENHANCED_RULE_IDS.has(ruleId) || WAVE2_ENHANCED_RULE_IDS.has(ruleId)) {
    return ENHANCED_TEXT;
  }

  return "wrapped";
}

function getMigrationRisk(rule: QualityRule, source: string): RuleMigrationRisk {
  if (HIGH_RISK_SHADOW_RULE_IDS.has(rule.id)) return "high";
  if (rule.maturity === "experimental") return "high";
  if (rule.maturity === "heuristic") return "medium";
  if (/crossFile|supportsCrossFile:\s*true|project-wide|duplicate|inconsistent|scattered/i.test(source)) return "medium";
  return "low";
}

function getFixtureCoverage(text: string): RuleFixtureCoverage {
  return {
    bad: /bad|true-positive|reported|detect/i.test(text),
    good: /good|true-negative|not reported|silent/i.test(text),
    edge: /edge|downgrade|uncertain/i.test(text),
    falsePositive: /false-positive|false positive|shadow|suppress/i.test(text),
    falseNegative: /false-negative|false negative/i.test(text),
  };
}

function collectFixtureText(
  ruleId: string,
  testTextByFile: Map<string, string>,
): string {
  return [...testTextByFile.values()]
    .filter((content) => content.includes(ruleId))
    .join("\n");
}

function readFileTextMap(filePaths: string[]): Map<string, string> {
  return new Map(filePaths.map((filePath) => [filePath, readFileSafe(filePath)]));
}

function collectSourceFiles(rootPath: string): string[] {
  if (!existsSync(rootPath)) {
    return [];
  }

  const files: string[] = [];
  const entries = readdirSync(rootPath);

  for (const entry of entries) {
    const path = join(rootPath, entry);
    const stats = statSync(path);

    if (stats.isDirectory()) {
      files.push(...collectSourceFiles(path));
      continue;
    }

    if (/\.(ts|tsx|js|mjs|cjs)$/.test(entry)) {
      files.push(path);
    }
  }

  return files;
}

function findImplementationFile(
  rule: QualityRule,
  sourceFiles: string[],
  sourceTextByFile: Map<string, string>,
  repoRoot: string,
): string {
  const idPattern = new RegExp(`["']${escapeRegExp(rule.id)}["']`);
  const directMatch = sourceFiles.find((filePath) =>
    idPattern.test(sourceTextByFile.get(filePath) ?? ""),
  );

  if (directMatch) {
    return normalizePath(relative(repoRoot, directMatch));
  }

  const nameNeedle = rule.name.toLowerCase();
  const nameMatch = sourceFiles.find((filePath) =>
    (sourceTextByFile.get(filePath) ?? "").toLowerCase().includes(nameNeedle),
  );

  return nameMatch ? normalizePath(relative(repoRoot, nameMatch)) : "unknown";
}

function readFileSafe(filePath: string): string {
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function countBy<T>(values: T[], getKey: (value: T) => string): Record<string, number> {
  return values.reduce<Record<string, number>>((counts, value) => {
    const key = getKey(value);
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
}

function formatFixtures(fixtures: RuleFixtureCoverage): string {
  const labels = [
    fixtures.bad ? "bad" : "",
    fixtures.good ? "good" : "",
    fixtures.edge ? "edge" : "",
    fixtures.falsePositive ? "fp" : "",
    fixtures.falseNegative ? "fn" : "",
  ].filter(Boolean);

  return labels.length > 0 ? labels.join(", ") : "none";
}

function yesNo(value: boolean): string {
  return value ? "yes" : "no";
}

function escapeTable(value: string): string {
  return value.replace(/\|/g, "\\|");
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}
