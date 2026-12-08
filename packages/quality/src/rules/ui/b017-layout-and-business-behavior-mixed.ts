import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
const LAYOUT_WITH_PRICING_OR_PERMISSION_TEXT = "layout-with-pricing-or-permission-logic";
const LAYOUT_WITH_DATA_TRANSFORMATION_TEXT = "layout-with-data-transformation";
const LAYOUT_WITH_DOMAIN_MUTATIONS_TEXT = "layout-with-domain-mutations";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_140 = 140;
const RULE_SCORE_700 = 700;
const RULE_SCORE_5381 = 5381;

const MIXED_LAYOUT_AND_BUSINESS = "mixed-layout-and-business-behavior";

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

type LayoutBusinessSignal = {
  line: number;
  column: number;
  kind:
    | "layout-with-business-branching"
    | "layout-with-domain-mutations"
    | "layout-with-pricing-or-permission-logic"
    | "layout-with-data-transformation"
    | "layout-with-workflow-decision"
    | "layout-with-validation-logic"
    | "mixed-layout-and-business-behavior"
    | "unknown";
  componentName?: string;
  statement: string;
  evidence: string;
  metrics: {
    layoutSignalCount: number;
    businessSignalCount: number;
    transformationSignalCount: number;
    mutationSignalCount: number;
    validationSignalCount: number;
    componentLineCount: number;
  };
};

type ComponentBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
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

const LAYOUT_SIGNAL_RE =
  /<(main|section|article|aside|header|footer|nav|div)\b|className\s*=\s*["'`][^"'`]*(grid|flex|container|wrapper|layout|stack|gap-|space-y-|space-x-|columns-|min-h-|max-w-|mx-auto|px-|py-)[^"'`]*["'`]|<(Layout|Shell|Container|Stack|Grid|Flex|Box|Panel|Card|Section)\b/g;

const BUSINESS_BRANCH_RE =
  /\b(if|else\s+if|switch|case)\s*\([^)]*(status|role|permission|plan|tier|price|amount|balance|quota|limit|subscription|payment|invoice|order|approval|workflow|stage|state|risk|score|eligibility|policy)[^)]*\)|\b(status|role|permission|plan|tier|price|amount|balance|quota|limit|subscription|payment|invoice|order|approval|workflow|stage|state|risk|score|eligibility|policy)\s*[=!<>]=/gi;

