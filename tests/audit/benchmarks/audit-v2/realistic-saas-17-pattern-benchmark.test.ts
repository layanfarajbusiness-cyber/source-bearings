import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { describe, expect, it } from "vitest";
import { scanProject } from "@procli/audit/engine/scanner";
import { classifyFiles } from "@procli/audit/engine/classifier";
import { runDetectors } from "@procli/audit/engine/detector";
import type { AuditContext } from "@procli/audit/types/audit-context";
import type { DetectionResult } from "@procli/audit/types/pattern";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

const FIXTURE_ROOT = path.join(process.cwd(), "tests/fixtures/audit-v2");

async function auditFixture(name: string): Promise<DetectionResult[]> {
  const usesTemporaryFixture = name === "realistic-saas-vulnerable";
  const rootDir =
    usesTemporaryFixture
      ? materializeVulnerableFixtureWithP18P19()
      : path.join(FIXTURE_ROOT, name);
  try {
    const scannedFiles = await scanProject(rootDir);
    const classifiedFiles = classifyFiles(scannedFiles);

    const context: AuditContext = {
      rootDir,
      files: classifiedFiles,
      fileMap: new Map(classifiedFiles.map((file) => [file.path, file])),
    };

    return runDetectors(classifiedFiles, context, {
      includeAuditV2: true,
      includeExperimentalCrossFile: true,
    }).filter((finding) => finding.patternId.endsWith("-V2"));
  } finally {
    if (usesTemporaryFixture) {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  }
}

function materializeVulnerableFixtureWithP18P19(): string {
  const sourceDir = path.join(FIXTURE_ROOT, "realistic-saas-vulnerable");
  const rootDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "procli-realistic-saas-vulnerable-"),
  );

  fs.cpSync(sourceDir, rootDir, { recursive: true });

  const callbackDir = path.join(rootDir, "src/app/api/auth/callback");
  fs.mkdirSync(callbackDir, { recursive: true });
  fs.writeFileSync(
    path.join(callbackDir, "route.ts"),
    [
      'import { NextResponse } from "next/server";',
      "",
      "export async function GET(req: Request) {",
      "  const url = new URL(req.url);",
      '  const next = url.searchParams.get("next") || "/dashboard";',
      "",
      "  return NextResponse.redirect(next);",
      "}",
    ].join("\n"),
  );

  const searchDir = path.join(rootDir, "src/app/api/search");
  fs.mkdirSync(searchDir, { recursive: true });
  fs.writeFileSync(
    path.join(searchDir, "route.ts"),
    [
      "export async function GET(req: Request) {",
      "  const url = new URL(req.url);",
      '  const term = url.searchParams.get("q") || "";',
      "  const rows = await prisma.$queryRawUnsafe(",
      '    "select * from documents where title like \'%" + term + "%\'",',
      "  );",
      "",
      "  return Response.json(rows);",
      "}",
    ].join("\n"),
  );

  return rootDir;
}

function uniquePatternIds(findings: DetectionResult[]): string[] {
  return [...new Set(findings.map((finding) => finding.patternId))].sort();
}

describe("Audit V2 realistic SaaS contract benchmark", () => {
  it("detects every contracted pattern in a realistic vulnerable SaaS fixture", async () => {
    const findings = await auditFixture("realistic-saas-vulnerable");
    const detectedIds = uniquePatternIds(findings);
    const expectedIds = [...expectedAuditV2PatternIds].sort();

    const missing = expectedIds.filter((id) => !detectedIds.includes(id));

    if (missing.length > 0) {
      console.log("Missing realistic SaaS pattern IDs:", missing);
      console.log("Detected realistic SaaS pattern IDs:", detectedIds);
      console.log(
        "Findings:",
        findings.map((finding) => ({
          patternId: finding.patternId,
          file: finding.file,
          line: finding.line,
          title: finding.title,
          confidence: finding.confidence,
        })),
      );
    }

    expect(missing).toEqual([]);
  });

  it("does not flag the realistic secure SaaS fixture", async () => {
    const findings = await auditFixture("realistic-saas-secure");

    if (findings.length > 0) {
      console.log(
        "Secure realistic SaaS false positives:",
        findings.map((finding) => ({
          patternId: finding.patternId,
          file: finding.file,
          line: finding.line,
          title: finding.title,
          confidence: finding.confidence,
          note: finding.note,
        })),
      );
    }

    expect(findings).toEqual([]);
  });

  it("returns useful finding details for realistic vulnerable results", async () => {
    const findings = await auditFixture("realistic-saas-vulnerable");

    expect(findings.length).toBeGreaterThanOrEqual(
      expectedAuditV2PatternIds.length,
    );

    for (const finding of findings) {
      expect(finding.file.trim().length).toBeGreaterThan(0);
      expect(finding.line).toBeGreaterThan(0);
      expect(["critical", "high", "warning", "info"]).toContain(
        finding.severity,
      );
      expect(["high", "medium", "low"]).toContain(finding.confidence);
      expect(finding.whatIsWrong.trim().length).toBeGreaterThan(20);
      expect(finding.whyThisHappened.trim().length).toBeGreaterThan(20);
      expect(finding.whatToDo.trim().length).toBeGreaterThan(20);

      const evidence = finding.note ?? finding.whatIsWrong;
      expect(evidence.trim().length).toBeGreaterThan(20);
    }
  });
});
