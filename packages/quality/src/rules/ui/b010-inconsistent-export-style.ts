import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const MOSTLY_DEFAULT_TEXT_2 = "mostly-default";
const MOSTLY_NAMED_TEXT_2 = "mostly-named";

const BARREL_MIXES_DEFAULT_AND_NAMED_TEXT = "barrel-mixes-default-and-named";
const MIXED_EXPORT_STYLE_IN_FILE_TEXT = "mixed-export-style-in-file";
const MULTIPLE_COMPONENT_EXPORTS_TEXT = "multiple-component-exports";
const ANONYMOUS_DEFAULT_EXPORT_TEXT = "anonymous-default-export";
const NAMED_FUNCTION_TEXT = "named-function";
const MOSTLY_DEFAULT_TEXT = MOSTLY_DEFAULT_TEXT_2;
const DEFAULT_ARROW_TEXT = "default-arrow";
const MOSTLY_NAMED_TEXT = MOSTLY_NAMED_TEXT_2;
const NAMED_CONST_TEXT = "named-const";
const RULE_SCORE_0_7 = 0.7;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const ANONYMOUS_DEFAULT = "anonymous-default";

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type ExportStyle =
  | "default-function"
  | "default-arrow"
  | "named-function"
  | "named-const"
  | "barrel-reexport"
  | "mixed-default-and-named"
  | "anonymous-default"
  | "unknown";

type ExportSignal = {
  line: number;
  column: number;
  kind:
    | "mixed-export-style-in-file"
    | "anonymous-default-export"
    | "default-export-in-component-folder"
    | "named-export-in-default-style-folder"
    | "barrel-mixes-default-and-named"
    | "multiple-component-exports"
    | "unknown";
  exportStyles: ExportStyle[];
  exportNames: string[];
  statement: string;
  evidence: string;
};

type FileExportProfile = {
  filePath: string;
  source: string;
  exportStatements: ExportStatement[];
  componentExportNames: string[];
};

