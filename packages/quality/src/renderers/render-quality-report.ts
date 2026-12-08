import type { QualityCommandOptions, QualityOutputFormat } from "../command/quality-command-options";
import type { QualityReport } from "../quality-result";
import { renderHtmlReport } from "./html-renderer";
import { renderJsonReport } from "./json-renderer";
import { renderPublicJsonReport } from "./public-json-report";
import { renderSarifReport } from "./sarif-renderer";
import { renderSummaryReport } from "./summary-renderer";
import { renderStrictQualityTerminalReport } from "./terminal-renderer";
const CRITICAL_TEXT_2 = "critical";

const APPLICATION_SARIF_JSON_TEXT = "application/sarif+json";
const APPLICATION_JSON_TEXT = "application/json";
const SARIF_JSON_TEXT = ".sarif.json";
const TEXT_HTML_TEXT = "text/html";
const CRITICAL_TEXT = CRITICAL_TEXT_2;

const TEXT_PLAIN_TEXT = "text/plain";
const TERMINAL_TEXT = "terminal";

export type RenderQualityReportOptions = Pick<
  QualityCommandOptions,
  | "format"
  | "json"
  | "summary"
  | "ci"
  | "showEvidence"
  | "includeRaw"
  | "includeRawFindings"
  | "includeShadow"
  | "includeShadowFindings"
  | "color"
  | "quiet"
  | "criticalOnly"
  | "warningOnly"
  | "infoOnly"
>;

export type RenderedQualityReport = {
  format: QualityOutputFormat;
  content: string;
  contentType: QualityReportContentType;
  extension: QualityReportExtension;
};

export type QualityReportContentType =
  | "text/plain"
  | "application/json"
  | "text/html"
  | "application/sarif+json";

export type QualityReportExtension =
  | ".txt"
  | ".json"
  | ".html"
  | ".sarif.json";

export function renderQualityReport(
  report: QualityReport,
  options: RenderQualityReportOptions = {},
): RenderedQualityReport {
  const format = resolveRenderFormat(options);
  const filteredReport = filterReportForRender(report, options);
  const terminalReport = format === TERMINAL_TEXT ? report : filteredReport;

  switch (format) {
    case TERMINAL_TEXT:
      return {
        format,
        content: renderStrictQualityTerminalReport(terminalReport, {
          ci: options.ci,
          quiet: options.quiet,
          showEvidence: options.showEvidence,
          useColor: options.ci === true ? false : options.color ?? !options.ci,
        }),
        contentType: TEXT_PLAIN_TEXT,
        extension: ".txt",
      };

    case "summary":
      return {
        format,
        content: renderSummaryReport(filteredReport, {
          useColor: options.ci === true ? false : options.color ?? !options.ci,
        }).rendered,
        contentType: TEXT_PLAIN_TEXT,
        extension: ".txt",
      };

    case "json":
      return {
        format,
        content: renderPublicJsonReport(filteredReport, {
          includeRawFindings:
            options.includeRaw === true ||
            options.includeRawFindings === true ||
            options.showEvidence === true,
          includeShadowFindings:
            options.includeShadow === true ||
            options.includeShadowFindings === true,
          pretty: options.ci !== true,
        }),
        contentType: APPLICATION_JSON_TEXT,
        extension: ".json",
      };

    case "html":
      return {
        format,
        content: renderHtmlReport(filteredReport, {
          includeGroupedFindings: true,
          includeRecommendations: true,
          includeSkippedFiles: true,
          includeMetadata: true,
        }),
        contentType: TEXT_HTML_TEXT,
        extension: ".html",
      };

    case "sarif":
      return {
        format,
        content: renderSarifReport(filteredReport, {
          pretty: !(options.ci ?? false),
        }),
        contentType: APPLICATION_SARIF_JSON_TEXT,
        extension: SARIF_JSON_TEXT,
      };

    default:
      return assertNeverFormat(format);
  }
}

export function renderQualityReportContent(
  report: QualityReport,
  options: RenderQualityReportOptions = {},
): string {
  return renderQualityReport(report, options).content;
}

export function resolveRenderFormat(
  options: RenderQualityReportOptions,
): QualityOutputFormat {
  if (options.json) {
    return "json";
  }

  if (options.summary) {
    return "summary";
  }

  return options.format ?? TERMINAL_TEXT;
}

export function getReportContentType(
  format: QualityOutputFormat,
): QualityReportContentType {
  switch (format) {
    case TERMINAL_TEXT:
    case "summary":
      return TEXT_PLAIN_TEXT;

    case "json":
      return APPLICATION_JSON_TEXT;

    case "html":
      return TEXT_HTML_TEXT;

    case "sarif":
      return APPLICATION_SARIF_JSON_TEXT;

    default:
      return assertNeverFormat(format);
  }
}

export function getReportExtension(
  format: QualityOutputFormat,
): QualityReportExtension {
  switch (format) {
    case TERMINAL_TEXT:
    case "summary":
      return ".txt";

    case "json":
      return ".json";

    case "html":
      return ".html";

    case "sarif":
      return SARIF_JSON_TEXT;

    default:
      return assertNeverFormat(format);
  }
}

export function filterReportForRender(
  report: QualityReport,
  options: RenderQualityReportOptions,
): QualityReport {
  const severityFilter = resolveSeverityFilter(options);

  if (severityFilter === "all") {
    return report;
  }

  const findings = report.findings.filter(
    (finding) => finding.severity === severityFilter,
  );

  const visibleFindingIds = new Set(findings.map((finding) => finding.id));

  const groupedFindings = report.groupedFindings
    .map((group) => ({
      ...group,
      relatedFindingIds: group.relatedFindingIds.filter((findingId) =>
        visibleFindingIds.has(findingId),
      ),
    }))
    .filter((group) => group.relatedFindingIds.length > 0);

  const recommendations = report.recommendations
    .map((recommendation) => ({
      ...recommendation,
      relatedFindingIds: recommendation.relatedFindingIds.filter((findingId) =>
        visibleFindingIds.has(findingId),
      ),
    }))
    .filter((recommendation) => recommendation.relatedFindingIds.length > 0);

  return {
    ...report,
    findings: [],
    groupedFindings,
    recommendations,
    summary: {
      ...report.summary,
      criticalCount:
        severityFilter === CRITICAL_TEXT ? findings.length : 0,
      warningCount:
        severityFilter === "warning" ? findings.length : 0,
      infoCount:
        severityFilter === "info" ? findings.length : 0,
      totalFindings: findings.length,
    },
  };
}

export function resolveSeverityFilter(
  options: RenderQualityReportOptions,
): "all" | "critical" | "warning" | "info" {
  const requestedFilters = [
    options.criticalOnly ? CRITICAL_TEXT : undefined,
    options.warningOnly ? "warning" : undefined,
    options.infoOnly ? "info" : undefined,
  ].filter(Boolean);

  if (requestedFilters.length > 1) {
    throw new Error(
      "Only one render severity filter can be active at a time.",
    );
  }

  return (requestedFilters[0] as "critical" | "warning" | "info" | undefined) ?? "all";
}

export function shouldRenderToStdout(format: QualityOutputFormat): boolean {
  switch (format) {
    case TERMINAL_TEXT:
    case "summary":
    case "json":
      return true;

    case "html":
    case "sarif":
      return false;

    default:
      return assertNeverFormat(format);
  }
}

function assertNeverFormat(value: never): never {
  throw new Error(`Unsupported quality report format: ${String(value)}`);
}
