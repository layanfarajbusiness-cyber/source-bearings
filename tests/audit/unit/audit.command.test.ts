import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  parseAuditCommandArgs,
  runAuditCommand,
} from "@procli/analysis/commands/audit.command";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";
import { FileRole } from "@procli/audit/types/file-role";

vi.mock("@procli/audit/engine/scanner", () => ({
  scanProject: vi.fn(async () => [
    {
      absolutePath: "/repo/src/app/api/projects/route.ts",
      path: "src/app/api/projects/route.ts",
      fileName: "route.ts",
      content: `
        export async function POST(req: Request) {
          const body = await req.json();

          const project = await prisma.project.create({
            data: { name: body.name },
          });

          return Response.json(project);
        }
      `,
      extension: ".ts",
    },
  ]),
}));

vi.mock("@procli/audit/engine/classifier", () => ({
  classifyFiles: vi.fn((files) =>
    files.map((file: any) => ({
      ...file,
      roles: [FileRole.API_ROUTE],
    })),
  ),
}));

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}

describe("audit command", () => {
  it("parses audit command args", () => {
    expect(parseAuditCommandArgs(["--json", "--path", "/repo", "--no-v2"])).toEqual({
      json: true,
      path: "/repo",
      auditV2: false,
    });
  });

  it("exposes Audit V2 contract summary when Audit V2 is enabled", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const result = await runAuditCommand({
      path: process.cwd(),
      json: false,
      auditV2: true,
    });

    expect(result.auditV2Contract).toBeDefined();
    expect(result.auditV2Contract?.patternsRun).toBe(
      expectedAuditV2PatternIds.length,
    );
    expect(result.auditV2Contract?.patternIdsRun).toHaveLength(
      expectedAuditV2PatternIds.length,
    );
    expect(result.findings.some((finding) => finding.patternId === "P07-V2")).toBe(true);

    expect(logSpy).toHaveBeenCalledTimes(1);

    const output = String(logSpy.mock.calls[0]?.[0] ?? "");
    const plainOutput = stripAnsi(output);

    expect(plainOutput).toContain("PROCLI AUDIT REPORT");
    expect(plainOutput).toContain("Files scanned:");
    expect(plainOutput).toContain("Findings:");
    expect(plainOutput).toContain("Launch blockers: 1");
    expect(plainOutput).toContain(
      `Contract coverage: ${expectedAuditV2PatternIds.length} pattern(s) checked.`,
    );
    expect(plainOutput).toContain("Top launch blockers");
    expect(plainOutput).toContain("src/app/api/projects/route.ts");
    expect(plainOutput).toContain("Checks:");
    expect(plainOutput).toContain("unvalidated input before write");
    expect(plainOutput).not.toContain("Checks: security-sensitive implementation review");
    expect(plainOutput).not.toContain("P07-V2");
    expect(plainOutput).not.toContain("Patterns:");

    logSpy.mockRestore();
  });

  it("passes the resolved audit root and experimental cross-file option into Audit V2", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const tempRoot = fs.mkdtempSync(
      path.join(os.tmpdir(), "procli-audit-command-root-"),
    );

    try {
      const result = await runAuditCommand({
        path: tempRoot,
        json: false,
        auditV2: true,
        experimentalCrossFile: true,
      });

      expect(result.rootDir).toBe(path.resolve(tempRoot));
      expect(result.diagnostics?.rootDir).toBe(path.resolve(tempRoot));
      expect(result.diagnostics?.includeCrossFileTaint).toBe(true);
      expect(result.metrics?.detectorErrorCount).toBe(0);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
      logSpy.mockRestore();
    }
  });

  it("omits Audit V2 contract summary when Audit V2 is disabled", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const result = await runAuditCommand({
      path: process.cwd(),
      json: false,
      auditV2: false,
    });

    expect(result.auditV2Contract).toBeUndefined();

    logSpy.mockRestore();
  });
});
