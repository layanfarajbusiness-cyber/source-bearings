import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const SUBSCRIPTION_TEXT = "subscription";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_160 = 160;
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

type EffectBlock = {
  startLine: number;
  endLine: number;
  source: string;
};

type StateSetter = {
  name: string;
  line: number;
};

type UnsafeAsyncStateSignal = {
  line: number;
  column: number;
  setterName: string;
  asyncKind:
    | "fetch"
    | "promise"
    | "async-function"
    | "timer"
    | "subscription"
    | "unknown";
  evidence: string;
  statement: string;
};

const USE_STATE_RE =
  /\bconst\s*\[\s*[a-zA-Z_$][\w$]*\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(/;

const USE_REDUCER_RE =
  /\bconst\s*\[\s*[a-zA-Z_$][\w$]*\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useReducer\s*\(/;

const USE_EFFECT_RE = /\buseEffect\s*\(/;

const ASYNC_WORK_PATTERNS: Array<{
  kind: UnsafeAsyncStateSignal["asyncKind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: "fetch",
    pattern: /\bfetch\s*\(|\baxios(?:\.[a-zA-Z]+)?\s*\(|\brequest\s*\(/,
    evidence: "Effect starts request-like async work.",
  },
  {
    kind: "promise",
    pattern: /\.then\s*\(|\.catch\s*\(|\bPromise\.(all|race|allSettled|resolve)\s*\(/,
    evidence: "Effect starts Promise-based async work.",
  },
  {
    kind: "async-function",
    pattern: /\basync\s+function\b|\bconst\s+[a-zA-Z_$][\w$]*\s*=\s*async\s*\(|\bawait\s+/,
    evidence: "Effect uses async/await work.",
  },
  {
    kind: "timer",
    pattern: /\bsetTimeout\s*\(|\bsetInterval\s*\(/,
    evidence: "Effect starts timer-based async work.",
  },
  {
    kind: SUBSCRIPTION_TEXT,
    pattern: /\b(addEventListener|subscribe|onSnapshot|onAuthStateChanged|watch|observe)\s*\(/,
    evidence: "Effect starts subscription/listener work.",
  },
];

const SAFE_CLEANUP_RE =
  /\breturn\s*\(\s*\)\s*=>|\breturn\s+function\b|\bclearTimeout\s*\(|\bclearInterval\s*\(|\bremoveEventListener\s*\(|\.unsubscribe\s*\(|\bunsubscribe\s*\(|\.off\s*\(|\babort\s*\(|\bAbortController\b|\bAbortSignal\b|\bisMounted\b|\bmounted\b|\bcancelled\b|\bcanceled\b|\bignore\b|\bactive\b/;

const SETTER_CALL_SUFFIX_RE = /\s*\(/;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_HOOK_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks)\//i;

export const c007StateUpdateAfterUnmount: QualityRule = {
  id: "R-019",
  name: "State update after unmount",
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

      const setters = findStateSetters(source);

      if (setters.length === 0) {
        continue;
      }

      const effects = findEffectBlocks(source);
      const signals = findUnsafeAsyncStateSignals(effects, setters);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: c007StateUpdateAfterUnmount.id,
            ruleName: c007StateUpdateAfterUnmount.name,
            category: c007StateUpdateAfterUnmount.category,
            severity: c007StateUpdateAfterUnmount.defaultSeverity,
            confidence: inferConfidence(signal),
            maturity: c007StateUpdateAfterUnmount.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Async effect may update state after unmount",
            problem:
              "This effect starts async work and updates component state without a visible cleanup, cancellation, or mounted guard.",
            evidence: buildEvidence(signal),
            whyItMatters: c007StateUpdateAfterUnmount.docs.whyItMatters,
            recommendation:
              "Add a cleanup boundary for the async work. Use AbortController for requests, clear timers, unsubscribe listeners, or guard state updates with a cancellation flag inside the effect cleanup.",
            impactAreas: ["runtime", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c007StateUpdateAfterUnmount.id,
              filePath,
              setterName: signal.setterName,
              line: signal.line,
              asyncKind: signal.asyncKind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["state", "effect", "async", "cleanup"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Async effects can finish after a component has unmounted or after dependencies changed. Without cleanup or cancellation, stale async results may update state at the wrong time and make UI behavior harder to reason about.",
    goodPattern:
      "Cancel requests with AbortController, clear timers, unsubscribe listeners, or guard state updates with a cleanup-controlled flag.",
    badPattern:
      "An effect calls fetch, Promise.then, setTimeout, or a subscription and later calls setState without cleanup or a mounted/cancelled guard.",
  },
};

export default c007StateUpdateAfterUnmount;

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

function findStateSetters(source: string): StateSetter[] {
  const lines = source.split(/\r?\n/);
  const setters: StateSetter[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    const useStateMatch = USE_STATE_RE.exec(line);
    if (useStateMatch?.[1]) {
      setters.push({
        name: useStateMatch[1],
        line: index + 1,
      });
    }

    const reducerMatch = USE_REDUCER_RE.exec(line);
    if (reducerMatch?.[1]) {
      setters.push({
        name: reducerMatch[1],
        line: index + 1,
      });
    }
  }

  return reduceSetters(setters);
}

function findEffectBlocks(source: string): EffectBlock[] {
  const lines = source.split(/\r?\n/);
  const effects: EffectBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    if (!USE_EFFECT_RE.test(line)) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);

    effects.push({
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  return effects;
}

function findUnsafeAsyncStateSignals(
  effects: EffectBlock[],
  setters: StateSetter[],
): UnsafeAsyncStateSignal[] {
  const signals: UnsafeAsyncStateSignal[] = [];

  for (const effect of effects) {
    const asyncKind = detectAsyncKind(effect.source);

    if (!asyncKind) {
      continue;
    }

    if (hasCleanupOrCancellation(effect.source)) {
      continue;
    }

    const setterCalls = findSetterCallsInsideEffect(effect, setters);

    for (const setterCall of setterCalls) {
      signals.push({
        line: setterCall.line,
        column: setterCall.column,
        setterName: setterCall.setterName,
        asyncKind: asyncKind.asyncKind,
        evidence: asyncKind.evidence,
        statement: setterCall.statement,
      });
    }
  }

  return reduceSignals(signals);
}

function detectAsyncKind(
  source: string,
): Pick<UnsafeAsyncStateSignal, "asyncKind" | "evidence"> | undefined {
  for (const pattern of ASYNC_WORK_PATTERNS) {
    if (pattern.pattern.test(source)) {
      return {
        asyncKind: pattern.kind,
        evidence: pattern.evidence,
      };
    }
  }

  return undefined;
}

function hasCleanupOrCancellation(source: string): boolean {
  return SAFE_CLEANUP_RE.test(source);
}

function findSetterCallsInsideEffect(
  effect: EffectBlock,
  setters: StateSetter[],
): Array<{
  line: number;
  column: number;
  setterName: string;
  statement: string;
}> {
  const lines = effect.source.split(/\r?\n/);
  const calls: Array<{
    line: number;
    column: number;
    setterName: string;
    statement: string;
  }> = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const setter of setters) {
      const setterCallRe = new RegExp(
        `\\b${escapeRegExp(setter.name)}${SETTER_CALL_SUFFIX_RE.source}`,
      );

      const matchIndex = line.search(setterCallRe);

      if (matchIndex === -1) {
        continue;
      }

      calls.push({
        line: effect.startLine + index,
        column: Math.max(1, matchIndex + 1),
        setterName: setter.name,
        statement: collectStatement(lines, index),
      });
    }
  }

  return calls;
}

function inferConfidence(signal: UnsafeAsyncStateSignal): Finding["confidence"] {
  if (
    signal.asyncKind === "timer" ||
    signal.asyncKind === SUBSCRIPTION_TEXT ||
    signal.asyncKind === "fetch"
  ) {
    return "confirmed";
  }

  if (signal.asyncKind === "promise" || signal.asyncKind === "async-function") {
    return "likely";
  }

  return "possible";
}

function buildEvidence(signal: UnsafeAsyncStateSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `State update call detected: "${signal.setterName}(...)" without visible cleanup/cancellation.`,
    `Async work pattern: ${signal.asyncKind}.`,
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
      line.includes("});") ||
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
      if (char === "{" || char === "(" || char === "[") {
        depth += 1;
        started = true;
      } else if (char === "}" || char === ")" || char === "]") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0 && line.includes("]")) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_160);
}

function reduceSetters(setters: StateSetter[]): StateSetter[] {
  const seen = new Set<string>();
  const reduced: StateSetter[] = [];

  for (const setter of setters) {
    const key = `${setter.name}:${setter.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(setter);
  }

  return reduced;
}

function reduceSignals(signals: UnsafeAsyncStateSignal[]): UnsafeAsyncStateSignal[] {
  const seen = new Set<string>();
  const reduced: UnsafeAsyncStateSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.setterName}:${signal.asyncKind}:${signal.line}`;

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
  setterName: string;
  line: number;
  asyncKind: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.setterName,
    input.asyncKind,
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