type ExportStatement = {
  line: number;
  column: number;
  style: ExportStyle;
  name?: string;
  statement: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const INDEX_FILE_RE = /(^|\/)index\.(tsx|jsx|ts|js)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const DEFAULT_FUNCTION_EXPORT_RE =
  /^\s*export\s+default\s+function\s+([A-Z][A-Za-z0-9_]*)?\s*\(/;

const DEFAULT_ARROW_EXPORT_RE =
  /^\s*export\s+default\s+(?:memo\s*\(|forwardRef\s*\(|observer\s*\()?([A-Z][A-Za-z0-9_]*)?\b/;

const ANONYMOUS_DEFAULT_EXPORT_RE =
  /^\s*export\s+default\s+(?:function\s*)?\(|^\s*export\s+default\s+(?:memo|forwardRef|observer)\s*\(\s*(?:function\s*)?\(/;

const NAMED_FUNCTION_EXPORT_RE =
  /^\s*export\s+(?:async\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\(/;

const NAMED_CONST_EXPORT_RE =
  /^\s*export\s+const\s+([A-Z][A-Za-z0-9_]*)\s*(?::\s*[^=]+)?=\s*(?:memo\s*\(|forwardRef\s*\(|observer\s*\()?/;

const BARREL_REEXPORT_RE =
  /^\s*export\s+(?:\*|\{[^}]+})\s+from\s+["'`][^"'`]+["'`]\s*;?/;

const DEFAULT_REEXPORT_RE =
  /^\s*export\s+\{\s*default\s+(?:as\s+[A-Z][A-Za-z0-9_]*)?[^}]*}\s+from\s+["'`][^"'`]+["'`]\s*;?/;

const NAMED_REEXPORT_RE =
  /^\s*export\s+\{[^}]*[A-Z][A-Za-z0-9_]*[^}]*}\s+from\s+["'`][^"'`]+["'`]\s*;?/;

const LOCAL_DEFAULT_EXPORT_RE =
  /^\s*export\s+default\s+([A-Z][A-Za-z0-9_]*)\s*;?/;

const SAFE_COMMENT_RE =
  /\/\/\s*export-style-ok|\/\/\s*barrel-export-ok|\/\*\s*export-style-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b010InconsistentExportStyle: QualityRule = {
  id: "B-010",
  name: "Inconsistent export style",
  category: "ui",
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["tsx", "jsx"],
    roles: ["ui_component", "page"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: true,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);
    const profiles: FileExportProfile[] = [];

    for (const file of parsedFiles) {
      const filePath = getFilePath(file);
      const source = getSource(file);

      if (!filePath || !source) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      profiles.push(buildFileExportProfile(filePath, source));
    }

    const projectStyle = inferProjectExportStyle(profiles);

    for (const profile of profiles) {
      const signals = findExportStyleSignals(profile, projectStyle);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: b010InconsistentExportStyle.id,
            ruleName: b010InconsistentExportStyle.name,
            category: b010InconsistentExportStyle.category,
            severity: inferSeverity(signal, profile.filePath),
            confidence: inferConfidence(signal),
            maturity: b010InconsistentExportStyle.maturity,
            filePath: profile.filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Component export style is inconsistent",
            problem:
              "This component file uses an export style that is inconsistent with nearby component conventions or mixes export styles in one file.",
            evidence: buildEvidence(signal, projectStyle),
            whyItMatters: b010InconsistentExportStyle.docs.whyItMatters,
            recommendation:
              "Choose one export convention for components and apply it consistently. Prefer named exports for reusable components, reserve default exports for framework-required pages/routes if your project uses that convention.",
            impactAreas: ["maintainability", "developer-experience", "refactoring"],
            dedupeKey: buildDedupeKey({
              ruleId: b010InconsistentExportStyle.id,
              filePath: profile.filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "exports", "conventions", "maintainability"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Inconsistent component exports make imports harder to predict, weaken refactoring, and create confusing barrel files. Teams lose time guessing whether to import default, named, or re-exported components.",
    goodPattern:
      "A project consistently uses one export style for reusable components, with clear exceptions for framework files that require default exports.",
    badPattern:
      "Some components use export default, others use export const, some barrels re-export defaults as named exports, and some files export multiple components without a clear convention.",
  },
};

export default b010InconsistentExportStyle;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    return typeof file === "object" && file !== null && (file as MinimalParsedFile).ok === true;
  });
}

function getSource(file: MinimalParsedFile): string | undefined {
  if (typeof file.source === "string") {
    return file.source;
  }

  if (typeof file.content === "string") {
    return file.content;
  }

  return undefined;
}

function getFilePath(file: MinimalParsedFile): string | undefined {
  if (typeof file.filePath === "string") {
    return file.filePath;
  }

  if (typeof file.path === "string") {
    return file.path;
  }

  return undefined;
}

function shouldSkipFile(filePath: string, context: unknown): boolean {
  const value = context as MinimalRuleContext;
  const requestedFile = value.options?.filePath;
  const normalizedPath = normalizePath(filePath);

  if (requestedFile && normalizePath(requestedFile) !== normalizedPath) {
    return true;
  }

  return (
    !SOURCE_FILE_RE.test(normalizedPath) ||
    TEST_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function buildFileExportProfile(filePath: string, source: string): FileExportProfile {
  const exportStatements = findExportStatements(source);

  return {
    filePath: normalizePath(filePath),
    source,
    exportStatements,
    componentExportNames: exportStatements
      .map((statement) => statement.name)
      .filter(isString)
      .filter((name) => /^[A-Z][A-Za-z0-9_]*$/.test(name)),
  };
}

function findExportStatements(source: string): ExportStatement[] {
  const lines = source.split(/\r?\n/);
  const exports: ExportStatement[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine) || SAFE_COMMENT_RE.test(rawLine)) {
      continue;
    }

    if (!/^\s*export\b/.test(line)) {
      continue;
    }

    const statement = collectExportStatement(lines, index);
    const parsed = parseExportStatement({
      rawLine,
      statement,
      lineNumber: index + 1,
    });

    if (parsed) {
      exports.push(parsed);
    }
  }

  return reduceExportStatements(exports);
}

function parseExportStatement(input: {
  rawLine: string;
  statement: string;
  lineNumber: number;
}): ExportStatement | undefined {
  const defaultFunction = DEFAULT_FUNCTION_EXPORT_RE.exec(input.statement);
  if (defaultFunction) {
    return createExportStatement({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      style: defaultFunction[1] ? "default-function" : ANONYMOUS_DEFAULT,
      name: defaultFunction[1],
      statement: input.statement,
    });
  }

  if (ANONYMOUS_DEFAULT_EXPORT_RE.test(input.statement)) {
    return createExportStatement({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      style: ANONYMOUS_DEFAULT,
      statement: input.statement,
    });
  }

  const defaultArrow = DEFAULT_ARROW_EXPORT_RE.exec(input.statement);
  if (defaultArrow) {
    return createExportStatement({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      style: defaultArrow[1] ? DEFAULT_ARROW_TEXT : ANONYMOUS_DEFAULT,
      name: defaultArrow[1],
      statement: input.statement,
    });
  }

  const namedFunction = NAMED_FUNCTION_EXPORT_RE.exec(input.statement);
  if (namedFunction?.[1]) {
    return createExportStatement({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      style: NAMED_FUNCTION_TEXT,
      name: namedFunction[1],
      statement: input.statement,
    });
  }

  const namedConst = NAMED_CONST_EXPORT_RE.exec(input.statement);
  if (namedConst?.[1]) {
    return createExportStatement({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      style: NAMED_CONST_TEXT,
      name: namedConst[1],
      statement: input.statement,
    });
  }

  const localDefault = LOCAL_DEFAULT_EXPORT_RE.exec(input.statement);
  if (localDefault?.[1]) {
    return createExportStatement({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      style: DEFAULT_ARROW_TEXT,
      name: localDefault[1],
      statement: input.statement,
    });
  }

  if (BARREL_REEXPORT_RE.test(input.statement)) {
    const style: ExportStyle =
      DEFAULT_REEXPORT_RE.test(input.statement) && NAMED_REEXPORT_RE.test(input.statement)
        ? "mixed-default-and-named"
        : "barrel-reexport";

    return createExportStatement({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      style,
      name: extractExportName(input.statement),
      statement: input.statement,
    });
  }

  return undefined;
}

function createExportStatement(input: {
  rawLine: string;
  lineNumber: number;
  style: ExportStyle;
  name?: string;
  statement: string;
}): ExportStatement {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf("export") + 1),
    style: input.style,
    name: input.name,
    statement: input.statement,
  };
}

function findExportStyleSignals(
  profile: FileExportProfile,
  projectStyle: "mostly-named" | "mostly-default" | "mixed" | "unknown",
): ExportSignal[] {
  const signals: ExportSignal[] = [];

  if (profile.exportStatements.length === 0) {
    return signals;
  }

  const styles = uniqueSorted(profile.exportStatements.map((statement) => statement.style));
  const names = uniqueSorted(profile.exportStatements.map((statement) => statement.name).filter(isString));
  const firstExport = profile.exportStatements[0];

  if (!firstExport) {
    return signals;
  }

  if (profile.exportStatements.some((statement) => statement.style === ANONYMOUS_DEFAULT)) {
    const anonymousExport = profile.exportStatements.find(
      (statement) => statement.style === ANONYMOUS_DEFAULT,
    );

    if (anonymousExport) {
      signals.push({
        line: anonymousExport.line,
        column: anonymousExport.column,
        kind: ANONYMOUS_DEFAULT_EXPORT_TEXT,
        exportStyles: [anonymousExport.style],
        exportNames: names,
        statement: anonymousExport.statement,
        evidence:
          "Component uses an anonymous default export, which makes stack traces, refactors, and imports less clear.",
      });
    }
  }

  const hasDefault = profile.exportStatements.some((statement) =>
    statement.style.startsWith("default") || statement.style === ANONYMOUS_DEFAULT,
  );
  const hasNamed = profile.exportStatements.some((statement) =>
    statement.style === NAMED_CONST_TEXT || statement.style === NAMED_FUNCTION_TEXT,
  );

  if (hasDefault && hasNamed) {
    signals.push({
      line: firstExport.line,
      column: firstExport.column,
      kind: MIXED_EXPORT_STYLE_IN_FILE_TEXT,
      exportStyles: styles,
      exportNames: names,
      statement: firstExport.statement,
      evidence:
        "File mixes default and named component exports.",
    });
  }

  if (INDEX_FILE_RE.test(profile.filePath) && hasDefault && hasNamed) {
    signals.push({
      line: firstExport.line,
      column: firstExport.column,
      kind: BARREL_MIXES_DEFAULT_AND_NAMED_TEXT,
      exportStyles: styles,
      exportNames: names,
      statement: firstExport.statement,
      evidence:
        "Barrel/index file mixes default-style and named-style exports.",
    });
  }

  if (profile.componentExportNames.length >= 3 && !INDEX_FILE_RE.test(profile.filePath)) {
    signals.push({
      line: firstExport.line,
      column: firstExport.column,
      kind: MULTIPLE_COMPONENT_EXPORTS_TEXT,
      exportStyles: styles,
      exportNames: profile.componentExportNames,
      statement: firstExport.statement,
      evidence:
        "File exports multiple component-looking symbols. This often hides several components in one file.",
    });
  }

  if (
    projectStyle === MOSTLY_NAMED_TEXT &&
    hasDefault &&
    !isFrameworkDefaultExportFile(profile.filePath)
  ) {
    signals.push({
      line: firstExport.line,
      column: firstExport.column,
      kind: "default-export-in-component-folder",
      exportStyles: styles,
      exportNames: names,
      statement: firstExport.statement,
      evidence:
        "Project appears to prefer named component exports, but this file uses a default export.",
    });
  }

  if (
    projectStyle === MOSTLY_DEFAULT_TEXT &&
    hasNamed &&
    !INDEX_FILE_RE.test(profile.filePath)
  ) {
    signals.push({
      line: firstExport.line,
      column: firstExport.column,
      kind: "named-export-in-default-style-folder",
      exportStyles: styles,
      exportNames: names,
      statement: firstExport.statement,
      evidence:
        "Project appears to prefer default component exports, but this file uses named component exports.",
    });
  }

  return reduceSignals(signals);
}

function inferProjectExportStyle(
  profiles: FileExportProfile[],
): "mostly-named" | "mostly-default" | "mixed" | "unknown" {
  let namedCount = 0;
  let defaultCount = 0;

  for (const profile of profiles) {
    if (INDEX_FILE_RE.test(profile.filePath) || isFrameworkDefaultExportFile(profile.filePath)) {
      continue;
    }

    for (const statement of profile.exportStatements) {
      if (statement.style === NAMED_CONST_TEXT || statement.style === NAMED_FUNCTION_TEXT) {
        namedCount += 1;
      }

      if (statement.style.startsWith("default") || statement.style === ANONYMOUS_DEFAULT) {
        defaultCount += 1;
      }
    }
  }

  const total = namedCount + defaultCount;

  if (total < 4) {
    return "unknown";
  }

  if (namedCount / total >= RULE_SCORE_0_7) {
    return MOSTLY_NAMED_TEXT;
  }

  if (defaultCount / total >= RULE_SCORE_0_7) {
    return MOSTLY_DEFAULT_TEXT;
  }

  return "mixed";
}

function isFrameworkDefaultExportFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return /\/(app|pages|routes)\//i.test(normalizedPath) || /\/(page|layout|loading|error|not-found)\.(tsx|jsx)$/i.test(normalizedPath);
}

function inferSeverity(signal: ExportSignal, filePath: string): Finding["severity"] {
  if (isFrameworkDefaultExportFile(filePath)) {
    return "info";
  }

  if (
    signal.kind === MIXED_EXPORT_STYLE_IN_FILE_TEXT ||
    signal.kind === ANONYMOUS_DEFAULT_EXPORT_TEXT ||
    signal.kind === BARREL_MIXES_DEFAULT_AND_NAMED_TEXT
  ) {
    return "warning";
  }

  return b010InconsistentExportStyle.defaultSeverity;
}

function inferConfidence(signal: ExportSignal): Finding["confidence"] {
  if (
    signal.kind === MIXED_EXPORT_STYLE_IN_FILE_TEXT ||
    signal.kind === ANONYMOUS_DEFAULT_EXPORT_TEXT ||
    signal.kind === MULTIPLE_COMPONENT_EXPORTS_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(
  signal: ExportSignal,
  projectStyle: "mostly-named" | "mostly-default" | "mixed" | "unknown",
): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Export style(s): ${signal.exportStyles.join(", ")}.`,
    `Project export tendency: ${projectStyle}.`,
    `Statement: ${signal.statement}`,
  ];

  if (signal.exportNames.length > 0) {
    evidence.splice(3, 0, `Exported symbol(s): ${signal.exportNames.join(", ")}.`);
  }

  return evidence;
}

function collectExportStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 10);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("{") ||
      line.includes("=>") ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function extractExportName(statement: string): string | undefined {
  const defaultAsMatch = /\bdefault\s+as\s+([A-Z][A-Za-z0-9_]*)/.exec(statement);

  if (defaultAsMatch?.[1]) {
    return defaultAsMatch[1];
  }

  const namedMatch = /\{\s*([A-Z][A-Za-z0-9_]*)/.exec(statement);

  return namedMatch?.[1];
}

function reduceExportStatements(exports: ExportStatement[]): ExportStatement[] {
  const seen = new Set<string>();
  const reduced: ExportStatement[] = [];

  for (const exportStatement of exports) {
    const key = `${exportStatement.line}:${exportStatement.style}:${exportStatement.name ?? ""}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(exportStatement);
  }

  return reduced;
}

function reduceSignals(signals: ExportSignal[]): ExportSignal[] {
  const seen = new Set<string>();
  const reduced: ExportSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.exportStyles.join("|")}:${signal.exportNames.join("|")}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  column: number;
  kind: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    stableHash(input.statement),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}