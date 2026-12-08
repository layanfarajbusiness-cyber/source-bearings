import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_33 = 33;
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

type ComponentBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
};

type StateDeclaration = {
  line: number;
  stateName: string;
  setterName: string;
  initialValue?: string;
};

type ResetCluster = {
  line: number;
  column: number;
  setterNames: string[];
  stateNames: string[];
  normalizedResetShape: string;
  statement: string;
};

type ScatteredResetGroup = {
  componentName: string;
  clusters: ResetCluster[];
  stateNames: string[];
};

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]*)\b|^\s*(?:export\s+)?(?:function|const)\s+(use[A-Z][A-Za-z0-9_]*)\b/;

const USE_STATE_RE =
  /\bconst\s*\[\s*([a-zA-Z_$][\w$]*)\s*,\s*([a-zA-Z_$][\w$]*)\s*\]\s*=\s*useState(?:<[^>]+>)?\s*\(([\s\S]*?)\)/;

const SETTER_CALL_RE = /\b(set[A-Z][A-Za-z0-9_]*)\s*\(([\s\S]*?)\)/g;

const RESET_FUNCTION_NAME_RE =
  /\b(reset|clear|close|cancel|cleanup|discard|startOver|handleReset|resetForm|clearForm|clearState)[A-Z_a-z0-9]*\b/i;

const ACCEPTABLE_SINGLE_RESET_HELPER_RE =
  /\b(resetState|resetForm|clearForm|initialState|DEFAULT_STATE|INITIAL_STATE|createInitialState|getInitialState)\b/;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_OR_HOOK_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets|features|hooks)\//i;

