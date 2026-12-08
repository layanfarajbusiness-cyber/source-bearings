import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const USE_STATE_TEXT = "use-state";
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

type StateSignal = {
  line: number;
  column: number;
  kind:
    | "use-state"
    | "use-reducer"
    | "zustand"
    | "jotai"
    | "recoil"
    | "redux"
    | "context-state"
    | "unknown";
  stateName: string;
  normalizedName: string;
  statement: string;
  evidence: string;
};

type DuplicateStateGroup = {
  normalizedName: string;
  signals: StateSignal[];
};

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*(?:set[A-Z][A-Za-z0-9_]*|[a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState\s*</;

const USE_STATE_NO_TYPE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*(?:set[A-Z][A-Za-z0-9_]*|[a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState\s*\(/;

const USE_REDUCER_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*(?:dispatch|[a-zA-Z_$][\w$]*)\s*\]\s*=\s*useReducer\s*\(/;

const ZUSTAND_RE =
  /\bconst\s+([a-zA-Z_$][\w$]*)\s*=\s*use[A-Z][A-Za-z0-9_]*Store\s*\(/;

const ATOM_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*set[A-Z][A-Za-z0-9_]*\s*\]\s*=\s*useAtom\s*\(/;

const RECOIL_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*set[A-Z][A-Za-z0-9_]*\s*\]\s*=\s*useRecoilState\s*\(/;

const REDUX_RE =
  /\bconst\s+([a-zA-Z_$][\w$]*)\s*=\s*useSelector\s*\(/;

const CONTEXT_STATE_RE =
  /\bconst\s*\{\s*([^}]+)\s*\}\s*=\s*use[A-Z][A-Za-z0-9_]*(?:Context|Provider|State)\s*\(/;

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]*)\b/;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features)\//i;

const LOW_SIGNAL_STATE_NAMES = new Set([
  "isOpen",
  "open",
  "visible",
  "isVisible",
  "loading",
  "isLoading",
  "error",
  "errors",
  "value",
  "input",
  "query",
  "search",
  "selected",
  "active",
  "expanded",
  "collapsed",
]);

export const c002DuplicateState: QualityRule = {
  id: "R-014",
  name: "Duplicate state",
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

      if (!isUiOrStateFile(filePath)) {
        continue;
      }

      const stateSignals = findStateSignals(source);
      const duplicateGroups = findDuplicateStateGroups(stateSignals);

      for (const group of duplicateGroups) {
        const firstSignal = group.signals[0];

        if (!firstSignal) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: c002DuplicateState.id,
            ruleName: c002DuplicateState.name,
            category: c002DuplicateState.category,
            severity: c002DuplicateState.defaultSeverity,
            confidence: inferConfidence(group, source),
            maturity: c002DuplicateState.maturity,
            filePath,
            startLine: firstSignal.line,
            startColumn: firstSignal.column,
            title: "Similar state appears to be declared more than once",
            problem:
              "This file appears to declare the same or closely related state more than once, which can create competing sources of truth.",
            evidence: buildEvidence(group),
            whyItMatters: c002DuplicateState.docs.whyItMatters,
            recommendation:
              "Keep one source of truth for this state. Derive secondary values when possible, lift the shared state to the nearest owner, or group related state into a reducer/store when transitions belong together.",
            impactAreas: ["maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c002DuplicateState.id,
              filePath,
              normalizedName: group.normalizedName,
              lines: group.signals.map((signal) => signal.line),
            }),
            relatedFiles: [],
            tags: ["state", "duplicate-state", "source-of-truth"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Duplicated state creates multiple sources of truth. When one copy changes and the other does not, UI behavior becomes harder to reason about and harder to test.",
    goodPattern:
      "Keep one owner for each state value, derive dependent values from it, or use a reducer/store when several values change together.",
    badPattern:
      "Declare the same concept in multiple useState/useReducer/store selectors and manually keep them synchronized.",
  },
};

export default c002DuplicateState;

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
  const normalizedPath = filePath.replace(/\\/g, "/");

  return UI_FILE_RE.test(normalizedPath);
}

function findStateSignals(source: string): StateSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: StateSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    collectSingleStateSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: USE_STATE_TEXT,
      pattern: USE_STATE_RE,
      evidence: "useState state declaration detected.",
    });

    collectSingleStateSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: USE_STATE_TEXT,
      pattern: USE_STATE_NO_TYPE_RE,
      evidence: "useState state declaration detected.",
    });

    collectSingleStateSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "use-reducer",
      pattern: USE_REDUCER_RE,
      evidence: "useReducer state declaration detected.",
    });

    collectSingleStateSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "zustand",
      pattern: ZUSTAND_RE,
      evidence: "Store selector state declaration detected.",
    });

    collectSingleStateSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "jotai",
      pattern: ATOM_RE,
      evidence: "Atom state declaration detected.",
    });

    collectSingleStateSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "recoil",
      pattern: RECOIL_RE,
      evidence: "Recoil state declaration detected.",
    });

    collectSingleStateSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "redux",
      pattern: REDUX_RE,
      evidence: "Redux selector state declaration detected.",
    });

    collectContextStateSignals({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
    });
  }

  return reduceSignals(signals);
}

