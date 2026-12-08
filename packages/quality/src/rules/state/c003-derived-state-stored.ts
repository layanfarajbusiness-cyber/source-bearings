import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const FILTERED_LIST_STATE_TEXT = "filtered-list-state";
const MAPPED_LIST_STATE_TEXT = "mapped-list-state";
const EFFECT_SYNC_TEXT = "effect-sync";
const COUNT_STATE_TEXT = "count-state";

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
  setterName: string;
  initialValue?: string;
  statement: string;
};

type DerivedStateSignal = {
  line: number;
  column: number;
  stateName: string;
  setterName: string;
  sourceStateNames: string[];
  kind:
    | "effect-sync"
    | "computed-initial-state"
    | "setter-from-state"
    | "filtered-list-state"
    | "mapped-list-state"
    | "formatted-state"
    | "count-state"
    | "boolean-derived-state";
  evidence: string;
  statement: string;
};

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(([\s\S]*?)\)/;

const USE_EFFECT_RE = /\buseEffect\s*\(/;

const SETTER_CALL_RE = /\b(set[A-Z][A-Za-z0-9_]*)\s*\(([\s\S]*?)\)/;

const ARRAY_DERIVE_RE = /\.(map|filter|reduce|sort|slice|flatMap)\s*\(/;

const FORMAT_DERIVE_RE =
  /\b(format|formatDate|formatCurrency|toLocaleString|toLocaleDateString|toISOString|Intl\.NumberFormat|new\s+Date)\b/i;

const COUNT_DERIVE_RE =
  /\.length\b|\bcount[A-Z_a-z0-9]*\s*\(|\btotal[A-Z_a-z0-9]*\s*\(/i;

const BOOLEAN_DERIVE_RE =
  /\b(is|has|can|should)[A-Z][A-Za-z0-9_]*\b|[=!]==|&&|\|\||\.some\s*\(|\.every\s*\(/;

const DERIVED_NAME_HINT_RE =
  /^(filtered|sorted|mapped|formatted|visible|display|computed|derived|total|count|has|is|can|selected|active|available|enabled|disabled)[A-Z_]/;

const LOW_SIGNAL_STATE_NAMES = new Set([
  "loading",
  "isLoading",
  "error",
  "isError",
  "open",
  "isOpen",
  "value",
  "input",
  "query",
  "search",
]);

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks)\//i;

export const c003DerivedStateStored: QualityRule = {
  id: "R-015",
  name: "Derived state stored",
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

      const stateDeclarations = findStateDeclarations(source);
      const signals = findDerivedStateSignals(source, stateDeclarations);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: c003DerivedStateStored.id,
            ruleName: c003DerivedStateStored.name,
            category: c003DerivedStateStored.category,
            severity: c003DerivedStateStored.defaultSeverity,
            confidence: inferConfidence(signal),
            maturity: c003DerivedStateStored.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Derived value appears to be stored as state",
            problem:
              "This component/hook appears to store a value that can be derived from existing state or props.",
            evidence: buildEvidence(signal),
            whyItMatters: c003DerivedStateStored.docs.whyItMatters,
            recommendation:
              "Prefer deriving this value during render or with useMemo when it is expensive. Store only the source state that truly changes independently.",
            impactAreas: ["maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c003DerivedStateStored.id,
              filePath,
              stateName: signal.stateName,
              line: signal.line,
              kind: signal.kind,
            }),
            relatedFiles: [],
            tags: ["state", "derived-state", "source-of-truth"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Derived state creates another source of truth. If the source value changes and the derived state is not updated at exactly the right time, the UI can show stale or inconsistent data.",
    goodPattern:
      "Keep the original state only, then derive filtered lists, counts, formatted labels, booleans, and display values during render or with useMemo.",
    badPattern:
      "Store filteredItems, totalCount, formattedDate, isValid, or visibleItems in useState and update them from other state in effects or setters.",
  },
};

export default c003DerivedStateStored;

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
  return UI_FILE_RE.test(filePath.replace(/\\/g, "/"));
}

function findStateDeclarations(source: string): StateDeclaration[] {
  const lines = source.split(/\r?\n/);
  const declarations: StateDeclaration[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);
    const statement = collectStatement(lines, index);
    const match = USE_STATE_RE.exec(statement);

    if (!match?.[1] || !match[2]) {
      continue;
    }

    declarations.push({
      line: index + 1,
      column: Math.max(1, rawLine.indexOf(match[1]) + 1),
      stateName: match[1],
      setterName: match[2],
      initialValue: match[3]?.trim(),
      statement,
    });
  }

  return reduceStateDeclarations(declarations);
}

function findDerivedStateSignals(
  source: string,
  declarations: StateDeclaration[],
): DerivedStateSignal[] {
  const signals: DerivedStateSignal[] = [];

  for (const declaration of declarations) {
    if (!isPotentialDerivedStateName(declaration.stateName)) {
      continue;
    }

    const sourceNames = findReferencedStateNames(
      declaration.initialValue ?? "",
      declarations,
      declaration.stateName,
    );

    if (sourceNames.length > 0 && isDerivedExpression(declaration.initialValue ?? "")) {
      signals.push({
        line: declaration.line,
        column: declaration.column,
        stateName: declaration.stateName,
        setterName: declaration.setterName,
        sourceStateNames: sourceNames,
        kind: kindFromExpression(declaration.stateName, declaration.initialValue ?? ""),
        evidence: `State "${declaration.stateName}" is initialized from other state-like value(s).`,
        statement: declaration.statement,
      });
    }
  }

  signals.push(...findEffectSyncDerivedState(source, declarations));
  signals.push(...findSetterDerivedState(source, declarations));

  return reduceSignals(signals);
}

function findEffectSyncDerivedState(
  source: string,
  declarations: StateDeclaration[],
): DerivedStateSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: DerivedStateSignal[] = [];
  const declarationBySetter = new Map(
    declarations.map((declaration) => [declaration.setterName, declaration]),
  );

  for (let index = 0; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    if (!USE_EFFECT_RE.test(line)) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);
    const effectSource = lines.slice(index, endIndex + 1).join("\n");

    for (const setterMatch of effectSource.matchAll(new RegExp(SETTER_CALL_RE, "g"))) {
      const setterName = setterMatch[1];
      const setterArgument = setterMatch[2] ?? "";
      const declaration = setterName ? declarationBySetter.get(setterName) : undefined;

      if (!declaration || !isPotentialDerivedStateName(declaration.stateName)) {
        continue;
      }

      const sourceStateNames = findReferencedStateNames(
        setterArgument,
        declarations,
        declaration.stateName,
      );

      if (sourceStateNames.length === 0 || !isDerivedExpression(setterArgument)) {
        continue;
      }

      signals.push({
        line: index + 1,
        column: Math.max(1, line.search(USE_EFFECT_RE) + 1),
        stateName: declaration.stateName,
        setterName: declaration.setterName,
        sourceStateNames,
        kind: EFFECT_SYNC_TEXT,
        evidence: `Effect sets "${declaration.stateName}" from other state-like value(s).`,
        statement: effectSource,
      });
    }
  }

  return signals;
}

