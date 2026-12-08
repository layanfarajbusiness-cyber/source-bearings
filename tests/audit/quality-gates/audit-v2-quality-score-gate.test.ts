import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { runLocalAuditScan } from "@procli/analysis/commands/audit.command";
import { scoreAuditQuality } from "@procli/audit/quality/audit-quality-score";

const vulnerableFixture = path.resolve(
  process.cwd(),
  "tests/fixtures/audit-v2/realistic-saas-vulnerable",
);

const secureFixture = path.resolve(
  process.cwd(),
  "tests/fixtures/audit-v2/realistic-saas-secure",
);

const falsePositiveHardeningFixture = path.resolve(
  process.cwd(),
  "tests/fixtures/audit-v2/false-positive-hardening-secure",
);

const secureRealworldFixture = path.resolve(
  process.cwd(),
  "tests/fixtures/audit-v2/secure-realworld-batch-1",
);

function materializeVulnerableFixtureWithP18P19(): string {
  const rootDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "procli-quality-vulnerable-"),
  );

  fs.cpSync(vulnerableFixture, rootDir, { recursive: true });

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

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");
}

describe("Audit V2 quality score gate", () => {
  it("does not allow Audit V2 quality to drop below 9.0", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const vulnerableFixtureWithP18P19 = materializeVulnerableFixtureWithP18P19();

    try {
      const [vulnerable, secure, falsePositiveHardening, secureRealworld] =
        await Promise.all([
          runLocalAuditScan({
            path: vulnerableFixtureWithP18P19,
            local: true,
            auditV2: true,
          }),
          runLocalAuditScan({
            path: secureFixture,
            local: true,
            auditV2: true,
          }),
          runLocalAuditScan({
            path: falsePositiveHardeningFixture,
            local: true,
            auditV2: true,
          }),
          runLocalAuditScan({
            path: secureRealworldFixture,
            local: true,
            auditV2: true,
          }),
        ]);

      const score = scoreAuditQuality({
        registeredPatternIds: vulnerable.auditV2Contract?.patternIdsRun ?? [],

        positiveBenchmarkPatternIds: Array.from(
          new Set(vulnerable.findings.map((finding) => finding.patternId)),
        ),

        secureFalsePositiveCount:
          secure.findingCount +
          falsePositiveHardening.findingCount +
          secureRealworld.findingCount,

        findings: vulnerable.findings,

        runnerSource: readSource("packages/analysis/src/commands/audit.command.ts"),

        contractRunnerSource:
          readSource("packages/audit/src/contract-runner.ts") +
          "\n" +
          readSource("packages/audit/src/contract-runner-adapter.ts"),

        detectorSourcesByPatternId: {
          "P06-V2": readSource(
            "packages/audit/src/patterns/idor-ownership-detector-v2.ts",
          ),
          "P07-V2": readSource(
            "packages/audit/src/patterns/write-validation-detector-v2.ts",
          ),
          "P10-V2": readSource(
            "packages/audit/src/patterns/client-trusted-role-detector-v2.ts",
          ),
          "P12-V2": readSource(
            "packages/audit/src/patterns/expensive-rate-limit-detector-v2.ts",
          ),
          "P15-V2": readSource(
            "packages/audit/src/patterns/supabase-service-role-client-detector-v2.ts",
          ),
          "P18-V2": readSource(
            "packages/audit/src/patterns/open-redirect-detector-v2.ts",
          ),
          "P19-V2": readSource(
            "packages/audit/src/patterns/raw-sql-interpolation-detector-v2.ts",
          ),
          "P21-V2": readSource(
            "packages/audit/src/patterns/saas-access-control-boundary-detector-v2.ts",
          ),
        },
      });

      if (score.score < 9 || !score.canClaimNinePlus) {
        console.log(JSON.stringify(score, null, 2));
      }

      expect(score.score).toBeGreaterThanOrEqual(9);
      expect(score.grade).toBe("excellent");
      expect(score.canClaimNinePlus).toBe(true);
      expect(score.hardFailures).toEqual([]);
    } finally {
      fs.rmSync(vulnerableFixtureWithP18P19, { recursive: true, force: true });
      logSpy.mockRestore();
    }
  }, 30000);
});
