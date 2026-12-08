import { describe, expect, it } from "vitest";
import { shouldSkipPath } from "@procli/quality/ignore/should-skip-path";

describe("default quality fixture skip rules", () => {
  it("skips test fixture folders by default", () => {
    expect(
      shouldSkipPath("tests/fixtures/audit-v2/realistic-saas-vulnerable/src/app/api/webhook/route.ts").skipped,
    ).toBe(true);

    expect(
      shouldSkipPath("tests/fixtures/audit-v2/realistic-saas-secure/src/app/api/webhook/route.ts").skipped,
    ).toBe(true);

    expect(
      shouldSkipPath("tests/fixtures/broken-syntax-repo/src/index.ts").skipped,
    ).toBe(true);
  });

  it("skips nested fixture folders by default", () => {
    expect(shouldSkipPath("packages/app/fixtures/example.ts").skipped).toBe(true);
    expect(shouldSkipPath("packages/app/__fixtures__/sample.ts").skipped).toBe(true);
    expect(shouldSkipPath("packages/app/test/fixtures/sample.ts").skipped).toBe(true);
  });

  it("skips adversarial and intentionally vulnerable sample projects by default", () => {
    expect(
      shouldSkipPath("tests/fixtures/audit-v2/adversarial-vulnerable-batch-1/src/app/api/webhook/stripe/route.ts").skipped,
    ).toBe(true);

    expect(
      shouldSkipPath("tests/fixtures/audit-v2/vulnerable-saas/src/app/api/users/route.ts").skipped,
    ).toBe(true);

    expect(
      shouldSkipPath("tests/fixtures/audit-v2/secure-saas/src/app/api/users/route.ts").skipped,
    ).toBe(true);
  });

  it("skips benchmark fixture folders by default", () => {
    expect(shouldSkipPath("tests/benchmarks/audit-v2/baseline-9-good/src/app/page.tsx").skipped).toBe(true);
    expect(shouldSkipPath("packages/app/tests/benchmarks/sample.ts").skipped).toBe(true);
  });


  it("skips adversarial quality-gate test files by default", () => {
    expect(
      shouldSkipPath("tests/audit/quality-gates/audit-v2-adversarial-vulnerable-batch-1.test.ts").skipped,
    ).toBe(true);

    expect(
      shouldSkipPath("packages/app/tests/audit/quality-gates/audit-v2-adversarial-vulnerable-batch-1.test.ts").skipped,
    ).toBe(true);

    expect(
      shouldSkipPath("tests/audit/quality-gates/generated-audit-v2-vulnerable-suite.test.ts").skipped,
    ).toBe(true);
  });

  it("keeps normal production source files included", () => {
    expect(shouldSkipPath("src/quality/run-quality-scan.ts").skipped).toBe(false);
    expect(shouldSkipPath("src/audit/command/audit.command.ts").skipped).toBe(false);
  });

  it("keeps normal test files governed by the existing test option, not by fixture rules", () => {
    expect(
      shouldSkipPath("tests/quality/rules/cross-file-rules.test.ts", { includeTests: true }).skipped,
    ).toBe(false);
  });
});