function findSetterDerivedState(
  source: string,
  declarations: StateDeclaration[],
): DerivedStateSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: DerivedStateSignal[] = [];
  const declarationBySetter = new Map(
    declarations.map((declaration) => [declaration.setterName, declaration]),
  );

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const setterMatch of line.matchAll(new RegExp(SETTER_CALL_RE, "g"))) {
      const setterName = setterMatch[1];
      const setterArgument = setterMatch[2] ?? "";
      const declaration = setterName ? declarationBySetter.get(setterName) : undefined;

      if (!declaration || !isPotentialDerivedStateName(declaration.stateName)) {
        continue;
      }

      const sourceStateNames = findReferencedStateNames(
        setterArgument,
        declarations,
        declaration.stateName,
      );

      if (sourceStateNames.length === 0 || !isDerivedExpression(setterArgument)) {
        continue;
      }

      signals.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(setterName) + 1),
        stateName: declaration.stateName,
        setterName: declaration.setterName,
        sourceStateNames,
        kind: kindFromExpression(declaration.stateName, setterArgument),
        evidence: `Setter "${setterName}" stores a value derived from other state-like value(s).`,
        statement: line.trim(),
      });
    }
  }

  return signals;
}

function isPotentialDerivedStateName(stateName: string): boolean {
  if (LOW_SIGNAL_STATE_NAMES.has(stateName)) {
    return false;
  }

  return (
    DERIVED_NAME_HINT_RE.test(stateName) ||
    /count|total|filtered|sorted|mapped|formatted|visible|display|derived|computed|valid|invalid|enabled|disabled/i.test(
      stateName,
    )
  );
}

