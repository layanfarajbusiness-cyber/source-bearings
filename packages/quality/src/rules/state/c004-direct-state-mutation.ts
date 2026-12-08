import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const PROPERTY_ASSIGNMENT_TEXT = "property-assignment";
const ARRAY_SORT_REVERSE_TEXT = "array-sort-reverse";
const INDEX_ASSIGNMENT_TEXT = "index-assignment";
const MUTATING_METHOD_TEXT = "mutating-method";
const OBJECT_ASSIGN_TEXT = "object-assign";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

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

type StateDeclaration = {
  line: number;
  column: number;
  stateName: string;
  setterName?: string;
  kind: "use-state" | "use-reducer" | "store-selector" | "context-state";
};

type MutationSignal = {
  line: number;
  column: number;
  stateName: string;
  kind:
    | "property-assignment"
    | "index-assignment"
    | "mutating-method"
    | "delete-property"
    | "increment"
    | "object-assign"
    | "array-sort-reverse";
  statement: string;
  evidence: string;
};

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(/;

const USE_REDUCER_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*(?:dispatch|[a-zA-Z_$][\w$]*)\s*\]\s*=\s*useReducer\s*\(/;

const STORE_SELECTOR_RE =
  /\bconst\s+([a-zA-Z_$][\w$]*)\s*=\s*use[A-Z][A-Za-z0-9_]*Store\s*\(/;

const CONTEXT_DESTRUCTURE_RE =
  /\bconst\s*\{\s*([^}]+)\s*\}\s*=\s*use[A-Z][A-Za-z0-9_]*(?:Context|Provider|State)\s*\(/;

const MUTATING_METHODS = [
  "push",
  "pop",
  "shift",
  "unshift",
  "splice",
  "sort",
  "reverse",
  "copyWithin",
  "fill",
];

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_STATE_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks|state|stores)\//i;

export const c004DirectStateMutation: QualityRule = {
  id: "R-016",
  name: "Direct state mutation",
  category: "state",
  defaultSeverity: "critical",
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

      if (!isUiOrStateFile(filePath)) {
        continue;
      }

      const stateDeclarations = findStateDeclarations(source);

      if (stateDeclarations.length === 0) {
        continue;
      }

      const mutationSignals = findDirectMutationSignals(source, stateDeclarations);

      for (const signal of mutationSignals) {
        findings.push(
          createFinding({
            ruleId: c004DirectStateMutation.id,
            ruleName: c004DirectStateMutation.name,
            category: c004DirectStateMutation.category,
            severity: c004DirectStateMutation.defaultSeverity,
            confidence: inferConfidence(signal),
            maturity: c004DirectStateMutation.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "State appears to be mutated directly",
            problem:
              "This file appears to mutate a state value directly instead of creating a new value through the setter, reducer, or store action.",
            evidence: buildEvidence(signal),
            whyItMatters: c004DirectStateMutation.docs.whyItMatters,
            recommendation:
              "Create a new array/object before updating state. Use the setter, reducer dispatch, or store action with immutable update patterns such as map, filter, spread, or structuredClone where appropriate.",
            impactAreas: ["maintainability", "testability", "runtime"],
            dedupeKey: buildDedupeKey({
              ruleId: c004DirectStateMutation.id,
              filePath,
              stateName: signal.stateName,
              line: signal.line,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["state", "mutation", "immutability"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "React and most state patterns depend on replacing state with a new value. Direct mutation can leave the UI stale, hide changes from memoized logic, and make state transitions harder to test.",
    goodPattern:
      "Use immutable updates such as setItems(items.map(...)), setItems([...items, item]), setUser({ ...user, name }), or reducer actions.",
    badPattern:
      "Mutating state directly with items.push(...), user.name = value, items[index] = value, delete user.name, or Object.assign(state, patch).",
  },
};

export default c004DirectStateMutation;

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

function isUiOrStateFile(filePath: string): boolean {
  return UI_OR_STATE_FILE_RE.test(filePath.replace(/\\/g, "/"));
}

function findStateDeclarations(source: string): StateDeclaration[] {
  const lines = source.split(/\r?\n/);
  const declarations: StateDeclaration[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    const useStateMatch = USE_STATE_RE.exec(line);
    if (useStateMatch?.[1]) {
      declarations.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(useStateMatch[1]) + 1),
        stateName: useStateMatch[1],
        setterName: useStateMatch[2],
        kind: "use-state",
      });
    }

    const useReducerMatch = USE_REDUCER_RE.exec(line);
    if (useReducerMatch?.[1]) {
      declarations.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(useReducerMatch[1]) + 1),
        stateName: useReducerMatch[1],
        kind: "use-reducer",
      });
    }

    const storeSelectorMatch = STORE_SELECTOR_RE.exec(line);
    if (storeSelectorMatch?.[1]) {
      declarations.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(storeSelectorMatch[1]) + 1),
        stateName: storeSelectorMatch[1],
        kind: "store-selector",
      });
    }

    const contextMatch = CONTEXT_DESTRUCTURE_RE.exec(line);
    const contextValues = contextMatch?.[1];

    if (contextValues) {
      for (const stateName of parseDestructuredNames(contextValues)) {
        declarations.push({
          line: index + 1,
          column: Math.max(1, rawLine.indexOf(stateName) + 1),
          stateName,
          kind: "context-state",
        });
      }
    }
  }

  return reduceStateDeclarations(declarations);
}

