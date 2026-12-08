import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const LOCAL_STATE_TEXT = "local-state";
const QUERY_CACHE_TEXT = "query-cache";
const STORE_STATE_TEXT = "store-state";
const URL_STATE_TEXT = "url-state";
const STORAGE_STATE = "storage-state";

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

type TruthSourceKind =
  | "local-state"
  | "reducer-state"
  | "context-state"
  | "store-state"
  | "url-state"
  | "storage-state"
  | "query-cache"
  | "server-data"
  | "prop"
  | "unknown";

type TruthSourceSignal = {
  line: number;
  column: number;
  kind: TruthSourceKind;
  name: string;
  normalizedName: string;
  statement: string;
  evidence: string;
};

type TruthConflictGroup = {
  normalizedName: string;
  signals: TruthSourceSignal[];
};

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(/;

const USE_REDUCER_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*(?:dispatch|[a-zA-Z_$][\w$]*)\s*\]\s*=\s*useReducer\s*\(/;

const CONTEXT_DESTRUCTURE_RE =
  /\bconst\s*\{\s*([^}]+)\s*\}\s*=\s*use[A-Z][A-Za-z0-9_]*(?:Context|Provider|State)\s*\(/;

const STORE_SELECTOR_RE =
  /\bconst\s+(?:\{([^}]+)\}|([a-zA-Z_$][\w$]*))\s*=\s*use[A-Z][A-Za-z0-9_]*Store\s*\(/;

const URL_STATE_RE =
  /\bconst\s+(?:\[[^\]]*([a-zA-Z_$][\w$]*)[^\]]*\]|\{([^}]+)\}|([a-zA-Z_$][\w$]*))\s*=\s*(?:useSearchParams|useParams|useRouter|usePathname|new\s+URLSearchParams)\s*\(/;

const STORAGE_STATE_RE =
  /\b(?:localStorage|sessionStorage)\s*\.\s*(?:getItem|setItem)\s*\(\s*["'`]([^"'`]+)["'`]/;

const QUERY_CACHE_RE =
  /\bconst\s+(?:\{[^}]*data\s*:\s*([a-zA-Z_$][\w$]*)[^}]*\}|([a-zA-Z_$][\w$]*))\s*=\s*(?:useQuery|useSWR|useInfiniteQuery)\s*\(/;

const SERVER_DATA_RE =
  /\bconst\s+([a-zA-Z_$][\w$]*)\s*=\s*await\s+(?:fetch|axios|request|db\.|prisma\.|repository\.|service\.)/;

const PROP_DESTRUCTURE_RE =
  /^\s*(?:export\s+)?(?:function|const)\s+[A-Z][A-Za-z0-9_]*\s*(?:=\s*)?\(?\s*\{([^}]*)\}/;

const PROP_OBJECT_RE =
  /^\s*(?:export\s+)?function\s+[A-Z][A-Za-z0-9_]*\s*\(\s*([a-zA-Z_$][\w$]*)\s*\)/;

const PROP_ACCESS_RE_TEMPLATE = "\\b__PROP_OBJECT__\\.([a-zA-Z_$][\\w$]*)\\b";

const SYNC_EFFECT_RE =
  /\buseEffect\s*\([\s\S]{0,700}(set[A-Z][A-Za-z0-9_]*|localStorage\.setItem|sessionStorage\.setItem|router\.(push|replace)|setSearchParams)[\s\S]{0,700}\[/;

const LOW_SIGNAL_NAMES = new Set([
  "id",
  "key",
  "value",
  "values",
  "data",
  "result",
  "response",
  "error",
  "errors",
  "loading",
  "isLoading",
  "open",
  "isOpen",
  "visible",
  "isVisible",
  "className",
  "children",
  "style",
]);

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_STATE_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks|state|stores)\//i;

export const c008MultipleSourcesOfTruth: QualityRule = {
  id: "R-020",
  name: "Multiple sources of truth",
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

      const signals = findTruthSourceSignals(source);
      const conflictGroups = findTruthConflictGroups(signals, source);

      for (const group of conflictGroups) {
        const firstSignal = group.signals[0];

        if (!firstSignal) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: c008MultipleSourcesOfTruth.id,
            ruleName: c008MultipleSourcesOfTruth.name,
            category: c008MultipleSourcesOfTruth.category,
            severity: c008MultipleSourcesOfTruth.defaultSeverity,
            confidence: inferConfidence(group, source),
            maturity: c008MultipleSourcesOfTruth.maturity,
            filePath,
            startLine: firstSignal.line,
            startColumn: firstSignal.column,
            title: "State appears to have multiple sources of truth",
            problem:
              "This file appears to keep the same data concept in more than one state/source boundary, such as props, local state, URL state, storage, store state, or query/cache data.",
            evidence: buildEvidence(group, source),
            whyItMatters: c008MultipleSourcesOfTruth.docs.whyItMatters,
            recommendation:
              "Choose one owner for this data. Keep the source value in one place, derive secondary values, and synchronize only at explicit boundaries such as URL hydration or persistence adapters.",
            impactAreas: ["architecture", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c008MultipleSourcesOfTruth.id,
              filePath,
              normalizedName: group.normalizedName,
              sources: group.signals.map((signal) => signal.kind),
              lines: group.signals.map((signal) => signal.line),
            }),
            relatedFiles: [],
            tags: ["state", "source-of-truth", "state-ownership"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Multiple sources of truth make UI state difficult to reason about. When the same concept is stored in props, local state, URL state, cache, storage, or a global store, one copy can drift from another and create stale behavior.",
    goodPattern:
      "Pick a single owner for each data concept, then derive display values or persist/sync through clear adapters.",
    badPattern:
      "The same user, filter, selected item, workspace, cart, settings, or remote entity list is stored in local state and also read from props, URL, storage, query cache, or a global store.",
  },
};

export default c008MultipleSourcesOfTruth;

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

function findTruthSourceSignals(source: string): TruthSourceSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: TruthSourceSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const statement = collectStatement(lines, index);

    collectSingleNameSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: LOCAL_STATE_TEXT,
      pattern: USE_STATE_RE,
      statement,
      evidence: "Local useState value detected.",
    });

    collectSingleNameSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "reducer-state",
      pattern: USE_REDUCER_RE,
      statement,
      evidence: "Reducer state value detected.",
    });

    collectStoreSignals({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      statement,
    });

    collectDestructureSignals({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "context-state",
      pattern: CONTEXT_DESTRUCTURE_RE,
      statement,
      evidence: "Context state value detected.",
    });

    collectUrlSignals({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      statement,
    });

    collectStorageSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      statement,
    });

    collectQueryCacheSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      statement,
    });

    collectSingleNameSignal({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      kind: "server-data",
      pattern: SERVER_DATA_RE,
      statement,
      evidence: "Server/data-layer value detected.",
    });

    collectPropSignals({
      signals,
      line,
      rawLine,
      lineNumber: index + 1,
      statement,
      fullSource: source,
    });
  }

  return reduceSignals(signals);
}

function collectSingleNameSignal(input: {
  signals: TruthSourceSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  kind: TruthSourceKind;
  pattern: RegExp;
  statement: string;
  evidence: string;
}): void {
  const match = input.pattern.exec(input.line);
  const name = match?.[1];

  if (!isUsefulName(name)) {
    return;
  }

  input.signals.push({
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(name) + 1),
    kind: input.kind,
    name,
    normalizedName: normalizeTruthName(name),
    statement: input.statement,
    evidence: input.evidence,
  });
}

function collectDestructureSignals(input: {
  signals: TruthSourceSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  kind: TruthSourceKind;
  pattern: RegExp;
  statement: string;
  evidence: string;
}): void {
  const match = input.pattern.exec(input.line);
  const names = match?.[1] ? parseDestructuredNames(match[1]) : [];

  for (const name of names) {
    if (!isUsefulName(name)) {
      continue;
    }

    input.signals.push({
      line: input.lineNumber,
      column: Math.max(1, input.rawLine.indexOf(name) + 1),
      kind: input.kind,
      name,
      normalizedName: normalizeTruthName(name),
      statement: input.statement,
      evidence: input.evidence,
    });
  }
}

function collectStoreSignals(input: {
  signals: TruthSourceSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  statement: string;
}): void {
  const match = STORE_SELECTOR_RE.exec(input.line);

  if (!match) {
    return;
  }

  const destructured = match[1];
  const singleName = match[2];

  const names = destructured ? parseDestructuredNames(destructured) : [singleName].filter(Boolean);

  for (const name of names) {
    if (!isUsefulName(name)) {
      continue;
    }

    input.signals.push({
      line: input.lineNumber,
      column: Math.max(1, input.rawLine.indexOf(name) + 1),
      kind: STORE_STATE_TEXT,
      name,
      normalizedName: normalizeTruthName(name),
      statement: input.statement,
      evidence: "Global/store state value detected.",
    });
  }
}

function collectUrlSignals(input: {
  signals: TruthSourceSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  statement: string;
}): void {
  const match = URL_STATE_RE.exec(input.line);
  const destructured = match?.[2];
  const name = match?.[1] ?? match?.[3];

  const names = destructured ? parseDestructuredNames(destructured) : [name].filter(Boolean);

  for (const candidate of names) {
    if (!isUsefulName(candidate)) {
      continue;
    }

    input.signals.push({
      line: input.lineNumber,
      column: Math.max(1, input.rawLine.indexOf(candidate) + 1),
      kind: URL_STATE_TEXT,
      name: candidate,
      normalizedName: normalizeTruthName(candidate),
      statement: input.statement,
      evidence: "URL/router/search-params state value detected.",
    });
  }
}

function collectStorageSignal(input: {
  signals: TruthSourceSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  statement: string;
}): void {
  const match = STORAGE_STATE_RE.exec(input.line);
  const keyName = match?.[1];

  if (!isUsefulName(keyName)) {
    return;
  }

  input.signals.push({
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(keyName) + 1),
    kind: STORAGE_STATE,
    name: keyName,
    normalizedName: normalizeTruthName(keyName),
    statement: input.statement,
    evidence: "Browser storage value detected.",
  });
}

function collectQueryCacheSignal(input: {
  signals: TruthSourceSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  statement: string;
}): void {
  const match = QUERY_CACHE_RE.exec(input.line);
  const name = match?.[1] ?? match?.[2];

  if (!isUsefulName(name)) {
    return;
  }

  input.signals.push({
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(name) + 1),
    kind: QUERY_CACHE_TEXT,
    name,
    normalizedName: normalizeTruthName(name),
    statement: input.statement,
    evidence: "Query/cache data value detected.",
  });
}

function collectPropSignals(input: {
  signals: TruthSourceSignal[];
  line: string;
  rawLine: string;
  lineNumber: number;
  statement: string;
  fullSource: string;
}): void {
  const destructureMatch = PROP_DESTRUCTURE_RE.exec(input.line);

  if (destructureMatch?.[1]) {
    for (const name of parseDestructuredNames(destructureMatch[1])) {
      if (!isUsefulName(name)) {
        continue;
      }

      input.signals.push({
        line: input.lineNumber,
        column: Math.max(1, input.rawLine.indexOf(name) + 1),
        kind: "prop",
        name,
        normalizedName: normalizeTruthName(name),
        statement: input.statement,
        evidence: "Prop value detected.",
      });
    }
  }

  const propObjectMatch = PROP_OBJECT_RE.exec(input.line);
  const propObjectName = propObjectMatch?.[1];

  if (!propObjectName) {
    return;
  }

  const propAccessRe = new RegExp(
    PROP_ACCESS_RE_TEMPLATE.replace("__PROP_OBJECT__", escapeRegExp(propObjectName)),
    "g",
  );

  for (const match of input.fullSource.matchAll(propAccessRe)) {
    const name = match[1];

    if (!isUsefulName(name)) {
      continue;
    }

    input.signals.push({
      line: input.lineNumber,
      column: Math.max(1, input.rawLine.indexOf(propObjectName) + 1),
      kind: "prop",
      name,
      normalizedName: normalizeTruthName(name),
      statement: input.statement,
      evidence: "Prop object value detected.",
    });
  }
}

function findTruthConflictGroups(
  signals: TruthSourceSignal[],
  source: string,
): TruthConflictGroup[] {
  const byName = new Map<string, TruthSourceSignal[]>();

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
      const uniqueKinds = new Set(group.signals.map((signal) => signal.kind));
      const uniqueLines = new Set(group.signals.map((signal) => signal.line));

      if (uniqueKinds.size < 2 || uniqueLines.size < 2) {
        return false;
      }

      if (isLowSignalConflict(group)) {
        return false;
      }

      if (hasExplicitSyncEffect(source) && uniqueKinds.size >= 2) {
        return true;
      }

      if (uniqueKinds.has(LOCAL_STATE_TEXT) && uniqueKinds.has("prop")) {
        return true;
      }

      if (uniqueKinds.has(LOCAL_STATE_TEXT) && uniqueKinds.has(QUERY_CACHE_TEXT)) {
        return true;
      }

      if (uniqueKinds.has(LOCAL_STATE_TEXT) && uniqueKinds.has(STORE_STATE_TEXT)) {
        return true;
      }

      if (uniqueKinds.has(LOCAL_STATE_TEXT) && uniqueKinds.has(URL_STATE_TEXT)) {
        return true;
      }

      if (uniqueKinds.has(LOCAL_STATE_TEXT) && uniqueKinds.has(STORAGE_STATE)) {
        return true;
      }

      return uniqueKinds.size >= 3;
    })
    .sort((left, right) => right.signals.length - left.signals.length);
}

function isLowSignalConflict(group: TruthConflictGroup): boolean {
  if (LOW_SIGNAL_NAMES.has(group.normalizedName)) {
    return true;
  }

  if (group.normalizedName.length < 3) {
    return true;
  }

  const sourceKinds = new Set(group.signals.map((signal) => signal.kind));

  return sourceKinds.size === 2 && sourceKinds.has("prop") && sourceKinds.has("server-data");
}

function hasExplicitSyncEffect(source: string): boolean {
  return SYNC_EFFECT_RE.test(source);
}

function inferConfidence(
  group: TruthConflictGroup,
  source: string,
): Finding["confidence"] {
  const uniqueKinds = new Set(group.signals.map((signal) => signal.kind));

  if (
    uniqueKinds.has(LOCAL_STATE_TEXT) &&
    (uniqueKinds.has(STORE_STATE_TEXT) ||
      uniqueKinds.has(QUERY_CACHE_TEXT) ||
      uniqueKinds.has(URL_STATE_TEXT) ||
      uniqueKinds.has(STORAGE_STATE))
  ) {
    return "confirmed";
  }

  if (hasExplicitSyncEffect(source) || uniqueKinds.size >= 3) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  group: TruthConflictGroup,
  source: string,
): string[] {
  const sourceKinds = [...new Set(group.signals.map((signal) => signal.kind))].sort();

  const evidence = [
    `Data concept "${group.normalizedName}" appears in ${sourceKinds.length} source type(s): ${sourceKinds.join(", ")}.`,
  ];

  for (const signal of group.signals.slice(0, 8)) {
    evidence.push(`${signal.evidence} "${signal.name}" at line ${signal.line}.`);
  }

  if (hasExplicitSyncEffect(source)) {
    evidence.push("A sync effect/update pattern was detected, which increases the chance of state drift.");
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
      line.includes("});") ||
      line.includes("})") ||
      line.trim() === "}"
    ) {
      break;
    }
  }

  return collected.join("\n").trim();
}

function parseDestructuredNames(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*[:=].*$/, "").trim())
    .map((part) => part.replace(/^\.\.\./, "").trim())
    .filter(Boolean);
}

function normalizeTruthName(value: string): string {
  return value
    .replace(/["'`]/g, "")
    .replace(/^set(?=[A-Z])/, "")
    .replace(/^selected(?=[A-Z])/, "")
    .replace(/^current(?=[A-Z])/, "")
    .replace(/^active(?=[A-Z])/, "")
    .replace(/^cached(?=[A-Z])/, "")
    .replace(/^draft(?=[A-Z])/, "")
    .replace(/^remote(?=[A-Z])/, "")
    .replace(/Data$/, "")
    .replace(/State$/, "")
    .replace(/Value$/, "")
    .replace(/List$/, "")
    .replace(/Items$/, "Item")
    .replace(/s$/, "")
    .replace(/[^a-zA-Z0-9_$]/g, "")
    .toLowerCase();
}

function isUsefulName(value: string | undefined): value is string {
  if (!value) {
    return false;
  }

  const cleaned = value.replace(/["'`]/g, "");

  return (
    /^[a-zA-Z_$][\w$-]*$/.test(cleaned) &&
    !LOW_SIGNAL_NAMES.has(cleaned) &&
    normalizeTruthName(cleaned).length >= 3
  );
}

function reduceSignals(signals: TruthSourceSignal[]): TruthSourceSignal[] {
  const seen = new Set<string>();
  const reduced: TruthSourceSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.normalizedName}:${signal.line}:${signal.name}`;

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
  sources: TruthSourceKind[];
  lines: number[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.normalizedName,
    stableHash([...new Set(input.sources)].sort().join("|")),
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
