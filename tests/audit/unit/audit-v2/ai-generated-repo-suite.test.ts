import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { runLocalAuditScan } from "@procli/analysis/commands/audit.command";
import type { DetectionResult } from "@procli/audit/engine/detector";

const FIXTURE_ROOT = path.resolve(
  __dirname,
  "../../../fixtures/ai-generated-repos",
);

type ExpectedFinding = {
  ruleId: string;
  file: string;
  reason: string;
  expectedSeverity: "critical" | "high" | "warning" | "info";
  expectedConfidence: "high" | "medium" | "low";
  shouldAffectScore: boolean;
  expectedRuleState?: "CONFIRMED" | "LIKELY" | "UNPROVEN" | "SUPPRESSED" | "GAP";
  evidenceExpectation?: string;
};

type ExpectedSuppression = {
  ruleId: string;
  file: string;
  safePattern: string;
  reason: string;
  expectedRuleState?: "SUPPRESSED";
};

type ExpectedDowngrade = {
  ruleId: string;
  file: string;
  expectedConfidence: "high" | "medium" | "low";
  reason: string;
  expectedRuleState?: "LIKELY" | "UNPROVEN" | "REVIEW";
};

type RepoManifest = {
  repoName: string;
  style: string;
  framework: string;
  variation?: string;
  nearMissType?: string;
  intendedSafetyProfile:
    | "clean-messy"
    | "vulnerable"
    | "vulnerable-variation"
    | "ambiguous"
    | "mixed";
  expectedFindings: ExpectedFinding[];
  expectedSuppressions: ExpectedSuppression[];
  expectedDowngrades: ExpectedDowngrade[];
  expectedScoreBand?: {
    min: number;
    max: number;
  };
  notes: string;
};

type SuiteFinding = {
  ruleId: string;
  file: string;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  status: "found" | "low_confidence";
  shouldAffectScore: boolean;
  evidence?: string;
};

type RepoCase = {
  repoDir: string;
  manifest: RepoManifest;
};

type AuditScan = Awaited<ReturnType<typeof runLocalAuditScan>>;

const scanCache = new Map<string, Promise<AuditScan>>();

function scanRepoCase(repoDir: string): Promise<AuditScan> {
  const cached = scanCache.get(repoDir);
  if (cached) {
    return cached;
  }

  const scanPromise = runLocalAuditScan({
    path: repoDir,
    local: true,
    auditV2: true,
  }).catch((error: unknown) => {
    scanCache.delete(repoDir);
    throw error;
  });

  scanCache.set(repoDir, scanPromise);
  return scanPromise;
}

function readManifest(repoDir: string): RepoManifest {
  return JSON.parse(
    fs.readFileSync(path.join(repoDir, "manifest.json"), "utf8"),
  ) as RepoManifest;
}

function loadRepoCases(): RepoCase[] {
  return fs
    .readdirSync(FIXTURE_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const repoDir = path.join(FIXTURE_ROOT, entry.name);
      return {
        repoDir,
        manifest: readManifest(repoDir),
      };
    })
    .sort((a, b) => a.manifest.repoName.localeCompare(b.manifest.repoName));
}

function toSuiteFinding(finding: DetectionResult): SuiteFinding {
  return {
    ruleId: finding.patternId,
    file: finding.file,
    severity: finding.severity,
    confidence: finding.confidence,
    status: finding.status,
    shouldAffectScore: finding.launchBlocking,
    evidence: finding.note,
  };
}

function findMatching(
  findings: readonly SuiteFinding[],
  ruleId: string,
  file: string,
): SuiteFinding | undefined {
  return findings.find(
    (finding) => finding.ruleId === ruleId && finding.file === file,
  );
}

function isConfirmedHighOrCritical(finding: SuiteFinding): boolean {
  return (
    finding.status === "found" &&
    finding.confidence === "high" &&
    (finding.severity === "high" || finding.severity === "critical")
  );
}

function isExpectedFinding(
  finding: SuiteFinding,
  manifest: RepoManifest,
): boolean {
  return manifest.expectedFindings.some(
    (expected) =>
      expected.ruleId === finding.ruleId && expected.file === finding.file,
  );
}