function findDirectMutationSignals(
  source: string,
  declarations: StateDeclaration[],
): MutationSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: MutationSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (isStateDeclarationLine(line)) {
      continue;
    }

    for (const declaration of declarations) {
      if (!isUsefulStateName(declaration.stateName)) {
        continue;
      }

      const mutation = detectMutationForState({
        stateName: declaration.stateName,
        line,
        rawLine,
        lineNumber: index + 1,
      });

      if (mutation) {
        signals.push(mutation);
      }
    }
  }

  return reduceSignals(signals);
}

function detectMutationForState(input: {
  stateName: string;
  line: string;
  rawLine: string;
  lineNumber: number;
}): MutationSignal | undefined {
  const state = escapeRegExp(input.stateName);

  const propertyAssignmentRe = new RegExp(
    `\\b${state}\\s*\\.\\s*[a-zA-Z_$][\\w$]*\\s*(?:=|\\+=|-=|\\*=|\\/=)`,
  );

  const indexAssignmentRe = new RegExp(
    `\\b${state}\\s*\$begin:math:display$\[\^\\$end:math:display$]+\\]\\s*(?:=|\\+=|-=|\\*=|\\/=)`,
  );

  const mutatingMethodRe = new RegExp(
    `\\b${state}\\s*\\.\\s*(${MUTATING_METHODS.join("|")})\\s*\\(`,
  );

  const deletePropertyRe = new RegExp(
    `\\bdelete\\s+${state}\\s*(?:\\.|\\[)`,
  );

  const incrementRe = new RegExp(
    `(?:\\+\\+|--)\\s*${state}\\b|\\b${state}\\s*(?:\\+\\+|--)`,
  );

  const objectAssignRe = new RegExp(
    `\\bObject\\.assign\\s*\\(\\s*${state}\\s*,`,
  );

  const arraySortReverseRe = new RegExp(
    `\\b${state}\\s*\\.\\s*(sort|reverse)\\s*\\(`,
  );

  if (propertyAssignmentRe.test(input.line)) {
    return createSignal(input, PROPERTY_ASSIGNMENT_TEXT, "State object property is assigned directly.");
  }

  if (indexAssignmentRe.test(input.line)) {
    return createSignal(input, INDEX_ASSIGNMENT_TEXT, "State array/object index is assigned directly.");
  }

  if (mutatingMethodRe.test(input.line)) {
    const method = mutatingMethodRe.exec(input.line)?.[1] ?? "mutating method";

    return createSignal(
      input,
      method === "sort" || method === "reverse" ? ARRAY_SORT_REVERSE_TEXT : MUTATING_METHOD_TEXT,
      `State value is changed with mutating method "${method}".`,
    );
  }

  if (deletePropertyRe.test(input.line)) {
    return createSignal(input, "delete-property", "State property is deleted directly.");
  }

  if (incrementRe.test(input.line)) {
    return createSignal(input, "increment", "State value is incremented/decremented directly.");
  }

  if (objectAssignRe.test(input.line)) {
    return createSignal(input, OBJECT_ASSIGN_TEXT, "Object.assign mutates the state object directly.");
  }

  if (arraySortReverseRe.test(input.line)) {
    return createSignal(input, ARRAY_SORT_REVERSE_TEXT, "State array is sorted/reversed in place.");
  }

  return undefined;
}

function createSignal(
  input: {
    stateName: string;
    line: string;
    rawLine: string;
    lineNumber: number;
  },
  kind: MutationSignal["kind"],
  evidence: string,
): MutationSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.stateName) + 1),
    stateName: input.stateName,
    kind,
    statement: input.line.trim(),
    evidence,
  };
}

function inferConfidence(signal: MutationSignal): Finding["confidence"] {
  if (
    signal.kind === PROPERTY_ASSIGNMENT_TEXT ||
    signal.kind === INDEX_ASSIGNMENT_TEXT ||
    signal.kind === MUTATING_METHOD_TEXT ||
    signal.kind === OBJECT_ASSIGN_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: MutationSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `State candidate: "${signal.stateName}".`,
    `Mutation pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function parseDestructuredNames(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*[:=].*$/, "").trim())
    .map((part) => part.replace(/^\.\.\./, "").trim())
    .filter(isUsefulStateName);
}

function isStateDeclarationLine(line: string): boolean {
  return (
    USE_STATE_RE.test(line) ||
    USE_REDUCER_RE.test(line) ||
    STORE_SELECTOR_RE.test(line) ||
    CONTEXT_DESTRUCTURE_RE.test(line)
  );
}

function isUsefulStateName(value: string): boolean {
  return (
    /^[a-zA-Z_$][\w$]*$/.test(value) &&
    ![
      "props",
      "children",
      "className",
      "style",
      "state",
      "setState",
      "dispatch",
      "data",
      "result",
      "response",
    ].includes(value) &&
    value.length >= 3
  );
}

function reduceStateDeclarations(
  declarations: StateDeclaration[],
): StateDeclaration[] {
  const seen = new Set<string>();
  const reduced: StateDeclaration[] = [];

  for (const declaration of declarations) {
    const key = `${declaration.kind}:${declaration.stateName}:${declaration.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(declaration);
  }

  return reduced;
}

function reduceSignals(signals: MutationSignal[]): MutationSignal[] {
  const seen = new Set<string>();
  const reduced: MutationSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.stateName}:${signal.kind}:${signal.line}`;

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
  stateName: string;
  line: number;
  kind: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.stateName,
    input.kind,
    String(input.line),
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

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
