import type {
  AiReadyReport,
  NormalizedFinding,
  RunScanInput,
  ScanSummary,
} from "./types";

export function buildAiReadyReport(input: {
  request: RunScanInput;
  scannedAt: string;
  summary: ScanSummary;
  findings: NormalizedFinding[];
}): AiReadyReport {
  const topFindings = input.findings.slice(0, 10);

  return {
    schemaVersion: "1.0.0",
    repoContext: {
      repoPath: input.request.repoPath,
      branch: input.request.branch,
      scannedAt: input.scannedAt,
    },
    scanSummary: input.summary,
    fixOrder: buildFixOrder(topFindings),
    findings: input.findings,
    aiInstructions: buildAiInstructions(input.findings),
    acceptanceChecks: buildAcceptanceChecks(input.request.scanType, topFindings),
    doNotDo: [
      "Do not rewrite unrelated code while addressing these findings.",
      "Do not remove tests, validation, authentication, authorization, or error handling to make findings disappear.",
      "Do not introduce network calls, telemetry, or external scanners as part of fixing local engine findings.",
      "Do not change public CLI behavior unless the engine contract explicitly requires it.",
    ],
  };
}

function buildFixOrder(findings: NormalizedFinding[]): string[] {
  const seen = new Set<string>();
  const order: string[] = [];

  for (const finding of findings) {
    const label = `${finding.title}${finding.filePath ? ` (${finding.filePath})` : ""}`;
    if (seen.has(label)) continue;
    seen.add(label);
    order.push(label);
  }

  return order;
}

function buildAiInstructions(findings: NormalizedFinding[]): string[] {
  if (findings.length === 0) {
    return [
      "No findings were returned. Confirm the scan scope was correct before making code changes.",
    ];
  }

  return [
    "Address findings in fixOrder before lower-priority findings.",
    "Use each finding's filePath, lineStart, explanation, and recommendedFix as the source of truth.",
    "Keep changes targeted and rerun the same Procli scan after fixes.",
  ];
}

function buildAcceptanceChecks(
  scanType: RunScanInput["scanType"],
  findings: NormalizedFinding[],
): string[] {
  const checks = [
    `Rerun procli ${scanType === "security" ? "audit" : "quality"} against the same repo path.`,
    "Run the project's existing tests or typecheck for files touched during remediation.",
  ];

  if (findings.length > 0) {
    checks.push("Confirm fixed findings no longer appear or have a documented false-positive reason.");
  }

  return checks;
}
