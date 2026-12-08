import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  AGENT_JSON_SCHEMA_VERSION,
  buildAgentAuditReport,
  buildAgentQualityReport,
  renderAgentAuditJsonReport,
  renderAgentQualityJsonReport,
} from "@procli/analysis/reporting/agent-json-report";
import type { AuditCommandResult } from "@procli/analysis/commands/audit.command";
import type { QualityReport } from "@procli/quality/quality-result";

const forbiddenTokens = [
  "fingerprint",
  "ruleId",
  "ruleName",
  "ruleVersion",
  "ruleSetVersion",
  "analyzer",
  "detector",
  "patternId",
  "patternName",
  "auditV2",
  "experimentalCrossFile",
  "invocation",
  "options",
  "ignoredRules",
  "rulesEnabled",
  "rulesExecuted",
  "rulesFailed",
  "compatibility",
  "algorithmVersion",
  "weights",
  "rawScore",
  "direction",
  "rationale",
  "capsApplied",
  "verificationStatus",
  "confidence",
  "estimatedRemediationEffort",
  "breakingChangeRisk",
  "fixability",
  "rootPath",
  "rootDir",
  "P01-V2",
  "Q-001",
  "secret-in-source",
];

function makeRoot(packageManager = "npm"): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "procli-agent-json-"));
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "fixture-app",
      packageManager: packageManager === "pnpm" ? "pnpm@9.0.0" : "npm@10.0.0",
      scripts: { test: "vitest run" },
    }),
  );
  if (packageManager === "pnpm") fs.writeFileSync(path.join(root, "pnpm-lock.yaml"), "");
  fs.writeFileSync(path.join(root, ".env.example"), "API_KEY=\n");
  fs.writeFileSync(
    path.join(root, "src", "route.ts"),
    [
      "export async function GET() {",
      "  const apiKey = \"sk-thisShouldNeverLeakIntoJson123456\";",
      "  return fetch('/api/data');",
      "}",
    ].join("\n"),
  );
  return root;
}

function qualityReport(root: string): QualityReport {
  return {
    tool: "procli-quality",
    version: "0.1.0",
    schemaVersion: "1.0.0",
    scannedAt: "2026-01-01T00:00:00.000Z",
    project: {
      rootPath: root,
      packageName: "fixture-app",
      framework: "next",
      language: "typescript",
      packageManager: "pnpm",
      isMonorepo: false,
      riskLevel: "medium",
      summary: "fixture",
    },
    summary: {
      overallScore: 95,
      grade: "A",
      criticalCount: 1,
      warningCount: 0,
      infoCount: 0,
      totalFindings: 1,
      filesScanned: 1,
      filesSkipped: 0,
      linesAnalyzed: 4,
      subscores: {
        architecture: 95,
        typeSafety: 95,
        maintainability: 95,
        testing: 95,
        uiQuality: 95,
        dataApiQuality: 95,
        performance: 95,
        configuration: 95,
      },
    },
    findings: [
      qualityFinding("src/route.ts", 3),
    ],
    groupedFindings: [],
    skippedFiles: [],
    recommendations: [],
    metadata: {
      durationMs: 1,
      baselineUsed: false,
      parserErrors: 0,
      ruleErrors: 0,
      unsupportedFiles: 0,
    },
  };
}

function qualityFinding(filePath: string, line: number) {
  return {
    id: `q-${filePath}`,
    ruleId: "Q-001",
    ruleName: "Missing error handling",
    category: "reliability",
    severity: "critical",
    confidence: "confirmed",
    maturity: "stable",
    filePath,
    startLine: line,
    title: "Fetch lacks error handling",
    problem: "The fetch call can reject without a controlled error path.",
    evidence: ["fetch('/api/data')"],
    whyItMatters: "Unhandled failures can produce user-visible errors.",
    recommendation: "Wrap the fetch call in a handled success/error path.",
    impactAreas: ["reliability"],
    relatedFiles: [],
    tags: ["error-handling"],
    dedupeKey: `Q-001:${filePath}`,
  } as const;
}

function auditResult(root: string): AuditCommandResult {
  return {
    rootDir: root,
    fileCount: 2,
    findingCount: 1,
    launchBlockingCount: 1,
    summary: {
      securityScore: 96,
      grade: "A",
      launchReadiness: "Blocked",
      fileCount: 2,
      findingCount: 1,
      launchBlockingCount: 1,
      mainRiskAreaCount: 1,
    },
    findingGroups: [],
    auditV2Contract: {
      patternsRun: 17,
      patternIdsRun: ["P01-V2"],
      findingCount: 1,
    },
    findings: [
      {
        patternId: "P01-V2",
        patternName: "secret-in-source",
        status: "found",
        severity: "critical",
        confidence: "high",
        title: "Secret appears in source",
        file: "src/route.ts",
        line: 2,
        whatIsWrong: "A secret-like value is present in source code.",
        whyThisHappened: "Runtime secrets were committed instead of loaded from environment.",
        whatToDo: "Move the value to a secret manager and rotate it.",
        launchBlocking: true,
        note: "apiKey = sk-thisShouldNeverLeakIntoJson123456",
      },
    ],
  };
}

