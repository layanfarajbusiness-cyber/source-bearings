import type { QualityReport } from "../quality-result";
import type { Finding, GroupedFinding } from "../findings/finding.types";
import type { Recommendation } from "../recommendations/recommendation.types";
import { describeGrade, formatScoreWithGrade } from "../scoring/grade-score";
import { evidenceToTextList } from "../findings/format-finding-evidence-text";
import { HTML_REPORT_STYLES } from "./html-report-styles";

const PANEL_HEADING_CLASS = "panel-heading";

export type HtmlRendererOptions = {
  title?: string;
  includeGroupedFindings?: boolean;
  includeRecommendations?: boolean;
  includeSkippedFiles?: boolean;
  includeMetadata?: boolean;
};

export function renderHtmlReport(
  report: QualityReport,
  options: HtmlRendererOptions = {},
): string {
  const title = options.title ?? "PROCLI QUALITY REPORT";

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${HTML_REPORT_STYLES}</style>`,
    "</head>",
    "<body>",
    '<main class="page">',
    renderHeader(report, title),
    renderSummary(report),
    renderSubscores(report),
    options.includeRecommendations !== false
      ? renderRecommendations(report.recommendations)
      : "",
    options.includeGroupedFindings !== false
      ? renderGroupedFindings(report.groupedFindings)
      : "",
    renderFindings(report.findings),
    options.includeSkippedFiles ? renderSkippedFiles(report) : "",
    options.includeMetadata !== false ? renderMetadata(report) : "",
    "</main>",
    "</body>",
    "</html>",
  ]
    .filter(Boolean)
    .join("\n");
}

function renderHeader(report: QualityReport, title: string): string {
  return `
<section class="hero">
  <div>
    <p class="eyebrow">procli quality</p>
    <h1>${escapeHtml(title)}</h1>
    <p class="muted">
      Project: <strong>${escapeHtml(getProjectDisplayName(report))}</strong>
      · Detected: ${escapeHtml(formatProjectProfile(report))}
      · Scanned at: ${escapeHtml(report.scannedAt)}
    </p>
  </div>
  <div class="score-card grade-${escapeHtml(report.summary.grade.toLowerCase())}">
    <span class="score">${escapeHtml(String(report.summary.overallScore))}</span>
    <span class="score-label">/ 100</span>
    <strong>${escapeHtml(report.summary.grade)} — ${escapeHtml(
      describeGrade(report.summary.grade),
    )}</strong>
  </div>
</section>`;
}

function renderSummary(report: QualityReport): string {
  return `
<section class="grid four">
  ${metricCard("Files scanned", report.summary.filesScanned)}
  ${metricCard("Lines analyzed", report.summary.linesAnalyzed)}
  ${metricCard("Files skipped", report.summary.filesSkipped)}
  ${metricCard("Findings", report.summary.totalFindings)}
</section>

<section class="grid three">
  ${severityCard("Critical", report.summary.criticalCount, "critical")}
  ${severityCard("Warning", report.summary.warningCount, "warning")}
  ${severityCard("Info", report.summary.infoCount, "info")}
</section>`;
}

function renderSubscores(report: QualityReport): string {
  const rows = Object.entries(report.summary.subscores)
    .map(
      ([name, score]) => `
      <tr>
        <td>${escapeHtml(formatSubscoreName(name))}</td>
        <td>
          <div class="bar">
            <span style="width:${clampPercent(score)}%"></span>
          </div>
        </td>
        <td class="numeric">${escapeHtml(String(score))}</td>
      </tr>`,
    )
    .join("");

  return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Subscores</h2>
    <p class="muted">No security score exists in procli quality.</p>
  </div>
  <table>
    <thead>
      <tr>
        <th>Area</th>
        <th>Score</th>
        <th class="numeric">Value</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</section>`;
}

