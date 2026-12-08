import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanProject } from "@procli/audit/engine/scanner";
import { classifyFiles } from "@procli/audit/engine/classifier";
import { runAuditV2ContractFromContext } from "@procli/audit/contract-runner-adapter";
import { runAuditCommand } from "@procli/analysis/commands/audit.command";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

const fixtureRoot = path.resolve(
  "tests/fixtures/audit-v2/false-positive-hardening-secure",
);

describe("Audit V2 false-positive hardening secure fixture", () => {
  it("does not flag secure tricky examples through the contract runner", async () => {
    const scannedFiles = await scanProject(fixtureRoot);
    const files = classifyFiles(scannedFiles);

    const result = runAuditV2ContractFromContext({
      rootDir: fixtureRoot,
      files,
    });

    const falsePositives = result.findings.map((finding) => ({
      patternId: finding.patternId,
      file: finding.file,
      line: finding.line,
      confidence: finding.confidence,
      note: finding.note,
    }));

    expect(falsePositives).toEqual([]);
  });

  it("does not flag secure tricky examples through the real audit command", async () => {
    const result = await runAuditCommand({
      path: fixtureRoot,
      json: true,
      auditV2: true,
    });

    expect(result.auditV2Contract?.patternsRun).toBe(
      expectedAuditV2PatternIds.length,
    );
    expect(result.findingCount).toBe(0);
    expect(result.launchBlockingCount).toBe(0);
    expect(result.findingGroups).toEqual([]);
    expect(result.findings).toEqual([]);
  });
});
