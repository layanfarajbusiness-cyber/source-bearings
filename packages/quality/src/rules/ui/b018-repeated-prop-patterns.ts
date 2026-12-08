import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";

const REPEATED_DATA_DRIVEN_COMPONENT_PROPS_TEXT = "repeated-data-driven-component-props";
const REPEATED_STYLE_PROP_PATTERN_TEXT = "repeated-style-prop-pattern";
const REPEATED_SAME_PROP_SET_TEXT = "repeated-same-prop-set";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const HTTP_STATUS_500 = 500;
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

type JsxComponentUse = {
  line: number;
  column: number;
  componentName: string;
  props: string[];
  normalizedPropPattern: string;
  rawStatement: string;
};

type RepeatedPropPatternSignal = {
  line: number;
  column: number;
  kind:
    | "repeated-same-prop-set"
    | "repeated-variant-prop-pattern"
    | "repeated-style-prop-pattern"
    | "repeated-classname-prop-pattern"
    | "repeated-data-driven-component-props"
    | "repeated-boolean-prop-pattern"
    | "unknown";
  componentName: string;
  propPattern: string;
  occurrenceCount: number;
  locations: string[];
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const JSX_COMPONENT_RE = /<([A-Z][A-Za-z0-9_]*)\b([^>]*)\/?>/g;

const PROP_RE =
  /\b([a-zA-Z_$][\w$-]*)\s*=\s*(?:"[^"]*"|'[^']*'|`[^`]*`|\{[^}]*\})|\b(disabled|checked|required|selected|open|active|loading|error|success|primary|secondary)\b/g;

const LOW_SIGNAL_COMPONENT_RE =
  /^(Fragment|Suspense|ErrorBoundary|Route|Routes|Link|Image|Head|Script|Meta)$/;

const LOW_SIGNAL_PROP_NAMES = new Set([
  "key",
  "ref",
  "id",
  "data-testid",
  "testID",
  "children",
]);

const STYLE_PROP_NAMES = new Set([
  "className",
  "style",
  "variant",
  "size",
  "color",
  "tone",
  "intent",
  "appearance",
  "radius",
  "shadow",
  "spacing",
]);

const DATA_PROP_NAMES = new Set([
  "title",
  "label",
  "description",
  "subtitle",
  "icon",
  "href",
  "src",
  "alt",
  "value",
  "count",
  "amount",
  "status",
]);

const BOOLEAN_PROP_NAMES = new Set([
  "disabled",
  "checked",
  "required",
  "selected",
  "open",
  "active",
  "loading",
  "error",
  "success",
  "primary",
  "secondary",
  "isActive",
  "isSelected",
  "isDisabled",
  "isLoading",
]);

const SAFE_COMMENT_RE =
  /\/\/\s*prop-pattern-ok|\/\/\s*intentional-prop-repeat|\/\*\s*prop-pattern-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b018RepeatedPropPatterns: QualityRule = {
  id: "B-018",
  name: "Repeated prop patterns",
  category: "ui",
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["tsx", "jsx"],
    roles: ["ui_component", "page"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const filePath = getFilePath(file);
      const source = getSource(file);

      if (!filePath || !source) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      const signals = findRepeatedPropPatternSignals(source, filePath);

      for (const signal of signals) {
        const finding = createWave3Finding({
            ruleId: b018RepeatedPropPatterns.id,
            ruleName: b018RepeatedPropPatterns.name,
            category: b018RepeatedPropPatterns.category,
            source,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b018RepeatedPropPatterns.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Component props are repeated in the same pattern",
            problem:
              "This file repeats the same component with a similar prop structure several times, which suggests the UI could be data-driven or extracted into a smaller wrapper.",
            evidence: buildEvidence(signal),
            whyItMatters: b018RepeatedPropPatterns.docs.whyItMatters,
            recommendation:
              "Replace repeated prop patterns with a typed data array, a config object, or a small wrapper component that captures the shared defaults and only exposes the changing values.",
            impactAreas: ["maintainability", "readability", "component-architecture"],
            dedupeKey: buildDedupeKey({
              ruleId: b018RepeatedPropPatterns.id,
              filePath,
              line: signal.line,
              column: signal.column,
              componentName: signal.componentName,
              propPattern: signal.propPattern,
              kind: signal.kind,
            }),
            relatedFiles: [],
            tags: ["components", "props", "duplication", "reuse"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Repeated prop patterns create copy-paste UI. When one prop default, variant, class, or behavior changes, every copy must be updated manually and drift becomes likely.",
    goodPattern:
      "Repeated component usage is driven from a typed array or wrapped in a focused component with shared defaults, leaving only the values that actually change.",
    badPattern:
      "Several cards, buttons, fields, list items, or sections repeat the same prop set with only title, label, href, icon, or value changing.",
  },
};

export default b018RepeatedPropPatterns;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    return typeof file === "object" && file !== null && (file as MinimalParsedFile).ok === true;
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
  const normalizedPath = normalizePath(filePath);

  if (requestedFile && normalizePath(requestedFile) !== normalizedPath) {
    return true;
  }

  return (
    !SOURCE_FILE_RE.test(normalizedPath) ||
    TEST_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function findRepeatedPropPatternSignals(
  source: string,
  filePath: string,
): RepeatedPropPatternSignal[] {
  if (SAFE_COMMENT_RE.test(source)) {
    return [];
  }

  const componentUses = findJsxComponentUses(source);
  const groups = groupByComponentAndPropPattern(componentUses);
  const signals: RepeatedPropPatternSignal[] = [];

  for (const group of groups) {
    if (group.length < 3) {
      continue;
    }

    const first = group[0];

    if (!first) {
      continue;
    }

    signals.push({
      line: first.line,
      column: first.column,
      kind: classifyRepeatedPropPattern(first, group),
      componentName: first.componentName,
      propPattern: first.normalizedPropPattern,
      occurrenceCount: group.length,
      locations: group.map((item) => `${filePath}:${item.line}`),
      statement: first.rawStatement,
      evidence:
        `Component "${first.componentName}" is used ${group.length} times with the same or similar prop pattern.`,
    });
  }

  return reduceSignals(signals);
}

function findJsxComponentUses(source: string): JsxComponentUse[] {
  const lines = source.split(/\r?\n/);
  const uses: JsxComponentUse[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";

    if (!rawLine.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const statement = collectJsxStatement(lines, index);

    for (const match of statement.matchAll(new RegExp(JSX_COMPONENT_RE, "g"))) {
      const componentName = match[1];
      const propsText = match[2] ?? "";

      if (!componentName || LOW_SIGNAL_COMPONENT_RE.test(componentName)) {
        continue;
      }

      const props = extractPropNames(propsText);

      if (props.length < 3) {
        continue;
      }

      uses.push({
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(`<${componentName}`) + 1),
        componentName,
        props,
        normalizedPropPattern: normalizePropPattern(props),
        rawStatement: statement.slice(0, HTTP_STATUS_500),
      });
    }
  }

  return reduceUses(uses);
}

function extractPropNames(propsText: string): string[] {
  const props: string[] = [];

  for (const match of propsText.matchAll(new RegExp(PROP_RE, "g"))) {
    const propName = match[1] ?? match[2];

    if (!propName || LOW_SIGNAL_PROP_NAMES.has(propName)) {
      continue;
    }

    props.push(propName);
  }

  return uniqueSorted(props);
}

function normalizePropPattern(props: string[]): string {
  return props
    .filter((prop) => !LOW_SIGNAL_PROP_NAMES.has(prop))
    .sort((left, right) => left.localeCompare(right))
    .join("|");
}

function groupByComponentAndPropPattern(uses: JsxComponentUse[]): JsxComponentUse[][] {
  const groups = new Map<string, JsxComponentUse[]>();

  for (const item of uses) {
    const key = `${item.componentName}:${item.normalizedPropPattern}`;

    const current = groups.get(key) ?? [];
    current.push(item);
    groups.set(key, current);
  }

  return [...groups.values()].sort((left, right) => right.length - left.length);
}

function classifyRepeatedPropPattern(
  first: JsxComponentUse,
  group: JsxComponentUse[],
): RepeatedPropPatternSignal["kind"] {
  const props = new Set(first.props);

  const stylePropCount = first.props.filter((prop) => STYLE_PROP_NAMES.has(prop)).length;
  const dataPropCount = first.props.filter((prop) => DATA_PROP_NAMES.has(prop)).length;
  const booleanPropCount = first.props.filter((prop) => BOOLEAN_PROP_NAMES.has(prop)).length;

  if (stylePropCount >= 3) {
    return REPEATED_STYLE_PROP_PATTERN_TEXT;
  }

  if (props.has("className") && group.length >= 3) {
    return "repeated-classname-prop-pattern";
  }

  if (dataPropCount >= 3) {
    return REPEATED_DATA_DRIVEN_COMPONENT_PROPS_TEXT;
  }

  if (booleanPropCount >= 2) {
    return "repeated-boolean-prop-pattern";
  }

  if (props.has("variant") || props.has("size") || props.has("tone") || props.has("intent")) {
    return "repeated-variant-prop-pattern";
  }

  return REPEATED_SAME_PROP_SET_TEXT;
}

function inferSeverity(
  signal: RepeatedPropPatternSignal,
  filePath: string,
): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.occurrenceCount === 3) {
    return "info";
  }

  if (
    signal.occurrenceCount >= 5 ||
    signal.kind === REPEATED_STYLE_PROP_PATTERN_TEXT ||
    signal.kind === REPEATED_DATA_DRIVEN_COMPONENT_PROPS_TEXT
  ) {
    return "warning";
  }

  return b018RepeatedPropPatterns.defaultSeverity;
}

function inferConfidence(signal: RepeatedPropPatternSignal): Finding["confidence"] {
  if (signal.occurrenceCount >= 4 || signal.kind === REPEATED_SAME_PROP_SET_TEXT) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: RepeatedPropPatternSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Component: ${signal.componentName}.`,
    `Repeated prop pattern: ${signal.propPattern}.`,
    `Occurrence count: ${signal.occurrenceCount}.`,
    `Locations: ${signal.locations.slice(0, 10).join(", ")}.`,
    `Example usage: ${signal.statement}`,
  ];
}

function collectJsxStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + RULE_SCORE_12);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes("/>") ||
      line.includes("</") ||
      line.includes(";") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function reduceUses(uses: JsxComponentUse[]): JsxComponentUse[] {
  const seen = new Set<string>();
  const reduced: JsxComponentUse[] = [];

  for (const item of uses) {
    const key = `${item.line}:${item.componentName}:${item.normalizedPropPattern}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(item);
  }

  return reduced;
}

function reduceSignals(
  signals: RepeatedPropPatternSignal[],
): RepeatedPropPatternSignal[] {
  const seen = new Set<string>();
  const reduced: RepeatedPropPatternSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.componentName}:${signal.propPattern}:${signal.kind}`;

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
  line: number;
  column: number;
  componentName: string;
  propPattern: string;
  kind: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.componentName,
    input.kind,
    stableHash(input.propPattern),
  ].join(":");
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
