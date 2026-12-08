import path from "node:path";
import { describe, expect, it } from "vitest";
import { runLocalAuditScan } from "@procli/analysis/commands/audit.command";

const FIXTURE_ROOT = path.join(process.cwd(), "tests/fixtures/audit-v2");

function fixturePath(name: string): string {
  return path.join(FIXTURE_ROOT, name);
}

describe("P21-V2 SaaS access-control fixture coverage", () => {
  it("detects vulnerable SaaS access-control recall fixtures and prevents a 100 score", async () => {
    const result = await runLocalAuditScan({
      path: fixturePath("saas-access-control-vulnerable"),
      auditV2: true,
    });

    const p21Findings = result.findings.filter(
      (finding) => finding.patternId === "P21-V2",
    );

    expect(p21Findings.length).toBeGreaterThanOrEqual(6);
    expect(result.findings.some((finding) => finding.patternId === "P13-V2"))
      .toBe(true);
    expect(result.summary?.securityScore).toBeLessThan(100);
    expect(result.summary?.grade).not.toBe("A");
    expect(result.launchBlockingCount).toBeGreaterThan(0);
  });

  it("suppresses secure SaaS access-control fixtures", async () => {
    const result = await runLocalAuditScan({
      path: fixturePath("saas-access-control-secure"),
      auditV2: true,
    });

    const unexpected = result.findings.filter((finding) =>
      ["P21-V2", "P13-V2"].includes(finding.patternId),
    );

    expect(unexpected).toEqual([]);
    expect(result.summary?.securityScore).toBeGreaterThanOrEqual(90);
  });
});
