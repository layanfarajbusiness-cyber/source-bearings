import path from "node:path";
import { describe, expect, it } from "vitest";

import { runLocalAuditScan } from "@procli/analysis/commands/audit.command";

const FIXTURE_ROOT = path.resolve(
  __dirname,
  "../../../fixtures/ai-generated-repos",
);

async function scanFixture(repoName: string) {
  return runLocalAuditScan({
    path: path.join(FIXTURE_ROOT, repoName),
    local: true,
    auditV2: true,
  });
}

function confirmedRule(result: Awaited<ReturnType<typeof scanFixture>>, ruleId: string) {
  return result.findings.filter(
    (finding) =>
      finding.patternId === ruleId &&
      finding.status === "found" &&
      (finding.severity === "high" || finding.severity === "critical"),
  );
}

describe("AI-generated mutation pattern checks", () => {
  it("distinguishes rate-limit guard before provider call from guard after call", async () => {
    const safe = await scanFixture("ai-rate-limit-helper-renamed-safe");
    const unsafe = await scanFixture("ai-rate-limit-after-call-unsafe");

    expect(confirmedRule(safe, "P12-V2")).toEqual([]);
    expect(confirmedRule(unsafe, "P12-V2")).toHaveLength(1);
  });

  it("distinguishes covered Clerk matcher from missed admin route", async () => {
    const safe = await scanFixture("clerk-protection-path-variation");
    const unsafe = await scanFixture("clerk-protection-near-miss");

    expect(confirmedRule(safe, "P04-V2")).toEqual([]);
    expect(confirmedRule(unsafe, "P04-V2")).toHaveLength(1);
  });

  it("recognizes root app dashboard pages protected by middleware", async () => {
    const safe = await scanFixture("root-app-dashboard-middleware-safe");

    expect(confirmedRule(safe, "P04-V2")).toEqual([]);
  });

  it("distinguishes validation before write from validation after write", async () => {
    const safe = await scanFixture("zod-validation-before-use-safe");
    const unsafe = await scanFixture("zod-validation-after-use-unsafe");

    expect(confirmedRule(safe, "P07-V2")).toEqual([]);
    expect(confirmedRule(unsafe, "P07-V2")).toHaveLength(1);
  });

  it("distinguishes verified webhook from imported-but-unused verifier", async () => {
    const safe = await scanFixture("stripe-webhook-clean");
    const unsafe = await scanFixture("webhook-signature-near-miss");

    expect(confirmedRule(safe, "P09-V2")).toEqual([]);
    expect(confirmedRule(unsafe, "P09-V2")).toHaveLength(1);
  });

  it("distinguishes allowlisted redirect from arbitrary query redirect", async () => {
    const safe = await scanFixture("open-redirect-allowlist-safe");
    const unsafe = await scanFixture("open-redirect-query-param-unsafe");

    expect(confirmedRule(safe, "P18-V2")).toEqual([]);
    expect(confirmedRule(unsafe, "P18-V2")).toHaveLength(1);
  });

  it("distinguishes parameterized SQL from interpolated raw SQL", async () => {
    const safe = await scanFixture("raw-sql-parameterized-safe");
    const unsafe = await scanFixture("raw-sql-queryrawunsafe-unsafe");

    expect(confirmedRule(safe, "P19-V2")).toEqual([]);
    expect(confirmedRule(unsafe, "P19-V2")).toHaveLength(1);
  });
});
