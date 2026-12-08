import { describe, expect, it, vi } from "vitest";
import path from "node:path";
import { scanProject } from "@procli/audit/engine/scanner";
import { classifyFiles } from "@procli/audit/engine/classifier";
import { runAuditV2ContractFromContext } from "@procli/audit/contract-runner-adapter";
import { runAuditCommand } from "@procli/analysis/commands/audit.command";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

const fixtureRoot = path.resolve(
  process.cwd(),
  "tests/fixtures/audit-v2/secure-realworld-batch-1",
);

describe("Audit V2 secure real-world batch 1", () => {
  it("does not flag secure real-world coding styles through the contract runner", async () => {
    const scanned = await scanProject(fixtureRoot);
    const files = classifyFiles(scanned);

    const result = runAuditV2ContractFromContext({
      rootDir: fixtureRoot,
      files,
    });

    const falsePositives = result.findings.map((finding) => ({
      patternId: finding.patternId,
      file: finding.file,
      line: finding.line,
      confidence: finding.confidence,
    }));

    expect(falsePositives).toEqual([]);
  });

  it("does not flag secure real-world coding styles through the real audit command", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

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

    logSpy.mockRestore();
  });
});