function expectNoForbiddenTokens(value: unknown): void {
  const serialized = typeof value === "string" ? value : JSON.stringify(value);
  for (const token of forbiddenTokens) {
    expect(serialized).not.toContain(token);
  }
}

describe("compact agent JSON report", () => {
  test("audit output is compact, minified, public-only, and has no BOM", () => {
    const root = makeRoot();
    const rendered = renderAgentAuditJsonReport(auditResult(root));
    const bytes = Buffer.from(rendered, "utf8");
    const report = JSON.parse(rendered);

    expect(rendered[0]).toBe("{");
    expect(bytes[0]).toBe("{".charCodeAt(0));
    expect(bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))).toBe(false);
    expect(rendered.codePointAt(0)).not.toBe(0xfeff);
    expect(rendered).not.toContain("\n");
    expect(report.schemaVersion).toBe(AGENT_JSON_SCHEMA_VERSION);
    expect(Object.keys(report).sort()).toEqual(["findings", "repository", "scan", "schemaVersion", "summary"].sort());
    expectNoForbiddenTokens(rendered);
  });

  test("confirmed critical finding blocks release and uses certainty, not confidence", () => {
    const root = makeRoot();
    const report = buildAgentAuditReport(auditResult(root));
    const finding = report.findings[0];

    expect(report.summary).toMatchObject({
      grade: "F",
      risk: "critical",
      release: "blocked",
      findingCount: 1,
    });
    expect(Number(report.summary.score)).toBeLessThanOrEqual(39);
    expect(finding).toMatchObject({
      severity: "critical",
      priority: 100,
      certainty: "confirmed",
      findingStatus: "CONFIRMED",
      scoreImpact: "STRONG",
      userFacingGroup: "confirmed_issues",
      evidenceComplete: true,
      estimatedFalsePositiveRiskPercent: 3,
      file: "src/route.ts",
      line: 2,
    });
    expect(finding.safePatternsChecked).toContain("runtime environment variable");
    expect(finding.safePatternsFound).toEqual([
      "None found in the local evidence Procli evaluated.",
    ]);
    expect(finding.whyProcliBelievesThisIsReal).toContain("complete local evidence");
    expect(report.summary).toMatchObject({
      confirmedFindingCount: 1,
      likelyFindingCount: 0,
      reviewFindingCount: 0,
      unprovenFindingCount: 0,
    });
    expect(finding).not.toHaveProperty("confidence");
    expect(finding).not.toHaveProperty("verificationStatus");
  });

  test("evidence is short, redacted, and column points at the actual credential", () => {
    const root = makeRoot();
    const finding = buildAgentAuditReport(auditResult(root)).findings[0];

    expect(finding.evidence).toContain("[REDACTED]");
    expect(finding.evidence).not.toContain("sk-thisShouldNeverLeakIntoJson123456");
    expect(String(finding.evidence).split(/\r?\n/).length).toBeLessThanOrEqual(5);
    expect(String(finding.evidence).length).toBeLessThanOrEqual(500);
    expect(finding.column).toBe(18);
  });

  test("audit evidence redacts public-benchmark flag and service-role secret shapes", () => {
    const root = makeRoot();
    fs.writeFileSync(
      path.join(root, "src", "route.ts"),
      [
        "export async function GET() {",
        "  const env = `NEXT_PUBLIC_PAYMENT_SECRET=\"pk_live_fake\"`;",
        "  const flag = 'FLAG_CVE_2025_55182=\"OSS{r3act2sh3ll}\"';",
        "  const serviceRole = 'SUPABASE_SERVICE_ROLE_KEY=eyJDEMOFAKEKEY12345QQQQ';",
        "  const databaseUrl = 'postgresql://postgres:postgres@localhost:5432/app';",
        "  return Response.json({ env, flag, serviceRole, databaseUrl });",
        "}",
      ].join("\n"),
    );

    const input = auditResult(root);
    input.findings[0] = {
      ...input.findings[0],
      file: "src/route.ts",
      line: 3,
      note:
        "FLAG_CVE_2025_55182=\"OSS{r3act2sh3ll}\" and SUPABASE_SERVICE_ROLE_KEY=eyJDEMOFAKEKEY12345QQQQ",
    };

    const rendered = renderAgentAuditJsonReport(input);

    expect(rendered).toContain("[REDACTED]");
    expect(rendered).not.toContain("OSS{r3act2sh3ll}");
    expect(rendered).not.toContain("eyJDEMOFAKEKEY12345QQQQ");
    expect(rendered).not.toContain("postgres:postgres@localhost");
  });

  test("recommendations use repository package manager and scripts", () => {
    const root = makeRoot("npm");
    const finding = buildAgentAuditReport(auditResult(root)).findings[0];

    expect(finding.recommendation).toContain("Run npm run test.");
    expect(finding.verification).toContain("npm run test passes.");
  });

  test("partial quality scans are provisional and do not claim clean results", () => {
    const root = makeRoot();
    const input = qualityReport(root);
    input.findings = [];
    input.summary.totalFindings = 0;
    input.summary.criticalCount = 0;
    input.metadata.parserErrors = 3;

    const report = buildAgentQualityReport(input);

    expect(report.scan).toMatchObject({
      type: "quality",
      complete: false,
      filesAnalyzed: 1,
      limitations: ["3 file(s) could not be parsed, so findings may be missing from those files."],
    });
    expect(report.summary.provisional).toBe(true);
    expect(report.summary.risk).toBe("unknown");
  });

  test("quality summary keeps calculated score and low risk for low-only findings", () => {
    const root = makeRoot();
    const input = qualityReport(root);
    input.summary.overallScore = 94;
    input.summary.grade = "A";
    input.summary.criticalCount = 0;
    input.summary.warningCount = 0;
    input.summary.infoCount = 1;
    input.summary.totalFindings = 1;
    input.findings = [
      {
        ...qualityFinding("src/route.ts", 3),
        severity: "info",
        confidence: "possible",
        title: "Minor maintainability note",
        problem: "A small cleanup opportunity was found.",
        whyItMatters: "Small cleanups can improve readability.",
        recommendation: "Consider simplifying this expression.",
      },
    ] as never;

    const report = buildAgentQualityReport(input);

    expect(report.summary).toMatchObject({
      score: 94,
      grade: "A",
      risk: "low",
      findingCount: 1,
    });
  });

  test("low-confidence high audit finding does not override calibrated score into F", () => {
    const root = makeRoot();
    const input = auditResult(root);
    input.summary!.securityScore = 93;
    input.launchBlockingCount = 0;
    input.summary!.launchBlockingCount = 0;
    input.findingCount = 1;
    input.findings[0] = {
      ...input.findings[0],
      patternId: "P04-V2",
      patternName: "Private route no auth",
      severity: "high",
      confidence: "low",
      launchBlocking: false,
      whatIsWrong: "A private-looking route may lack visible authentication.",
      note: "Project-level auth context was inconclusive.",
    };

    const report = buildAgentAuditReport(input);

    // The low-confidence finding must not tank the score into F, and it is now
    // hidden from the user-facing findings entirely (unproven guesses are the
    // primary false-positive class and are not shown as findings).
    expect(report.summary).toMatchObject({
      score: 93,
      grade: "A",
      confirmedFindingCount: 0,
      likelyFindingCount: 0,
      reviewFindingCount: 0,
    });
    expect(report.summary.findingCount ?? 0).toBe(0);
    expect(report.findings ?? []).toHaveLength(0);
  });

  test("audit JSON marks P16 security headers as review configuration", () => {
    const root = makeRoot();
    const input = auditResult(root);
    input.summary!.securityScore = 94;
    input.launchBlockingCount = 0;
    input.summary!.launchBlockingCount = 0;
    input.findings[0] = {
      ...input.findings[0],
      patternId: "P16-V2",
      patternName: "Missing security headers",
      severity: "warning",
      confidence: "medium",
      launchBlocking: false,
      file: "src/route.ts",
      line: 1,
      whatIsWrong: "Browser security headers are not visible in next.config.",
      whyThisHappened: "Headers may be configured outside the local Next.js config.",
      whatToDo: "Verify deployed response headers and add baseline headers if absent.",
      note: "Checked local project config only; hosting headers were not proven absent.",
    };

    const report = buildAgentAuditReport(input);
    const finding = report.findings[0];

    expect(report.summary).toMatchObject({
      score: 94,
      confirmedFindingCount: 0,
      likelyFindingCount: 0,
      reviewFindingCount: 1,
      unprovenFindingCount: 0,
    });
    expect(finding).toMatchObject({
      certainty: "needs_review",
      findingStatus: "REVIEW",
      scoreImpact: "LIGHT",
      userFacingGroup: "review_items",
      evidenceComplete: false,
    });
    expect(finding.whyThisIsOnlyReview).toContain("configuration review item");
  });

  test("single-location findings stay flat and repeated root causes use compact locations", () => {
    const root = makeRoot();
    fs.writeFileSync(path.join(root, "src", "other.ts"), "export async function GET(){ return fetch('/x'); }\n");
    const input = qualityReport(root);
    input.findings = [
      qualityFinding("src/route.ts", 3),
      qualityFinding("src/other.ts", 1),
    ] as never;
    input.summary.totalFindings = 2;
    const report = buildAgentQualityReport(input);
    const finding = report.findings[0];

    expect(report.findings).toHaveLength(1);
    expect(finding).not.toHaveProperty("file");
    expect(finding).not.toHaveProperty("line");
    expect(finding.locations).toEqual([
      { file: "src/route.ts", line: 3 },
      { file: "src/other.ts", line: 1 },
    ]);

    const single = buildAgentQualityReport(qualityReport(root)).findings[0];
    expect(single).toHaveProperty("file", "src/route.ts");
    expect(single).not.toHaveProperty("locations");
  });

  test("columns are omitted when they are not reliably known", () => {
    const root = makeRoot();
    const finding = buildAgentQualityReport(qualityReport(root)).findings[0];

    expect(finding.file).toBe("src/route.ts");
    expect(finding.column).toBeUndefined();
  });

  test("schema rejects verbose removed fields", () => {
    const schemaPath = path.resolve(__dirname, "../../docs/contracts/agent-json-report.schema.json");
    const schemaText = fs.readFileSync(schemaPath, "utf8");
    const schema = JSON.parse(schemaText);

    expect(schema.properties.schemaVersion.const).toBe("3.0");
    expect(schema.additionalProperties).toBe(false);
    expect(schema.$defs.finding.additionalProperties).toBe(false);
    expectNoForbiddenTokens(schemaText);
  });

  test("quality and audit both use compact contract with no duplicate prose", () => {
    const root = makeRoot();
    const quality = buildAgentQualityReport(qualityReport(root));
    const audit = buildAgentAuditReport(auditResult(root));

    expect(quality.schemaVersion).toBe("3.0");
    expect(audit.schemaVersion).toBe("3.0");
    for (const report of [quality, audit]) {
      const textFields = report.findings.flatMap((finding) =>
        [finding.problem, finding.impact].filter(Boolean).map(String),
      );
      expect(new Set(textFields).size).toBe(textFields.length);
      expectNoForbiddenTokens(report);
      for (const finding of report.findings) {
        expect(Number(finding.estimatedFalsePositiveRiskPercent)).toBeGreaterThanOrEqual(0);
        expect(Number(finding.estimatedFalsePositiveRiskPercent)).toBeLessThanOrEqual(100);
      }
    }
  });

  test("false-positive risk stays in certainty bands and reason appears only when uncertainty is meaningful", () => {
    const root = makeRoot();
    fs.mkdirSync(path.join(root, "fixtures"), { recursive: true });
    fs.writeFileSync(path.join(root, "fixtures", "route.ts"), "export const value = maybeValue!;\n");
    const quality = qualityReport(root);
    quality.findings = [{
      ...qualityFinding("fixtures/route.ts", 1),
      severity: "info",
      confidence: "possible",
      title: "Non-null assertion hides null or undefined risk",
      problem: "A non-null assertion can fail at runtime if the value is absent.",
      whyItMatters: "This can produce runtime failures when assumptions change.",
      recommendation: "Replace the assertion with an explicit guard or fallback.",
    }] as never;
    quality.summary.criticalCount = 0;
    quality.summary.infoCount = 1;
    const input = auditResult(root);
    input.findings[0].file = "fixtures/route.ts";
    input.findings[0].note = "apiKey = sk-fixtureSecret1234567890";

    const confirmed = buildAgentAuditReport(input).findings[0];
    const uncertain = buildAgentQualityReport(quality).findings[0];

    expect(confirmed.certainty).toBe("confirmed");
    expect(confirmed.estimatedFalsePositiveRiskPercent).toBeLessThanOrEqual(10);
    expect(confirmed.falsePositiveReason).toBeUndefined();
    expect(uncertain.certainty).toBe("needs_review");
    expect(uncertain.estimatedFalsePositiveRiskPercent).toBeGreaterThanOrEqual(36);
    expect(uncertain.falsePositiveReason).toBe("The code appears to be test, fixture, example, or mock content.");
  });
});
