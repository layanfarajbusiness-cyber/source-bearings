import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const COMPONENT_NAME_DOES_NOT_MATCH_TEXT = "component-name-does-not-match-file";
const MISLEADING_COMPONENT_NAME_TEXT = "misleading-component-name";

const SINGLE_LETTER_COMPONENT_NAME = "single-letter-component-name";
const GENERIC_COMPONENT_NAME = "generic-component-name";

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

type ComponentNameSignal = {
  line: number;
  column: number;
  kind:
    | "generic-component-name"
    | "single-letter-component-name"
    | "misleading-component-name"
    | "component-name-does-not-match-file"
    | "ambiguous-layout-name"
    | "ambiguous-wrapper-name"
    | "page-component-with-weak-name"
    | "unknown";
  componentName: string;
  fileName: string;
  statement: string;
  evidence: string;
};

type ComponentDeclaration = {
  line: number;
  column: number;
  name: string;
  statement: string;
  sourcePreview: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:default\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{/;

const COMPONENT_ARROW_RE =
  /^\s*(?:export\s+)?(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::\s*[^=]+)?=\s*(?:memo\s*\(|forwardRef\s*\(|observer\s*\()?[\s\S]*?=>/;

const DEFAULT_EXPORT_LOCAL_RE =
  /^\s*export\s+default\s+([A-Z][A-Za-z0-9_]*)\s*;?/;

const GENERIC_NAME_RE =
  /^(Component|Container|Wrapper|Box|View|Screen|Page|Section|Block|Panel|Card|Item|List|Content|Layout|Main|Index|Default|Base|Root)$/;

const AMBIGUOUS_LAYOUT_NAME_RE =
  /^(Layout|MainLayout|PageLayout|Container|Wrapper|Shell|Frame|Root)$/;

const AMBIGUOUS_WRAPPER_NAME_RE =
  /^(Wrapper|Container|Box|Inner|Outer|Content|Block|Item|Thing|Element)$/;

const PAGE_FILE_RE = /(^|\/)(page|screen|view|index)\.(tsx|jsx)$/i;

const FRAMEWORK_ALLOWED_FILE_RE =
  /(^|\/)(page|layout|template|loading|error|not-found)\.(tsx|jsx)$/i;

const SEMANTIC_WORDS = [
  "Hero",
  "Header",
  "Footer",
  "Sidebar",
  "Navigation",
  "Nav",
  "Menu",
  "Form",
  "Field",
  "Input",
  "Button",
  "Modal",
  "Dialog",
  "Drawer",
  "Table",
  "List",
  "Card",
  "Chart",
  "Dashboard",
  "Profile",
  "Settings",
  "Search",
  "Filter",
  "Results",
  "Empty",
  "Error",
  "Loading",
  "User",
  "Account",
  "Product",
  "Order",
  "Invoice",
  "Payment",
  "Report",
  "Timeline",
  "Calendar",
  "Editor",
  "Upload",
  "Preview",
];

const JSX_HINTS: Array<{
  nameHint: string;
  pattern: RegExp;
}> = [
  { nameHint: "Form", pattern: /<form\b|type\s*=\s*["'`](submit|email|password)["'`]|onSubmit\s*=/i },
  { nameHint: "Table", pattern: /<table\b|<thead\b|<tbody\b|<tr\b|<DataTable\b/i },
  { nameHint: "Modal", pattern: /<dialog\b|role\s*=\s*["'`]dialog["'`]|<Modal\b|<Dialog\b/i },
  { nameHint: "List", pattern: /<ul\b|<ol\b|\.map\s*\([^)]*=>\s*<li\b|<List\b/i },
  { nameHint: "Button", pattern: /<button\b|<Button\b|onClick\s*=/i },
  { nameHint: "Chart", pattern: /<Chart\b|<LineChart\b|<BarChart\b|<PieChart\b|recharts|chart\.js/i },
  { nameHint: "Search", pattern: /search|placeholder\s*=\s*["'`][^"'`]*search/i },
  { nameHint: "Navigation", pattern: /<nav\b|role\s*=\s*["'`]navigation["'`]|href\s*=/i },
  { nameHint: "Error", pattern: /error|isError|<Error|role\s*=\s*["'`]alert["'`]/i },
  { nameHint: "Loading", pattern: /loading|isLoading|pending|<Spinner|<Skeleton|<Loader/i },
];

const SAFE_COMMENT_RE =
  /\/\/\s*component-name-ok|\/\/\s*naming-ok|\/\*\s*component-name-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b016UnclearComponentNaming: QualityRule = {
  id: "B-016",
  name: "Unclear component naming",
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

      const signals = findUnclearComponentNameSignals(source, filePath);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: b016UnclearComponentNaming.id,
            ruleName: b016UnclearComponentNaming.name,
            category: b016UnclearComponentNaming.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b016UnclearComponentNaming.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Component name is unclear",
            problem:
              "This component name is too generic, ambiguous, misleading, or inconsistent with the file name.",
            evidence: buildEvidence(signal),
            whyItMatters: b016UnclearComponentNaming.docs.whyItMatters,
            recommendation:
              "Rename the component to describe its role in the UI or domain. Prefer names such as UserProfileCard, InvoiceTable, SettingsForm, EmptySearchState, or DashboardMetricsSection instead of generic names.",
            impactAreas: ["readability", "maintainability", "developer-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: b016UnclearComponentNaming.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              componentName: signal.componentName,
            }),
            relatedFiles: [],
            tags: ["components", "naming", "readability", "maintainability"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Component names are the map of the UI. Generic names such as Wrapper, Component, Box, Page, or Content make the codebase harder to navigate and make refactoring riskier.",
    goodPattern:
      "Component names describe the visible purpose, domain, or responsibility: ProductCard, CheckoutForm, UserMenu, MetricsPanel, EmptyState, or SidebarNavigation.",
    badPattern:
      "Components are named Component, Wrapper, Container, Page, Content, Box, or Item, or the component name does not match what it renders.",
  },
};

export default b016UnclearComponentNaming;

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

function findUnclearComponentNameSignals(
  source: string,
  filePath: string,
): ComponentNameSignal[] {
  if (SAFE_COMMENT_RE.test(source)) {
    return [];
  }

  const declarations = findComponentDeclarations(source);
  const fileName = basenameWithoutExtension(filePath);
  const signals: ComponentNameSignal[] = [];

  for (const declaration of declarations) {
    if (isFrameworkAllowedComponentName(filePath, declaration.name)) {
      continue;
    }

    if (declaration.name.length === 1) {
      signals.push(
        createSignal({
          declaration,
          fileName,
          kind: SINGLE_LETTER_COMPONENT_NAME,
          evidence:
            `Component "${declaration.name}" uses a single-letter name, which does not describe its UI responsibility.`,
        }),
      );
      continue;
    }

    if (GENERIC_NAME_RE.test(declaration.name)) {
      signals.push(
        createSignal({
          declaration,
          fileName,
          kind: GENERIC_COMPONENT_NAME,
          evidence:
            `Component "${declaration.name}" is too generic to explain what it renders.`,
        }),
      );
    }

    if (AMBIGUOUS_LAYOUT_NAME_RE.test(declaration.name)) {
      signals.push(
        createSignal({
          declaration,
          fileName,
          kind: "ambiguous-layout-name",
          evidence:
            `Layout-like name "${declaration.name}" does not explain which layout or screen area it owns.`,
        }),
      );
    }

    if (AMBIGUOUS_WRAPPER_NAME_RE.test(declaration.name)) {
      signals.push(
        createSignal({
          declaration,
          fileName,
          kind: "ambiguous-wrapper-name",
          evidence:
            `Wrapper-like name "${declaration.name}" hides the component's real purpose.`,
        }),
      );
    }

    if (
      !FRAMEWORK_ALLOWED_FILE_RE.test(normalizePath(filePath)) &&
      !componentNameMatchesFileName(declaration.name, fileName)
    ) {
      signals.push(
        createSignal({
          declaration,
          fileName,
          kind: COMPONENT_NAME_DOES_NOT_MATCH_TEXT,
          evidence:
            `Component "${declaration.name}" does not clearly match file name "${fileName}".`,
        }),
      );
    }

    const misleadingHint = findMisleadingNameHint(declaration);

    if (misleadingHint && !declaration.name.includes(misleadingHint)) {
      signals.push(
        createSignal({
          declaration,
          fileName,
          kind: MISLEADING_COMPONENT_NAME_TEXT,
          evidence:
            `Component "${declaration.name}" renders ${misleadingHint.toLowerCase()}-like UI but the name does not reflect that responsibility.`,
        }),
      );
    }

    if (
      PAGE_FILE_RE.test(normalizePath(filePath)) &&
      (declaration.name === "Page" || declaration.name === "Screen" || declaration.name === "View")
    ) {
      signals.push(
        createSignal({
          declaration,
          fileName,
          kind: "page-component-with-weak-name",
          evidence:
            `Page component name "${declaration.name}" does not describe the screen purpose.`,
        }),
      );
    }
  }

  return reduceSignals(signals);
}

function findComponentDeclarations(source: string): ComponentDeclaration[] {
  const lines = source.split(/\r?\n/);
  const declarations: ComponentDeclaration[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const functionMatch = COMPONENT_DECLARATION_RE.exec(line);
    const arrowMatch = COMPONENT_ARROW_RE.exec(line);
    const defaultLocalMatch = DEFAULT_EXPORT_LOCAL_RE.exec(line);
    const name = functionMatch?.[1] ?? arrowMatch?.[1] ?? defaultLocalMatch?.[1];

    if (!name) {
      continue;
    }

    declarations.push({
      line: index + 1,
      column: Math.max(1, rawLine.indexOf(name) + 1),
      name,
      statement: collectStatement(lines, index),
      sourcePreview: collectComponentPreview(lines, index),
    });
  }

  return reduceDeclarations(declarations);
}

function createSignal(input: {
  declaration: ComponentDeclaration;
  fileName: string;
  kind: ComponentNameSignal["kind"];
  evidence: string;
}): ComponentNameSignal {
  return {
    line: input.declaration.line,
    column: input.declaration.column,
    kind: input.kind,
    componentName: input.declaration.name,
    fileName: input.fileName,
    statement: input.declaration.statement,
    evidence: input.evidence,
  };
}

function findMisleadingNameHint(declaration: ComponentDeclaration): string | undefined {
  if (hasSemanticWord(declaration.name)) {
    return undefined;
  }

  for (const hint of JSX_HINTS) {
    if (hint.pattern.test(declaration.sourcePreview)) {
      return hint.nameHint;
    }
  }

  return undefined;
}

function hasSemanticWord(componentName: string): boolean {
  return SEMANTIC_WORDS.some((word) => componentName.includes(word));
}

function componentNameMatchesFileName(componentName: string, fileName: string): boolean {
  const normalizedComponent = normalizeName(componentName);
  const normalizedFile = normalizeName(fileName);

  if (!normalizedFile || normalizedFile === "index") {
    return true;
  }

  return (
    normalizedComponent === normalizedFile ||
    normalizedComponent.includes(normalizedFile) ||
    normalizedFile.includes(normalizedComponent)
  );
}

function isFrameworkAllowedComponentName(filePath: string, componentName: string): boolean {
  const normalizedPath = normalizePath(filePath);

  if (!FRAMEWORK_ALLOWED_FILE_RE.test(normalizedPath)) {
    return false;
  }

  return ["Page", "Layout", "Template", "Loading", "Error", "NotFound"].includes(componentName);
}

function inferSeverity(
  signal: ComponentNameSignal,
  filePath: string,
): Finding["severity"] {
  if (FRAMEWORK_ALLOWED_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === SINGLE_LETTER_COMPONENT_NAME ||
    signal.kind === GENERIC_COMPONENT_NAME ||
    signal.kind === MISLEADING_COMPONENT_NAME_TEXT
  ) {
    return "warning";
  }

  return b016UnclearComponentNaming.defaultSeverity;
}

function inferConfidence(signal: ComponentNameSignal): Finding["confidence"] {
  if (
    signal.kind === SINGLE_LETTER_COMPONENT_NAME ||
    signal.kind === GENERIC_COMPONENT_NAME ||
    signal.kind === COMPONENT_NAME_DOES_NOT_MATCH_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: ComponentNameSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Component name: ${signal.componentName}.`,
    `File name: ${signal.fileName}.`,
    `Statement: ${signal.statement}`,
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
      line.includes("{") ||
      line.includes("=>") ||
      line.includes(";") ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function collectComponentPreview(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 120);
    index += 1
  ) {
    collected.push(lines[index] ?? "");
  }

  return collected.join("\n");
}

function reduceDeclarations(declarations: ComponentDeclaration[]): ComponentDeclaration[] {
  const seen = new Set<string>();
  const reduced: ComponentDeclaration[] = [];

  for (const declaration of declarations) {
    const key = `${declaration.line}:${declaration.name}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(declaration);
  }

  return reduced;
}

function reduceSignals(signals: ComponentNameSignal[]): ComponentNameSignal[] {
  const seen = new Set<string>();
  const reduced: ComponentNameSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.componentName}`;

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
  kind: string;
  componentName: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    input.componentName,
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function basenameWithoutExtension(filePath: string): string {
  const normalizedPath = normalizePath(filePath);
  const baseName = normalizedPath.split("/").pop() ?? normalizedPath;

  return baseName
    .replace(/\.(test|spec|e2e|integration|stories)\.(tsx|jsx)$/i, "")
    .replace(/\.(tsx|jsx)$/i, "");
}

function normalizeName(value: string): string {
  return value
    .replace(/\.(tsx|jsx)$/i, "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.toLowerCase())
    .join("");
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}