function collectSingleStateSignal(input: {
  signals: StateSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  kind: StateSignal["kind"];
  pattern: RegExp;
  evidence: string;
}): void {
  const match = input.pattern.exec(input.line);
  const stateName = match?.[1];

  if (!stateName || !isUsefulStateName(stateName)) {
    return;
  }

  input.signals.push({
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(stateName) + 1),
    kind: input.kind,
    stateName,
    normalizedName: normalizeStateName(stateName),
    statement: input.line.trim(),
    evidence: input.evidence,
  });
}

function collectContextStateSignals(input: {
  signals: StateSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
}): void {
  const match = CONTEXT_STATE_RE.exec(input.line);
  const destructured = match?.[1];

  if (!destructured) {
    return;
  }

  for (const stateName of parseDestructuredNames(destructured)) {
    if (!isUsefulStateName(stateName)) {
      continue;
    }

    input.signals.push({
      line: input.lineNumber,
      column: Math.max(1, input.rawLine.indexOf(stateName) + 1),
      kind: "context-state",
      stateName,
      normalizedName: normalizeStateName(stateName),
      statement: input.line.trim(),
      evidence: "Context/shared state value detected.",
    });
  }
}

function findDuplicateStateGroups(signals: StateSignal[]): DuplicateStateGroup[] {
  const byName = new Map<string, StateSignal[]>();

  for (const signal of signals) {
    const existing = byName.get(signal.normalizedName) ?? [];
    existing.push(signal);
    byName.set(signal.normalizedName, existing);
  }

  return [...byName.entries()]
    .map(([normalizedName, groupSignals]) => ({
      normalizedName,
      signals: groupSignals,
    }))
    .filter((group) => {
      if (group.signals.length < 2) {
        return false;
      }

      const uniqueLines = new Set(group.signals.map((signal) => signal.line));

      if (uniqueLines.size < 2) {
        return false;
      }

      const uniqueKinds = new Set(group.signals.map((signal) => signal.kind));

      if (uniqueKinds.size >= 2) {
        return true;
      }

      if (!LOW_SIGNAL_STATE_NAMES.has(group.signals[0]?.stateName ?? "")) {
        return true;
      }

      return group.signals.length >= 3;
    })
    .sort((left, right) => right.signals.length - left.signals.length);
}

function inferConfidence(
  group: DuplicateStateGroup,
  source: string,
): Finding["confidence"] {
  const uniqueKinds = new Set(group.signals.map((signal) => signal.kind));
  const componentCount = countComponents(source);

  if (group.signals.length >= 3 || uniqueKinds.size >= 2) {
    return "confirmed";
  }

  if (componentCount >= 2) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(group: DuplicateStateGroup): string[] {
  return [
    `State concept "${group.normalizedName}" appears ${group.signals.length} time(s).`,
    ...group.signals
      .slice(0, 8)
      .map(
        (signal) =>
          `${signal.evidence} "${signal.stateName}" at line ${signal.line}.`,
      ),
  ];
}

function parseDestructuredNames(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*[:=].*$/, "").trim())
    .map((part) => part.replace(/^\.\.\./, "").trim())
    .filter(Boolean);
}

function normalizeStateName(value: string): string {
  return value
    .replace(/^is(?=[A-Z])/, "")
    .replace(/^has(?=[A-Z])/, "")
    .replace(/^can(?=[A-Z])/, "")
    .replace(/^should(?=[A-Z])/, "")
    .replace(/^selected(?=[A-Z])/, "")
    .replace(/^current(?=[A-Z])/, "")
    .replace(/^active(?=[A-Z])/, "")
    .replace(/State$/, "")
    .replace(/Value$/, "")
    .replace(/Data$/, "")
    .replace(/List$/, "")
    .replace(/Items$/, "Item")
    .replace(/s$/, "")
    .toLowerCase();
}

function isUsefulStateName(value: string): boolean {
  return (
    /^[a-zA-Z_$][\w$]*$/.test(value) &&
    !["setState", "dispatch", "props", "children", "className"].includes(value) &&
    normalizeStateName(value).length >= 3
  );
}

function countComponents(source: string): number {
  return source
    .split(/\r?\n/)
    .filter((line) => COMPONENT_DECLARATION_RE.test(line)).length;
}

function reduceSignals(signals: StateSignal[]): StateSignal[] {
  const seen = new Set<string>();
  const reduced: StateSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.stateName}`;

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
  normalizedName: string;
  lines: number[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.normalizedName,
    stableHash(input.lines.join("|")),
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
