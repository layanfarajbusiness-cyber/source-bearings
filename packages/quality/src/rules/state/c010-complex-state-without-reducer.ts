import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_16 = 16;
const RULE_SCORE_25 = 25;
const RULE_SCORE_33 = 33;
const RULE_SCORE_220 = 220;
const RULE_SCORE_5381 = 5381;

const WORKFLOW_TEXT = "workflow";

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
};

type StateDeclaration = {
  line: number;
  column: number;
  stateName: string;
  setterName: string;
  statement: string;
};

type ComplexStateSignal = {
  line: number;
  column: number;
  componentName: string;
  kind:
    | "many-state-values"
    | "many-related-setters"
    | "workflow-state"
    | "multi-field-form-state"
    | "branchy-state-transition"
    | "sequential-state-updates"
    | "unknown";
  stateNames: string[];
  setterNames: string[];
  evidence: string;
  weight: number;
};

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]*)\b|^\s*(?:export\s+)?(?:function|const)\s+(use[A-Z][A-Za-z0-9_]*)\b/;

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(([\s\S]*?)\)/;

const USE_REDUCER_RE = /\buseReducer\s*\(/;

const REDUCER_OR_MACHINE_HINT_RE =
  /\b(reducer|dispatch|action|machine|stateMachine|transition|useReducer|useMachine)\b/i;

const WORKFLOW_STATE_RE =
  /\b(status|step|phase|mode|stage|workflow|state)\b/i;

const FORM_STATE_RE =
  /\b(form|field|input|value|values|errors|touched|dirty|valid|invalid|submitting|submitted)\b/i;

const RELATED_STATE_GROUPS: Array<{
  name: string;
  pattern: RegExp;
}> = [
  {
    name: "form",
    pattern: FORM_STATE_RE,
  },
  {
    name: WORKFLOW_TEXT,
    pattern: WORKFLOW_STATE_RE,
  },
  {
    name: "selection",
    pattern: /\b(selected|checked|active|current|focused|hovered)\b/i,
  },
  {
    name: "loading",
    pattern: /\b(loading|pending|error|success|failed|retry|request)\b/i,
  },
  {
    name: "pagination",
    pattern: /\b(page|pageSize|limit|offset|cursor|sort|filter|search|query)\b/i,
  },
];

const CONDITIONAL_RE = /\b(if|else\s+if|switch|case)\b|\?|&&|\|\|/;

const SETTER_CALL_RE = /\b(set[A-Z][A-Za-z0-9_]*)\s*\(/g;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_HOOK_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks)\//i;

export const c010ComplexStateWithoutReducer: QualityRule = {
  id: "R-022",
  name: "Complex state without reducer",
  category: "state",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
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
        if (hasReducerBoundary(component.source)) {
          continue;
        }

        const stateDeclarations = findStateDeclarations(component);
        const signals = findComplexStateSignals(component, stateDeclarations);

        if (!hasEnoughComplexity(signals)) {
          continue;
        }

        const firstSignal = signals[0];

        findings.push(
          createFinding({
            ruleId: c010ComplexStateWithoutReducer.id,
            ruleName: c010ComplexStateWithoutReducer.name,
            category: c010ComplexStateWithoutReducer.category,
            severity: c010ComplexStateWithoutReducer.defaultSeverity,
            confidence: inferConfidence(signals),
            maturity: c010ComplexStateWithoutReducer.maturity,
            filePath,
            startLine: firstSignal?.line ?? component.startLine,
            startColumn: firstSignal?.column ?? 1,
            endLine: component.endLine,
            title: "Complex related state is managed without a reducer",
            problem:
              "This component/hook appears to manage several related state values and transitions with multiple useState setters instead of a reducer or explicit transition model.",
            evidence: buildEvidence(component, stateDeclarations, signals),
            whyItMatters: c010ComplexStateWithoutReducer.docs.whyItMatters,
            recommendation:
              "Use useReducer or a small state machine when state values change together, transitions depend on previous state, or workflow/form/error states must stay consistent.",
            impactAreas: ["maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c010ComplexStateWithoutReducer.id,
              filePath,
              componentName: component.name,
              startLine: component.startLine,
              stateNames: stateDeclarations.map((state) => state.stateName),
              signalKinds: signals.map((signal) => signal.kind),
            }),
            relatedFiles: [],
            tags: ["state", "reducer", "complex-state", "state-transitions"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Complex related state becomes fragile when each value is updated separately. A reducer makes transitions explicit, keeps related updates together, and makes edge cases easier to test.",
    goodPattern:
      "Use useReducer for form workflows, multi-step flows, loading/error/success transitions, and state values that must change together.",
    badPattern:
      "A component has many useState calls and multiple handlers that call several setters in sequence to keep related values synchronized.",
  },
};

export default c010ComplexStateWithoutReducer;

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

function hasReducerBoundary(source: string): boolean {
  return USE_REDUCER_RE.test(source) || REDUCER_OR_MACHINE_HINT_RE.test(source);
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

function findStateDeclarations(component: ComponentBlock): StateDeclaration[] {
  const lines = component.source.split(/\r?\n/);
  const declarations: StateDeclaration[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const statement = collectStatement(lines, index);
    const match = USE_STATE_RE.exec(statement);

    if (!match?.[1] || !match[2]) {
      continue;
    }

    declarations.push({
      line: component.startLine + index,
      column: Math.max(1, rawLine.indexOf(match[1]) + 1),
      stateName: match[1],
      setterName: match[2],
      statement,
    });
  }

  return reduceStateDeclarations(declarations);
}

function findComplexStateSignals(
  component: ComponentBlock,
  stateDeclarations: StateDeclaration[],
): ComplexStateSignal[] {
  const signals: ComplexStateSignal[] = [];

  if (stateDeclarations.length >= 6) {
    signals.push({
      line: component.startLine,
      column: 1,
      componentName: component.name,
      kind: "many-state-values",
      stateNames: stateDeclarations.map((state) => state.stateName),
      setterNames: stateDeclarations.map((state) => state.setterName),
      evidence: `Component/hook "${component.name}" declares ${stateDeclarations.length} useState value(s).`,
      weight: 3,
    });
  }

  signals.push(...findRelatedStateGroupSignals(component, stateDeclarations));
  signals.push(...findSequentialSetterSignals(component, stateDeclarations));
  signals.push(...findBranchyTransitionSignals(component, stateDeclarations));

  return reduceSignals(signals).sort((left, right) => right.weight - left.weight);
}

function findRelatedStateGroupSignals(
  component: ComponentBlock,
  stateDeclarations: StateDeclaration[],
): ComplexStateSignal[] {
  const signals: ComplexStateSignal[] = [];

  for (const group of RELATED_STATE_GROUPS) {
    const relatedStates = stateDeclarations.filter((state) =>
      group.pattern.test(state.stateName),
    );

    if (relatedStates.length < 3) {
      continue;
    }

    signals.push({
      line: relatedStates[0]?.line ?? component.startLine,
      column: relatedStates[0]?.column ?? 1,
      componentName: component.name,
      kind:
        group.name === WORKFLOW_TEXT
          ? "workflow-state"
          : group.name === "form"
            ? "multi-field-form-state"
            : "many-related-setters",
      stateNames: relatedStates.map((state) => state.stateName),
      setterNames: relatedStates.map((state) => state.setterName),
      evidence: `Related ${group.name} state values are managed separately: ${relatedStates
        .map((state) => state.stateName)
        .join(", ")}.`,
      weight: group.name === WORKFLOW_TEXT || group.name === "form" ? 3 : 2,
    });
  }

  return signals;
}

function findSequentialSetterSignals(
  component: ComponentBlock,
  stateDeclarations: StateDeclaration[],
): ComplexStateSignal[] {
  const lines = component.source.split(/\r?\n/);
  const setterNames = new Set(stateDeclarations.map((state) => state.setterName));
  const signals: ComplexStateSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const windowLines = lines.slice(index, Math.min(lines.length, index + 8));
    const calledSetters = findSetterCalls(windowLines.join("\n"), setterNames);

    if (calledSetters.length < 3) {
      continue;
    }

    const relatedStates = stateDeclarations.filter((state) =>
      calledSetters.includes(state.setterName),
    );

    signals.push({
      line: component.startLine + index,
      column: 1,
      componentName: component.name,
      kind: "sequential-state-updates",
      stateNames: relatedStates.map((state) => state.stateName),
      setterNames: calledSetters,
      evidence: `Multiple related setters are called close together: ${calledSetters.join(", ")}.`,
      weight: 3,
    });
  }

  return signals;
}

function findBranchyTransitionSignals(
  component: ComponentBlock,
  stateDeclarations: StateDeclaration[],
): ComplexStateSignal[] {
  const lines = component.source.split(/\r?\n/);
  const setterNames = new Set(stateDeclarations.map((state) => state.setterName));
  const signals: ComplexStateSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    if (!CONDITIONAL_RE.test(line)) {
      continue;
    }

    const blockEnd = findBlockEndLine(lines, index);
    const blockSource = lines.slice(index, Math.min(blockEnd + 1, index + RULE_SCORE_25)).join("\n");
    const calledSetters = findSetterCalls(blockSource, setterNames);

    if (calledSetters.length < 2) {
      continue;
    }

    const relatedStates = stateDeclarations.filter((state) =>
      calledSetters.includes(state.setterName),
    );

    signals.push({
      line: component.startLine + index,
      column: Math.max(1, line.search(CONDITIONAL_RE) + 1),
      componentName: component.name,
      kind: "branchy-state-transition",
      stateNames: relatedStates.map((state) => state.stateName),
      setterNames: calledSetters,
      evidence: `Conditional branch updates multiple state values: ${calledSetters.join(", ")}.`,
      weight: 2,
    });
  }

  return signals;
}

function hasEnoughComplexity(signals: ComplexStateSignal[]): boolean {
  const totalWeight = signals.reduce((total, signal) => total + signal.weight, 0);

  if (totalWeight >= 4) {
    return true;
  }

  const kinds = new Set(signals.map((signal) => signal.kind));

  return signals.length >= 2 && kinds.size >= 2;
}

function inferConfidence(signals: ComplexStateSignal[]): Finding["confidence"] {
  const totalWeight = signals.reduce((total, signal) => total + signal.weight, 0);

  if (totalWeight >= 6) {
    return "confirmed";
  }

  if (totalWeight >= 4) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  component: ComponentBlock,
  stateDeclarations: StateDeclaration[],
  signals: ComplexStateSignal[],
): string[] {
  const evidence = [
    `Component/hook "${component.name}" has ${stateDeclarations.length} useState value(s) and no reducer boundary.`,
  ];

  for (const signal of signals.slice(0, 6)) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  evidence.push(
    `State values: ${stateDeclarations
      .map((state) => state.stateName)
      .slice(0, RULE_SCORE_16)
      .join(", ")}.`,
  );

  return evidence;
}

function findSetterCalls(source: string, setterNames: Set<string>): string[] {
  const found: string[] = [];

  for (const match of source.matchAll(new RegExp(SETTER_CALL_RE, "g"))) {
    const setterName = match[1];

    if (setterName && setterNames.has(setterName)) {
      found.push(setterName);
    }
  }

  return [...new Set(found)].sort((left, right) => left.localeCompare(right));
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

function reduceStateDeclarations(declarations: StateDeclaration[]): StateDeclaration[] {
  const seen = new Set<string>();
  const reduced: StateDeclaration[] = [];

  for (const declaration of declarations) {
    const key = `${declaration.stateName}:${declaration.setterName}:${declaration.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(declaration);
  }

  return reduced;
}

function reduceSignals(signals: ComplexStateSignal[]): ComplexStateSignal[] {
  const seen = new Set<string>();
  const reduced: ComplexStateSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.setterNames.join("|")}`;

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
  signalKinds: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.componentName,
    String(input.startLine),
    stableHash([...new Set(input.stateNames)].sort().join("|")),
    stableHash([...new Set(input.signalKinds)].sort().join("|")),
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
