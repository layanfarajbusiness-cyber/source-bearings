import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, it, vi } from "vitest";
import { runScan } from "@procli/analysis/engine/run-scan";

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
      roles: ["API_ROUTE"],
    })),
  ),
}));

describe("dashboard engine runScan adapter", () => {
  it("runs the security scan path and returns normalized findings", async () => {
    const result = await runScan({
      repoPath: process.cwd(),
      scanType: "security",
      branch: "feature/security",
    });

    expect(result.scanType).toBe("security");
    expect(result.branch).toBe("feature/security");
    expect(result.metadata.sourceEngine).toBe("audit-v2");
    expect(result.summary.filesScanned).toBe(1);
    expect(result.findings.length).toBeGreaterThan(0);

    const finding = result.findings[0];
    expect(finding).toMatchObject({
      scanType: "security",
      filePath: "src/app/api/projects/route.ts",
      severity: expect.stringMatching(/^(critical|high|medium|low|info)$/),
      confidence: expect.stringMatching(/^(high|medium|low)$/),
    });
    expect(finding.id).toContain(finding.ruleId);
    expect(finding.explanation.length).toBeGreaterThan(0);
    expect(finding.recommendedFix.length).toBeGreaterThan(0);
  });

  it("runs the quality scan path and returns dashboard-ready findings", async () => {
    const repoPath = await createQualityFixture();

    try {
      const result = await runScan({
        repoPath,
        scanType: "quality",
        branch: "feature/quality",
      });

      expect(result.scanType).toBe("quality");
      expect(result.branch).toBe("feature/quality");
      expect(result.metadata.sourceEngine).toBe("quality");
      expect(result.summary.filesScanned).toBeGreaterThan(0);
      expect(result.summary.score).toEqual(expect.any(Number));
      expect(result.findings.length).toBeGreaterThan(0);

      const finding = result.findings[0];
      expect(finding.scanType).toBe("quality");
      expect(finding.severity).toMatch(/^(critical|high|medium|low|info)$/);
      expect(finding.explanation.length).toBeGreaterThan(0);
      expect(finding.recommendedFix.length).toBeGreaterThan(0);
    } finally {
      await rm(repoPath, { recursive: true, force: true });
    }
  });

  it("builds an AI-ready report from actual findings", async () => {
    const result = await runScan({
      repoPath: process.cwd(),
      scanType: "security",
    });

    expect(result.aiReport.schemaVersion).toBe("1.0.0");
    expect(result.aiReport.repoContext.repoPath).toBe(result.repoPath);
    expect(result.aiReport.scanSummary).toEqual(result.summary);
    expect(result.aiReport.findings).toEqual(result.findings);
    expect(result.aiReport.fixOrder.length).toBeGreaterThan(0);
    expect(result.aiReport.fixOrder[0]).toContain(result.findings[0].title);
    expect(result.aiReport.acceptanceChecks.join(" ")).toContain("procli audit");
    expect(result.aiReport.doNotDo.length).toBeGreaterThan(0);
  });
});

async function createQualityFixture(): Promise<string> {
  const repoPath = await mkdtemp(join(tmpdir(), "procli-quality-adapter-"));
  await mkdir(join(repoPath, "src"), { recursive: true });
  await writeFile(
    join(repoPath, "package.json"),
    JSON.stringify({
      name: "adapter-quality-fixture",
      scripts: {
        build: "tsc",
      },
      dependencies: {
        typescript: "^5.0.0",
      },
    }),
  );
  await writeFile(
    join(repoPath, "src", "index.ts"),
    `
      export function read(input: any) {
        console.log("debug");
        return input!.name;
      }
    `,
  );
  return repoPath;
}