const DOMAIN_MUTATION_RE =
  /\b(create|update|delete|remove|approve|reject|submit|publish|archive|restore|cancel|refund|charge|pay|assign|unassign|activate|deactivate|upgrade|downgrade|retry|sync|import|export)[A-Z_a-z0-9]*\s*\(|\b(api|client|service|repository|mutation|mutate|dispatch)\.(create|update|delete|post|put|patch|remove|approve|reject|submit|publish|cancel)\b/gi;

const PRICING_PERMISSION_RE =
  /\b(can[A-Z][A-Za-z0-9_]*|hasPermission|isAllowed|isAdmin|isOwner|role|permission|policy|acl|rbac|plan|tier|price|pricing|discount|coupon|tax|subtotal|total|amount|currency|subscription|billing)\b/gi;

const DATA_TRANSFORMATION_RE =
  /\.map\s*\([^)]*=>[\s\S]*(?:return\s+)?\{|\.(filter|reduce|sort|groupBy)\s*\(|Object\.(entries|values|keys)\s*\([^)]*\)\.map|new\s+Map\s*\(|Array\.from\s*\(/g;

const WORKFLOW_DECISION_RE =
  /\b(nextStep|previousStep|currentStep|step|stage|workflow|transition|stateMachine|approvalStatus|decision|routeTo|redirectTo|canProceed|isComplete|isBlocked|blockingReason)\b/gi;

const VALIDATION_LOGIC_RE =
  /\b(validate|isValid|invalid|errors|schema\.parse|schema\.safeParse|safeParse|z\.object|yup\.object|required|minLength|maxLength|regex|rules)\b/gi;

const RENDER_ONLY_ALLOWLIST_RE =
  /\b(isOpen|isActive|isSelected|isExpanded|isCollapsed|isVisible|show|hide|selectedTab|activeTab|theme|variant|size)\b/i;

const SAFE_COMMENT_RE =
  /\/\/\s*layout-business-ok|\/\/\s*mixed-behavior-ok|\/\*\s*layout-business-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b017LayoutAndBusinessBehaviorMixed: QualityRule = {
  id: "B-017",
  name: "Layout and business behavior mixed",
  category: "ui",
  defaultSeverity: "warning",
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

      const signals = findLayoutBusinessMixedSignals(source);

      for (const signal of signals) {
        const finding = createWave3Finding({
            ruleId: b017LayoutAndBusinessBehaviorMixed.id,
            ruleName: b017LayoutAndBusinessBehaviorMixed.name,
            category: b017LayoutAndBusinessBehaviorMixed.category,
            source,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b017LayoutAndBusinessBehaviorMixed.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Layout component mixes business behavior",
            problem:
              "This component appears to mix visual layout/composition with business decisions, workflow rules, domain mutations, validation, or data transformation.",
            evidence: buildEvidence(signal),
            whyItMatters: b017LayoutAndBusinessBehaviorMixed.docs.whyItMatters,
            recommendation:
              "Separate business behavior from layout. Move domain rules, mutations, validation, and data transformation into hooks, services, view-model builders, or child containers. Keep layout components focused on composition and presentation.",
            impactAreas: ["architecture", "maintainability", "testability"],
            dedupeKey: buildDedupeKey({
              ruleId: b017LayoutAndBusinessBehaviorMixed.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "architecture", "business-logic", "layout"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "When layout and business behavior live together, visual changes can accidentally break rules, pricing, permissions, workflow, or data transformations. It also makes the real business behavior difficult to test independently.",
    goodPattern:
      "Layout components compose sections and pass props. Business rules live in services, hooks, reducers, state machines, view-model builders, or domain modules.",
    badPattern:
      "A page or layout component contains grids/cards/sections while also calculating permissions, prices, workflow transitions, validation, mutations, or domain transformations.",
  },
};

export default b017LayoutAndBusinessBehaviorMixed;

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

function findLayoutBusinessMixedSignals(source: string): LayoutBusinessSignal[] {
  if (SAFE_COMMENT_RE.test(source)) {
    return [];
  }

  const components = findComponentBlocks(source);
  const signals: LayoutBusinessSignal[] = [];

  for (const component of components) {
    const metrics = buildMetrics(component.source);

    if (metrics.layoutSignalCount < 6 || metrics.businessSignalCount === 0) {
      continue;
    }

    const firstBusinessLine = findFirstBusinessLine(component);
    const statement = collectSignalStatement(component.source);

    if (metrics.mutationSignalCount >= 1 && metrics.layoutSignalCount >= 5) {
      signals.push(
        createSignal({
          component,
          line: firstBusinessLine,
          kind: LAYOUT_WITH_DOMAIN_MUTATIONS_TEXT,
          metrics,
          statement,
          evidence:
            `Component "${component.name}" contains layout markup and domain mutation/action signals.`,
        }),
      );
    }

    if (countMatches(component.source, PRICING_PERMISSION_RE) >= 3 && metrics.layoutSignalCount >= 5) {
      signals.push(
        createSignal({
          component,
          line: firstBusinessLine,
          kind: LAYOUT_WITH_PRICING_OR_PERMISSION_TEXT,
          metrics,
          statement,
          evidence:
            `Component "${component.name}" mixes layout with pricing, plan, permission, or role logic.`,
        }),
      );
    }

    if (metrics.transformationSignalCount >= 2 && metrics.layoutSignalCount >= 6) {
      signals.push(
        createSignal({
          component,
          line: firstBusinessLine,
          kind: LAYOUT_WITH_DATA_TRANSFORMATION_TEXT,
          metrics,
          statement,
          evidence:
            `Component "${component.name}" mixes layout with data transformation logic.`,
        }),
      );
    }

    if (countMatches(component.source, WORKFLOW_DECISION_RE) >= 3 && metrics.layoutSignalCount >= 6) {
      signals.push(
        createSignal({
          component,
          line: firstBusinessLine,
          kind: "layout-with-workflow-decision",
          metrics,
          statement,
          evidence:
            `Component "${component.name}" mixes layout with workflow or state-transition decisions.`,
        }),
      );
    }

    if (metrics.validationSignalCount >= 2 && metrics.layoutSignalCount >= 5) {
      signals.push(
        createSignal({
          component,
          line: firstBusinessLine,
          kind: "layout-with-validation-logic",
          metrics,
          statement,
          evidence:
            `Component "${component.name}" mixes layout with validation logic.`,
        }),
      );
    }

    if (
      metrics.businessSignalCount >= 4 &&
      metrics.layoutSignalCount >= 10 &&
      metrics.componentLineCount >= RULE_SCORE_140
    ) {
      signals.push(
        createSignal({
          component,
          line: firstBusinessLine,
          kind: MIXED_LAYOUT_AND_BUSINESS,
          metrics,
          statement,
          evidence:
            `Component "${component.name}" is layout-heavy and business-logic-heavy at the same time.`,
        }),
      );
    }

    if (
      countMatches(component.source, BUSINESS_BRANCH_RE) >= 2 &&
      metrics.layoutSignalCount >= 8 &&
      !RENDER_ONLY_ALLOWLIST_RE.test(component.source)
    ) {
      signals.push(
        createSignal({
          component,
          line: firstBusinessLine,
          kind: "layout-with-business-branching",
          metrics,
          statement,
          evidence:
            `Component "${component.name}" contains business-oriented branching inside a layout-heavy component.`,
        }),
      );
    }
  }

  if (signals.length === 0) {
    const metrics = buildMetrics(source);

    if (metrics.layoutSignalCount >= 8 && metrics.businessSignalCount >= 6) {
      const fallbackComponent: ComponentBlock = {
        name: "component",
        startLine: 1,
        endLine: source.split(/\r?\n/).length,
        source,
      };

      signals.push(
        createSignal({
          component: fallbackComponent,
          line: findFirstBusinessLine(fallbackComponent),
          kind: MIXED_LAYOUT_AND_BUSINESS,
          metrics,
          statement: collectSignalStatement(source),
          evidence:
            "The file-level fallback found many layout and business-behavior signals after component block scanning produced no focused signal.",
        }),
      );
    }
  }

  return reduceSignals(signals);
}

function findComponentBlocks(source: string): ComponentBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: ComponentBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const declarationMatch = COMPONENT_DECLARATION_RE.exec(line);
    const arrowMatch = COMPONENT_ARROW_RE.exec(line);
    const name = declarationMatch?.[1] ?? arrowMatch?.[1];

    if (!name) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);
    const componentSource = lines.slice(index, endIndex + 1).join("\n");

    blocks.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: componentSource,
    });

    index = endIndex;
  }

  return blocks;
}

function buildMetrics(source: string): LayoutBusinessSignal["metrics"] {
  const mutationSignalCount = countMatches(source, DOMAIN_MUTATION_RE);
  const transformationSignalCount = countMatches(source, DATA_TRANSFORMATION_RE);
  const validationSignalCount = countMatches(source, VALIDATION_LOGIC_RE);
  const branchSignalCount = countMatches(source, BUSINESS_BRANCH_RE);
  const pricingPermissionCount = countMatches(source, PRICING_PERMISSION_RE);
  const workflowSignalCount = countMatches(source, WORKFLOW_DECISION_RE);

  return {
    layoutSignalCount: countMatches(source, LAYOUT_SIGNAL_RE),
    businessSignalCount:
      branchSignalCount +
      mutationSignalCount +
      pricingPermissionCount +
      workflowSignalCount +
      transformationSignalCount +
      validationSignalCount,
    transformationSignalCount,
    mutationSignalCount,
    validationSignalCount,
    componentLineCount: source.split(/\r?\n/).length,
  };
}

function createSignal(input: {
  component: ComponentBlock;
  line: number;
  kind: LayoutBusinessSignal["kind"];
  metrics: LayoutBusinessSignal["metrics"];
  statement: string;
  evidence: string;
}): LayoutBusinessSignal {
  return {
    line: input.line,
    column: 1,
    kind: input.kind,
    componentName: input.component.name,
    statement: input.statement,
    evidence: input.evidence,
    metrics: input.metrics,
  };
}

function findFirstBusinessLine(component: ComponentBlock): number {
  const lines = component.source.split(/\r?\n/);
  const patterns = [
    BUSINESS_BRANCH_RE,
    DOMAIN_MUTATION_RE,
    PRICING_PERMISSION_RE,
    DATA_TRANSFORMATION_RE,
    WORKFLOW_DECISION_RE,
    VALIDATION_LOGIC_RE,
  ];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (patterns.some((pattern) => new RegExp(pattern.source, pattern.flags).test(line))) {
      return component.startLine + index;
    }
  }

  return component.startLine;
}

function collectSignalStatement(source: string): string {
  const lines = source.split(/\r?\n/);
  const firstRelevantIndex = lines.findIndex((line) =>
    BUSINESS_BRANCH_RE.test(line) ||
    DOMAIN_MUTATION_RE.test(line) ||
    PRICING_PERMISSION_RE.test(line) ||
    DATA_TRANSFORMATION_RE.test(line) ||
    WORKFLOW_DECISION_RE.test(line) ||
    VALIDATION_LOGIC_RE.test(line),
  );

  const start = firstRelevantIndex === -1 ? 0 : firstRelevantIndex;
  return lines.slice(start, Math.min(lines.length, start + 8)).join(" ").replace(/\s+/g, " ").trim();
}

function inferSeverity(signal: LayoutBusinessSignal, filePath: string): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.kind === LAYOUT_WITH_DATA_TRANSFORMATION_TEXT) {
    return "info";
  }

  if (
    signal.kind === LAYOUT_WITH_DOMAIN_MUTATIONS_TEXT ||
    signal.kind === LAYOUT_WITH_PRICING_OR_PERMISSION_TEXT ||
    signal.kind === MIXED_LAYOUT_AND_BUSINESS
  ) {
    return "warning";
  }

  return b017LayoutAndBusinessBehaviorMixed.defaultSeverity;
}

