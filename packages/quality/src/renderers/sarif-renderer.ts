import type { Finding } from "../findings/finding.types";
import type { QualityReport } from "../quality-result";
import { stableJsonStringify } from "../output/stable-json-stringify";
import { evidenceToTextList } from "../findings/format-finding-evidence-text";

const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_5381 = 5381;

export type SarifRendererOptions = {
  pretty?: boolean;
};

export type SarifReport = {
  version: "2.1.0";
  $schema: "https://json.schemastore.org/sarif-2.1.0.json";
  runs: SarifRun[];
};

export type SarifRun = {
  tool: {
    driver: {
      name: string;
      version: string;
      informationUri?: string;
      rules: SarifRule[];
    };
  };
  results: SarifResult[];
  invocations: SarifInvocation[];
  properties: Record<string, unknown>;
};

export type SarifRule = {
  id: string;
  name: string;
  shortDescription: {
    text: string;
  };
  fullDescription: {
    text: string;
  };
  help: {
    text: string;
  };
  defaultConfiguration: {
    level: SarifLevel;
  };
  properties: {
    category: string;
    maturity: string;
    confidence: string;
    tags: string[];
  };
};

export type SarifResult = {
  ruleId: string;
  ruleIndex: number;
  level: SarifLevel;
  message: {
    text: string;
  };
  locations: SarifLocation[];
  partialFingerprints: Record<string, string>;
  properties: {
    findingId: string;
    severity: string;
    confidence: string;
    maturity: string;
    category: string;
    impactAreas: string[];
    tags: string[];
    evidence: string[];
    recommendation: string;
    relatedFiles: string[];
  };
};

export type SarifLocation = {
  physicalLocation: {
    artifactLocation: {
      uri: string;
    };
    region?: {
      startLine?: number;
      startColumn?: number;
      endLine?: number;
      endColumn?: number;
    };
  };
};

export type SarifInvocation = {
  executionSuccessful: boolean;
  startTimeUtc: string;
  endTimeUtc?: string;
  toolExecutionNotifications: SarifNotification[];
  properties: Record<string, unknown>;
};

export type SarifNotification = {
  level: "error" | "warning" | "note";
  message: {
    text: string;
  };
};

export type SarifLevel = "error" | "warning" | "note" | "none";

export function renderSarifReport(
  report: QualityReport,
  options: SarifRendererOptions = {},
): string {
  const sarif = buildSarifReport(report);

  return stableJsonStringify(sarif, {
    space: options.pretty === false ? 0 : 2,
  });
}

export function buildSarifReport(report: QualityReport): SarifReport {
  const rules = buildSarifRules(report.findings);
  const ruleIndexById = new Map(
    rules.map((rule, index) => [rule.id, index]),
  );

  return {
    version: "2.1.0",
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    runs: [
      {
        tool: {
          driver: {
            name: report.tool,
            version: report.version,
            informationUri: "https://github.com/procli/procli",
            rules,
          },
        },
        results: report.findings.map((finding) =>
          buildSarifResult({
            finding,
            ruleIndex: ruleIndexById.get(finding.ruleId) ?? 0,
          }),
        ),
        invocations: [
          {
            executionSuccessful: (report.metadata.ruleErrors ?? 0) === 0,
            startTimeUtc: report.scannedAt,
            toolExecutionNotifications: buildSarifNotifications(report),
            properties: {
              durationMs: report.metadata.durationMs,
              configPath: report.metadata.configPath,
              baselineUsed: report.metadata.baselineUsed,
              baselinePath: report.metadata.baselinePath,
              parserErrors: report.metadata.parserErrors ?? 0,
              ruleErrors: report.metadata.ruleErrors ?? 0,
              unsupportedFiles: report.metadata.unsupportedFiles ?? 0,
            },
          },
        ],
        properties: {
          projectName: report.project.rootPath || "Project",
          rootPath: report.project.rootPath,
          overallScore: report.summary.overallScore,
          grade: report.summary.grade,
          criticalCount: report.summary.criticalCount,
          warningCount: report.summary.warningCount,
          infoCount: report.summary.infoCount,
          totalFindings: report.summary.totalFindings,
          filesScanned: report.summary.filesScanned,
          filesSkipped: report.summary.filesSkipped,
          linesAnalyzed: report.summary.linesAnalyzed,
          subscores: report.summary.subscores,
          note:
            "This SARIF report represents engineering quality findings only. Security scanning belongs to procli audit.",
        },
      },
    ],
  };
}

