import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const RULE_SCORE_0_6 = 0.6;
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_180 = 180;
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

type PropDrillingSignal = {
  line: number;
  column: number;
  componentName: string;
  propNames: string[];
  forwardedPropNames: string[];
  statement: string;
  evidence: string;
};

type ComponentBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
  props: string[];
};

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:function|const)\s+([A-Z][A-Za-z0-9_]*)\b/;

const FUNCTION_COMPONENT_PROPS_RE =
  /^\s*(?:export\s+)?function\s+[A-Z][A-Za-z0-9_]*\s*\(\s*(?:\{([^}]*)\}|([a-zA-Z_$][\w$]*))/;

const ARROW_COMPONENT_PROPS_RE =
  /^\s*(?:export\s+)?const\s+[A-Z][A-Za-z0-9_]*\s*=\s*(?:\(\s*)?(?:\{([^}]*)\}|([a-zA-Z_$][\w$]*))/;

const JSX_CHILD_RE = /<([A-Z][A-Za-z0-9_.]*)\s+([^>]*?)\/?>/g;

const JSX_PROP_RE = /\b([a-zA-Z_$][\w$]*)\s*=\s*\{/g;

const REST_SPREAD_RE = /\{\s*\.\.\.([a-zA-Z_$][\w$]*)\s*\}/;

const EVENT_PROP_RE = /^on[A-Z]/;

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const STORY_PATH_RE =
  /\.(stories|story)\.(ts|tsx|js|jsx)$/i;

const UI_FILE_RE =
  /\.(tsx|jsx)$|\/(components|pages|app|ui|views|screens|layouts|widgets)\//i;

export const c001PropDrilling: QualityRule = {
  id: "R-013",
  name: "Prop drilling",
  category: "state",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["ui_component", "page"],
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

      if (!isUiFile(filePath)) {
        continue;
      }

      const components = findComponentBlocks(source);

      for (const component of components) {
        const signal = detectPropDrilling(component);

        if (!signal) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: c001PropDrilling.id,
            ruleName: c001PropDrilling.name,
            category: c001PropDrilling.category,
            severity: c001PropDrilling.defaultSeverity,
            confidence: inferConfidence(signal, component),
            maturity: c001PropDrilling.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            endLine: component.endLine,
            title: "Component appears to forward too many props",
            problem:
              "This component receives several props and forwards many of them into child components, which is a prop-drilling signal.",
            evidence: buildEvidence(signal, component),
            whyItMatters: c001PropDrilling.docs.whyItMatters,
            recommendation:
              "Review whether this component should own the state, split the child boundary, group related props into a smaller object, or move shared state into a closer provider/hook.",
            impactAreas: ["maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: c001PropDrilling.id,
              filePath,
              componentName: component.name,
              startLine: component.startLine,
              forwardedProps: signal.forwardedPropNames,
            }),
            relatedFiles: [],
            tags: ["state", "ui", "prop-drilling", "component-boundary"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Prop drilling makes components harder to change because intermediate components must know about data they do not actually own. This increases coupling and makes UI behavior harder to test.",
    goodPattern:
      "Keep props local to the component that needs them, compose children closer to the state owner, or use a focused hook/provider for shared state.",
    badPattern:
      "A parent receives many props and mostly passes them through to children without using them meaningfully.",
  },
};

export default c001PropDrilling;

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

  return TEST_PATH_RE.test(normalizedPath) || STORY_PATH_RE.test(normalizedPath);
}

function isUiFile(filePath: string): boolean {
  return UI_FILE_RE.test(filePath.replace(/\\/g, "/"));
}

function findComponentBlocks(source: string): ComponentBlock[] {
  const lines = source.split(/\r?\n/);
  const components: ComponentBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = COMPONENT_DECLARATION_RE.exec(line);

    if (!match?.[1]) {
      continue;
    }

    const name = match[1];
    const endIndex = findBlockEndLine(lines, index);
    const blockSource = lines.slice(index, endIndex + 1).join("\n");
    const props = extractComponentProps(line, blockSource);

    if (props.length === 0) {
      continue;
    }

    components.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: blockSource,
      props,
    });

    index = endIndex;
  }

  return components;
}

