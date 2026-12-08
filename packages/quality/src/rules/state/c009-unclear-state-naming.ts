import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const AMBIGUOUS_COLLECTION_TEXT = "ambiguous-collection";
const AMBIGUOUS_BOOLEAN_TEXT = "ambiguous-boolean";
const MISMATCHED_SETTER_TEXT = "mismatched-setter";
const ABBREVIATED_NAME_TEXT = "abbreviated-name";
const OVERLOADED_NAME_TEXT = "overloaded-name";

const GENERIC_NAME = "generic-name";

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

type StateNameSignal = {
  line: number;
  column: number;
  stateName: string;
  setterName?: string;
  kind:
    | "generic-name"
    | "ambiguous-boolean"
    | "ambiguous-collection"
    | "mismatched-setter"
    | "unclear-status"
    | "unclear-data"
    | "overloaded-name"
    | "abbreviated-name"
    | "unknown";
  statement: string;
  evidence: string;
};

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<([^>]+)>)?\s*\(([\s\S]*?)\)/;

const USE_REDUCER_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useReducer\s*\(/;

const STORE_SELECTOR_RE =
  /\bconst\s+(?:\{([^}]+)\}|([a-zA-Z_$][\w$]*))\s*=\s*use[A-Z][A-Za-z0-9_]*Store\s*\(/;

const CONTEXT_DESTRUCTURE_RE =
  /\bconst\s*\{\s*([^}]+)\s*\}\s*=\s*use[A-Z][A-Za-z0-9_]*(?:Context|Provider|State)\s*\(/;

const GENERIC_NAMES = new Set([
  "data",
  "value",
  "values",
  "item",
  "items",
  "result",
  "results",
  "response",
  "payload",
  "state",
  "info",
  "details",
  "object",
  "list",
  "array",
  "thing",
  "stuff",
]);

const GENERIC_WITH_ALLOWED_CONTEXT = new Set([
  "error",
  "errors",
  "loading",
  "isLoading",
]);

const ABBREVIATED_NAME_RE =
  /^(cfg|conf|tmp|val|res|resp|usr|org|qty|num|idx|arr|obj|ctx|evt|msg|err)$/i;

const BOOLEAN_INITIALIZER_RE =
  /\b(true|false)\b|Boolean\s*\(|!!|===|!==|>=|<=|>|<|&&|\|\|/;

const COLLECTION_INITIALIZER_RE =
  /^\s*\[\s*\]|\bArray<|\[\]\s*$/;

const OBJECT_INITIALIZER_RE =
  /^\s*\{\s*\}|Record<|object/i;

const STATUS_NAME_RE = /\b(status|state|mode|phase|step)\b/i;

const UNCLEAR_STATUS_INITIALIZER_RE =
  /["'`](pending|active|inactive|done|open|closed|draft|ready|idle|loading|success|error)["'`]/i;

const GOOD_BOOLEAN_PREFIX_RE = /^(is|has|can|should|will|did|does|show|hide|allow|enable|disable)[A-Z_]/;

const GOOD_COLLECTION_SUFFIX_RE =
  /(List|Items|Rows|Options|Results|Records|Entries|Users|Orders|Products|Files|Messages)$/;

const GOOD_DATA_NAME_RE =
  /(User|Order|Product|Customer|Invoice|Profile|Session|Workspace|Project|Settings|Config|Form|Draft|Message|File|Record|Entity|Response|Result|Payload|Details|Summary)$/;

const OVERLOADED_NAME_RE =
  /^(data|state|value|result|response|payload)(List|Map|Object|State|Data|Value)?$/i;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_STATE_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks|state|stores)\//i;

export const c009UnclearStateNaming: QualityRule = {
  id: "R-021",
  name: "Unclear state naming",
  category: "state",
  defaultSeverity: "info",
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

      if (!isUiOrStateFile(filePath)) {
        continue;
      }

      const signals = findStateNameSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: c009UnclearStateNaming.id,
            ruleName: c009UnclearStateNaming.name,
            category: c009UnclearStateNaming.category,
            severity: c009UnclearStateNaming.defaultSeverity,
            confidence: inferConfidence(signal),
            maturity: c009UnclearStateNaming.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "State name does not clearly explain its purpose",
            problem:
              "This state name is generic, ambiguous, overloaded, or does not match the setter/update name clearly enough.",
            evidence: buildEvidence(signal),
            whyItMatters: c009UnclearStateNaming.docs.whyItMatters,
            recommendation:
              "Rename state to describe the actual domain concept and expected shape. Prefer names like selectedUserId, isCheckoutOpen, invoiceRows, currentWorkspace, or uploadStatus.",
            impactAreas: ["maintainability", "developer-experience", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c009UnclearStateNaming.id,
              filePath,
              stateName: signal.stateName,
              line: signal.line,
              kind: signal.kind,
            }),
            relatedFiles: [],
            tags: ["state", "naming", "readability"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "State names become part of the mental model of the component. Unclear names make state ownership, expected shape, and transitions harder to understand, review, and test.",
    goodPattern:
      "Use names that reveal the domain and shape, such as selectedUserId, isModalOpen, invoiceItems, uploadStatus, or currentWorkspace.",
    badPattern:
      "Use vague names such as data, value, state, result, temp, list, or status when the state actually has a specific business or UI meaning.",
  },
};

export default c009UnclearStateNaming;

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

function findStateNameSignals(source: string): StateNameSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: StateNameSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const statement = collectStatement(lines, index);

    collectUseStateSignals({
      signals,
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
    });

    collectUseReducerSignals({
      signals,
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
    });

    collectDestructureSignals({
      signals,
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
      pattern: STORE_SELECTOR_RE,
      evidence: "Store-selected state name is unclear.",
    });

    collectDestructureSignals({
      signals,
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
      pattern: CONTEXT_DESTRUCTURE_RE,
      evidence: "Context state name is unclear.",
    });
  }

  return reduceSignals(signals);
}

