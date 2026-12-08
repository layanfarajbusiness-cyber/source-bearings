import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const CSS_VARIABLE_BYPASS_TEXT = "css-variable-bypass";
const HEX_COLOR_IN_JSX_TEXT = "hex-color-in-jsx";
const RGB_COLOR_IN_JSX_TEXT = "rgb-color-in-jsx";
const HSL_COLOR_IN_JSX_TEXT = "hsl-color-in-jsx";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TAILWIND_ARBITRARY_COLOR = "tailwind-arbitrary-color";
const INLINE_STYLE_COLOR = "inline-style-color";


const HEX_COLOR_RE =
  new RegExp("\\b#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\\b", "g");

const RGB_COLOR_RE =
  new RegExp("\\brgba?\\s*[(][^)]*[)]", "gi");

const HSL_COLOR_RE =
  new RegExp("\\bhsla?\\s*[(][^)]*[)]", "gi");

const NAMED_COLOR_RE =
  new RegExp("\\b(?:red|green|blue|black|white|gray|grey|yellow|orange|purple|pink|brown|cyan|magenta|transparent)\\b", "gi");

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

type HardcodedColorSignal = {
  line: number;
  column: number;
  kind:
    | "inline-style-color"
    | "tailwind-arbitrary-color"
    | "hex-color-in-jsx"
    | "rgb-color-in-jsx"
    | "hsl-color-in-jsx"
    | "named-color-in-jsx"
    | "css-variable-bypass"
    | "theme-token-missing"
    | "unknown";
  colorValue: string;
  statement: string;
  evidence: string;
};



const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;



