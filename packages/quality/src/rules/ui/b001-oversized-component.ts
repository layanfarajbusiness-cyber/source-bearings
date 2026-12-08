import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import { toLegacySeverity, type FindingImpact } from "../../classification";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const MIXED_HEAVY_COMPONENT_TEXT = "mixed-heavy-component";
const TOO_MANY_BRANCHES_TEXT = "too-many-branches";
const TOO_MANY_HANDLERS_TEXT = "too-many-handlers";
const TOO_MANY_LINES_TEXT = "too-many-lines";
const TOO_MANY_HOOKS_TEXT = "too-many-hooks";
const TOO_MUCH_JSX_TEXT = "too-much-jsx";
const RULE_SCORE_12 = 12;
const RULE_SCORE_22 = 22;
const RULE_SCORE_25 = 25;
const RULE_SCORE_30 = 30;
const RULE_SCORE_35 = 35;
const RULE_SCORE_40 = 40;
const RULE_SCORE_45 = 45;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;
const RULE_SCORE_90 = 90;
const RULE_SCORE_160 = 160;
const RULE_SCORE_220 = 220;
const RULE_SCORE_250 = 250;
const RULE_SCORE_300 = 300;
const HTTP_STATUS_500 = 500;

const B001_OVERSIZED_COMPONENT_20_THRESHOLD = 20;
const TOO_MANY_LINES = TOO_MANY_LINES_TEXT;
const TOO_MUCH_JSX = TOO_MUCH_JSX_TEXT;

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

type ComponentBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
  lineCount: number;
  jsxLineCount: number;
  hookCount: number;
  branchCount: number;
  handlerCount: number;
  returnCount: number;
};

type OversizedComponentSignal = {
  line: number;
  column: number;
  componentName: string;
  kind:
    | "too-many-lines"
    | "too-much-jsx"
    | "too-many-hooks"
    | "too-many-branches"
    | "too-many-handlers"
    | "mixed-heavy-component"
    | "unknown";
  metrics: {
    lineCount: number;
    jsxLineCount: number;
    hookCount: number;
    branchCount: number;
    handlerCount: number;
    returnCount: number;
  };
  statement: string;
  evidence: string;
};

