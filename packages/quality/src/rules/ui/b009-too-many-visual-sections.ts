import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const TOO_MANY_SECTIONS_IN_COMPONENT_TEXT = "too-many-sections-in-component";
const TOO_MANY_LAYOUT_GROUPS_TEXT = "too-many-layout-groups";
const RULE_SCORE_12 = 12;
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_20 = 20;
const RULE_SCORE_22 = 22;
const RULE_SCORE_28 = 28;
const RULE_SCORE_30 = 30;
const RULE_SCORE_34 = 34;
const RULE_SCORE_44 = 44;
const RULE_SCORE_50 = 50;
const RULE_SCORE_64 = 64;
const RULE_SCORE_86 = 86;
const RULE_SCORE_120 = 120;
const RULE_SCORE_160 = 160;
const RULE_SCORE_220 = 220;
const RULE_SCORE_260 = 260;
const RULE_SCORE_700 = 700;

const B009_TOO_MANY_180_THRESHOLD = 180;
const MIXED_PAGE_LAYOUT_AND = "mixed-page-layout-and-widget";
const LONG_PAGE_COMPONENT = "long-page-component";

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

type VisualSectionSignal = {
  line: number;
  column: number;
  kind:
    | "too-many-sections-in-component"
    | "too-many-cards-in-component"
    | "too-many-headings-in-component"
    | "too-many-layout-groups"
    | "mixed-page-layout-and-widget"
    | "long-page-component"
    | "unknown";
  componentName?: string;
  statement: string;
  evidence: string;
  metrics: {
    sectionCount: number;
    cardCount: number;
    headingCount: number;
    layoutGroupCount: number;
    componentLineCount: number;
    returnLineCount: number;
  };
};