const INLINE_STYLE_COLOR_RE =
  /\bstyle\s*=\s*\{\s*\{[^}]*\b(color|backgroundColor|borderColor|fill|stroke|boxShadow|textShadow)\s*:\s*["'`]([^"'`]+)["'`]/i;

const TAILWIND_ARBITRARY_COLOR_RE =
  new RegExp(
    "\\b(?:text|bg|border|ring|from|to|via|fill|stroke|shadow)-\\$begin:math:display$\(\?\:\#\[0\-9a\-fA\-F\]\{3\,8\}\|rgba\?\\\\\(\[\^\)\]\*\\\\\)\|hsla\?\\\\\(\[\^\)\]\*\\\\\)\|\[a\-zA\-Z\]\+\)\\\$end:math:display$",
  );

const CLASSNAME_WITH_HARDCODED_COLOR_RE =
  new RegExp(
    "\\bclassName\\s*=\\s*[\\\"'`][^\\\"'`]*(?:text|bg|border|ring|from|to|via|fill|stroke)-\\$begin:math:display$\(\?\:\#\[0\-9a\-fA\-F\]\{3\,8\}\|rgba\?\\\\\(\[\^\)\]\*\\\\\)\|hsla\?\\\\\(\[\^\)\]\*\\\\\)\|\[a\-zA\-Z\]\+\)\\\$end:math:display$[^\\\"'`]*[\\\"'`]",
  );

const CSS_VAR_BYPASS_RE =
  /\bstyle\s*=\s*\{\s*\{[^}]*\b(color|backgroundColor|borderColor|fill|stroke)\s*:\s*["'`]var\(--[^"'`]+,\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|hsla?$begin:math:text$\[\^\)\]\+$end:math:text$|[a-zA-Z]+)\)["'`]/i;

const THEME_TOKEN_RE =
  /\b(theme|tokens|colors|palette|designTokens|brandColors)\b|var\(--(?:color|brand|surface|text|border|accent|primary|secondary)-/i;

const SAFE_COLOR_CONTEXT_RE =
  /\/\/\s*hardcoded-color-ok|\/\/\s*brand-color-ok|\/\*\s*hardcoded-color-ok\s*\*\//i;

const NON_UI_COLOR_CONTEXT_RE =
  /\b(canvas|chart|syntax|code|terminal|ansi|gradientPreview|colorPicker|swatch|avatarColor|debugColor)\b/i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b005HardcodedColors: QualityRule = {
  id: "B-005",
  name: "Hardcoded colors",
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
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const filePath = getFilePath(file);
      const source = getSource(file);

      if (!filePath || !source) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      const signals = findHardcodedColorSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: b005HardcodedColors.id,
            ruleName: b005HardcodedColors.name,
            category: b005HardcodedColors.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b005HardcodedColors.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Color is hardcoded in component",
            problem:
              "This component uses a raw color value directly instead of a design token, theme token, CSS variable, or approved palette reference.",
            evidence: buildEvidence(signal),
            whyItMatters: b005HardcodedColors.docs.whyItMatters,
            recommendation:
              "Move the color to the design system. Use a named token, theme value, Tailwind theme color, CSS variable, or shared palette constant instead of raw hex/rgb/hsl/named colors in components.",
            impactAreas: ["design-consistency", "maintainability", "accessibility"],
            dedupeKey: buildDedupeKey({
              ruleId: b005HardcodedColors.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              colorValue: signal.colorValue,
            }),
            relatedFiles: [],
            tags: ["components", "design-system", "colors", "ui-consistency"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Hardcoded colors make the UI inconsistent and difficult to rebrand. They also bypass contrast checks, dark mode behavior, and design-system governance.",
    goodPattern:
      "Components use design tokens, theme colors, CSS variables, or shared palette constants such as tokens.color.primary, bg-primary, or var(--color-primary).",
    badPattern:
      "Components contain style={{ color: '#38456C' }}, className=\"bg-[#38456C]\", fill=\"#fff\", or backgroundColor: 'red' directly in JSX.",
  },
};

export default b005HardcodedColors;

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

function findHardcodedColorSignals(source: string): HardcodedColorSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: HardcodedColorSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (SAFE_COLOR_CONTEXT_RE.test(rawLine) || NON_UI_COLOR_CONTEXT_RE.test(line)) {
      continue;
    }

    if (THEME_TOKEN_RE.test(line) && !CSS_VAR_BYPASS_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index);
    const signal = detectHardcodedColor({
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
    });

    if (signal) {
      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function detectHardcodedColor(input: {
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
}): HardcodedColorSignal | undefined {
  const cssVarBypassMatch = CSS_VAR_BYPASS_RE.exec(input.statement);
  if (cssVarBypassMatch?.[2]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: CSS_VARIABLE_BYPASS_TEXT,
      colorValue: cssVarBypassMatch[2],
      statement: input.statement,
      evidence:
        "CSS variable uses a raw color fallback inside the component instead of a tokenized fallback.",
    });
  }

  const classNameColorMatch = CLASSNAME_WITH_HARDCODED_COLOR_RE.exec(input.statement);
  if (classNameColorMatch?.[1]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: TAILWIND_ARBITRARY_COLOR,
      colorValue: classNameColorMatch[1],
      statement: input.statement,
      evidence:
        "Tailwind arbitrary color value is hardcoded in className.",
    });
  }

  const arbitraryColorMatch = TAILWIND_ARBITRARY_COLOR_RE.exec(input.statement);
  if (arbitraryColorMatch?.[1]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: TAILWIND_ARBITRARY_COLOR,
      colorValue: arbitraryColorMatch[1],
      statement: input.statement,
      evidence:
        "Arbitrary color utility is used instead of a theme color token.",
    });
  }

  const inlineStyleMatch = INLINE_STYLE_COLOR_RE.exec(input.statement);
  if (inlineStyleMatch?.[2] && isHardcodedColorValue(inlineStyleMatch[2])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: INLINE_STYLE_COLOR,
      colorValue: inlineStyleMatch[2],
      statement: input.statement,
      evidence:
        "Inline style contains a hardcoded color value.",
    });
  }

  const namedColorMatch = NAMED_COLOR_RE.exec(input.statement);
  if (namedColorMatch?.[2]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "named-color-in-jsx",
      colorValue: namedColorMatch[2],
      statement: input.statement,
      evidence:
        "Named CSS color is hardcoded in JSX.",
    });
  }

  const hexMatch = HEX_COLOR_RE.exec(input.statement);
  if (hexMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: HEX_COLOR_IN_JSX_TEXT,
      colorValue: hexMatch[0],
      statement: input.statement,
      evidence:
        "Hex color is hardcoded in component code.",
    });
  }

  const rgbMatch = RGB_COLOR_RE.exec(input.statement);
  if (rgbMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: RGB_COLOR_IN_JSX_TEXT,
      colorValue: rgbMatch[0],
      statement: input.statement,
      evidence:
        "RGB/RGBA color is hardcoded in component code.",
    });
  }

  const hslMatch = HSL_COLOR_RE.exec(input.statement);
  if (hslMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: HSL_COLOR_IN_JSX_TEXT,
      colorValue: hslMatch[0],
      statement: input.statement,
      evidence:
        "HSL/HSLA color is hardcoded in component code.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  kind: HardcodedColorSignal["kind"];
  colorValue: string;
  statement: string;
  evidence: string;
}): HardcodedColorSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.colorValue) + 1),
    kind: input.kind,
    colorValue: input.colorValue.trim(),
    statement: input.statement,
    evidence: input.evidence,
  };
}

function isHardcodedColorValue(value: string): boolean {
  const trimmed = value.trim();

  return (
    HEX_COLOR_RE.test(trimmed) ||
    RGB_COLOR_RE.test(trimmed) ||
    HSL_COLOR_RE.test(trimmed) ||
    /^(red|blue|green|yellow|orange|purple|pink|gray|grey|black|white|brown|cyan|magenta|lime|navy|teal|maroon|silver|gold|transparent)$/i.test(trimmed)
  );
}

function inferSeverity(
  signal: HardcodedColorSignal,
  filePath: string,
): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === INLINE_STYLE_COLOR ||
    signal.kind === TAILWIND_ARBITRARY_COLOR ||
    signal.kind === CSS_VARIABLE_BYPASS_TEXT
  ) {
    return "warning";
  }

  return b005HardcodedColors.defaultSeverity;
}

function inferConfidence(signal: HardcodedColorSignal): Finding["confidence"] {
  if (
    signal.kind === HEX_COLOR_IN_JSX_TEXT ||
    signal.kind === RGB_COLOR_IN_JSX_TEXT ||
    signal.kind === HSL_COLOR_IN_JSX_TEXT ||
    signal.kind === TAILWIND_ARBITRARY_COLOR ||
    signal.kind === INLINE_STYLE_COLOR
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: HardcodedColorSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Color value: ${signal.colorValue}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 8);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("/>") ||
      line.includes("</") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function reduceSignals(signals: HardcodedColorSignal[]): HardcodedColorSignal[] {
  const seen = new Set<string>();
  const reduced: HardcodedColorSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.colorValue}`;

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
  colorValue: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    stableHash(input.colorValue),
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

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}