function collectUseStateSignals(input: {
  signals: StateNameSignal[];
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
}): void {
  const match = USE_STATE_RE.exec(input.statement);

  if (!match?.[1]) {
    return;
  }

  const stateName = match[1];
  const setterName = match[2];
  const typeHint = match[3] ?? "";
  const initializer = match[4] ?? "";

  const signal = classifyStateName({
    stateName,
    setterName,
    typeHint,
    initializer,
    statement: input.statement,
    lineNumber: input.lineNumber,
    rawLine: input.rawLine,
  });

  if (signal) {
    input.signals.push(signal);
  }
}

function collectUseReducerSignals(input: {
  signals: StateNameSignal[];
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
}): void {
  const match = USE_REDUCER_RE.exec(input.line);

  if (!match?.[1]) {
    return;
  }

  const stateName = match[1];
  const setterName = match[2];

  if (stateName === "state" || stateName === "data" || stateName === "value") {
    input.signals.push({
      line: input.lineNumber,
      column: Math.max(1, input.rawLine.indexOf(stateName) + 1),
      stateName,
      setterName,
      kind: GENERIC_NAME,
      statement: input.statement,
      evidence: `Reducer state name "${stateName}" is too generic for a state owner.`,
    });
  }
}

function collectDestructureSignals(input: {
  signals: StateNameSignal[];
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
  pattern: RegExp;
  evidence: string;
}): void {
  const match = input.pattern.exec(input.line);
  const destructured = match?.[1];
  const singleName = match?.[2];

  const names = destructured
    ? parseDestructuredNames(destructured)
    : [singleName].filter((name): name is string => Boolean(name));

  for (const name of names) {
    const signal = classifyStandaloneStateName({
      stateName: name,
      statement: input.statement,
      lineNumber: input.lineNumber,
      rawLine: input.rawLine,
      evidence: input.evidence,
    });

    if (signal) {
      input.signals.push(signal);
    }
  }
}

function classifyStateName(input: {
  stateName: string;
  setterName?: string;
  typeHint: string;
  initializer: string;
  statement: string;
  lineNumber: number;
  rawLine: string;
}): StateNameSignal | undefined {
  const base = {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.stateName) + 1),
    stateName: input.stateName,
    setterName: input.setterName,
    statement: input.statement,
  };

  if (!isUsefulStateName(input.stateName)) {
    return undefined;
  }

  if (hasMismatchedSetter(input.stateName, input.setterName)) {
    return {
      ...base,
      kind: MISMATCHED_SETTER_TEXT,
      evidence: `Setter "${input.setterName}" does not clearly match state "${input.stateName}".`,
    };
  }

  if (GENERIC_NAMES.has(input.stateName) && !hasHelpfulTypeOrContext(input)) {
    return {
      ...base,
      kind: GENERIC_NAME,
      evidence: `State name "${input.stateName}" is too generic.`,
    };
  }

  if (OVERLOADED_NAME_RE.test(input.stateName)) {
    return {
      ...base,
      kind: OVERLOADED_NAME_TEXT,
      evidence: `State name "${input.stateName}" is overloaded and does not reveal the domain concept.`,
    };
  }

  if (ABBREVIATED_NAME_RE.test(input.stateName)) {
    return {
      ...base,
      kind: ABBREVIATED_NAME_TEXT,
      evidence: `State name "${input.stateName}" is abbreviated and unclear.`,
    };
  }

  if (
    BOOLEAN_INITIALIZER_RE.test(input.initializer) &&
    !GOOD_BOOLEAN_PREFIX_RE.test(input.stateName) &&
    !GENERIC_WITH_ALLOWED_CONTEXT.has(input.stateName)
  ) {
    return {
      ...base,
      kind: AMBIGUOUS_BOOLEAN_TEXT,
      evidence: `Boolean-like state "${input.stateName}" should usually read as a clear yes/no condition.`,
    };
  }

  if (
    COLLECTION_INITIALIZER_RE.test(input.initializer) &&
    !GOOD_COLLECTION_SUFFIX_RE.test(input.stateName) &&
    !GENERIC_WITH_ALLOWED_CONTEXT.has(input.stateName)
  ) {
    return {
      ...base,
      kind: AMBIGUOUS_COLLECTION_TEXT,
      evidence: `Collection-like state "${input.stateName}" does not reveal what the collection contains.`,
    };
  }

  if (
    OBJECT_INITIALIZER_RE.test(input.initializer) &&
    !GOOD_DATA_NAME_RE.test(input.stateName) &&
    GENERIC_NAMES.has(input.stateName)
  ) {
    return {
      ...base,
      kind: "unclear-data",
      evidence: `Object-like state "${input.stateName}" does not reveal its domain shape.`,
    };
  }

  if (
    STATUS_NAME_RE.test(input.stateName) &&
    UNCLEAR_STATUS_INITIALIZER_RE.test(input.initializer) &&
    !/upload|payment|order|invoice|auth|request|submission|sync|job|workflow/i.test(
      input.stateName,
    )
  ) {
    return {
      ...base,
      kind: "unclear-status",
      evidence: `Status-like state "${input.stateName}" does not reveal which workflow it belongs to.`,
    };
  }

  return undefined;
}