type ImpactDecision = {
  impact: FindingImpact;
  reason: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:default\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{/;

const COMPONENT_ARROW_RE =
  /^\s*(?:export\s+)?(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::\s*[^=]+)?=\s*(?:memo\s*\()?[\s\S]*?=>\s*(?:\{|<|\()/;

const COMPONENT_DEFAULT_ARROW_RE =
  /^\s*export\s+default\s+(?:memo\s*\()?function\s+([A-Z][A-Za-z0-9_]*)?\s*\(/;

const HOOK_RE =
  /\b(useState|useEffect|useMemo|useCallback|useReducer|useRef|useContext|useQuery|useMutation|useForm|useWatch|useController)\s*\(/g;

const BRANCH_RE =
  /\b(if|else\s+if|switch|case|for|while|catch)\b|\?|&&|\|\|/g;

const HANDLER_RE =
  /\b(handle[A-Z][A-Za-z0-9_]*|on[A-Z][A-Za-z0-9_]*)\s*(?:=|\()/g;

const JSX_LINE_RE =
  /<([A-Z][A-Za-z0-9_]*|div|span|section|main|article|aside|header|footer|button|input|form|label|p|a|ul|ol|li|table|tr|td|th|img|svg)\b/;

const RETURN_RE = /\breturn\b/g;

export const b001Calibration: DetectionCalibration = {
  confirmedVisibleThreshold: RULE_SCORE_80,
  possibleVisibleThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    [TOO_MANY_LINES_TEXT]: RULE_SCORE_35,
    [TOO_MUCH_JSX_TEXT]: RULE_SCORE_30,
    [TOO_MANY_HOOKS_TEXT]: RULE_SCORE_25,
    [TOO_MANY_BRANCHES_TEXT]: B001_OVERSIZED_COMPONENT_20_THRESHOLD,
    [TOO_MANY_HANDLERS_TEXT]: B001_OVERSIZED_COMPONENT_20_THRESHOLD,
    [MIXED_HEAVY_COMPONENT_TEXT]: RULE_SCORE_45,
  },
  negativeSignalWeights: {
    "layout-page": B001_OVERSIZED_COMPONENT_20_THRESHOLD,
    "mostly-jsx-composition": RULE_SCORE_25,
    "few-stateful-signals": B001_OVERSIZED_COMPONENT_20_THRESHOLD,
  },
  maxVisiblePerFile: 3,
};

export const b001OversizedComponents: QualityRule = {
  id: "B-001",
  name: "Oversized components",
  category: "ui",
  defaultImpact: "medium",
  defaultScope: "component",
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

      const componentBlocks = findComponentBlocks(source);
      const signals = componentBlocks.flatMap(findOversizedComponentSignals);
      let visibleForFile = 0;

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignalsForComponent(signal),
          negativeSignals: collectNegativeSignalsForComponent(signal, filePath),
          calibration: b001Calibration,
          strongContext: true,
        });

        if (
          evaluation.behavior.visibility === "visible" &&
          visibleForFile >= (b001Calibration.maxVisiblePerFile ?? Number.POSITIVE_INFINITY)
        ) {
          continue;
        }

        const impactDecision = classifyImpact(signal);

        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: b001OversizedComponents.id,
            ruleName: b001OversizedComponents.name,
            category: b001OversizedComponents.category,
            severity: toLegacySeverity(impactDecision.impact),
            impact: impactDecision.impact,
            scope: b001OversizedComponents.defaultScope,
            riskSource: "rule-threshold",
            riskReasons: [impactDecision.reason],
            confidence: inferConfidence(signal),
            maturity: b001OversizedComponents.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Component is doing too much",
            problem:
              "This component appears oversized. It likely mixes rendering, state, event handling, branching, and composition in one place.",
            evidence: buildEvidence(signal),
            whyItMatters: b001OversizedComponents.docs.whyItMatters,
            recommendation:
              "Split the component by responsibility. Extract presentational subcomponents, move stateful logic into hooks, move data transformation outside render, and keep the parent component focused on orchestration.",
            impactAreas: ["maintainability", "readability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: b001OversizedComponents.id,
              filePath,
              componentName: signal.componentName,
              kind: signal.kind,
              line: signal.line,
            }),
            relatedFiles: [],
            tags: ["components", "react", "size", "maintainability"],
          });

        if (finding) {
          if (finding.visibility !== "shadow") visibleForFile += 1;
          findings.push(finding);
        }
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Oversized components become hard to understand, test, and safely change. Small UI changes can accidentally affect state, data handling, and business decisions because too many responsibilities live together.",
    goodPattern:
      "A component has a focused rendering responsibility, delegates complex logic to hooks or services, and composes smaller presentational components.",
    badPattern:
      "One component contains hundreds of lines of JSX, many hooks, several handlers, conditional flows, data mapping, and business logic.",
  },
};

export default b001OversizedComponents;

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

function findComponentBlocks(source: string): ComponentBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: ComponentBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const declarationMatch = COMPONENT_DECLARATION_RE.exec(line);
    const arrowMatch = COMPONENT_ARROW_RE.exec(line);
    const defaultMatch = COMPONENT_DEFAULT_ARROW_RE.exec(line);
    const name = declarationMatch?.[1] ?? arrowMatch?.[1] ?? defaultMatch?.[1];

    if (!name) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);
    const componentSource = lines.slice(index, endIndex + 1).join("\n");
    const componentLines = componentSource.split(/\r?\n/);

    blocks.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: componentSource,
      lineCount: componentLines.length,
      jsxLineCount: componentLines.filter((componentLine) => JSX_LINE_RE.test(componentLine)).length,
      hookCount: countMatches(componentSource, HOOK_RE),
      branchCount: countMatches(componentSource, BRANCH_RE),
      handlerCount: countMatches(componentSource, HANDLER_RE),
      returnCount: countMatches(componentSource, RETURN_RE),
    });

    index = endIndex;
  }

  return blocks;
}

function findOversizedComponentSignals(component: ComponentBlock): OversizedComponentSignal[] {
  const signals: OversizedComponentSignal[] = [];
  const metrics = {
    lineCount: component.lineCount,
    jsxLineCount: component.jsxLineCount,
    hookCount: component.hookCount,
    branchCount: component.branchCount,
    handlerCount: component.handlerCount,
    returnCount: component.returnCount,
  };

  if (component.lineCount >= RULE_SCORE_220) {
    signals.push(createSignal(component, TOO_MANY_LINES, metrics, `Component "${component.name}" has ${component.lineCount} lines.`));
  }

  if (component.jsxLineCount >= RULE_SCORE_90) {
    signals.push(createSignal(component, TOO_MUCH_JSX, metrics, `Component "${component.name}" has ${component.jsxLineCount} JSX-heavy lines.`));
  }

  if (component.hookCount >= 9) {
    signals.push(createSignal(component, TOO_MANY_HOOKS_TEXT, metrics, `Component "${component.name}" uses ${component.hookCount} hook call(s).`));
  }

  if (component.branchCount >= RULE_SCORE_35) {
    signals.push(createSignal(component, TOO_MANY_BRANCHES_TEXT, metrics, `Component "${component.name}" has ${component.branchCount} branching signal(s).`));
  }

  if (component.handlerCount >= 10) {
    signals.push(createSignal(component, TOO_MANY_HANDLERS_TEXT, metrics, `Component "${component.name}" has ${component.handlerCount} handler signal(s).`));
  }

  const heavySignalCount = [
    component.lineCount >= RULE_SCORE_160,
    component.jsxLineCount >= RULE_SCORE_60,
    component.hookCount >= 6,
    component.branchCount >= RULE_SCORE_22,
    component.handlerCount >= 7,
  ].filter(Boolean).length;

  if (heavySignalCount >= 3) {
    signals.push(createSignal(component, MIXED_HEAVY_COMPONENT_TEXT, metrics, `Component "${component.name}" is large across multiple dimensions.`));
  }

  return reduceSignals(signals);
}