function findReferencedStateNames(
  expression: string,
  declarations: StateDeclaration[],
  currentStateName: string,
): string[] {
  return declarations
    .map((declaration) => declaration.stateName)
    .filter((stateName) => stateName !== currentStateName)
    .filter((stateName) =>
      new RegExp(`\\b${escapeRegExp(stateName)}\\b`).test(expression),
    )
    .sort((left, right) => left.localeCompare(right));
}

function isDerivedExpression(expression: string): boolean {
  return (
    ARRAY_DERIVE_RE.test(expression) ||
    FORMAT_DERIVE_RE.test(expression) ||
    COUNT_DERIVE_RE.test(expression) ||
    BOOLEAN_DERIVE_RE.test(expression) ||
    /[+\-*/%]/.test(expression)
  );
}

function kindFromExpression(
  stateName: string,
  expression: string,
): DerivedStateSignal["kind"] {
  if (/filter/i.test(stateName) || /\.filter\s*\(/.test(expression)) {
    return FILTERED_LIST_STATE_TEXT;
  }

  if (/map|mapped/i.test(stateName) || /\.(map|flatMap)\s*\(/.test(expression)) {
    return MAPPED_LIST_STATE_TEXT;
  }

  if (/format|display/i.test(stateName) || FORMAT_DERIVE_RE.test(expression)) {
    return "formatted-state";
  }

  if (/count|total/i.test(stateName) || COUNT_DERIVE_RE.test(expression)) {
    return COUNT_STATE_TEXT;
  }

  if (/^(is|has|can|should)[A-Z]/.test(stateName) || BOOLEAN_DERIVE_RE.test(expression)) {
    return "boolean-derived-state";
  }

  if (DERIVED_NAME_HINT_RE.test(stateName)) {
    return "computed-initial-state";
  }

  return "setter-from-state";
}

function inferConfidence(signal: DerivedStateSignal): Finding["confidence"] {
  if (signal.kind === EFFECT_SYNC_TEXT) {
    return "confirmed";
  }

  if (
    signal.kind === FILTERED_LIST_STATE_TEXT ||
    signal.kind === MAPPED_LIST_STATE_TEXT ||
    signal.kind === COUNT_STATE_TEXT
  ) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(signal: DerivedStateSignal): string[] {
  return [
    signal.evidence,
    `Derived state candidate: "${signal.stateName}".`,
    `Source state-like value(s): ${signal.sourceStateNames.join(", ")}.`,
    `Detected pattern: ${signal.kind}.`,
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

    if (line.includes(";") || line.includes(")") || line.trim() === "}") {
      break;
    }
  }

  return collected.join("\n");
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

  return Math.min(lines.length - 1, startIndex + 120);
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

function reduceSignals(signals: DerivedStateSignal[]): DerivedStateSignal[] {
  const seen = new Set<string>();
  const reduced: DerivedStateSignal[] = [];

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

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}