function classifyStandaloneStateName(input: {
  stateName: string;
  statement: string;
  lineNumber: number;
  rawLine: string;
  evidence: string;
}): StateNameSignal | undefined {
  if (!isUsefulStateName(input.stateName)) {
    return undefined;
  }

  if (
    !GENERIC_NAMES.has(input.stateName) &&
    !ABBREVIATED_NAME_RE.test(input.stateName) &&
    !OVERLOADED_NAME_RE.test(input.stateName)
  ) {
    return undefined;
  }

  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.stateName) + 1),
    stateName: input.stateName,
    kind: ABBREVIATED_NAME_RE.test(input.stateName)
      ? ABBREVIATED_NAME_TEXT
      : OVERLOADED_NAME_RE.test(input.stateName)
        ? OVERLOADED_NAME_TEXT
        : GENERIC_NAME,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function hasMismatchedSetter(
  stateName: string,
  setterName: string | undefined,
): boolean {
  if (!setterName || !setterName.startsWith("set")) {
    return false;
  }

  const expectedSetter = `set${stateName.charAt(0).toUpperCase()}${stateName.slice(1)}`;

  return setterName !== expectedSetter;
}

function hasHelpfulTypeOrContext(input: {
  stateName: string;
  typeHint: string;
  initializer: string;
  statement: string;
}): boolean {
  const combined = `${input.typeHint} ${input.initializer} ${input.statement}`;

  return (
    /\b(User|Order|Product|Customer|Invoice|Profile|Session|Workspace|Project|Form|Settings|Message|File|Record|Entity|DTO|Dto)\b/.test(
      combined,
    ) ||
    /as\s+[A-Z][A-Za-z0-9_]*/.test(combined)
  );
}

function parseDestructuredNames(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*[:=].*$/, "").trim())
    .map((part) => part.replace(/^\.\.\./, "").trim())
    .filter(Boolean);
}

function inferConfidence(signal: StateNameSignal): Finding["confidence"] {
  if (signal.kind === MISMATCHED_SETTER_TEXT || signal.kind === GENERIC_NAME) {
    return "confirmed";
  }

  if (
    signal.kind === AMBIGUOUS_BOOLEAN_TEXT ||
    signal.kind === AMBIGUOUS_COLLECTION_TEXT ||
    signal.kind === OVERLOADED_NAME_TEXT
  ) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(signal: StateNameSignal): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    `State candidate: "${signal.stateName}".`,
    `Naming issue: ${signal.kind}.`,
  ];

  if (signal.setterName) {
    evidence.push(`Setter/update name: "${signal.setterName}".`);
  }

  return evidence;
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 6);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (line.includes(";") || line.includes(")") || line.trim() === "}") {
      break;
    }
  }

  return collected.join("\n").trim();
}

function isUsefulStateName(value: string): boolean {
  return (
    /^[a-zA-Z_$][\w$]*$/.test(value) &&
    !["children", "className", "style", "key", "ref", "dispatch"].includes(value)
  );
}

function reduceSignals(signals: StateNameSignal[]): StateNameSignal[] {
  const seen = new Set<string>();
  const reduced: StateNameSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.stateName}:${signal.line}`;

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
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.stateName,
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