function buildSarifRules(findings: Finding[]): SarifRule[] {
  const ruleById = new Map<string, Finding>();

  for (const finding of findings) {
    if (!ruleById.has(finding.ruleId)) {
      ruleById.set(finding.ruleId, finding);
    }
  }

  return [...ruleById.values()]
    .sort((left, right) => left.ruleId.localeCompare(right.ruleId))
    .map((finding) => ({
      id: finding.ruleId,
      name: finding.ruleName,
      shortDescription: {
        text: finding.title,
      },
      fullDescription: {
        text: finding.whyItMatters,
      },
      help: {
        text: [
          finding.problem,
          "",
          "Recommendation:",
          finding.recommendation,
        ].join("\n"),
      },
      defaultConfiguration: {
        level: sarifLevelFromSeverity(finding.severity),
      },
      properties: {
        category: finding.category,
        maturity: finding.maturity,
        confidence: finding.confidence,
        tags: uniqueSorted(finding.tags),
      },
    }));
}

function buildSarifResult(input: {
  finding: Finding;
  ruleIndex: number;
}): SarifResult {
  return {
    ruleId: input.finding.ruleId,
    ruleIndex: input.ruleIndex,
    level: sarifLevelFromSeverity(input.finding.severity),
    message: {
      text: `${input.finding.title}: ${input.finding.problem}`,
    },
    locations: [buildSarifLocation(input.finding)],
    partialFingerprints: {
      primaryLocationLineHash: stableFingerprint([
        input.finding.ruleId,
        input.finding.filePath,
        String(input.finding.startLine ?? ""),
        input.finding.dedupeKey,
      ]),
    },
    properties: {
      findingId: input.finding.id,
      severity: input.finding.severity,
      confidence: input.finding.confidence,
      maturity: input.finding.maturity,
      category: input.finding.category,
      impactAreas: input.finding.impactAreas,
      tags: input.finding.tags,
      evidence: evidenceToTextList(input.finding.evidence),
      recommendation: input.finding.recommendation,
      relatedFiles: input.finding.relatedFiles ?? [],
    },
  };
}

function buildSarifLocation(finding: Finding): SarifLocation {
  const region = buildSarifRegion(finding);

  return {
    physicalLocation: {
      artifactLocation: {
        uri: toSarifUri(finding.filePath),
      },
      ...(region ? { region } : {}),
    },
  };
}

function buildSarifRegion(
  finding: Finding,
): SarifLocation["physicalLocation"]["region"] | undefined {
  const hasAnyLocation =
    typeof finding.startLine === "number" ||
    typeof finding.startColumn === "number" ||
    typeof finding.endLine === "number" ||
    typeof finding.endColumn === "number";

  if (!hasAnyLocation) {
    return undefined;
  }

  return {
    startLine: sanitizePositiveInteger(finding.startLine),
    startColumn: sanitizePositiveInteger(finding.startColumn),
    endLine: sanitizePositiveInteger(finding.endLine),
    endColumn: sanitizePositiveInteger(finding.endColumn),
  };
}

function buildSarifNotifications(report: QualityReport): SarifNotification[] {
  const notifications: SarifNotification[] = [];

  const parserErrors = report.metadata.parserErrors ?? 0;
  const ruleErrors = report.metadata.ruleErrors ?? 0;
  const unsupportedFiles = report.metadata.unsupportedFiles ?? 0;

  if (parserErrors > 0) {
    notifications.push({
      level: "warning",
      message: {
        text: `${parserErrors} file(s) could not be parsed. Some quality findings may be incomplete.`,
      },
    });
  }

  if (ruleErrors > 0) {
    notifications.push({
      level: "error",
      message: {
        text: `${ruleErrors} quality rule(s) failed during execution.`,
      },
    });
  }

  if (unsupportedFiles > 0) {
    notifications.push({
      level: "note",
      message: {
        text: `${unsupportedFiles} unsupported file(s) received limited structural analysis only.`,
      },
    });
  }

  return notifications;
}

function sarifLevelFromSeverity(severity: Finding["severity"]): SarifLevel {
  switch (severity) {
    case "critical":
      return "error";

    case "warning":
      return "warning";

    case "info":
      return "note";

    default:
      return assertNeverSeverity(severity);
  }
}

function toSarifUri(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

function sanitizePositiveInteger(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }

  const rounded = Math.floor(value);

  return rounded > 0 ? rounded : undefined;
}

function stableFingerprint(parts: string[]): string {
  let hash = THRESHOLD_5381;
  const value = parts.join("|");

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function assertNeverSeverity(value: never): never {
  throw new Error(`Unsupported SARIF severity: ${String(value)}`);
}
