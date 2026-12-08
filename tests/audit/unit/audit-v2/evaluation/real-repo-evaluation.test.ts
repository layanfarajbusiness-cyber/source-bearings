import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  AUDIT_REASON_CODES,
  AUDIT_REVIEW_DISPOSITIONS,
  renderAuditRealRepoEvaluationMarkdown,
  runAuditRealRepoEvaluation,
  writeAuditRealRepoEvaluationReport,
  type AuditRealRepoManifest,
} from "@procli/analysis/evaluation/real-repo-evaluation";

const tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

describe("Audit V2 real repo evaluation report", () => {
  it("runs Audit V2 against small fixture repos and aggregates review metrics", async () => {
    const vulnerableRepo = await createVulnerableNextRepo();
    const skippedRepo = await createCleanNextRepo();
    const manifest: AuditRealRepoManifest = {
      batchId: "audit-real-repo-evaluation-test",
      repos: [
        {
          id: "fixture-vulnerable",
          name: "Fixture vulnerable Next app",
          repoPath: vulnerableRepo,
          commit: "1111111111111111111111111111111111111111",
          frameworkTags: ["nextjs", "typescript", "prisma"],
          reviewPurpose: "Exercise missing validation reporting.",
          enabled: true,
        },
        {
          id: "fixture-skipped",
          name: "Fixture disabled repo",
          repoPath: skippedRepo,
          commit: "2222222222222222222222222222222222222222",
          frameworkTags: ["nextjs"],
          reviewPurpose: "Prove disabled manifest entries are preserved as skipped.",
          enabled: false,
        },
      ],
    };

    const report = await runAuditRealRepoEvaluation(manifest, {
      generatedAt: "2026-07-04T00:00:00.000Z",
    });
    const completed = report.repos.find(
      (repo) => repo.repoId === "fixture-vulnerable",
    );
    const skipped = report.repos.find((repo) => repo.repoId === "fixture-skipped");

    expect(report.schemaVersion).toBe("audit-real-repo-eval/v1");
    expect(report.reviewContract.precisionClaimAllowed).toBe(false);
    expect(report.reviewContract.dispositions).toEqual(AUDIT_REVIEW_DISPOSITIONS);
    expect(report.reviewContract.reasonCodes).toEqual(AUDIT_REASON_CODES);
    expect(report.reviewContract.reasonCodes.map((reason) => reason.code)).toEqual(
      expect.arrayContaining([
        "FP_WRONG_LAUNCH_BLOCKING_STATUS",
        "FP_WRONG_CONFIDENCE_TOO_HIGH",
        "FP_SAFE_DTO_OR_RESPONSE_MAPPER_NOT_RECOGNIZED",
        "FP_P21_PUBLIC_CALLBACK_WITH_SAFE_STATE",
        "FN_RULE_NOT_IN_HARD_LANE",
        "FN_SAFE_LOOKING_HELPER_HIDES_RISK",
        "FN_MONOREPO_PACKAGE_BOUNDARY_NOT_FOLLOWED",
        "LIMITATION_DEPLOYMENT_CONFIG_NOT_AVAILABLE",
        "LIMITATION_DATABASE_POLICY_NOT_AVAILABLE",
        "LIMITATION_AUTH_PROVIDER_CONTEXT_NOT_AVAILABLE",
        "LIMITATION_REPO_TOO_LARGE_OR_PARTIAL_SCAN",
      ]),
    );
    expect(report.summary.repoCount).toBe(2);
    expect(report.summary.completedRepoCount).toBe(1);
    expect(report.summary.skippedRepoCount).toBe(1);
    expect(completed).toMatchObject({
      repo: "Fixture vulnerable Next app",
      commit: "1111111111111111111111111111111111111111",
      status: "completed",
      detectorErrorCount: 0,
    });
    expect(completed?.filesScanned).toBeGreaterThan(0);
    expect(completed?.findingsCount).toBeGreaterThan(0);
    expect(completed?.findingsByRule["P07-V2"]).toBeGreaterThan(0);
    expect(
      Object.values(completed?.findingsByConfidence ?? {}).reduce(
        (total, count) => total + count,
        0,
      ),
    ).toBe(completed?.findingsCount);
    expect(report.summary.findingsByConfidence.high).toBeGreaterThan(0);
    expect(completed?.launchBlockingCount).toBeGreaterThan(0);
    expect(completed?.fingerprints.length).toBeGreaterThan(0);
    expect(completed?.findings[0]).toMatchObject({
      repoId: "fixture-vulnerable",
      commit: "1111111111111111111111111111111111111111",
      lane: "hard",
      disposition: null,
      reasonCodes: [],
      countsInHardFpMetric: null,
      followUpFixtureNeeded: null,
      followUpFixtureType: null,
      reviewerNotes: "",
      followUpIssue: "",
    });
    expect(completed?.findings[0]?.reviewId).toContain("fixture-vulnerable:");
    expect(skipped).toMatchObject({
      status: "skipped",
      findingsCount: 0,
    });
  });

  it("writes JSON and Markdown reports for manual labeling", async () => {
    const repo = await createVulnerableNextRepo();
    const outputDir = await mkdtemp(path.join(tmpdir(), "procli-audit-eval-out-"));
    tempRoots.push(outputDir);

    const report = await runAuditRealRepoEvaluation({
      batchId: "audit-real-repo-evaluation-write-test",
      repos: [
        {
          id: "fixture-write",
          name: "Fixture write repo",
          repoPath: repo,
          commit: "3333333333333333333333333333333333333333",
          frameworkTags: ["nextjs"],
          reviewPurpose: "Prove report rendering includes manual review columns.",
          enabled: true,
        },
      ],
    });
    const written = await writeAuditRealRepoEvaluationReport(report, outputDir);
    const json = JSON.parse(await readFile(written.jsonPath, "utf8")) as {
      batchId: string;
    };
    const markdown = await readFile(written.markdownPath, "utf8");
    const rendered = renderAuditRealRepoEvaluationMarkdown(report);

    expect(json.batchId).toBe("audit-real-repo-evaluation-write-test");
    expect(markdown).toBe(rendered);
    expect(markdown).toContain("No precision");
    expect(markdown).toContain("Findings By Confidence");
    expect(markdown).toContain("Findings by confidence:");
    expect(markdown).toContain("Allowed dispositions");
    expect(markdown).toContain("Review ID");
    expect(markdown).toContain("Counts in hard-FP metric?");
    expect(markdown).toContain("Follow-up fixture type");
    expect(markdown).toContain("Hard false discovery rate");
    expect(markdown).toContain("False Negative Review Log");
    expect(markdown).toContain("fixture-write:");
  });

  it("documents the manual hard-FP and false-negative review template fields", async () => {
    const template = await readFile(
      path.join(
        process.cwd(),
        "benchmarks",
        "audit-evaluation",
        "manual-review-template.md",
      ),
      "utf8",
    );
    const reasonCodes = await readFile(
      path.join(
        process.cwd(),
        "benchmarks",
        "audit-evaluation",
        "reason-codes.md",
      ),
      "utf8",
    );

    for (const text of [
      "Repo ID",
      "Commit",
      "Pattern ID",
      "Rule name",
      "Lane",
      "Launch-blocking flag",
      "Counts in hard-FP metric?",
      "Follow-up fixture type",
      "False Negative Review Log",
      "Missed issue description",
      "FN reason code",
      "Hard false discovery rate",
    ]) {
      expect(template).toContain(text);
    }

    for (const code of [
      "FP_WRONG_LAUNCH_BLOCKING_STATUS",
      "FP_UNCLEAR_OR_WEAK_EVIDENCE",
      "FN_WRONG_CONFIDENCE_TOO_LOW",
      "FN_MONOREPO_PACKAGE_BOUNDARY_NOT_FOLLOWED",
      "LIMITATION_DATABASE_POLICY_NOT_AVAILABLE",
      "LIMITATION_REPO_TOO_LARGE_OR_PARTIAL_SCAN",
    ]) {
      expect(reasonCodes).toContain(code);
    }
  });
});

async function createVulnerableNextRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "procli-audit-eval-vuln-"));
  tempRoots.push(root);
  await mkdir(path.join(root, "src", "app", "api", "projects"), {
    recursive: true,
  });
  await writePackageJson(root);
  await writeFile(
    path.join(root, "src", "app", "api", "projects", "route.ts"),
    `
      export async function POST(req: Request) {
        const body = await req.json();

        await prisma.project.create({
          data: {
            name: body.name,
            ownerId: body.ownerId,
          },
        });

        return Response.json({ ok: true });
      }
    `,
    "utf8",
  );

  return root;
}

async function createCleanNextRepo(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "procli-audit-eval-clean-"));
  tempRoots.push(root);
  await mkdir(path.join(root, "src", "app", "api", "health"), {
    recursive: true,
  });
  await writePackageJson(root);
  await writeFile(
    path.join(root, "src", "app", "api", "health", "route.ts"),
    `
      export async function GET() {
        return Response.json({ ok: true });
      }
    `,
    "utf8",
  );

  return root;
}

async function writePackageJson(root: string): Promise<void> {
  await writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "audit-evaluation-fixture",
      dependencies: {
        next: "15.0.0",
        typescript: "5.0.0",
      },
    }),
    "utf8",
  );
}
