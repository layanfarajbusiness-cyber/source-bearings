import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_35 = 35;
const RULE_SCORE_220 = 220;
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

type StoreFieldSignal = {
  line: number;
  column: number;
  storeName: string;
  fieldName: string;
  kind:
    | "ui-flag"
    | "form-field"
    | "modal-state"
    | "temporary-selection"
    | "draft-state"
    | "search-filter"
    | "pagination-ui"
    | "toast-ui"
    | "unknown";
  statement: string;
  evidence: string;
};

type StoreBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

const STORE_CREATION_RE =
  /\b(?:create|createStore|configureStore|atom|selector|createSlice)\s*(?:<[^>]+>)?\s*\(|\buse[A-Z][A-Za-z0-9_]*Store\s*=/;

const STORE_NAME_RE =
  /\b(?:export\s+)?const\s+(use[A-Z][A-Za-z0-9_]*Store|[a-zA-Z_$][\w$]*(?:Store|Slice|Atom))\b/;

const FIELD_PATTERNS: Array<{
  kind: StoreFieldSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: "ui-flag",
    pattern: /\b(isOpen|open|isVisible|visible|expanded|collapsed|activeTab|selectedTab|hovered|focused)\s*:/,
    evidence: "UI-only flag appears inside a global/shared store.",
  },
  {
    kind: "form-field",
    pattern: /\b(form|formData|input|inputValue|fieldValue|errors|touched|dirty|isSubmitting)\s*:/,
    evidence: "Form-local field state appears inside a global/shared store.",
  },
  {
    kind: "modal-state",
    pattern: /\b(modal|dialog|drawer|popover|sheet|tooltip)(Open|Visible|State|Type|Id)?\s*:/i,
    evidence: "Modal/dialog/drawer local UI state appears inside a global/shared store.",
  },
  {
    kind: "temporary-selection",
    pattern: /\b(selected|selectedId|selectedIds|checked|checkedIds|temporary|temp|draftSelection)\s*:/,
    evidence: "Temporary selection state appears inside a global/shared store.",
  },
  {
    kind: "draft-state",
    pattern: /\b(draft|drafts|editing|editingId|edited|unsaved|preview)\s*:/,
    evidence: "Draft/editing UI state appears inside a global/shared store.",
  },
  {
    kind: "search-filter",
    pattern: /\b(search|query|filter|filters|sort|sortBy|sortDirection)\s*:/,
    evidence: "Search/filter/sort UI state appears inside a global/shared store.",
  },
  {
    kind: "pagination-ui",
    pattern: /\b(page|pageIndex|pageSize|currentPage|itemsPerPage)\s*:/,
    evidence: "Pagination UI state appears inside a global/shared store.",
  },
  {
    kind: "toast-ui",
    pattern: /\b(toast|notification|snackbar|alertMessage|banner)\s*:/,
    evidence: "Toast/notification UI state appears inside a global/shared store.",
  },
];

const SHARED_STORE_PATH_RE =
  /\/(store|stores|state|global-state|shared-state|app-state|contexts|providers)\//i;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const GENERATED_PATH_RE =
  /\/(__generated__|generated|dist|build|coverage|node_modules)\//i;

const ACCEPTABLE_GLOBAL_FIELDS_RE =
  /\b(user|session|auth|theme|locale|tenant|permissions|featureFlags|organization|workspace|settings|preferences|cart|entities|cache)\s*:/i;

export const c005GlobalStoreForLocalData: QualityRule = {
  id: "R-017",
  name: "Global store for local data",
  category: "state",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["state", "utility", "ui_component", "page"],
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

      if (!isLikelyGlobalStoreFile(filePath, source)) {
        continue;
      }

      const storeBlocks = findStoreBlocks(source);

      for (const storeBlock of storeBlocks) {
        const signals = findLocalDataSignals(storeBlock);

        if (!hasEnoughLocalStoreSignals(signals, storeBlock)) {
          continue;
        }

        const firstSignal = signals[0];

        findings.push(
          createFinding({
            ruleId: c005GlobalStoreForLocalData.id,
            ruleName: c005GlobalStoreForLocalData.name,
            category: c005GlobalStoreForLocalData.category,
            severity: c005GlobalStoreForLocalData.defaultSeverity,
            confidence: inferConfidence(signals, storeBlock),
            maturity: c005GlobalStoreForLocalData.maturity,
            filePath,
            startLine: firstSignal?.line ?? storeBlock.startLine,
            startColumn: firstSignal?.column ?? 1,
            endLine: storeBlock.endLine,
            title: "Global/shared store appears to contain local UI state",
            problem:
              "This shared store appears to hold local UI state such as modal flags, form fields, filters, draft values, or temporary selections.",
            evidence: buildEvidence(signals, storeBlock),
            whyItMatters: c005GlobalStoreForLocalData.docs.whyItMatters,
            recommendation:
              "Keep truly local UI state inside the component, route segment, or a nearby provider/hook. Use global stores only for state that is shared across distant parts of the app or must survive navigation.",
            impactAreas: ["maintainability", "testability", "architecture"],
            dedupeKey: buildDedupeKey({
              ruleId: c005GlobalStoreForLocalData.id,
              filePath,
              storeName: storeBlock.name,
              startLine: storeBlock.startLine,
              fields: signals.map((signal) => signal.fieldName),
            }),
            relatedFiles: [],
            tags: ["state", "global-store", "local-state", "state-boundary"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Global stores are expensive coupling points. When local UI details live there, unrelated components become aware of temporary state, tests need more setup, and small UI changes can affect app-wide behavior.",
    goodPattern:
      "Keep modal flags, form fields, filters, draft values, and temporary selections close to the component or feature that owns them.",
    badPattern:
      "A global Zustand/Redux/Jotai/context store contains isOpen, formData, selectedTab, search, filters, draft values, and other screen-local state.",
  },
};

export default c005GlobalStoreForLocalData;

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
    GENERATED_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

function isLikelyGlobalStoreFile(filePath: string, source: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return SHARED_STORE_PATH_RE.test(normalizedPath) || STORE_CREATION_RE.test(source);
}

function findStoreBlocks(source: string): StoreBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: StoreBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!STORE_CREATION_RE.test(line) && !STORE_NAME_RE.test(line)) {
      continue;
    }

    const name = extractStoreName(line) ?? `store-at-line-${index + 1}`;
    const endIndex = findBlockEndLine(lines, index);
    const blockSource = lines.slice(index, endIndex + 1).join("\n");

    blocks.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: blockSource,
    });

    index = endIndex;
  }

  if (blocks.length === 0 && STORE_CREATION_RE.test(source)) {
    blocks.push({
      name: "file-store",
      startLine: 1,
      endLine: source.split(/\r?\n/).length,
      source,
    });
  }

  return blocks;
}