function inferConfidence(signal: LayoutBusinessSignal): Finding["confidence"] {
  if (
    signal.kind === LAYOUT_WITH_DOMAIN_MUTATIONS_TEXT ||
    signal.kind === MIXED_LAYOUT_AND_BUSINESS ||
    signal.metrics.businessSignalCount >= 7
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: LayoutBusinessSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Component: ${signal.componentName ?? "unknown"}.`,
    `Detected pattern: ${signal.kind}.`,
    `Layout signals: ${signal.metrics.layoutSignalCount}.`,
    `Business behavior signals: ${signal.metrics.businessSignalCount}.`,
    `Transformation signals: ${signal.metrics.transformationSignalCount}.`,
    `Mutation signals: ${signal.metrics.mutationSignalCount}.`,
    `Validation signals: ${signal.metrics.validationSignalCount}.`,
    `Component lines: ${signal.metrics.componentLineCount}.`,
    `Statement: ${signal.statement}`,
  ];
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

    if (started && depth <= 0 && index > startIndex) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + RULE_SCORE_700);
}

function countMatches(source: string, pattern: RegExp): number {
  const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
  const globalPattern = new RegExp(pattern.source, flags);

  return [...source.matchAll(globalPattern)].length;
}

function reduceSignals(signals: LayoutBusinessSignal[]): LayoutBusinessSignal[] {
  const seen = new Set<string>();
  const reduced: LayoutBusinessSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.componentName ?? "component"}:${signal.kind}:${signal.line}`;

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
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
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