type ComponentBlock = {
  name: string;
  startLine: number;
  endLine: number;
  source: string;
  returnSource: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const COMPONENT_DECLARATION_RE =
  /^\s*(?:export\s+)?(?:default\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\s*\{/;

const COMPONENT_ARROW_RE =
  /^\s*(?:export\s+)?(?:const|let)\s+([A-Z][A-Za-z0-9_]*)\s*(?::\s*[^=]+)?=\s*(?:memo\s*\()?[\s\S]*?=>\s*(?:\{|<|\()/;

const SECTION_TAG_RE =
  /<(section|main|article|aside|header|footer|nav)\b/gi;

const SECTION_COMPONENT_RE =
  /<[A-Z][A-Za-z0-9_]*(Section|Panel|Block|Region|Area|Group|Container|Layout)\b/g;

const CARD_COMPONENT_RE =
  /<(Card|.*Card|Panel|Tile|Widget|Box|Surface|Paper|ListItem|FeatureCard|StatCard|InfoCard)\b/g;

const HEADING_RE =
  /<(h[1-6]|Heading|Title|Subtitle|SectionTitle|CardTitle|Typography)\b/g;

const LAYOUT_GROUP_RE =
  /<(div|section|main|article)\b[^>]*(className\s*=\s*["'`][^"'`]*(grid|flex|space-y-|gap-|columns-|container|wrapper|layout|stack)[^"'`]*["'`]|role\s*=\s*["'`](region|group|list)["'`])/gi;

const PAGE_PATH_RE = /\/(app|pages|routes|screens|views)\//i;

const WIDGET_SIGNAL_RE =
  /<(Form|Table|DataTable|Chart|Tabs|Accordion|Modal|Dialog|Drawer|Carousel|Calendar|Kanban|Editor|Map|Upload|Dropzone)\b/g;

const SAFE_COMMENT_RE =
  /\/\/\s*visual-sections-ok|\/\/\s*page-composition-ok|\/\*\s*visual-sections-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const IMPORTED_SECTION_RE =
  /import\s+\{?[^;\n]*(Section|Panel|Block|Hero|Features|Pricing|Faq|CTA|Header|Footer)[^;\n]*\}?\s+from\s+["'`][^"'`]+["'`]/gi;

const STATE_OR_BEHAVIOR_RE =
  /\b(useState|useEffect|useReducer|useQuery|useMutation|fetch\s*\(|axios\.|handle[A-Z][A-Za-z0-9_]*|on[A-Z][A-Za-z0-9_]*)\b/;

export const b009Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_86,
  infoThreshold: RULE_SCORE_64,
  shadowThreshold: RULE_SCORE_44,
  positiveSignalWeights: {
    many_visual_sections: RULE_SCORE_28,
    large_jsx_surface: RULE_SCORE_20,
    many_cards_or_headings: RULE_SCORE_16,
    mixed_page_widgets: RULE_SCORE_22,
    limited_component_extraction: RULE_SCORE_16,
    ui_component_context: 10,
  },
  negativeSignalWeights: {
    composed_from_imported_sections: RULE_SCORE_34,
    simple_static_page: RULE_SCORE_28,
    safe_composition_comment: RULE_SCORE_50,
    page_shell_only: RULE_SCORE_30,
  },
  maxVisiblePerFile: 2,
};

export const b009TooManyVisualSections: QualityRule = {
  id: "B-009",
  name: "Too many visual sections",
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

      const signals = findTooManyVisualSectionSignals(source, filePath);

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignals(signal, source),
          negativeSignals: collectNegativeSignals(signal, source, filePath),
          calibration: b009Calibration,
          strongContext: hasStrongVisualSectionContext(signal, source),
          baseScore: 8,
        });
        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: b009TooManyVisualSections.id,
            ruleName: b009TooManyVisualSections.name,
            category: b009TooManyVisualSections.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b009TooManyVisualSections.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Component has too many visual sections",
            problem:
              "This component appears to contain too many visual sections or layout groups in one file, making the screen harder to scan, compose, and maintain.",
            evidence: buildEvidence(signal),
            whyItMatters: b009TooManyVisualSections.docs.whyItMatters,
            recommendation:
              "Split the screen into named section components. Keep the page component as a composition layer and move each visual section, card group, or complex widget into its own focused component.",
            impactAreas: ["readability", "maintainability", "component-architecture"],
            dedupeKey: buildDedupeKey({
              ruleId: b009TooManyVisualSections.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              componentName: signal.componentName,
            }),
            relatedFiles: [],
            tags: ["components", "layout", "visual-sections", "composition"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "A component with too many visual sections becomes a whole screen hidden inside one file. Layout, content, widgets, and behavior become coupled, which makes design changes and reuse harder.",
    goodPattern:
      "A page composes named sections such as HeroSection, MetricsSection, FiltersPanel, ResultsTable, and EmptyState, while each section owns a focused part of the UI.",
    badPattern:
      "One component renders many sections, cards, headings, grids, panels, and widgets directly in one large return block.",
  },
};

export default b009TooManyVisualSections;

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

function findTooManyVisualSectionSignals(
  source: string,
  filePath: string,
): VisualSectionSignal[] {
  if (SAFE_COMMENT_RE.test(source)) {
    return [];
  }

  const components = findComponentBlocks(source);
  const signals: VisualSectionSignal[] = [];

  for (const component of components) {
    const returnSource = component.returnSource || component.source;
    const metrics = buildVisualMetrics(component, returnSource);

    if (metrics.sectionCount >= 8) {
      signals.push(
        createSignal({
          component,
          kind: TOO_MANY_SECTIONS_IN_COMPONENT_TEXT,
          metrics,
          evidence: `Component "${component.name}" renders ${metrics.sectionCount} section-like region(s).`,
        }),
      );
    }

    if (metrics.cardCount >= 10) {
      signals.push(
        createSignal({
          component,
          kind: "too-many-cards-in-component",
          metrics,
          evidence: `Component "${component.name}" renders ${metrics.cardCount} card/panel-like element(s).`,
        }),
      );
    }

    if (metrics.headingCount >= 8) {
      signals.push(
        createSignal({
          component,
          kind: "too-many-headings-in-component",
          metrics,
          evidence: `Component "${component.name}" renders ${metrics.headingCount} heading-like element(s).`,
        }),
      );
    }

    if (metrics.layoutGroupCount >= RULE_SCORE_12) {
      signals.push(
        createSignal({
          component,
          kind: TOO_MANY_LAYOUT_GROUPS_TEXT,
          metrics,
          evidence: `Component "${component.name}" contains ${metrics.layoutGroupCount} layout group signal(s).`,
        }),
      );
    }

    const widgetCount = countMatches(returnSource, WIDGET_SIGNAL_RE);
    if (
      PAGE_PATH_RE.test(normalizePath(filePath)) &&
      metrics.sectionCount >= 5 &&
      widgetCount >= 2 &&
      metrics.componentLineCount >= B009_TOO_MANY_180_THRESHOLD
    ) {
      signals.push(
        createSignal({
          component,
          kind: MIXED_PAGE_LAYOUT_AND,
          metrics,
          evidence:
            `Page component "${component.name}" mixes page sections and complex widgets in one component.`,
        }),
      );
    }

    if (
      metrics.componentLineCount >= RULE_SCORE_260 &&
      metrics.returnLineCount >= RULE_SCORE_160 &&
      metrics.sectionCount >= 4
    ) {
      signals.push(
        createSignal({
          component,
          kind: LONG_PAGE_COMPONENT,
          metrics,
          evidence:
            `Component "${component.name}" has a long render block with multiple visual sections.`,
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
      returnSource: extractReturnSource(componentSource),
    });

    index = endIndex;
  }

  return blocks;
}

function buildVisualMetrics(
  component: ComponentBlock,
  returnSource: string,
): VisualSectionSignal["metrics"] {
  const componentLineCount = component.source.split(/\r?\n/).length;
  const returnLineCount = returnSource.split(/\r?\n/).length;

  return {
    sectionCount:
      countMatches(returnSource, SECTION_TAG_RE) +
      countMatches(returnSource, SECTION_COMPONENT_RE),
    cardCount: countMatches(returnSource, CARD_COMPONENT_RE),
    headingCount: countMatches(returnSource, HEADING_RE),
    layoutGroupCount: countMatches(returnSource, LAYOUT_GROUP_RE),
    componentLineCount,
    returnLineCount,
  };
}

function createSignal(input: {
  component: ComponentBlock;
  kind: VisualSectionSignal["kind"];
  metrics: VisualSectionSignal["metrics"];
  evidence: string;
}): VisualSectionSignal {
  return {
    line: input.component.startLine,
    column: 1,
    kind: input.kind,
    componentName: input.component.name,
    statement: `${input.component.name} (${input.component.startLine}-${input.component.endLine})`,
    evidence: input.evidence,
    metrics: input.metrics,
  };
}

function extractReturnSource(componentSource: string): string {
  const returnIndex = componentSource.search(/\breturn\s*\(/);

  if (returnIndex === -1) {
    return componentSource;
  }

  return componentSource.slice(returnIndex);
}

function inferSeverity(signal: VisualSectionSignal, filePath: string): Finding["severity"] {
  if (/\/(pages|app|screens|views)\//i.test(normalizePath(filePath))) {
    if (
      signal.kind === MIXED_PAGE_LAYOUT_AND ||
      signal.kind === LONG_PAGE_COMPONENT
    ) {
      return "warning";
    }

    return "info";
  }

  if (
    signal.kind === TOO_MANY_SECTIONS_IN_COMPONENT_TEXT ||
    signal.kind === TOO_MANY_LAYOUT_GROUPS_TEXT ||
    signal.kind === LONG_PAGE_COMPONENT
  ) {
    return "warning";
  }

  return b009TooManyVisualSections.defaultSeverity;
}

function inferConfidence(signal: VisualSectionSignal): Finding["confidence"] {
  if (
    signal.kind === LONG_PAGE_COMPONENT ||
    signal.kind === MIXED_PAGE_LAYOUT_AND ||
    signal.metrics.sectionCount >= 10 ||
    signal.metrics.cardCount >= RULE_SCORE_14
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: VisualSectionSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Component: ${signal.componentName ?? "unknown"}.`,
    `Detected pattern: ${signal.kind}.`,
    `Section-like regions: ${signal.metrics.sectionCount}.`,
    `Card/panel-like elements: ${signal.metrics.cardCount}.`,
    `Heading-like elements: ${signal.metrics.headingCount}.`,
    `Layout group signals: ${signal.metrics.layoutGroupCount}.`,
    `Component lines: ${signal.metrics.componentLineCount}.`,
    `Return/render lines: ${signal.metrics.returnLineCount}.`,
  ];
}

function collectPositiveSignals(
  signal: VisualSectionSignal,
  source: string,
): DetectionSignal[] {
  const metrics = signal.metrics;
  const signals: DetectionSignal[] = [
    {
      id: "many_visual_sections",
      evidence: signal.evidence,
    },
    {
      id: "ui_component_context",
      evidence: "Visual-section density was detected inside a UI component/page context.",
    },
  ];

  if (metrics.componentLineCount >= B009_TOO_MANY_180_THRESHOLD || metrics.returnLineCount >= RULE_SCORE_120) {
    signals.push({
      id: "large_jsx_surface",
      evidence: `Component has ${metrics.componentLineCount} lines and ${metrics.returnLineCount} render lines.`,
    });
  }

  if (metrics.cardCount >= 10 || metrics.headingCount >= 8) {
    signals.push({
      id: "many_cards_or_headings",
      evidence: `Component renders ${metrics.cardCount} card/panel and ${metrics.headingCount} heading signal(s).`,
    });
  }

  if (signal.kind === MIXED_PAGE_LAYOUT_AND || countMatches(source, WIDGET_SIGNAL_RE) >= 2) {
    signals.push({
      id: "mixed_page_widgets",
      evidence: "Page mixes many sections with complex widget/form/table/chart signals.",
    });
  }

  if (countMatches(source, IMPORTED_SECTION_RE) < 3 && metrics.sectionCount >= 6) {
    signals.push({
      id: "limited_component_extraction",
      evidence: "Few imported section components were detected despite many visual sections.",
    });
  }

  return signals;
}

function collectNegativeSignals(
  signal: VisualSectionSignal,
  source: string,
  filePath: string,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const importedSections = countMatches(source, IMPORTED_SECTION_RE);
  const normalizedPath = normalizePath(filePath);

  if (SAFE_COMMENT_RE.test(source)) {
    signals.push({
      id: "safe_composition_comment",
      evidence: "Local comment marks this visual composition as intentional.",
    });
  }

  if (importedSections >= 3) {
    signals.push({
      id: "composed_from_imported_sections",
      evidence: `Page imports ${importedSections} named section/component module(s).`,
    });
  }

  if (!STATE_OR_BEHAVIOR_RE.test(source) && signal.metrics.componentLineCount < RULE_SCORE_220) {
    signals.push({
      id: "simple_static_page",
      evidence: "Visual sections appear mostly static without state, effects, handlers, or data loading.",
    });
  }

  if (
    /\/(app|pages|routes|screens|views)\//i.test(normalizedPath) &&
    importedSections >= 2 &&
    !STATE_OR_BEHAVIOR_RE.test(source)
  ) {
    signals.push({
      id: "page_shell_only",
      evidence: "Page appears to assemble imported child sections rather than owning section internals.",
    });
  }

  return signals;
}

function hasStrongVisualSectionContext(
  signal: VisualSectionSignal,
  source: string,
): boolean {
  return (
    (signal.metrics.sectionCount >= 8 &&
      signal.metrics.componentLineCount >= B009_TOO_MANY_180_THRESHOLD &&
      STATE_OR_BEHAVIOR_RE.test(source)) ||
    signal.kind === MIXED_PAGE_LAYOUT_AND ||
    signal.kind === LONG_PAGE_COMPONENT ||
    (signal.metrics.cardCount >= RULE_SCORE_12 && signal.metrics.headingCount >= 8)
  );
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

function reduceSignals(signals: VisualSectionSignal[]): VisualSectionSignal[] {
  const seen = new Set<string>();
  const reduced: VisualSectionSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.componentName ?? "file"}:${signal.kind}:${signal.line}`;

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
  componentName?: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    input.componentName ?? "unknown",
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
