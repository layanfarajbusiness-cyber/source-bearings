import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import type { ComplexJsxSignal } from "./b003-jsx-signal-types";
import {
  findAstNodes,
  getNodeLocation,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  buildDedupeKey,
  countMatches,
  findFirstLogicIndex,
  keepStrongestB003SignalPerFile,
  normalizePath,
  reduceSignals,
  stripLineComment,
} from "./b003-jsx-expression-utils";
import { collectJsxExpression } from "./b003-jsx-expression-collector";
import {
  isInsideTypeOnlyBlock,
  isTypeOnlyLine,
} from "./b003-type-only-lines";
const RULE_SCORE_180 = 180;
const HTTP_STATUS_500 = 500;

const INLINE_IIFE_IN_JSX = "inline-iife-in-jsx";
const MIXED_RENDER_DECISION = "mixed-render-decision";
const INLINE_MAP_WITH_LOGIC = "inline-map-with-logic";
const INLINE_FILTER_MAP_CHAIN = "inline-filter-map-chain";

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  ast?: unknown;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const JSX_EXPRESSION_START_RE = /\{[^}]*($|\?|&&|\|\||\.map\s*\(|\.filter\s*\(|function\s*\(|=>|\(\s*\(\s*\))/;

const TERNARY_RE = /\?/g;

const LOGICAL_OPERATOR_RE = /&&|\|\|/g;

const MAP_RE = /\.map\s*\(/g;

const FILTER_RE = /\.filter\s*\(/g;

const INLINE_IIFE_RE = /\{\s*\(\s*(?:async\s+)?\(\s*\)\s*=>|\{\s*\(\s*function\s*\(/;

const INLINE_MAP_WITH_LOGIC_RE =
  /\.map\s*\([^)]*=>[\s\S]*(?:\?|&&|\|\||if\s*\(|switch\s*\(|return\s+[^;]*\?)/;

const FILTER_MAP_CHAIN_RE =
  /\.filter\s*\([^)]*=>[\s\S]*\)\s*\.map\s*\(|\.map\s*\([^)]*=>[\s\S]*\)\s*\.filter\s*\(/;

const SAFE_JSX_LOGIC_COMMENT_RE =
  /\/\/\s*jsx-logic-ok|\/\/\s*render-logic-ok|\/\*\s*jsx-logic-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const EXTRACTED_RENDER_HELPER_RE =
  /\b(render[A-Z][A-Za-z0-9_]*|[A-Z][A-Za-z0-9_]*(Row|Item|Card|State|View|Panel))\b/;

const PURE_LAYOUT_RE =
  /<(main|section|div|article|aside|header|footer)\b[\s\S]*<\/(main|section|div|article|aside|header|footer)>/i;

const BALANCED_RENDER_LOGIC_WEIGHT = 24;
const CALL_EXPRESSION_NODE = "CallExpression";
const LARGE_JSX_EXPRESSION_LENGTH = 420;
const LARGE_JSX_EXPRESSION_KIND: ComplexJsxSignal["kind"] =
  "large-jsx-expression";
const NESTED_TERNARY_KIND: ComplexJsxSignal["kind"] = "nested-ternary-in-jsx";
const INLINE_EXPRESSION_PREVIEW_LENGTH = 260;
const B003_WARNING_THRESHOLD = 84;
const B003_INFO_THRESHOLD = 62;
const B003_SHADOW_THRESHOLD = 42;
const REPEATED_JSX_LOGIC_WEIGHT = 22;
const INLINE_BRANCHING_LOGIC_WEIGHT = 20;
const LARGE_RENDER_EXPRESSION_WEIGHT = 14;
const MIXED_RENDER_DECISIONS_WEIGHT = 18;
const UI_COMPONENT_CONTEXT_WEIGHT = 10;
const PURE_LAYOUT_COMPONENT_WEIGHT = 28;
const SAFE_COMMENT_WEIGHT = 50;
const B003_MAX_VISIBLE_PER_FILE = 2;

export const b003Calibration: DetectionCalibration = {
  warningThreshold: B003_WARNING_THRESHOLD,
  infoThreshold: B003_INFO_THRESHOLD,
  shadowThreshold: B003_SHADOW_THRESHOLD,
  positiveSignalWeights: {
    jsx_complexity_signal: BALANCED_RENDER_LOGIC_WEIGHT,
    repeated_jsx_logic: REPEATED_JSX_LOGIC_WEIGHT,
    inline_branching_logic: INLINE_BRANCHING_LOGIC_WEIGHT,
    list_branching_logic: REPEATED_JSX_LOGIC_WEIGHT,
    large_render_expression: LARGE_RENDER_EXPRESSION_WEIGHT,
    mixed_render_decisions: MIXED_RENDER_DECISIONS_WEIGHT,
    ui_component_context: UI_COMPONENT_CONTEXT_WEIGHT,
  },
  negativeSignalWeights: {
    simple_conditional_rendering: BALANCED_RENDER_LOGIC_WEIGHT,
    extracted_render_helper: BALANCED_RENDER_LOGIC_WEIGHT,
    pure_layout_component: PURE_LAYOUT_COMPONENT_WEIGHT,
    safe_comment: SAFE_COMMENT_WEIGHT,
  },
  maxVisiblePerFile: B003_MAX_VISIBLE_PER_FILE,
};

export const b003ComplexJsxLogic: QualityRule = {
  id: "B-003",
  name: "Complex JSX logic",
  category: "ui",
  defaultSeverity: "warning",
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

      const signals = findComplexJsxSignals(file, source);

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignals(signal, signals),
          negativeSignals: collectNegativeSignals(signal, signals, source),
          calibration: b003Calibration,
          strongContext: hasStrongComplexityContext(signal, signals, source),
          baseScore: 8,
        });
        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: b003ComplexJsxLogic.id,
            ruleName: b003ComplexJsxLogic.name,
            category: b003ComplexJsxLogic.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b003ComplexJsxLogic.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "JSX contains complex inline logic",
            problem:
              "This JSX expression contains complex render logic directly inside markup, making the component harder to read, test, and safely change.",
            evidence: buildEvidence(signal),
            whyItMatters: b003ComplexJsxLogic.docs.whyItMatters,
            recommendation:
              "Move render decisions out of JSX. Use named variables, helper render functions, extracted components, or precomputed view models before the return statement.",
            impactAreas: ["readability", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: b003ComplexJsxLogic.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "jsx", "render-logic", "maintainability"],
          });

        if (finding) findings.push(finding);
      }
    }

    return keepStrongestB003SignalPerFile(findings);
  },
  docs: {
    whyItMatters:
      "JSX should show structure. When conditions, transformations, fallbacks, and branching are embedded directly inside markup, the UI becomes difficult to scan and risky to modify.",
    goodPattern:
      "Compute render decisions before JSX, use named booleans, extract complex list rendering, and move variant-specific markup into small focused components.",
    badPattern:
      "Use nested ternaries, long && chains, filter/map chains, inline IIFEs, or large conditional expressions directly inside JSX.",
  },
};

export default b003ComplexJsxLogic;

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

function findComplexJsxSignals(file: MinimalParsedFile, source: string): ComplexJsxSignal[] {
  const astSignals = findComplexJsxAstSignals(file.ast, source);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findComplexJsxTextSignals(source);
}

function findComplexJsxTextSignals(source: string): ComplexJsxSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: ComplexJsxSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";

    if (isTypeOnlyLine(rawLine) || isInsideTypeOnlyBlock(lines, index)) {
      continue;
    }
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (SAFE_JSX_LOGIC_COMMENT_RE.test(rawLine)) {
      continue;
    }

    if (!JSX_EXPRESSION_START_RE.test(line)) {
      continue;
    }

    const statement = collectJsxExpression(lines, index);
    const signal = detectComplexJsxExpression({
      rawLine,
      statement,
      lineNumber: index + 1,
    });

    if (signal) {
      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function findComplexJsxAstSignals(ast: unknown, source: string): ComplexJsxSignal[] {
  const containers = findAstNodes(ast, (node) => nodeType(node) === "JSXExpressionContainer");

  if (containers.length === 0) {
    return [];
  }

  const signals: ComplexJsxSignal[] = [];

  for (const container of containers) {
    const expression = (container as { expression?: AstLikeNode }).expression;

    if (!expression) {
      continue;
    }

    const expressionText = getSourceSlice(expression, source);
    const statement = getSourceSlice(container, source) || expressionText;

    if (!statement || SAFE_JSX_LOGIC_COMMENT_RE.test(statement)) {
      continue;
    }

    const metrics = buildAstJsxMetrics(expression, expressionText);

    const signal = detectComplexJsxAstExpression({
      node: expression,
      statement,
      expressionText,
      metrics,
    });

    if (signal) {
      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function detectComplexJsxAstExpression(input: {
  node: AstLikeNode;
  statement: string;
  expressionText: string;
  metrics: ComplexJsxSignal["metrics"];
}): ComplexJsxSignal | undefined {
  const location = getNodeLocation(input.node);

  if (input.metrics.ternaryCount >= 2) {
    return createSignal({
      rawLine: input.expressionText,
      lineNumber: location.line,
      kind: NESTED_TERNARY_KIND,
      statement: input.statement,
      evidence: `JSX expression contains ${input.metrics.ternaryCount} ternary operator(s).`,
      metrics: input.metrics,
    });
  }

  if (input.metrics.logicalOperatorCount >= 4) {
    return createSignal({
      rawLine: input.expressionText,
      lineNumber: location.line,
      kind: "multiple-conditions-in-jsx",
      statement: input.statement,
      evidence: `JSX expression contains ${input.metrics.logicalOperatorCount} logical operator(s).`,
      metrics: input.metrics,
    });
  }

  if (input.metrics.mapCount >= 1 && hasBranchingInsideMap(input.node)) {
    return createSignal({
      rawLine: input.expressionText,
      lineNumber: location.line,
      kind: INLINE_MAP_WITH_LOGIC,
      statement: input.statement,
      evidence:
        "JSX expression maps a list and includes branching or conditional logic inside the map callback.",
      metrics: input.metrics,
    });
  }

  if (input.metrics.mapCount >= 1 && input.metrics.filterCount >= 1) {
    return createSignal({
      rawLine: input.expressionText,
      lineNumber: location.line,
      kind: INLINE_FILTER_MAP_CHAIN,
      statement: input.statement,
      evidence: "JSX expression chains filtering/mapping directly inside markup.",
      metrics: input.metrics,
    });
  }

  if (hasInlineIife(input.node)) {
    return createSignal({
      rawLine: input.expressionText,
      lineNumber: location.line,
      kind: INLINE_IIFE_IN_JSX,
      statement: input.statement,
      evidence: "JSX expression uses an inline function/IIFE to perform render logic.",
      metrics: input.metrics,
    });
  }

  if (
    input.metrics.expressionLength >= LARGE_JSX_EXPRESSION_LENGTH &&
    (input.metrics.ternaryCount > 0 ||
      input.metrics.logicalOperatorCount >= 2 ||
      input.metrics.mapCount > 0)
  ) {
    return createSignal({
      rawLine: input.expressionText,
      lineNumber: location.line,
      kind: LARGE_JSX_EXPRESSION_KIND,
      statement: input.statement,
      evidence: `JSX expression is long (${input.metrics.expressionLength} characters) and contains render logic.`,
      metrics: input.metrics,
    });
  }

  const mixedPatterns = [
    input.metrics.ternaryCount >= 1,
    input.metrics.logicalOperatorCount >= 2,
    input.metrics.mapCount >= 1,
    input.metrics.filterCount >= 1,
  ].filter(Boolean).length;

  if (mixedPatterns >= 2) {
    return createSignal({
      rawLine: input.expressionText,
      lineNumber: location.line,
      kind: MIXED_RENDER_DECISION,
      statement: input.statement,
      evidence: "JSX expression combines multiple render decision patterns in one place.",
      metrics: input.metrics,
    });
  }

  return undefined;
}

function buildAstJsxMetrics(
  node: AstLikeNode,
  expressionText: string,
): ComplexJsxSignal["metrics"] {
  return {
    ternaryCount: findAstNodes(node, (candidate) => nodeType(candidate) === "ConditionalExpression").length,
    logicalOperatorCount: findAstNodes(node, (candidate) => {
      if (nodeType(candidate) !== "LogicalExpression") return false;
      const operator = (candidate as { operator?: unknown }).operator;
      return operator === "&&" || operator === "||";
    }).length,
    mapCount: countCallMembers(node, "map"),
    filterCount: countCallMembers(node, "filter"),
    expressionLength: expressionText.length,
  };
}

function countCallMembers(node: AstLikeNode, propertyName: string): number {
  return findAstNodes(node, (candidate) => {
    if (nodeType(candidate) !== CALL_EXPRESSION_NODE) return false;

    const callee = (candidate as { callee?: AstLikeNode }).callee;
    if (nodeType(callee) !== "MemberExpression") return false;

    const property = (callee as { property?: AstLikeNode }).property;
    return getAstName(property) === propertyName;
  }).length;
}

function hasBranchingInsideMap(node: AstLikeNode): boolean {
  const mapCalls = findAstNodes(node, (candidate) => {
    if (nodeType(candidate) !== CALL_EXPRESSION_NODE) return false;

    const callee = (candidate as { callee?: AstLikeNode }).callee;
    if (nodeType(callee) !== "MemberExpression") return false;

    const property = (callee as { property?: AstLikeNode }).property;
    return getAstName(property) === "map";
  });

  return mapCalls.some((mapCall) => {
    const args = (mapCall as { arguments?: unknown[] }).arguments;
    const callback = Array.isArray(args) ? args[0] : undefined;

    if (!isAstNode(callback)) {
      return false;
    }

    return findAstNodes(callback, (candidate) => {
      const type = nodeType(candidate);
      return (
        type === "ConditionalExpression" ||
        type === "LogicalExpression" ||
        type === "IfStatement" ||
        type === "SwitchStatement"
      );
    }).length > 0;
  });
}

function hasInlineIife(node: AstLikeNode): boolean {
  return findAstNodes(node, (candidate) => {
    if (nodeType(candidate) !== CALL_EXPRESSION_NODE) return false;

    const callee = (candidate as { callee?: AstLikeNode }).callee;
    const type = nodeType(callee);

    return type === "ArrowFunctionExpression" || type === "FunctionExpression";
  }).length > 0;
}

function getAstName(node: AstLikeNode | undefined): string {
  if (!node) return "";

  const name = (node as { name?: unknown }).name;
  if (typeof name === "string") return name;

  const value = (node as { value?: unknown }).value;
  if (typeof value === "string" || typeof value === "number") return String(value);

  return "";
}

function isAstNode(node: unknown): node is AstLikeNode {
  return typeof node === "object" && node !== null && typeof (node as AstLikeNode).type === "string";
}

function getSourceSlice(node: AstLikeNode, source: string): string {
  const start = typeof node.start === "number" ? node.start : undefined;
  const end = typeof node.end === "number" ? node.end : undefined;

  if (start === undefined || end === undefined || start < 0 || end <= start || end > source.length) {
    return "";
  }

  return source.slice(start, end).trim();
}

function detectComplexJsxExpression(input: {
  rawLine: string;
  statement: string;
  lineNumber: number;
}): ComplexJsxSignal | undefined {
  const metrics = {
    ternaryCount: countMatches(input.statement, TERNARY_RE),
    logicalOperatorCount: countMatches(input.statement, LOGICAL_OPERATOR_RE),
    mapCount: countMatches(input.statement, MAP_RE),
    filterCount: countMatches(input.statement, FILTER_RE),
    expressionLength: input.statement.length,
  };

  if (metrics.ternaryCount >= 2) {
    return createSignal({
      ...input,
      kind: NESTED_TERNARY_KIND,
      metrics,
      evidence: `JSX expression contains ${metrics.ternaryCount} ternary operator(s).`,
    });
  }

  if (metrics.logicalOperatorCount >= 4) {
    return createSignal({
      ...input,
      kind: "multiple-conditions-in-jsx",
      metrics,
      evidence: `JSX expression contains ${metrics.logicalOperatorCount} logical operator(s).`,
    });
  }

  if (INLINE_MAP_WITH_LOGIC_RE.test(input.statement)) {
    return createSignal({
      ...input,
      kind: INLINE_MAP_WITH_LOGIC,
      metrics,
      evidence:
        "JSX expression maps a list and includes branching or conditional logic inside the map callback.",
    });
  }

  if (FILTER_MAP_CHAIN_RE.test(input.statement)) {
    return createSignal({
      ...input,
      kind: INLINE_FILTER_MAP_CHAIN,
      metrics,
      evidence:
        "JSX expression chains filtering/mapping directly inside markup.",
    });
  }

  if (INLINE_IIFE_RE.test(input.statement)) {
    return createSignal({
      ...input,
      kind: INLINE_IIFE_IN_JSX,
      metrics,
      evidence:
        "JSX expression uses an inline function/IIFE to perform render logic.",
    });
  }

  if (
    metrics.expressionLength >= LARGE_JSX_EXPRESSION_LENGTH &&
    (metrics.ternaryCount > 0 ||
      metrics.logicalOperatorCount >= 2 ||
      metrics.mapCount > 0)
  ) {
    return createSignal({
      ...input,
      kind: LARGE_JSX_EXPRESSION_KIND,
      metrics,
      evidence: `JSX expression is long (${metrics.expressionLength} characters) and contains render logic.`,
    });
  }

  const mixedScore = [
    metrics.ternaryCount >= 1,
    metrics.logicalOperatorCount >= 2,
    metrics.mapCount >= 1,
    metrics.filterCount >= 1,
    metrics.expressionLength >= INLINE_EXPRESSION_PREVIEW_LENGTH,
  ].filter(Boolean).length;

  if (mixedScore >= 3) {
    return createSignal({
      ...input,
      kind: MIXED_RENDER_DECISION,
      metrics,
      evidence:
        "JSX expression combines multiple render decision patterns in one place.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  statement: string;
  lineNumber: number;
  kind: ComplexJsxSignal["kind"];
  metrics: ComplexJsxSignal["metrics"];
  evidence: string;
}): ComplexJsxSignal {
  const firstLogicIndex = findFirstLogicIndex(input.rawLine);

  return {
    line: input.lineNumber,
    column: Math.max(1, firstLogicIndex + 1),
    kind: input.kind,
    expression: input.statement.slice(0, INLINE_EXPRESSION_PREVIEW_LENGTH),
    statement: input.statement,
    evidence: input.evidence,
    metrics: input.metrics,
  };
}

function inferSeverity(signal: ComplexJsxSignal, filePath: string): Finding["severity"] {
  if (
    /\/(pages|app)\//i.test(normalizePath(filePath)) &&
    signal.kind === LARGE_JSX_EXPRESSION_KIND
  ) {
    return "info";
  }

  if (
    signal.kind === NESTED_TERNARY_KIND ||
    signal.kind === INLINE_IIFE_IN_JSX ||
    signal.kind === MIXED_RENDER_DECISION
  ) {
    return "warning";
  }

  return b003ComplexJsxLogic.defaultSeverity;
}

function inferConfidence(signal: ComplexJsxSignal): Finding["confidence"] {
  if (
    signal.kind === NESTED_TERNARY_KIND ||
    signal.kind === INLINE_MAP_WITH_LOGIC ||
    signal.kind === INLINE_FILTER_MAP_CHAIN ||
    signal.metrics.expressionLength >= HTTP_STATUS_500
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: ComplexJsxSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Ternary operators: ${signal.metrics.ternaryCount}.`,
    `Logical operators: ${signal.metrics.logicalOperatorCount}.`,
    `Map calls: ${signal.metrics.mapCount}.`,
    `Filter calls: ${signal.metrics.filterCount}.`,
    `Expression length: ${signal.metrics.expressionLength}.`,
    `Expression: ${signal.expression}`,
  ];
}

function collectPositiveSignals(
  signal: ComplexJsxSignal,
  allSignals: ComplexJsxSignal[],
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    {
      id: "jsx_complexity_signal",
      evidence: signal.evidence,
    },
    {
      id: "ui_component_context",
      evidence: "JSX complexity was detected inside a UI component/page context.",
    },
  ];

  if (allSignals.length >= 2) {
    signals.push({
      id: "repeated_jsx_logic",
      evidence: `Component/file has ${allSignals.length} complex JSX expression signal(s).`,
    });
  }

  if (signal.metrics.ternaryCount >= 2 || signal.metrics.logicalOperatorCount >= 4) {
    signals.push({
      id: "inline_branching_logic",
      evidence: "JSX expression contains repeated inline conditional logic.",
    });
  }

  if (signal.metrics.mapCount > 0 && (signal.metrics.ternaryCount > 0 || signal.metrics.logicalOperatorCount > 0 || signal.metrics.filterCount > 0)) {
    signals.push({
      id: "list_branching_logic",
      evidence: "List rendering is mixed with filtering, branching, or fallback logic in JSX.",
    });
  }

  if (signal.metrics.expressionLength >= LARGE_JSX_EXPRESSION_LENGTH) {
    signals.push({
      id: "large_render_expression",
      evidence: `JSX expression is ${signal.metrics.expressionLength} characters long.`,
    });
  }

  if (signal.kind === MIXED_RENDER_DECISION || mixedSignalCount(signal) >= 2) {
    signals.push({
      id: "mixed_render_decisions",
      evidence: "Multiple render decision patterns are combined in one JSX expression.",
    });
  }

  return signals;
}

function collectNegativeSignals(
  signal: ComplexJsxSignal,
  allSignals: ComplexJsxSignal[],
  source: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (SAFE_JSX_LOGIC_COMMENT_RE.test(source)) {
    signals.push({
      id: "safe_comment",
      evidence: "Local comment marks this JSX logic as intentional.",
    });
  }

  if (
    allSignals.length === 1 &&
    signal.metrics.ternaryCount <= 1 &&
    signal.metrics.logicalOperatorCount <= 1 &&
    signal.metrics.mapCount === 0 &&
    signal.metrics.expressionLength < RULE_SCORE_180
  ) {
    signals.push({
      id: "simple_conditional_rendering",
      evidence: "Only a small/simple conditional render expression was detected.",
    });
  }

  if (EXTRACTED_RENDER_HELPER_RE.test(source)) {
    signals.push({
      id: "extracted_render_helper",
      evidence: "Component appears to use extracted render helpers or child components.",
    });
  }

  if (PURE_LAYOUT_RE.test(source) && !/\b(useState|useEffect|fetch|axios|\.filter\s*\(|\.map\s*\([^)]*\?)/.test(source)) {
    signals.push({
      id: "pure_layout_component",
      evidence: "Component appears mostly layout-oriented without data or stateful render logic.",
    });
  }

  return signals;
}

function hasStrongComplexityContext(
  signal: ComplexJsxSignal,
  allSignals: ComplexJsxSignal[],
  source: string,
): boolean {
  return (
    allSignals.length >= 2 ||
    signal.kind === NESTED_TERNARY_KIND ||
    signal.kind === INLINE_MAP_WITH_LOGIC ||
    signal.kind === INLINE_IIFE_IN_JSX ||
    signal.metrics.expressionLength >= HTTP_STATUS_500 ||
    (signal.metrics.mapCount > 0 && /\b(status|role|type|plan|permission|state|error|loading)\b/i.test(source))
  );
}

function mixedSignalCount(signal: ComplexJsxSignal): number {
  return [
    signal.metrics.ternaryCount > 0,
    signal.metrics.logicalOperatorCount > 1,
    signal.metrics.mapCount > 0,
    signal.metrics.filterCount > 0,
    signal.metrics.expressionLength >= INLINE_EXPRESSION_PREVIEW_LENGTH,
  ].filter(Boolean).length;
}
