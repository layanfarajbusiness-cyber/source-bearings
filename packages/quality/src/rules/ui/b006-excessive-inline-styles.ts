import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const INLINE_VISUAL_STYLES_TEXT = "inline-visual-styles";
const DYNAMIC_STYLE_LOGIC_TEXT = "dynamic-style-logic";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_260 = 260;
const HTTP_STATUS_500 = 500;
const RULE_SCORE_5381 = 5381;

const MANY_STYLE_ATTRIBUTES_IN = "many-style-attributes-in-file";
const LARGE_INLINE_STYLE_OBJECT = "large-inline-style-object";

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

type InlineStyleSignal = {
  line: number;
  column: number;
  kind:
    | "large-inline-style-object"
    | "many-inline-style-props"
    | "many-style-attributes-in-file"
    | "dynamic-style-logic"
    | "inline-layout-styles"
    | "inline-visual-styles"
    | "repeated-inline-style-pattern"
    | "unknown";
  styleExpression: string;
  statement: string;
  evidence: string;
  metrics: {
    stylePropCount: number;
    styleAttributeCount: number;
    dynamicExpressionCount: number;
    styleLength: number;
  };
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const STYLE_ATTRIBUTE_RE = /\bstyle\s*=\s*\{\s*\{/g;

const STYLE_ATTRIBUTE_SINGLE_RE = /\bstyle\s*=\s*\{\s*\{([\s\S]*?)\}\s*\}/;

const STYLE_PROP_RE =
  /\b([a-zA-Z_$][\w$]*)\s*:\s*(["'`][^"'`]*["'`]|[a-zA-Z_$][\w$.]*|\d+(?:\.\d+)?|true|false|null|undefined|\{[^}]*\}|$begin:math:display$\[\^$end:math:display$]*\])/g;

const DYNAMIC_STYLE_EXPRESSION_RE =
  /\b(style|className)\s*=\s*\{[\s\S]*(?:\?|&&|\|\||\.map\s*\(|\.reduce\s*\(|\.filter\s*\(|function\s*\(|=>)[\s\S]*\}/;

const LAYOUT_STYLE_PROP_RE =
  /\b(display|position|top|right|bottom|left|zIndex|width|height|minWidth|minHeight|maxWidth|maxHeight|margin|marginTop|marginRight|marginBottom|marginLeft|padding|paddingTop|paddingRight|paddingBottom|paddingLeft|gap|rowGap|columnGap|gridTemplateColumns|gridTemplateRows|flex|flexDirection|alignItems|justifyContent|placeItems|overflow|overflowX|overflowY)\s*:/;

const VISUAL_STYLE_PROP_RE =
  /\b(color|background|backgroundColor|border|borderColor|borderRadius|boxShadow|textShadow|opacity|filter|backdropFilter|transform|transition|animation|fontSize|fontWeight|fontFamily|lineHeight|letterSpacing)\s*:/;

const SAFE_INLINE_STYLE_CONTEXT_RE =
  /\/\/\s*inline-style-ok|\/\/\s*dynamic-style-ok|\/\*\s*inline-style-ok\s*\*\//i;

const ALLOWED_INLINE_STYLE_CONTEXT_RE =
  /\b(canvas|svg|chart|motion|animate|animated|drag|resize|virtualized|progress|meter|colorPicker|preview|demo|prototype)\b/i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b006ExcessiveInlineStyles: QualityRule = {
  id: "B-006",
  name: "Excessive inline styles",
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

      const signals = findInlineStyleSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: b006ExcessiveInlineStyles.id,
            ruleName: b006ExcessiveInlineStyles.name,
            category: b006ExcessiveInlineStyles.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b006ExcessiveInlineStyles.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Component uses excessive inline styles",
            problem:
              "This component appears to contain too much styling directly inside JSX instead of using reusable classes, tokens, variants, or styled components.",
            evidence: buildEvidence(signal),
            whyItMatters: b006ExcessiveInlineStyles.docs.whyItMatters,
            recommendation:
              "Move repeated or large style objects into a design-system class, CSS module, component variant, tokenized style helper, or dedicated styled wrapper. Keep inline styles only for truly dynamic runtime values.",
            impactAreas: ["design-consistency", "maintainability", "readability"],
            dedupeKey: buildDedupeKey({
              ruleId: b006ExcessiveInlineStyles.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "inline-styles", "design-system", "maintainability"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Inline styles are useful for small dynamic values, but excessive use spreads design decisions across components. This weakens reuse, theming, responsiveness, dark mode, and visual consistency.",
    goodPattern:
      "Static and repeated styles live in classes, tokens, component variants, CSS modules, or styled wrappers. Inline styles are reserved for runtime-calculated values.",
    badPattern:
      "A component contains many style={{ ... }} blocks, large inline style objects, layout rules, visual rules, and conditional styling logic directly inside JSX.",
  },
};

export default b006ExcessiveInlineStyles;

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

function findInlineStyleSignals(source: string): InlineStyleSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: InlineStyleSignal[] = [];
  const totalStyleAttributeCount = countMatches(source, STYLE_ATTRIBUTE_RE);

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (SAFE_INLINE_STYLE_CONTEXT_RE.test(rawLine) || ALLOWED_INLINE_STYLE_CONTEXT_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index);

    if (!statement.includes("style=")) {
      continue;
    }

    const styleExpression = extractStyleExpression(statement);

    if (!styleExpression) {
      continue;
    }

    const metrics = {
      stylePropCount: countStyleProps(styleExpression),
      styleAttributeCount: totalStyleAttributeCount,
      dynamicExpressionCount: countDynamicExpressions(styleExpression),
      styleLength: styleExpression.length,
    };

    const detectedSignals = detectInlineStyleProblems({
      rawLine,
      statement,
      styleExpression,
      lineNumber: index + 1,
      metrics,
    });

    signals.push(...detectedSignals);
  }

  if (totalStyleAttributeCount >= 8) {
    signals.push({
      line: findFirstStyleAttributeLine(lines),
      column: 1,
      kind: MANY_STYLE_ATTRIBUTES_IN,
      styleExpression: `style attributes in file: ${totalStyleAttributeCount}`,
      statement: `File contains ${totalStyleAttributeCount} inline style attribute(s).`,
      evidence: `File contains ${totalStyleAttributeCount} inline style attribute(s).`,
      metrics: {
        stylePropCount: 0,
        styleAttributeCount: totalStyleAttributeCount,
        dynamicExpressionCount: 0,
        styleLength: 0,
      },
    });
  }

  return reduceSignals(signals);
}

function detectInlineStyleProblems(input: {
  rawLine: string;
  statement: string;
  styleExpression: string;
  lineNumber: number;
  metrics: InlineStyleSignal["metrics"];
}): InlineStyleSignal[] {
  const signals: InlineStyleSignal[] = [];

  if (input.metrics.stylePropCount >= 8 || input.metrics.styleLength >= RULE_SCORE_260) {
    signals.push(
      createSignal({
        ...input,
        kind: LARGE_INLINE_STYLE_OBJECT,
        evidence: `Inline style object is large (${input.metrics.stylePropCount} style prop(s), ${input.metrics.styleLength} characters).`,
      }),
    );
  }

  if (input.metrics.stylePropCount >= 5) {
    signals.push(
      createSignal({
        ...input,
        kind: "many-inline-style-props",
        evidence: `Inline style object contains ${input.metrics.stylePropCount} style prop(s).`,
      }),
    );
  }

  if (DYNAMIC_STYLE_EXPRESSION_RE.test(input.statement) || input.metrics.dynamicExpressionCount >= 2) {
    signals.push(
      createSignal({
        ...input,
        kind: DYNAMIC_STYLE_LOGIC_TEXT,
        evidence:
          "Inline style contains conditional or computed styling logic.",
      }),
    );
  }

  if (LAYOUT_STYLE_PROP_RE.test(input.styleExpression) && countMatches(input.styleExpression, LAYOUT_STYLE_PROP_RE) >= 3) {
    signals.push(
      createSignal({
        ...input,
        kind: "inline-layout-styles",
        evidence:
          "Inline style contains several layout rules that should usually live in a reusable class or layout component.",
      }),
    );
  }

  if (VISUAL_STYLE_PROP_RE.test(input.styleExpression) && countMatches(input.styleExpression, VISUAL_STYLE_PROP_RE) >= 3) {
    signals.push(
      createSignal({
        ...input,
        kind: INLINE_VISUAL_STYLES_TEXT,
        evidence:
          "Inline style contains several visual design rules that should usually use tokens or variants.",
      }),
    );
  }

  return signals;
}

function createSignal(input: {
  rawLine: string;
  statement: string;
  styleExpression: string;
  lineNumber: number;
  metrics: InlineStyleSignal["metrics"];
  kind: InlineStyleSignal["kind"];
  evidence: string;
}): InlineStyleSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf("style") + 1),
    kind: input.kind,
    styleExpression: input.styleExpression.slice(0, RULE_SCORE_260),
    statement: input.statement,
    evidence: input.evidence,
    metrics: input.metrics,
  };
}

function extractStyleExpression(statement: string): string | undefined {
  const match = STYLE_ATTRIBUTE_SINGLE_RE.exec(statement);

  if (match?.[1]) {
    return match[1].trim();
  }

  const styleIndex = statement.indexOf("style=");

  if (styleIndex === -1) {
    return undefined;
  }

  return statement.slice(styleIndex, styleIndex + HTTP_STATUS_500).trim();
}

function countStyleProps(styleExpression: string): number {
  return countMatches(styleExpression, STYLE_PROP_RE);
}

function countDynamicExpressions(styleExpression: string): number {
  return [
    styleExpression.includes("?"),
    styleExpression.includes("&&"),
    styleExpression.includes("||"),
    /\$\{[^}]+}/.test(styleExpression),
    /\b[A-Za-z_$][\w$]*\s*\(/.test(styleExpression),
  ].filter(Boolean).length;
}

function findFirstStyleAttributeLine(lines: string[]): number {
  const index = lines.findIndex((line) => line.includes("style="));

  return index === -1 ? 1 : index + 1;
}

function inferSeverity(signal: InlineStyleSignal, filePath: string): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.kind === MANY_STYLE_ATTRIBUTES_IN) {
    return "info";
  }

  if (
    signal.kind === LARGE_INLINE_STYLE_OBJECT ||
    signal.kind === DYNAMIC_STYLE_LOGIC_TEXT ||
    signal.kind === INLINE_VISUAL_STYLES_TEXT
  ) {
    return "warning";
  }

  return b006ExcessiveInlineStyles.defaultSeverity;
}

function inferConfidence(signal: InlineStyleSignal): Finding["confidence"] {
  if (
    signal.kind === LARGE_INLINE_STYLE_OBJECT ||
    signal.kind === MANY_STYLE_ATTRIBUTES_IN ||
    signal.metrics.stylePropCount >= 8
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: InlineStyleSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Style prop count: ${signal.metrics.stylePropCount}.`,
    `Inline style attributes in file: ${signal.metrics.styleAttributeCount}.`,
    `Dynamic expression signals: ${signal.metrics.dynamicExpressionCount}.`,
    `Style expression length: ${signal.metrics.styleLength}.`,
    `Style expression: ${signal.styleExpression}`,
  ];
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + RULE_SCORE_12);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes("/>") ||
      line.includes("</") ||
      line.includes(";") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function countMatches(source: string, pattern: RegExp): number {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);

  return [...source.matchAll(globalPattern)].length;
}

function reduceSignals(signals: InlineStyleSignal[]): InlineStyleSignal[] {
  const seen = new Set<string>();
  const reduced: InlineStyleSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.styleExpression}`;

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

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}