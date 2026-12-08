import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const repoRoot = process.cwd();
const rulesRoot = path.join(repoRoot, "src", "quality", "rules");

function walk(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];

  return fs.readdirSync(dir).flatMap((name) => {
    const fullPath = path.join(dir, name);
    const stat = fs.statSync(fullPath);

    if (stat.isDirectory()) return walk(fullPath);
    if (fullPath.endsWith(".ts")) return [fullPath];

    return [];
  });
}

function toRepoPath(filePath: string): string {
  return path.relative(repoRoot, filePath).replaceAll(path.sep, "/");
}

function isLegacyAggregateRuleFile(filePath: string): boolean {
  return [
    "structure-rules.ts",
    "ui-rules.ts",
    "state-rules.ts",
    "api-rules.ts",
    "typescript-rules.ts",
    "code-quality-rules.ts",
    "performance-rules.ts",
    "maintainability-rules.ts",
    "testing-rules.ts",
    "configuration-rules.ts",
    "cross-file-rules.ts",
  ].includes(path.basename(filePath));
}

/**
 * A generated projection of the registry is not a second declaration of a rule.
 *
 * The marker is the generator's own header, not a filename, so a hand-written
 * file cannot opt out of this contract by being named convincingly — and the
 * projection stays covered by its own contract test, which asserts it matches
 * the registry field for field.
 */
function isGeneratedProjection(source: string): boolean {
  return /^\/\*\*[\s\S]{0,400}?DO NOT EDIT BY HAND\./.test(source);
}

function extractRuleIds(source: string): string[] {
  const ids: string[] = [];
  const patterns = [
    /\bid\s*:\s*["']([A-Z]-\d{3})["']/g,
    /\bruleId\s*:\s*["']([A-Z]-\d{3})["']/g,
  ];

  for (const pattern of patterns) {
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(source)) !== null) {
      ids.push(match[1]);
    }
  }

  return ids;
}

describe("quality rule registry source of truth", () => {
  test("does not declare duplicate rule IDs across rule source files", () => {
    const files = walk(rulesRoot);
    const locationsByRuleId = new Map<string, string[]>();

    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      if (isGeneratedProjection(source)) continue;
      const ruleIds = extractRuleIds(source);

      for (const ruleId of ruleIds) {
        const locations = locationsByRuleId.get(ruleId) ?? [];
        locations.push(toRepoPath(file));
        locationsByRuleId.set(ruleId, locations);
      }
    }

    const duplicates = [...locationsByRuleId.entries()]
      .filter(([, locations]) => new Set(locations).size > 1)
      .map(([ruleId, locations]) => ({
        ruleId,
        locations: [...new Set(locations)].sort(),
      }));

    expect(duplicates).toEqual([]);
  });

  test("legacy aggregate rule files do not declare rule IDs directly", () => {
    const legacyFilesWithIds = walk(rulesRoot)
      .filter(isLegacyAggregateRuleFile)
      .map((file) => ({
        file: toRepoPath(file),
        ruleIds: extractRuleIds(fs.readFileSync(file, "utf8")),
      }))
      .filter((entry) => entry.ruleIds.length > 0);

    expect(legacyFilesWithIds).toEqual([]);
  });
});