export const c012ScatteredStateResetLogic: QualityRule = {
  id: "R-024",
  name: "Scattered state reset logic",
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
        if (hasCentralResetHelper(component.source)) {
          continue;
        }

        const stateDeclarations = findStateDeclarations(component);
        const resetClusters = findResetClusters(component, stateDeclarations);
        const scatteredGroup = findScatteredResetGroup(component, resetClusters);

        if (!scatteredGroup) {
          continue;
        }

        const firstCluster = scatteredGroup.clusters[0];

        findings.push(
          createFinding({
            ruleId: c012ScatteredStateResetLogic.id,
            ruleName: c012ScatteredStateResetLogic.name,
            category: c012ScatteredStateResetLogic.category,
            severity: c012ScatteredStateResetLogic.defaultSeverity,
            confidence: inferConfidence(scatteredGroup),
            maturity: c012ScatteredStateResetLogic.maturity,
            filePath,
            startLine: firstCluster?.line ?? component.startLine,
            startColumn: firstCluster?.column ?? 1,
            endLine: component.endLine,
            title: "State reset logic appears to be scattered",
            problem:
              "This component/hook appears to reset the same group of state values in multiple places instead of using one reset helper, initial state object, or reducer action.",
            evidence: buildEvidence(scatteredGroup),
            whyItMatters: c012ScatteredStateResetLogic.docs.whyItMatters,
            recommendation:
              "Centralize reset behavior in one reset function, initialState object, reducer action, or custom hook. Call that single boundary from cancel, close, submit-success, and start-over flows.",
            impactAreas: ["maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c012ScatteredStateResetLogic.id,
              filePath,
              componentName: component.name,
              stateNames: scatteredGroup.stateNames,
              lines: scatteredGroup.clusters.map((cluster) => cluster.line),
            }),
            relatedFiles: [],
            tags: ["state", "reset-logic", "duplicate-logic", "state-transitions"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Reset logic is a state transition. When the same reset is copied across handlers, one path can miss a field and leave stale UI state behind. Centralizing the reset makes behavior predictable and easier to test.",
    goodPattern:
      "Use one resetForm/resetState helper, an initialState object, a reducer RESET action, or a custom hook reset function.",
    badPattern:
      "Multiple handlers repeat setName(''), setErrors({}), setSelectedId(null), setStep(1), and similar reset calls independently.",
  },
};

export default c012ScatteredStateResetLogic;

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

function hasCentralResetHelper(source: string): boolean {
  const helperMatches = [...source.matchAll(new RegExp(ACCEPTABLE_SINGLE_RESET_HELPER_RE, "g"))];

  return helperMatches.length >= 2;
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
    const statement = collectStatement(lines, index);
    const match = USE_STATE_RE.exec(statement);

    if (!match?.[1] || !match[2]) {
      continue;
    }

    declarations.push({
      line: component.startLine + index,
      stateName: match[1],
      setterName: match[2],
      initialValue: normalizeResetValue(match[3] ?? ""),
    });
  }

  return reduceStateDeclarations(declarations);
}

function findResetClusters(
  component: ComponentBlock,
  stateDeclarations: StateDeclaration[],
): ResetCluster[] {
  const lines = component.source.split(/\r?\n/);
  const setterToState = new Map(
    stateDeclarations.map((state) => [state.setterName, state]),
  );
  const clusters: ResetCluster[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const windowLines = lines.slice(index, Math.min(lines.length, index + 10));
    const windowSource = windowLines.join("\n");
    const setterCalls = findResetSetterCalls(windowSource, setterToState);

    if (setterCalls.length < 3) {
      continue;
    }

    const functionContext = findNearestFunctionContext(lines, index);
    const looksLikeResetFlow =
      RESET_FUNCTION_NAME_RE.test(functionContext) ||
      RESET_FUNCTION_NAME_RE.test(windowSource) ||
      setterCalls.length >= 4;

    if (!looksLikeResetFlow) {
      continue;
    }

    const stateNames = uniqueSorted(setterCalls.map((call) => call.stateName));
    const setterNames = uniqueSorted(setterCalls.map((call) => call.setterName));

    clusters.push({
      line: component.startLine + index,
      column: 1,
      setterNames,
      stateNames,
      normalizedResetShape: stableHash(
        setterCalls
          .map((call) => `${call.stateName}:${normalizeResetValue(call.value)}`)
          .sort()
          .join("|"),
      ),
      statement: windowSource.trim(),
    });
  }

  return reduceClusters(clusters);
}

function findResetSetterCalls(
  source: string,
  setterToState: Map<string, StateDeclaration>,
): Array<{
  setterName: string;
  stateName: string;
  value: string;
}> {
  const calls: Array<{
    setterName: string;
    stateName: string;
    value: string;
  }> = [];

  for (const match of source.matchAll(new RegExp(SETTER_CALL_RE, "g"))) {
    const setterName = match[1];
    const value = match[2] ?? "";
    const state = setterName ? setterToState.get(setterName) : undefined;

    if (!setterName || !state) {
      continue;
    }

    if (!looksLikeResetValue(value, state.initialValue)) {
      continue;
    }

    calls.push({
      setterName,
      stateName: state.stateName,
      value,
    });
  }

  return calls;
}

function looksLikeResetValue(value: string, initialValue: string | undefined): boolean {
  const normalized = normalizeResetValue(value);

  if (
    normalized === "empty-string" ||
    normalized === "empty-array" ||
    normalized === "empty-object" ||
    normalized === "nullish" ||
    normalized === "false" ||
    normalized === "zero"
  ) {
    return true;
  }

  if (initialValue && normalized === initialValue) {
    return true;
  }

  return /\b(initialState|DEFAULT_STATE|INITIAL_STATE|getInitialState|createInitialState)\b/.test(
    value,
  );
}

function normalizeResetValue(value: string): string {
  const trimmed = value.trim();

  if (/^["'`]\s*["'`]$/.test(trimmed)) {
    return "empty-string";
  }

  if (/^\[\s*\]$/.test(trimmed)) {
    return "empty-array";
  }

  if (/^\{\s*\}$/.test(trimmed)) {
    return "empty-object";
  }

  if (/^(null|undefined)$/i.test(trimmed)) {
    return "nullish";
  }

  if (/^false$/i.test(trimmed)) {
    return "false";
  }

  if (/^0$/.test(trimmed)) {
    return "zero";
  }

  return trimmed
    .replace(/\s+/g, " ")
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .replace(/\d+/g, "<number>")
    .toLowerCase();
}

function findScatteredResetGroup(
  component: ComponentBlock,
  clusters: ResetCluster[],
): ScatteredResetGroup | undefined {
  if (clusters.length < 2) {
    return undefined;
  }

  const byShape = new Map<string, ResetCluster[]>();

  for (const cluster of clusters) {
    const existing = byShape.get(cluster.normalizedResetShape) ?? [];
    existing.push(cluster);
    byShape.set(cluster.normalizedResetShape, existing);
  }

  const repeatedShape = [...byShape.values()]
    .filter((group) => group.length >= 2)
    .sort((left, right) => right.length - left.length)[0];

  if (repeatedShape) {
    return {
      componentName: component.name,
      clusters: repeatedShape,
      stateNames: uniqueSorted(repeatedShape.flatMap((cluster) => cluster.stateNames)),
    };
  }

  const overlappingClusters = findOverlappingClusters(clusters);

  if (overlappingClusters.length >= 2) {
    return {
      componentName: component.name,
      clusters: overlappingClusters,
      stateNames: uniqueSorted(overlappingClusters.flatMap((cluster) => cluster.stateNames)),
    };
  }

  return undefined;
}

function findOverlappingClusters(clusters: ResetCluster[]): ResetCluster[] {
  for (let leftIndex = 0; leftIndex < clusters.length; leftIndex += 1) {
    const left = clusters[leftIndex];

    if (!left) {
      continue;
    }

    const overlapping = clusters.filter((right, rightIndex) => {
      if (leftIndex === rightIndex) {
        return false;
      }

      const overlap = countOverlap(left.stateNames, right.stateNames);

      return overlap >= 3;
    });

    if (overlapping.length > 0) {
      return [left, ...overlapping];
    }
  }

  return [];
}

function countOverlap(left: string[], right: string[]): number {
  const rightSet = new Set(right);

  return left.filter((value) => rightSet.has(value)).length;
}

function inferConfidence(group: ScatteredResetGroup): Finding["confidence"] {
  if (group.clusters.length >= 3 || group.stateNames.length >= 5) {
    return "confirmed";
  }

  if (group.clusters.length >= 2 && group.stateNames.length >= 3) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(group: ScatteredResetGroup): string[] {
  const evidence = [
    `Component/hook "${group.componentName}" repeats reset logic in ${group.clusters.length} place(s).`,
    `Reset state values: ${group.stateNames.slice(0, RULE_SCORE_16).join(", ")}.`,
  ];

  for (const cluster of group.clusters.slice(0, 6)) {
    evidence.push(
      `Reset cluster at line ${cluster.line}: ${cluster.setterNames.join(", ")}.`,
    );
  }

  return evidence;
}

function findNearestFunctionContext(lines: string[], lineIndex: number): string {
  for (let index = lineIndex; index >= Math.max(0, lineIndex - RULE_SCORE_20); index -= 1) {
    const line = lines[index] ?? "";

    if (/\b(function|const|let)\s+[a-zA-Z_$][\w$]*\b/.test(line)) {
      return line;
    }
  }

  return "";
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

function reduceClusters(clusters: ResetCluster[]): ResetCluster[] {
  const seen = new Set<string>();
  const reduced: ResetCluster[] = [];

  for (const cluster of clusters) {
    const key = `${cluster.line}:${cluster.setterNames.join("|")}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(cluster);
  }

  return reduced;
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  componentName: string;
  stateNames: string[];
  lines: number[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.componentName,
    stableHash(uniqueSorted(input.stateNames).join("|")),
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
