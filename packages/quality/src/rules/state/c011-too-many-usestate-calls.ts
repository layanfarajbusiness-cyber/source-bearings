import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  findAstNodes,
  getNodeLocation,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";

const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_33 = 33;
const RULE_SCORE_220 = 220;
const RULE_SCORE_5381 = 5381;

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

type ComponentBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

type UseStateSignal = {
  line: number;
  column: number;
  stateName: string;
  setterName: string;
  statement: string;
};

type TooManyUseStateSignal = {
  line: number;
  column: number;
  componentName: string;
  useStateCount: number;
  stateNames: string[];
  relatedGroups: string[];
  evidence: string;
};

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]*)\b|^\s*(?:export\s+)?(?:function|const)\s+(use[A-Z][A-Za-z0-9_]*)\b/;

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(/;

const USE_REDUCER_OR_MACHINE_RE =
  /\b(useReducer|useMachine|reducer|dispatch|stateMachine|transition)\b/i;

const RELATED_GROUP_PATTERNS: Array<{
  name: string;
  pattern: RegExp;
}> = [
  {
    name: "form",
    pattern: /\b(form|field|input|value|values|errors|touched|dirty|valid|invalid|submitting|submitted)\b/i,
  },
  {
    name: "request",
    pattern: /\b(loading|pending|error|success|failed|retry|request|response)\b/i,
  },
  {
    name: "workflow",
    pattern: /\b(status|step|phase|mode|stage|workflow)\b/i,
  },
  {
    name: "selection",
    pattern: /\b(selected|checked|active|current|focused|hovered|expanded|collapsed)\b/i,
  },
  {
    name: "table",
    pattern: /\b(page|pageSize|limit|offset|cursor|sort|filter|search|query)\b/i,
  },
];

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_HOOK_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks)\//i;

export const c011TooManyUseStateCalls: QualityRule = {
  id: "R-023",
  name: "Too many useState calls",
  category: "state",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["ui_component", "page", "hook", "state"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (!isUiOrHookFile(filePath)) {
        continue;
      }

      const components = findComponentBlocks(source);

      for (const component of components) {
        if (hasReducerOrMachineBoundary(component.source)) {
          continue;
        }

        const useStateSignals = findUseStateSignals(component, file.ast, source);
        const signal = detectTooManyUseStateCalls(component, useStateSignals);

        if (!signal) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: c011TooManyUseStateCalls.id,
            ruleName: c011TooManyUseStateCalls.name,
            category: c011TooManyUseStateCalls.category,
            severity: c011TooManyUseStateCalls.defaultSeverity,
            confidence: inferConfidence(signal),
            maturity: c011TooManyUseStateCalls.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            endLine: component.endLine,
            title: "Component/hook has too many useState calls",
            problem:
              "This component or hook declares many separate useState values, which suggests the state may be too fragmented or should be grouped behind a reducer, custom hook, or smaller component boundary.",
            evidence: buildEvidence(signal, useStateSignals),
            whyItMatters: c011TooManyUseStateCalls.docs.whyItMatters,
            recommendation:
              "Review whether related state values should be grouped into a reducer, extracted into a custom hook, or split into smaller components. Keep independent local UI state as useState only when it truly changes independently.",
            impactAreas: ["maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c011TooManyUseStateCalls.id,
              filePath,
              componentName: component.name,
              startLine: component.startLine,
              stateNames: signal.stateNames,
            }),
            relatedFiles: [],
            tags: ["state", "use-state", "complex-state", "component-boundary"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Many separate useState calls make state transitions harder to reason about because related values may need to change together. This increases the chance of inconsistent UI and makes tests more complex.",
    goodPattern:
      "Use a few independent useState values for simple local UI state. Use a reducer, custom hook, or smaller components when several values belong to the same form, workflow, request, table, or selection model.",
    badPattern:
      "A single component declares many useState calls for related fields and updates several setters in the same handlers.",
  },
};

export default c011TooManyUseStateCalls;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    if (typeof file !== "object" || file === null) {
      return false;
    }

    return (file as MinimalParsedFile).ok === true;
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

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    TEST_PATH_RE.test(normalizedPath) ||
    STORY_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

function isUiOrHookFile(filePath: string): boolean {
  return UI_OR_HOOK_FILE_RE.test(filePath.replace(/\\/g, "/"));
}

function hasReducerOrMachineBoundary(source: string): boolean {
  return USE_REDUCER_OR_MACHINE_RE.test(source);
}

function findComponentBlocks(source: string): ComponentBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: ComponentBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = COMPONENT_DECLARATION_RE.exec(line);
    const name = match?.[1] ?? match?.[2];

    if (!name) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);

    blocks.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  if (blocks.length === 0) {
    blocks.push({
      name: "file-scope",
      startLine: 1,
      endLine: source.split(/\r?\n/).length,
      source,
    });
  }

  return blocks;
}

function findUseStateSignals(
  component: ComponentBlock,
  ast: unknown,
  fullSource: string,
): UseStateSignal[] {
  const astSignals = findUseStateAstSignals(component, ast, fullSource);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findUseStateTextSignals(component);
}

