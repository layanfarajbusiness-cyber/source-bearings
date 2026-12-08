/**
 * Overlay adapters: run the existing Audit (security) and Quality
 * (maintainability) engines over a project and map their findings onto the
 * shared manifest `Finding` contract so they attach to the route chart.
 *
 * This is the "override" the product describes: the route chart is the base
 * picture; `procli workspace <route> --audit` overlays the security mistakes on
 * that exact path, and `--quality` overlays the maintainability mistakes. The
 * scanners are not reimplemented — they are consumed as evidence producers, the
 * same way the manifest backend already treats them (§7).
 */
import type { Finding, FindingSeverity } from "../substrate/finding.types";

export interface OverlayCollectionOptions {
  audit: boolean;
  quality: boolean;
}

export interface OverlayCollectionResult {
  findings: Finding[];
  auditRan: boolean;
  qualityRan: boolean;
  auditCount: number;
  qualityCount: number;
  errors: string[];
}

function mapAuditSeverity(severity: string): FindingSeverity {
  switch (severity) {
    case "critical":
      return "critical";
    case "high":
      return "high";
    case "warning":
      return "medium";
    default:
      return "info";
  }
}

function mapQualitySeverity(severity: string): FindingSeverity {
  switch (severity) {
    case "critical":
      return "critical";
    case "high":
    case "error":
      return "high";
    case "warning":
      return "medium";
    case "info":
      return "info";
    default:
      return "low";
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function firstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

function firstNumber(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

async function collectAuditFindings(rootDir: string): Promise<Finding[]> {
  // Drive the audit engine at the contract-runner level, not the CLI command:
  // `runAuditCommand` prints a full report to stdout and may route to the cloud,
  // neither of which we want inside a manifest scan. Lazy requires keep the audit
  // module graph out of the manifest bundle unless an overlay is requested.
  const { scanProject } = require("@procli/audit/engine/scanner") as {
    scanProject: (root: string, options?: unknown) => Promise<unknown[]>;
  };
  const { classifyFiles } = require("@procli/audit/engine/classifier") as {
    classifyFiles: (files: unknown[]) => unknown[];
  };
  const { runAuditV2ContractFromContext } = require("@procli/audit/contract-runner-adapter") as {
    runAuditV2ContractFromContext: (context: {
      rootDir: string;
      files: unknown[];
      fileMap: Map<string, unknown>;
    }) => { findings: unknown[] };
  };

  const scanned = await scanProject(rootDir, {});
  const classified = classifyFiles(scanned);
  const context = {
    rootDir,
    files: classified,
    fileMap: new Map(
      classified.map((file) => [asRecord(file).path as string, file] as const),
    ),
  };
  const result = runAuditV2ContractFromContext(context);

  const findings: Finding[] = [];
  for (const raw of result.findings ?? []) {
    const record = asRecord(raw);
    const file = firstString(record, ["file", "relativePath", "path", "filePath"]);
    if (!file) continue;
    const line = firstNumber(record, ["line", "startLine"]) ?? 1;
    const endLine = firstNumber(record, ["endLine"]) ?? line;
    const ruleId = firstString(record, ["patternId", "ruleId", "id"]) ?? "audit";
    const title =
      firstString(record, ["patternName", "title", "whatIsWrong"]) ?? "Security finding";
    findings.push({
      producer: "audit",
      ruleId,
      severity: mapAuditSeverity(String(record.severity ?? "warning")),
      title,
      location: { file, startLine: line, endLine },
      meta: { confidence: record.confidence },
    });
  }
  return findings;
}

async function collectQualityFindings(rootDir: string): Promise<Finding[]> {
  const { runQuality } = require("@procli/quality/quality") as {
    runQuality: (input: { rootPath: string }) => Promise<{ result?: Record<string, unknown> }>;
  };
  const output = await runQuality({ rootPath: rootDir });
  const result = asRecord(output.result);
  const rawFindings = Array.isArray(result.findings) ? result.findings : [];
  const findings: Finding[] = [];
  for (const raw of rawFindings) {
    const record = asRecord(raw);
    const file = firstString(record, ["relativePath", "path", "filePath", "file"]);
    if (!file) continue;
    const line = firstNumber(record, ["line", "startLine"]) ?? 1;
    const endLine = firstNumber(record, ["endLine"]) ?? line;
    const ruleId = firstString(record, ["ruleId", "ruleName", "id"]) ?? "quality";
    const title =
      firstString(record, ["title", "message", "ruleName"]) ?? "Quality finding";
    findings.push({
      producer: "quality",
      ruleId,
      severity: mapQualitySeverity(String(record.severity ?? "warning")),
      title,
      location: { file, startLine: line, endLine },
      meta: { category: record.category, confidence: record.confidence },
    });
  }
  return findings;
}

/**
 * Runs the requested overlay engines and returns their findings mapped to the
 * manifest contract. Engine failures are captured (not thrown) so a partial
 * overlay never blocks the route chart.
 */
export async function collectOverlayFindings(
  rootDir: string,
  options: OverlayCollectionOptions,
): Promise<OverlayCollectionResult> {
  const findings: Finding[] = [];
  const errors: string[] = [];
  let auditRan = false;
  let qualityRan = false;
  let auditCount = 0;
  let qualityCount = 0;

  if (options.audit) {
    try {
      const auditFindings = await collectAuditFindings(rootDir);
      findings.push(...auditFindings);
      auditCount = auditFindings.length;
      auditRan = true;
    } catch (error) {
      errors.push(
        `Audit overlay failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (options.quality) {
    try {
      const qualityFindings = await collectQualityFindings(rootDir);
      findings.push(...qualityFindings);
      qualityCount = qualityFindings.length;
      qualityRan = true;
    } catch (error) {
      errors.push(
        `Quality overlay failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { findings, auditRan, qualityRan, auditCount, qualityCount, errors };
}