function createSignal(
  component: ComponentBlock,
  kind: OversizedComponentSignal["kind"],
  metrics: OversizedComponentSignal["metrics"],
  evidence: string,
): OversizedComponentSignal {
  return {
    line: component.startLine,
    column: 1,
    componentName: component.name,
    kind,
    metrics,
    statement: `${component.name} (${component.startLine}-${component.endLine})`,
    evidence,
  };
}

function classifyImpact(signal: OversizedComponentSignal): ImpactDecision {
  if (
    signal.kind === MIXED_HEAVY_COMPONENT_TEXT ||
    signal.kind === TOO_MANY_LINES ||
    signal.metrics.lineCount >= RULE_SCORE_300
  ) {
    return {
      impact: "high",
      reason:
        "The component has extreme size or mixed-responsibility evidence across multiple dimensions.",
    };
  }

  return {
    impact: b001OversizedComponents.defaultImpact ?? "medium",
    reason:
      "The component has direct oversized-component evidence, which is a maintainability and testability concern.",
  };
}

function inferConfidence(signal: OversizedComponentSignal): Finding["confidence"] {
  if (
    signal.kind === MIXED_HEAVY_COMPONENT_TEXT ||
    signal.metrics.lineCount >= RULE_SCORE_250 ||
    signal.metrics.hookCount >= RULE_SCORE_12
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: OversizedComponentSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Component: ${signal.componentName}.`,
    `Detected pattern: ${signal.kind}.`,
    `Lines: ${signal.metrics.lineCount}.`,
    `JSX-heavy lines: ${signal.metrics.jsxLineCount}.`,
    `Hook calls: ${signal.metrics.hookCount}.`,
    `Branching signals: ${signal.metrics.branchCount}.`,
    `Handler signals: ${signal.metrics.handlerCount}.`,
  ];
}

function collectPositiveSignalsForComponent(signal: OversizedComponentSignal): DetectionSignal[] {
  const signals: DetectionSignal[] = [{ id: signal.kind, evidence: signal.evidence }];
  if (signal.metrics.lineCount >= RULE_SCORE_220) signals.push({ id: TOO_MANY_LINES, evidence: `${signal.metrics.lineCount} component lines` });
  if (signal.metrics.jsxLineCount >= RULE_SCORE_90) signals.push({ id: TOO_MUCH_JSX, evidence: `${signal.metrics.jsxLineCount} JSX-heavy lines` });
  if (signal.metrics.hookCount >= 9) signals.push({ id: TOO_MANY_HOOKS_TEXT, evidence: `${signal.metrics.hookCount} hook calls` });
  if (signal.metrics.branchCount >= RULE_SCORE_35) signals.push({ id: TOO_MANY_BRANCHES_TEXT, evidence: `${signal.metrics.branchCount} branching signals` });
  if (signal.metrics.handlerCount >= 10) signals.push({ id: TOO_MANY_HANDLERS_TEXT, evidence: `${signal.metrics.handlerCount} handler signals` });
  return signals;
}

function collectNegativeSignalsForComponent(
  signal: OversizedComponentSignal,
  filePath: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.metrics.hookCount <= 2 && signal.metrics.handlerCount <= 2) {
    signals.push({ id: "layout-page", evidence: "large app/page component appears mostly layout-oriented" });
  }
  if (signal.metrics.jsxLineCount > 0 && signal.metrics.hookCount <= 2 && signal.metrics.branchCount <= 8 && signal.metrics.handlerCount <= 2) {
    signals.push({ id: "mostly-jsx-composition", evidence: "large component is mostly JSX composition" });
  }
  if (signal.metrics.hookCount <= 2 && signal.metrics.handlerCount <= 2) {
    signals.push({ id: "few-stateful-signals", evidence: "few hooks/handlers reduce mixed-responsibility evidence" });
  }
  return signals;
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;
  const startLine = stripLineComment(lines[startIndex] ?? "");
  const arrowIndex = startLine.indexOf("=>");

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (let charIndex = 0; charIndex < line.length; charIndex += 1) {
      const char = line[charIndex];

      if (!started) {
        if (char === "{") {
          depth = 1;
          started = true;
          continue;
        }

        if (index === startIndex && arrowIndex >= 0 && charIndex > arrowIndex && char === "(") {
          depth = 1;
          started = true;
          continue;
        }

        continue;
      }

      if (char === "{" || char === "(" || char === "[") {
        depth += 1;
      } else if (char === "}" || char === ")" || char === "]") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0 && index > startIndex) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + HTTP_STATUS_500);
}

function countMatches(source: string, pattern: RegExp): number {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);

  return [...source.matchAll(globalPattern)].length;
}

function reduceSignals(signals: OversizedComponentSignal[]): OversizedComponentSignal[] {
  const seen = new Set<string>();
  const reduced: OversizedComponentSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.componentName}:${signal.kind}:${signal.line}`;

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
  componentName: string;
  kind: string;
  line: number;
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.componentName,
    input.kind,
    String(input.line),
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