function renderRecommendations(recommendations: Recommendation[]): string {
  if (recommendations.length === 0) {
    return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Recommended review order</h2>
  </div>
  <p class="empty">No recommendations were generated.</p>
</section>`;
  }

  const items = recommendations
    .map(
      (recommendation) => `
      <li>
        <div class="recommendation-rank">${escapeHtml(
          String(recommendation.priority),
        )}</div>
        <div>
          <h3>${escapeHtml(recommendation.title)}</h3>
          <p>${escapeHtml(recommendation.reason)}</p>
          <p class="muted">${escapeHtml(
            recommendation.relatedFindingIds.length.toLocaleString("en-US"),
          )} related finding(s)</p>
        </div>
      </li>`,
    )
    .join("");

  return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Recommended review order</h2>
    <p class="muted">Fix root causes before low-risk cleanup.</p>
  </div>
  <ol class="recommendations">${items}</ol>
</section>`;
}

function renderGroupedFindings(groupedFindings: GroupedFinding[]): string {
  if (groupedFindings.length === 0) {
    return "";
  }

  const groups = groupedFindings
    .map(
      (group) => `
      <article class="group-card">
        <h3>${escapeHtml(group.title)}</h3>
        <p>${escapeHtml(group.reason)}</p>
        <p class="muted">${escapeHtml(
          group.relatedFindingIds.length.toLocaleString("en-US"),
        )} related finding(s)</p>
      </article>`,
    )
    .join("");

  return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Grouped findings</h2>
    <p class="muted">Related findings are grouped to reduce noise.</p>
  </div>
  <div class="group-list">${groups}</div>
</section>`;
}

function renderFindings(findings: Finding[]): string {
  if (findings.length === 0) {
    return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Findings</h2>
  </div>
  <p class="empty">No quality findings were detected.</p>
</section>`;
  }

  const renderedFindings = findings.map(renderFinding).join("");

  return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Findings</h2>
    <p class="muted">Every finding includes evidence and a recommended direction.</p>
  </div>
  <div class="finding-list">${renderedFindings}</div>
</section>`;
}

function renderFinding(finding: Finding): string {
  return `
<article class="finding severity-${escapeHtml(finding.severity)}">
  <div class="finding-header">
    <div>
      <p class="rule">${escapeHtml(finding.ruleId)} · ${escapeHtml(
        finding.ruleName,
      )}</p>
      <h3>${escapeHtml(finding.title)}</h3>
    </div>
    <div class="badges">
      <span class="badge ${escapeHtml(finding.severity)}">${escapeHtml(
        finding.severity.toUpperCase(),
      )}</span>
      <span class="badge">${escapeHtml(finding.confidence.toUpperCase())}</span>
      <span class="badge">${escapeHtml(finding.maturity.toUpperCase())}</span>
    </div>
  </div>

  <p class="location">${escapeHtml(formatFindingLocation(finding))}</p>

  <div class="finding-section">
    <strong>Problem</strong>
    <p>${escapeHtml(finding.problem)}</p>
  </div>

  <div class="finding-section">
    <strong>Evidence</strong>
    ${renderEvidence(evidenceToTextList(finding.evidence))}
  </div>

  <div class="finding-section">
    <strong>Why this matters</strong>
    <p>${escapeHtml(finding.whyItMatters)}</p>
  </div>

  <div class="finding-section">
    <strong>Recommendation</strong>
    <p>${escapeHtml(finding.recommendation)}</p>
  </div>

  ${renderFindingTags(finding)}
</article>`;
}

function renderEvidence(evidence: string[]): string {
  if (evidence.length === 0) {
    return '<p class="muted">No evidence was attached.</p>';
  }

  return `
<ul class="evidence">
  ${evidence.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
</ul>`;
}

function renderFindingTags(finding: Finding): string {
  const impactAreas = Array.isArray(finding.impactAreas)
    ? finding.impactAreas
    : [];

  const tags = Array.isArray(finding.tags)
    ? finding.tags
    : [];

  const values = [
    ...impactAreas.map((area) => `impact:${String(area)}`),
    ...tags.map(String),
  ].filter((value) => value.trim().length > 0);

  if (values.length === 0) {
    return "";
  }

  return `
  <div class="tags">
    ${values.map((value) => `<span>${escapeHtml(value)}</span>`).join("")}
  </div>`;
}

function renderSkippedFiles(report: QualityReport): string {
  if (report.skippedFiles.length === 0) {
    return "";
  }

  const rows = report.skippedFiles
    .map(
      (file) => `
      <tr>
        <td>${escapeHtml(file.path)}</td>
        <td>${escapeHtml(file.reason)}</td>
      </tr>`,
    )
    .join("");

  return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Skipped files</h2>
  </div>
  <table>
    <thead>
      <tr>
        <th>Path</th>
        <th>Reason</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</section>`;
}

function renderMetadata(report: QualityReport): string {
  const metadataRows = [
    ["Tool", report.tool],
    ["Version", report.version],
    ["Duration", `${report.metadata.durationMs}ms`],
    ["Config path", report.metadata.configPath ?? "default"],
    ["Baseline used", report.metadata.baselineUsed ? "yes" : "no"],
    ["Baseline path", report.metadata.baselinePath ?? "-"],
    ["Parser errors", String(report.metadata.parserErrors ?? 0)],
    ["Rule errors", String(report.metadata.ruleErrors ?? 0)],
    ["Unsupported files", String(report.metadata.unsupportedFiles ?? 0)],
  ]
    .map(
      ([label, value]) => `
      <tr>
        <td>${escapeHtml(label)}</td>
        <td>${escapeHtml(value)}</td>
      </tr>`,
    )
    .join("");

  return `
<section class="panel">
  <div class="${PANEL_HEADING_CLASS}">
    <h2>Metadata</h2>
  </div>
  <table>
    <tbody>${metadataRows}</tbody>
  </table>
</section>`;
}

function metricCard(label: string, value: number): string {
  return `
<div class="metric">
  <span>${escapeHtml(label)}</span>
  <strong>${escapeHtml(value.toLocaleString("en-US"))}</strong>
</div>`;
}

function severityCard(
  label: string,
  value: number,
  severity: "critical" | "warning" | "info",
): string {
  return `
<div class="metric severity-${severity}">
  <span>${escapeHtml(label)}</span>
  <strong>${escapeHtml(value.toLocaleString("en-US"))}</strong>
</div>`;
}

function formatProjectProfile(report: QualityReport): string {
  const languages = Array.isArray(report.project.languages)
    ? report.project.languages.map(displayProfileValue)
    : [];

  const framework = displayProfileValue(report.project.framework);
  const parts = [...languages, framework].filter(
    (part) => part && part !== "unknown",
  );

  return parts.length > 0 ? parts.join(" + ") : "unknown";
}

function getProjectDisplayName(report: QualityReport): string {
  return report.project.rootPath || "Project";
}

function displayProfileValue(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (value && typeof value === "object" && "name" in value) {
    return String((value as { name?: unknown }).name ?? "unknown");
  }

  return "unknown";
}

function formatFindingLocation(finding: Finding): string {
  const line =
    typeof finding.startLine === "number" ? `:${finding.startLine}` : "";

  const column =
    typeof finding.startColumn === "number" ? `:${finding.startColumn}` : "";

  return `${finding.filePath}${line}${column}`;
}

function formatSubscoreName(value: string): string {
  return value
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (char) => char.toUpperCase());
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(100, Math.round(value)));
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function renderHtmlReportDocument(report: QualityReport): string {
  return renderHtmlReport(report, {
    includeGroupedFindings: true,
    includeRecommendations: true,
    includeSkippedFiles: true,
    includeMetadata: true,
  });
}

export function renderHtmlScoreSummary(report: QualityReport): string {
  return `
<div class="score-summary">
  <strong>${escapeHtml(formatScoreWithGrade(report.summary.overallScore))}</strong>
</div>`;
}