function findUseStateTextSignals(component: ComponentBlock): UseStateSignal[] {
  const lines = component.source.split(/\r?\n/);
  const signals: UseStateSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const statement = collectStatement(lines, index);
    const match = USE_STATE_RE.exec(statement);

    if (!match?.[1] || !match[2]) {
      continue;
    }

    signals.push({
      line: component.startLine + index,
      column: Math.max(1, rawLine.indexOf(match[1]) + 1),
      stateName: match[1],
      setterName: match[2],
      statement,
    });
  }

  return reduceUseStateSignals(signals);
}

function findUseStateAstSignals(
  component: ComponentBlock,
  ast: unknown,
  fullSource: string,
): UseStateSignal[] {
  const declarators = findAstNodes(ast, (node) => {
    if (nodeType(node) !== "VariableDeclarator") return false;

    const id = (node as { id?: AstLikeNode }).id;
    const init = (node as { init?: AstLikeNode }).init;

    if (nodeType(id) !== "ArrayPattern") return false;
    if (nodeType(init) !== "CallExpression") return false;

    const callee = (init as { callee?: AstLikeNode }).callee;
    return getAstName(callee) === "useState";
  });

  const signals: UseStateSignal[] = [];

  for (const declarator of declarators) {
    const location = getNodeLocation(declarator);

    if (location.line < component.startLine || location.line > component.endLine) {
      continue;
    }

    const id = (declarator as { id?: AstLikeNode }).id;
    const elements = (id as { elements?: unknown[] } | undefined)?.elements;

    if (!Array.isArray(elements)) {
      continue;
    }

    const stateNode = elements[0];
    const setterNode = elements[1];

    if (!isAstNode(stateNode) || !isAstNode(setterNode)) {
      continue;
    }

    const stateName = getAstName(stateNode);
    const setterName = getAstName(setterNode);

    if (!stateName || !setterName) {
      continue;
    }

    const stateLocation = getNodeLocation(stateNode);
    const statement = getSourceSlice(declarator, fullSource) || `${stateName}, ${setterName}`;

    signals.push({
      line: stateLocation.line || location.line,
      column: stateLocation.column || location.column,
      stateName,
      setterName,
      statement,
    });
  }

  return reduceUseStateSignals(signals);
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

function detectTooManyUseStateCalls(
  component: ComponentBlock,
  signals: UseStateSignal[],
): TooManyUseStateSignal | undefined {
  if (signals.length < 6) {
    return undefined;
  }

  const relatedGroups = findRelatedGroups(signals);
  const shouldReport =
    signals.length >= 8 ||
    relatedGroups.length >= 2 ||
    (signals.length >= 6 && relatedGroups.length >= 1);

  if (!shouldReport) {
    return undefined;
  }

  const firstSignal = signals[0];

  return {
    line: firstSignal?.line ?? component.startLine,
    column: firstSignal?.column ?? 1,
    componentName: component.name,
    useStateCount: signals.length,
    stateNames: signals.map((signal) => signal.stateName),
    relatedGroups,
    evidence: `Component/hook "${component.name}" declares ${signals.length} useState call(s).`,
  };
}

function findRelatedGroups(signals: UseStateSignal[]): string[] {
  const groups: string[] = [];

  for (const group of RELATED_GROUP_PATTERNS) {
    const matches = signals.filter((signal) => group.pattern.test(signal.stateName));

    if (matches.length >= 2) {
      groups.push(group.name);
    }
  }

  return groups.sort((left, right) => left.localeCompare(right));
}

function inferConfidence(signal: TooManyUseStateSignal): Finding["confidence"] {
  if (signal.useStateCount >= 10 || signal.relatedGroups.length >= 3) {
    return "confirmed";
  }

  if (signal.useStateCount >= 8 || signal.relatedGroups.length >= 1) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  signal: TooManyUseStateSignal,
  useStateSignals: UseStateSignal[],
): string[] {
  const evidence = [
    signal.evidence,
    `State values: ${signal.stateNames.slice(0, RULE_SCORE_18).join(", ")}.`,
  ];

  if (signal.relatedGroups.length > 0) {
    evidence.push(`Related state groups detected: ${signal.relatedGroups.join(", ")}.`);
  }

  for (const stateSignal of useStateSignals.slice(0, 8)) {
    evidence.push(`useState "${stateSignal.stateName}" declared at line ${stateSignal.line}.`);
  }

  return evidence;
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
      line.includes(");") ||
      line.includes("})") ||
      line.trim() === "}"
    ) {
      break;
    }
  }

  return collected.join("\n").trim();
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const char of line) {
      if (char === "{") {
        depth += 1;
        started = true;
      } else if (char === "}") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_220);
}

function reduceUseStateSignals(signals: UseStateSignal[]): UseStateSignal[] {
  const seen = new Set<string>();
  const reduced: UseStateSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.stateName}:${signal.setterName}:${signal.line}`;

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
  startLine: number;
  stateNames: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.componentName,
    String(input.startLine),
    stableHash([...new Set(input.stateNames)].sort().join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
