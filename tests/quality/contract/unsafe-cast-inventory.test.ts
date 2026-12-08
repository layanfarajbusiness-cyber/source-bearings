import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

const repoRoot = process.cwd();
const qualityRoot = path.join(repoRoot, "packages", "quality", "src");

const allowedCurrentUnsafeCastLocations = new Set([
  "packages/quality/src/baseline/baseline.types.ts",
  "packages/quality/src/baseline/compare-baseline.ts",
  "packages/quality/src/baseline/create-baseline.ts",
  "packages/quality/src/baseline/load-baseline.ts",
  "packages/quality/src/baseline/project-fingerprint.ts",
  "packages/quality/src/context/file-context.ts",
  "packages/quality/src/context/quality-scan-context.ts",
  "packages/quality/src/discovery/read-source-file-safe.ts",
  "packages/quality/src/findings/sort-findings.ts",
  "packages/quality/src/renderers/render-finding.ts",
  "packages/quality/src/rules/core/_rule-module-core.ts",
  "packages/quality/src/rules/registry/rule-registry.ts",
]);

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

function stripQuotedText(line: string): string {
  let output = "";
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;

  for (const char of line) {
    if (escaped) {
      escaped = false;
      output += " ";
      continue;
    }

    if (char === "\\") {
      escaped = true;
      output += " ";
      continue;
    }

    if (quote) {
      if (char === quote) quote = null;
      output += " ";
      continue;
    }

    if (char === "'" || char === '"' || char === "`") {
      quote = char;
      output += " ";
      continue;
    }

    output += char;
  }

  return output;
}

function isLikelyDetectorRegexLine(line: string): boolean {
  const trimmed = line.trim();

  return (
    trimmed.includes(".test(") ||
    /^if\s*\(\s*\/.*\/[a-z]*\.test\(/.test(trimmed) ||
    /^return\s+\/.*\/[a-z]*\.test\(/.test(trimmed) ||
    /^const\s+\w+\s*=\s*\/.*\/[a-z]*;?$/.test(trimmed) ||
    /^line:\s*\w*\(?source,\s*\/.*\/[a-z]*\)?[,]?$/.test(trimmed) ||
    /^\w+\s*:\s*\[.*\/.*\/[a-z]*.*\]/.test(trimmed) ||
    /^\/.*\/[a-z]*\.test\(/.test(trimmed)
  );
}

function findRealUnsafeUsages(source: string, repoPath: string) {
  return source
    .split(/\r?\n/)
    .map((line, index) => ({
      file: repoPath,
      line: index + 1,
      text: line.trim(),
      codeOnly: stripQuotedText(line),
    }))
    .filter((hit) => !isLikelyDetectorRegexLine(hit.text))
    .filter((hit) =>
      /\bas\s+unknown\s+as\b|\bas\s+any\b|@ts-ignore|@ts-expect-error/.test(
        hit.codeOnly,
      ),
    )
    .map(({ file, line, text }) => ({ file, line, text }));
}

describe("quality unsafe cast inventory", () => {
  test("does not introduce unsafe casts outside the current known migration list", () => {
    const unsafeHits = walk(qualityRoot).flatMap((file) => {
      const source = fs.readFileSync(file, "utf8");
      const repoPath = toRepoPath(file);

      return findRealUnsafeUsages(source, repoPath).filter(
        (hit) => !allowedCurrentUnsafeCastLocations.has(hit.file),
      );
    });

    expect(unsafeHits).toEqual([]);
  });

  test("keeps the unsafe-cast migration list honest", () => {
    const actualFilesWithUnsafeUsages = new Set(
      walk(qualityRoot).flatMap((file) => {
        const source = fs.readFileSync(file, "utf8");
        const repoPath = toRepoPath(file);
        const usages = findRealUnsafeUsages(source, repoPath);

        return usages.length > 0 ? [repoPath] : [];
      }),
    );

    const staleAllowedFiles = [...allowedCurrentUnsafeCastLocations]
      .filter((file) => !actualFilesWithUnsafeUsages.has(file))
      .sort();

    expect(staleAllowedFiles).toEqual([]);
  });
});
