import { describe, expect, it, vi } from "vitest";
import path from "node:path";
import { scanProject } from "@procli/audit/engine/scanner";
import { classifyFiles } from "@procli/audit/engine/classifier";
import { runAuditV2ContractFromContext } from "@procli/audit/contract-runner-adapter";
import { runAuditCommand } from "@procli/analysis/commands/audit.command";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

const fixtureRoot = path.resolve(
  process.cwd(),
  "tests/fixtures/audit-v2/adversarial-vulnerable-batch-1",
);

const expectedPatternIds = [
  "P01-V2",
  "P02-V2",
  "P03-V2",
  "P04-V2",
  "P05-V2",
  "P06-V2",
  "P07-V2",
  "P08-V2",
  "P09-V2",
  "P10-V2",
  "P12-V2",
  "P15-V2",
  "P16-V2",
  "P17-V2",
];

describe("Audit V2 adversarial vulnerable batch 1", () => {
  it("detects disguised vulnerable coding styles through the contract runner", async () => {
    const scanned = await scanProject(fixtureRoot);
    const files = classifyFiles(scanned);

    const result = runAuditV2ContractFromContext({
      rootDir: fixtureRoot,
      files,
    });

    const detected = new Set(
      result.findings.map((finding) => finding.patternId),
    );

    for (const patternId of expectedPatternIds) {
      expect(detected.has(patternId), `Missing ${patternId}`).toBe(true);
    }
  });

  it("detects disguised vulnerable coding styles through the real audit command", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const result = await runAuditCommand({
      path: fixtureRoot,
      json: true,
      auditV2: true,
    });

    logSpy.mockRestore();

    const detected = new Set(
      result.findings.map((finding) => finding.patternId),
    );

    expect(result.auditV2Contract?.patternsRun).toBe(
      expectedAuditV2PatternIds.length,
    );

    for (const patternId of expectedPatternIds) {
      expect(detected.has(patternId), `Missing ${patternId}`).toBe(true);
    }

    const highImpactFindings = result.findings.filter(
      (finding) => finding.severity === "critical" || finding.severity === "high",
    );

    expect(highImpactFindings.length).toBeGreaterThanOrEqual(13);
    expect(result.launchBlockingCount).toBeGreaterThanOrEqual(9);
  });
});
