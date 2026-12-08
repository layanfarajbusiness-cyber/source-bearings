import type { QualityReport } from "../quality-result";
import type { QualityGrade, QualitySubscores } from "../scoring/scoring.types";
import { describeGrade, formatScoreWithGrade } from "../scoring/grade-score";
import { countUserFacingIssues } from "../findings/group-user-facing-issues";
const RULE_SCORE_20 = 20;
const RULE_SCORE_31 = 31;
const RULE_SCORE_32 = 32;
const RULE_SCORE_33 = 33;
const RULE_SCORE_36 = 36;
const RULE_SCORE_45 = 45;
const RULE_SCORE_65 = 65;
const RULE_SCORE_80 = 80;
const RULE_SCORE_90 = 90;
const RULE_SCORE_100 = 100;

const ANSI_DEFAULT_COLOR_CODE = 39;

export type RenderScoreBlockOptions = {
  useColor?: boolean;
  showSubscores?: boolean;
  showCounts?: boolean;
  compact?: boolean;
};

export function renderScoreBlock(
  report: QualityReport,
  options: RenderScoreBlockOptions = {},
): string {
  const useColor = options.useColor ?? false;
  const showSubscores = options.showSubscores ?? true;
  const showCounts = options.showCounts ?? true;
  const compact = options.compact ?? false;

  if (compact) {
    return renderCompactScoreBlock(report, {
      useColor,
      showCounts,
    });
  }

  const lines: string[] = [];

  lines.push(
    colorize(
      `Overall Score: ${formatScoreWithGrade(report.summary.overallScore)}`,
      colorForGrade(report.summary.grade),
      useColor,
    ),
  );

  if (showCounts) {
    lines.push(
      `Issues: ${countUserFacingIssues(report.findings, {
        includeInfo: true,
      }).toLocaleString("en-US")} grouped issue(s) from ${report.summary.totalFindings.toLocaleString("en-US")} raw detection(s)`,
    );
  }

  if (showSubscores) {
    lines.push("");
    lines.push("Subscores:");
    lines.push(renderSubscores(report.summary.subscores, { useColor }));
  }

  return lines.join("\n");
}

export function renderCompactScoreBlock(
  report: QualityReport,
  options: Pick<RenderScoreBlockOptions, "useColor" | "showCounts"> = {},
): string {
  const useColor = options.useColor ?? false;
  const showCounts = options.showCounts ?? true;

  const score = colorize(
    formatScoreWithGrade(report.summary.overallScore),
    colorForGrade(report.summary.grade),
    useColor,
  );

  if (!showCounts) {
    return score;
  }

  return `${score} · ${report.summary.totalFindings} finding(s)`;
}

export function renderSubscores(
  subscores: QualitySubscores,
  options: {
    useColor?: boolean;
  } = {},
): string {
  const entries = Object.entries(subscores) as Array<
    [keyof QualitySubscores, number]
  >;

  const longestLabelLength = entries.reduce(
    (longest, [name]) => Math.max(longest, formatSubscoreName(name).length),
    0,
  );

  return entries
    .map(([name, score]) => {
      const label = formatSubscoreName(name).padEnd(longestLabelLength, " ");
      const bar = renderScoreBar(score);
      const grade = gradeFromScore(score);

      return `  ${label}: ${bar} ${colorize(
        `${score} / 100 [${grade}]`,
        colorForGrade(grade),
        options.useColor ?? false,
      )}`;
    })
    .join("\n");
}

export function renderScoreBar(score: number, width = RULE_SCORE_20): string {
  const normalizedScore = normalizeScore(score);
  const filledCount = Math.round((normalizedScore / RULE_SCORE_100) * width);
  const emptyCount = Math.max(0, width - filledCount);

  return `[${"█".repeat(filledCount)}${"░".repeat(emptyCount)}]`;
}

export function renderScoreSummaryLine(report: QualityReport): string {
  return [
    `Score ${report.summary.overallScore}/100`,
    `Grade ${report.summary.grade}`,
    `${report.summary.totalFindings} finding(s)`,
    `${report.summary.filesScanned} file(s) scanned`,
  ].join(" · ");
}

export function renderGradeExplanation(grade: QualityGrade): string {
  return `${grade} - ${describeGrade(grade)}`;
}

export function gradeFromScore(score: number): QualityGrade {
  const normalizedScore = normalizeScore(score);

  if (normalizedScore >= RULE_SCORE_90) {
    return "A";
  }

  if (normalizedScore >= RULE_SCORE_80) {
    return "B";
  }

  if (normalizedScore >= RULE_SCORE_65) {
    return "C";
  }

  if (normalizedScore >= RULE_SCORE_45) {
    return "D";
  }

  return "F";
}

export function colorForGrade(
  grade: QualityGrade,
): "green" | "cyan" | "yellow" | "red" | "gray" {
  switch (grade) {
    case "A":
      return "green";

    case "B":
      return "cyan";

    case "C":
      return "yellow";

    case "D":
    case "F":
      return "red";

    default:
      return assertNeverGrade(grade);
  }
}

function formatSubscoreName(name: keyof QualitySubscores): string {
  switch (name) {
    case "architecture":
      return "Architecture";

    case "typeSafety":
      return "Type Safety";

    case "maintainability":
      return "Maintainability";

    case "testing":
      return "Testing";

    case "uiQuality":
      return "UI Quality";

    case "dataApiQuality":
      return "Data/API Quality";

    case "performance":
      return "Performance";

    case "configuration":
      return "Configuration";

    default:
      return assertNeverSubscore(name);
  }
}

function normalizeScore(score: number): number {
  if (!Number.isFinite(score)) {
    return 0;
  }

  return Math.max(0, Math.min(RULE_SCORE_100, Math.round(score)));
}

function colorize(
  value: string,
  color: "green" | "cyan" | "yellow" | "red" | "gray",
  enabled: boolean,
): string {
  if (!enabled) {
    return value;
  }

  const codes: Record<typeof color, [number, number]> = {
    green: [RULE_SCORE_32, ANSI_DEFAULT_COLOR_CODE],
    cyan: [RULE_SCORE_36, ANSI_DEFAULT_COLOR_CODE],
    yellow: [RULE_SCORE_33, ANSI_DEFAULT_COLOR_CODE],
    red: [RULE_SCORE_31, ANSI_DEFAULT_COLOR_CODE],
    gray: [RULE_SCORE_90, ANSI_DEFAULT_COLOR_CODE],
  };

  const [open, close] = codes[color];

  return `\u001b[${open}m${value}\u001b[${close}m`;
}

function assertNeverGrade(value: never): never {
  throw new Error(`Unsupported quality grade: ${String(value)}`);
}

function assertNeverSubscore(value: never): never {
  throw new Error(`Unsupported quality subscore: ${String(value)}`);
}