function extractComponentProps(openingLine: string, source: string): string[] {
  const functionMatch = FUNCTION_COMPONENT_PROPS_RE.exec(openingLine);
  const arrowMatch = ARROW_COMPONENT_PROPS_RE.exec(openingLine);

  const destructured = functionMatch?.[1] ?? arrowMatch?.[1];
  const propsObjectName = functionMatch?.[2] ?? arrowMatch?.[2];

  if (destructured) {
    return parseDestructuredProps(destructured);
  }

  if (propsObjectName) {
    return extractPropsObjectAccesses(source, propsObjectName);
  }

  return [];
}

function parseDestructuredProps(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*[:=].*$/, "").trim())
    .map((part) => part.replace(/^\.\.\./, "").trim())
    .filter(isLikelyPropName);
}

function extractPropsObjectAccesses(source: string, propsObjectName: string): string[] {
  const propAccessRe = new RegExp(
    `\\b${escapeRegExp(propsObjectName)}\\.([a-zA-Z_$][\\w$]*)\\b`,
    "g",
  );

  return uniqueSorted(
    [...source.matchAll(propAccessRe)]
      .map((match) => match[1])
      .filter((value): value is string => Boolean(value))
      .filter(isLikelyPropName),
  );
}

function detectPropDrilling(component: ComponentBlock): PropDrillingSignal | undefined {
  const forwardedProps = findForwardedProps(component);

  if (forwardedProps.length < 4) {
    return undefined;
  }

  const receivedSet = new Set(component.props);
  const forwardedReceivedProps = forwardedProps.filter((prop) => receivedSet.has(prop));

  const nonEventForwardedProps = forwardedReceivedProps.filter(
    (prop) => !EVENT_PROP_RE.test(prop),
  );

  if (forwardedReceivedProps.length < 4 && nonEventForwardedProps.length < 3) {
    return undefined;
  }

  const lines = component.source.split(/\r?\n/);
  const firstForwardLineIndex = lines.findIndex((line) =>
    forwardedReceivedProps.some((prop) =>
      new RegExp(`\\b${escapeRegExp(prop)}\\s*=\\s*\\{\\s*${escapeRegExp(prop)}\\s*\\}`).test(
        line,
      ),
    ),
  );

  return {
    line: firstForwardLineIndex === -1
      ? component.startLine
      : component.startLine + firstForwardLineIndex,
    column: 1,
    componentName: component.name,
    propNames: component.props,
    forwardedPropNames: uniqueSorted(forwardedReceivedProps),
    statement: component.source,
    evidence: `Component "${component.name}" forwards ${forwardedReceivedProps.length} received prop(s) into child components.`,
  };
}

function findForwardedProps(component: ComponentBlock): string[] {
  const forwarded: string[] = [];
  const receivedSet = new Set(component.props);

  for (const jsxMatch of component.source.matchAll(JSX_CHILD_RE)) {
    const propsSource = jsxMatch[2] ?? "";

    for (const propMatch of propsSource.matchAll(JSX_PROP_RE)) {
      const propName = propMatch[1];

      if (propName && receivedSet.has(propName)) {
        forwarded.push(propName);
      }
    }

    const spreadMatch = REST_SPREAD_RE.exec(propsSource);

    if (spreadMatch?.[1] && receivedSet.has(spreadMatch[1])) {
      forwarded.push(spreadMatch[1]);
    }
  }

  return uniqueSorted(forwarded);
}

function inferConfidence(
  signal: PropDrillingSignal,
  component: ComponentBlock,
): Finding["confidence"] {
  const forwardedRatio = signal.forwardedPropNames.length / Math.max(1, component.props.length);

  if (signal.forwardedPropNames.length >= 6 && forwardedRatio >= RULE_SCORE_0_6) {
    return "confirmed";
  }

  if (signal.forwardedPropNames.length >= 4) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(
  signal: PropDrillingSignal,
  component: ComponentBlock,
): string[] {
  return [
    signal.evidence,
    `Received props: ${component.props.slice(0, RULE_SCORE_12).join(", ")}.`,
    `Forwarded received props: ${signal.forwardedPropNames.slice(0, RULE_SCORE_12).join(", ")}.`,
    `Component spans ${component.endLine - component.startLine + 1} line(s).`,
  ];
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

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_180);
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  componentName: string;
  startLine: number;
  forwardedProps: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.componentName,
    String(input.startLine),
    stableHash(input.forwardedProps.join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function isLikelyPropName(value: string | undefined): value is string {
  return Boolean(
    value &&
      /^[a-zA-Z_$][\w$]*$/.test(value) &&
      !["children", "className", "style", "key", "ref"].includes(value),
  );
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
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