function isExpectedDowngrade(
  finding: SuiteFinding,
  manifest: RepoManifest,
): boolean {
  return manifest.expectedDowngrades.some(
    (expected) =>
      expected.ruleId === finding.ruleId && expected.file === finding.file,
  );
}

describe("AI-generated repository Audit V2 suite manifests", () => {
  const repoCases = loadRepoCases();

  test("defines the required generated repo zoo", () => {
    const repoNames = repoCases.map((repoCase) => repoCase.manifest.repoName);

    expect(repoNames).toEqual(expect.arrayContaining([
      "ai-chat-no-rate-limit",
      "clerk-dashboard-clean",
      "exported-server-action-ai-call",
      "hardcoded-ai-key",
      "messy-ai-saas-mixed",
      "next-ai-chat-clean",
      "next-security-headers-ambiguous",
      "raw-sql-interpolation",
      "stripe-webhook-clean",
      "supabase-saas-clean",
      "unsafe-redirect-login",
      "unsafe-upload",
      "webhook-no-signature",
    ]));

    expect(repoCases.length).toBeGreaterThanOrEqual(55);

    for (const { manifest } of repoCases) {
      expect(manifest.repoName).toBeTruthy();
      expect(manifest.style).toBeTruthy();
      expect(manifest.framework).toBeTruthy();
      expect(manifest.intendedSafetyProfile).toBeTruthy();
      expect(Array.isArray(manifest.expectedFindings)).toBe(true);
      expect(Array.isArray(manifest.expectedSuppressions)).toBe(true);
      expect(Array.isArray(manifest.expectedDowngrades)).toBe(true);
      expect(manifest.notes).toBeTruthy();
    }
  });

  test.each(repoCases)(
    "$manifest.repoName matches manifest expectations",
    async ({ repoDir, manifest }) => {
      const scan = await scanRepoCase(repoDir);
      const findings = scan.findings.map(toSuiteFinding);

      for (const expected of manifest.expectedFindings) {
        const actual = findMatching(findings, expected.ruleId, expected.file);

        expect(
          actual,
          `${manifest.repoName} missing ${expected.ruleId}`,
        ).toBeDefined();
        expect(actual).toMatchObject({
          severity: expected.expectedSeverity,
          confidence: expected.expectedConfidence,
        });

        if (expected.shouldAffectScore) {
          expect(actual?.shouldAffectScore).toBe(true);
        }

        if (expected.evidenceExpectation) {
          expect(actual?.evidence ?? "").toContain(expected.evidenceExpectation);
        }
      }

      for (const suppression of manifest.expectedSuppressions) {
        const suppressedFinding = findMatching(
          findings,
          suppression.ruleId,
          suppression.file,
        );

        expect(
          suppressedFinding && isConfirmedHighOrCritical(suppressedFinding),
          `${manifest.repoName} reported suppressed ${suppression.ruleId} in ${suppression.file}`,
        ).not.toBe(true);
      }

      for (const downgrade of manifest.expectedDowngrades) {
        const actual = findMatching(findings, downgrade.ruleId, downgrade.file);

        expect(actual, `${manifest.repoName} missing downgrade`).toBeDefined();
        expect(actual?.confidence).toBe(downgrade.expectedConfidence);
        expect(isConfirmedHighOrCritical(actual!)).toBe(false);
      }

      const unexpectedConfirmed = findings.filter(
        (finding) =>
          isConfirmedHighOrCritical(finding) &&
          !isExpectedFinding(finding, manifest) &&
          !isExpectedDowngrade(finding, manifest),
      );

      expect(unexpectedConfirmed).toEqual([]);

      if (manifest.intendedSafetyProfile === "clean-messy") {
        expect(
          findings.filter((finding) => isConfirmedHighOrCritical(finding)),
        ).toEqual([]);
      }

      if (manifest.repoName === "next-security-headers-ambiguous") {
        expect(scan.summary.securityScore).toBeGreaterThanOrEqual(90);
      }

      if (manifest.expectedScoreBand) {
        expect(scan.summary.securityScore).toBeGreaterThanOrEqual(
          manifest.expectedScoreBand.min,
        );
        expect(scan.summary.securityScore).toBeLessThanOrEqual(
          manifest.expectedScoreBand.max,
        );
      }

      if (manifest.repoName === "messy-ai-saas-mixed") {
        const expectedConfirmed = findings.filter((finding) =>
          isExpectedFinding(finding, manifest),
        );

        expect(expectedConfirmed.map((finding) => finding.ruleId).sort()).toEqual(
          ["P08-V2", "P11-V2"],
        );
      }
    },
  );

  test("reports controlled generated-suite metrics", async () => {
    const metrics = {
      totalExpectedFindings: 0,
      detectedExpectedFindings: 0,
      documentedGaps: 0,
      missedExpectedFindings: 0,
      unexpectedConfirmedFindings: 0,
      expectedSuppressions: 0,
      expectedSuppressionsRespected: 0,
      cleanRepoFalsePositiveCount: 0,
      perRule: new Map<
        string,
        { expected: number; detected: number; unexpected: number }
      >(),
    };

    for (const { repoDir, manifest } of repoCases) {
      const scan = await scanRepoCase(repoDir);
      const findings = scan.findings.map(toSuiteFinding);

      metrics.totalExpectedFindings += manifest.expectedFindings.length;
      metrics.expectedSuppressions += manifest.expectedSuppressions.length;

      for (const expected of manifest.expectedFindings) {
        const ruleMetrics = metrics.perRule.get(expected.ruleId) ?? {
          expected: 0,
          detected: 0,
          unexpected: 0,
        };
        ruleMetrics.expected += 1;
        metrics.perRule.set(expected.ruleId, ruleMetrics);

        const actual = findMatching(findings, expected.ruleId, expected.file);
        if (actual) {
          metrics.detectedExpectedFindings += 1;
          ruleMetrics.detected += 1;
        } else {
          metrics.missedExpectedFindings += 1;
        }
      }

      for (const suppression of manifest.expectedSuppressions) {
        const actual = findMatching(findings, suppression.ruleId, suppression.file);

        if (!actual || !isConfirmedHighOrCritical(actual)) {
          metrics.expectedSuppressionsRespected += 1;
        }
      }

      const unexpectedConfirmed = findings.filter(
        (finding) =>
          isConfirmedHighOrCritical(finding) &&
          !isExpectedFinding(finding, manifest) &&
          !isExpectedDowngrade(finding, manifest),
      );

      metrics.unexpectedConfirmedFindings += unexpectedConfirmed.length;

      for (const finding of unexpectedConfirmed) {
        const ruleMetrics = metrics.perRule.get(finding.ruleId) ?? {
          expected: 0,
          detected: 0,
          unexpected: 0,
        };
        ruleMetrics.unexpected += 1;
        metrics.perRule.set(finding.ruleId, ruleMetrics);
      }

      if (manifest.intendedSafetyProfile === "clean-messy") {
        metrics.cleanRepoFalsePositiveCount += findings.filter((finding) =>
          isConfirmedHighOrCritical(finding),
        ).length;
      }
    }

    const seededRecallPassRate =
      metrics.detectedExpectedFindings / metrics.totalExpectedFindings;
    const precisionEstimate =
      metrics.detectedExpectedFindings /
      (metrics.detectedExpectedFindings + metrics.unexpectedConfirmedFindings);
    const falseDiscoveryRate =
      metrics.unexpectedConfirmedFindings /
      (metrics.detectedExpectedFindings + metrics.unexpectedConfirmedFindings);

    expect(metrics.totalExpectedFindings).toBeGreaterThanOrEqual(30);
    expect(metrics.detectedExpectedFindings).toBe(metrics.totalExpectedFindings);
    expect(metrics.documentedGaps).toBe(0);
    expect(metrics.missedExpectedFindings).toBe(0);
    expect(metrics.unexpectedConfirmedFindings).toBe(0);
    expect(metrics.expectedSuppressions).toBeGreaterThanOrEqual(30);
    expect(metrics.expectedSuppressionsRespected).toBe(
      metrics.expectedSuppressions,
    );
    expect(metrics.cleanRepoFalsePositiveCount).toBe(0);
    expect(seededRecallPassRate).toBe(1);
    expect(precisionEstimate).toBe(1);
    expect(falseDiscoveryRate).toBe(0);
  });
});
