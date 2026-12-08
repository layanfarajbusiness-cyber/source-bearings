import type { QualityRule } from "../core/rule.types";
import {
  createFinding,
  defineTestingRule,
  pathOf,
  sourceOf,
  testFiles,
  type TestingDetector,
} from "./testing-rule-helpers";

const WEAK_TEST_TITLE_RE =
  /\b(placeholder|todo|smoke|works|should work|renders without crashing|does not crash)\b/i;

const TRIVIAL_ASSERTION_RE =
  /expect\s*\(\s*(true|false|1|0|null|undefined|["'`][^"'`]*["'`])\s*\)\s*\.\s*(toBe|toEqual|toStrictEqual)\s*$begin:math:text$\\s\*\\1\\s\*$end:math:text$/i;

const EMPTY_TEST_RE =
  /\b(?:test|it)\s*\(\s*["'`][^"'`]*["'`]\s*,\s*(?:async\s*)?\(\s*\)\s*=>\s*\{\s*\}\s*\)/i;

const PENDING_TEST_RE =
  /\b(?:test|it)\s*\.\s*(?:todo|skip)\s*\(/i;

const MEANINGFUL_ASSERTION_RE =
  /expect\s*\([^)]{2,}\)\s*\.\s*(toBe|toEqual|toStrictEqual|toContain|toMatch|toHaveLength|toBeTruthy|toBeFalsy|toBeDefined|toBeUndefined|toBeGreaterThan|toBeGreaterThanOrEqual|toBeLessThan|toBeLessThanOrEqual|toThrow|rejects|resolves|not)\b/i;

const NEGATIVE_PLACEHOLDER_ASSERTION_RE =
  /expect\s*\([^)]*\)\s*\.\s*not\s*\.\s*(toContain|toMatch)\s*\(\s*["'`][^"'`]*(placeholder|todo|lorem|sample)[^"'`]*["'`]\s*\)/i;

export const t002PlaceholderTestDetector: TestingDetector = {
  id: "T-002",
  name: "Placeholder test",
  detect(context) {
    return testFiles(context).flatMap((file) => {
      const source = sourceOf(file);

      if (!isPlaceholderTestFile(source)) {
        return [];
      }

      return [
        createFinding({
          ruleId: "T-002",
          title: "Placeholder test does not verify behavior",
          message:
            "This test appears to be a placeholder or smoke test with little real assertion value.",
          recommendation: "Replace placeholder tests with behavior-focused assertions.",
          filePath: pathOf(file),
          source,
          token: "test",
        }),
      ];
    });
  },
};

export const t002PlaceholderTest: QualityRule = defineTestingRule(
  t002PlaceholderTestDetector,
);

function isPlaceholderTestFile(source: string): boolean {
  if (PENDING_TEST_RE.test(source) || EMPTY_TEST_RE.test(source)) {
    return true;
  }

  if (TRIVIAL_ASSERTION_RE.test(source)) {
    return true;
  }

  const testTitles = extractTestTitles(source);
  const hasWeakTitle = testTitles.some((title) => WEAK_TEST_TITLE_RE.test(title));

  if (!hasWeakTitle) {
    return false;
  }

  const meaningfulAssertions = countMeaningfulAssertions(source);

  if (NEGATIVE_PLACEHOLDER_ASSERTION_RE.test(source) && meaningfulAssertions >= 2) {
    return false;
  }

  return meaningfulAssertions <= 1;
}

function extractTestTitles(source: string): string[] {
  const titles: string[] = [];
  const pattern = /\b(?:test|it)\s*\(\s*["'`]([^"'`]+)["'`]/gi;

  let match: RegExpExecArray | null;

  while ((match = pattern.exec(source)) !== null) {
    titles.push(match[1] ?? "");
  }

  return titles;
}

function countMeaningfulAssertions(source: string): number {
  const matches = source.match(new RegExp(MEANINGFUL_ASSERTION_RE, "gi"));
  return matches?.length ?? 0;
}