function findLocalDataSignals(storeBlock: StoreBlock): StoreFieldSignal[] {
  const lines = storeBlock.source.split(/\r?\n/);
  const signals: StoreFieldSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (ACCEPTABLE_GLOBAL_FIELDS_RE.test(line)) {
      continue;
    }

    for (const pattern of FIELD_PATTERNS) {
      const matchIndex = line.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      const fieldName = extractFieldName(line, pattern.pattern);

      signals.push({
        line: storeBlock.startLine + index,
        column: Math.max(1, matchIndex + 1),
        storeName: storeBlock.name,
        fieldName: fieldName ?? "unknown",
        kind: pattern.kind,
        statement: line.trim(),
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSignals(signals);
}

function hasEnoughLocalStoreSignals(
  signals: StoreFieldSignal[],
  storeBlock: StoreBlock,
): boolean {
  if (signals.length >= 3) {
    return true;
  }

  const uniqueKinds = new Set(signals.map((signal) => signal.kind));

  if (signals.length >= 2 && uniqueKinds.size >= 2) {
    return true;
  }

  if (signals.length >= 1 && storeBlock.source.split(/\r?\n/).length <= RULE_SCORE_35) {
    return true;
  }

  return false;
}

function inferConfidence(
  signals: StoreFieldSignal[],
  storeBlock: StoreBlock,
): Finding["confidence"] {
  const uniqueKinds = new Set(signals.map((signal) => signal.kind));

  if (signals.length >= 4 || uniqueKinds.size >= 3) {
    return "confirmed";
  }

  if (signals.length >= 2) {
    return "likely";
  }

  if (storeBlock.name.toLowerCase().includes("ui")) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  signals: StoreFieldSignal[],
  storeBlock: StoreBlock,
): string[] {
  const fields = uniqueSorted(signals.map((signal) => signal.fieldName));

  return [
    `Store "${storeBlock.name}" contains local-state-like field(s): ${fields.join(", ")}.`,
    ...signals
      .slice(0, 8)
      .map((signal) => `${signal.evidence} "${signal.fieldName}" at line ${signal.line}.`),
  ];
}

function extractStoreName(line: string): string | undefined {
  const match = STORE_NAME_RE.exec(line);

  return match?.[1];
}

function extractFieldName(line: string, pattern: RegExp): string | undefined {
  const match = pattern.exec(line);
  const raw = match?.[1];

  if (raw && /^[a-zA-Z_$][\w$]*$/.test(raw)) {
    return raw;
  }

  const fallback = /\b([a-zA-Z_$][\w$]*)\s*:/.exec(line);

  return fallback?.[1];
}

function findBlockEndLine(lines: string[], startIndex: number): number {
  let depth = 0;
  let started = false;

  for (let index = startIndex; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const char of line) {
      if (char === "{" || char === "(") {
        depth += 1;
        started = true;
      } else if (char === "}" || char === ")") {
        depth -= 1;

        if (started && depth <= 0) {
          return index;
        }
      }
    }

    if (started && depth <= 0 && line.includes(";")) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_220);
}

function reduceSignals(signals: StoreFieldSignal[]): StoreFieldSignal[] {
  const seen = new Set<string>();
  const reduced: StoreFieldSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.fieldName}:${signal.line}`;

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
  storeName: string;
  startLine: number;
  fields: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.storeName,
    String(input.startLine),
    stableHash(uniqueSorted(input.fields).join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
