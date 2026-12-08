import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const LAYOUT_MARKED_CLIENT_WITHOUT_NEED_TEXT = "layout-marked-client-without-need";
const PAGE_MARKED_CLIENT_WITHOUT_NEED_TEXT = "page-marked-client-without-need";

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

type ClientComponentSignal = {
  line: number;
  column: number;
  kind:
    | "use-client-without-client-api"
    | "static-component-marked-client"
    | "layout-marked-client-without-need"
    | "page-marked-client-without-need"
    | "content-component-marked-client"
    | "server-compatible-component-marked-client"
    | "unknown";
  statement: string;
  evidence: string;
  metrics: {
    hasUseClient: boolean;
    hasReactStateHook: boolean;
    hasReactEffectHook: boolean;
    hasBrowserApi: boolean;
    hasEventHandler: boolean;
    hasClientOnlyLibrary: boolean;
    hasServerOnlySignal: boolean;
    jsxLineCount: number;
  };
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const USE_CLIENT_RE = /^\s*["'`]use client["'`]\s*;?/m;

const REACT_STATE_HOOK_RE =
  /\b(useState|useReducer|useOptimistic|useTransition|useDeferredValue|useSyncExternalStore)\s*\(/;

const REACT_EFFECT_HOOK_RE =
  /\b(useEffect|useLayoutEffect|useInsertionEffect)\s*\(/;

const BROWSER_API_RE =
  /\b(window|document|localStorage|sessionStorage|navigator|location|history|matchMedia|ResizeObserver|IntersectionObserver|MutationObserver|requestAnimationFrame|cancelAnimationFrame)\b/;

const EVENT_HANDLER_RE =
  /\bon[A-Z][A-Za-z0-9_]*\s*=\s*\{|\bhandle[A-Z][A-Za-z0-9_]*\s*=/;

const CLIENT_ONLY_LIBRARY_RE =
  /\b(framer-motion|motion\/react|react-use|usehooks-ts|zustand|jotai|valtio|redux|@reduxjs\/toolkit|react-hook-form|@tanstack\/react-query|swr|sonner|react-hot-toast)\b/;

const SERVER_ONLY_SIGNAL_RE =
  /\b(async\s+function|await\s+|cookies\s*\(|headers\s*\(|redirect\s*\(|notFound\s*\(|cache\s*\(|revalidatePath\s*\(|revalidateTag\s*\(|server-only|generateMetadata|generateStaticParams)\b/;

const JSX_LINE_RE =
  /<([A-Z][A-Za-z0-9_]*|div|span|section|main|article|aside|header|footer|button|input|form|label|p|a|ul|ol|li|img|svg)\b/;

const LAYOUT_FILE_RE = /(^|\/)layout\.(tsx|jsx)$/i;
const PAGE_FILE_RE = /(^|\/)page\.(tsx|jsx)$/i;

const CONTENT_COMPONENT_PATH_RE =
  /\/(content|marketing|static|sections|legal|docs|copy|landing)\//i;

const SAFE_COMMENT_RE =
  /\/\/\s*client-component-ok|\/\/\s*use-client-ok|\/\*\s*client-component-ok\s*\*\//i;

export const b011UnnecessaryClientComponent: QualityRule = {
  id: "B-011",
  name: "Unnecessary client component",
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

      const signal = findUnnecessaryClientComponentSignal(source, filePath);

      if (!signal) {
        continue;
      }

      findings.push(
        createFinding({
          ruleId: b011UnnecessaryClientComponent.id,
          ruleName: b011UnnecessaryClientComponent.name,
          category: b011UnnecessaryClientComponent.category,
          severity: inferSeverity(signal, filePath),
          confidence: inferConfidence(signal),
          maturity: b011UnnecessaryClientComponent.maturity,
          filePath,
          startLine: signal.line,
          startColumn: signal.column,
          title: "Component is marked as client-side without clear need",
          problem:
            "This file has a use client directive, but no clear client-only behavior was detected.",
          evidence: buildEvidence(signal),
          whyItMatters: b011UnnecessaryClientComponent.docs.whyItMatters,
          recommendation:
            "Remove the use client directive unless this component needs state, effects, browser APIs, event handlers, or client-only libraries. Keep only the smallest interactive leaf component as client-side.",
          impactAreas: ["performance", "architecture", "maintainability"],
          dedupeKey: buildDedupeKey({
            ruleId: b011UnnecessaryClientComponent.id,
            filePath,
            line: signal.line,
            column: signal.column,
            kind: signal.kind,
          }),
          relatedFiles: [],
          tags: ["components", "nextjs", "use-client", "performance"],
        }),
      );
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Unnecessary client components increase JavaScript sent to the browser and can force larger parts of the tree to hydrate. This weakens performance and blurs the boundary between server-rendered UI and interactive UI.",
    goodPattern:
      "Only interactive leaf components use use client. Static layout, content, page composition, and data-loading components stay server-compatible when possible.",
    badPattern:
      "A page, layout, or static content component has use client even though it does not use state, effects, browser APIs, event handlers, or client-only libraries.",
  },
};

export default b011UnnecessaryClientComponent;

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

function findUnnecessaryClientComponentSignal(
  source: string,
  filePath: string,
): ClientComponentSignal | undefined {
  if (!USE_CLIENT_RE.test(source)) {
    return undefined;
  }

  if (SAFE_COMMENT_RE.test(source)) {
    return undefined;
  }

  const metrics = {
    hasUseClient: true,
    hasReactStateHook: REACT_STATE_HOOK_RE.test(source),
    hasReactEffectHook: REACT_EFFECT_HOOK_RE.test(source),
    hasBrowserApi: BROWSER_API_RE.test(source),
    hasEventHandler: EVENT_HANDLER_RE.test(source),
    hasClientOnlyLibrary: CLIENT_ONLY_LIBRARY_RE.test(source),
    hasServerOnlySignal: SERVER_ONLY_SIGNAL_RE.test(source),
    jsxLineCount: source.split(/\r?\n/).filter((line) => JSX_LINE_RE.test(line)).length,
  };

  if (hasClearClientNeed(metrics)) {
    return undefined;
  }

  const directiveLine = findUseClientLine(source);
  const normalizedPath = normalizePath(filePath);

  if (LAYOUT_FILE_RE.test(normalizedPath)) {
    return createSignal({
      source,
      line: directiveLine,
      kind: LAYOUT_MARKED_CLIENT_WITHOUT_NEED_TEXT,
      evidence:
        "Layout file is marked with use client, but no clear client-only behavior was detected.",
      metrics,
    });
  }

  if (PAGE_FILE_RE.test(normalizedPath)) {
    return createSignal({
      source,
      line: directiveLine,
      kind: PAGE_MARKED_CLIENT_WITHOUT_NEED_TEXT,
      evidence:
        "Page file is marked with use client, but no clear client-only behavior was detected.",
      metrics,
    });
  }

  if (CONTENT_COMPONENT_PATH_RE.test(normalizedPath)) {
    return createSignal({
      source,
      line: directiveLine,
      kind: "content-component-marked-client",
      evidence:
        "Static/content-looking component is marked with use client without clear client-only behavior.",
      metrics,
    });
  }

  if (metrics.jsxLineCount >= 8) {
    return createSignal({
      source,
      line: directiveLine,
      kind: "static-component-marked-client",
      evidence:
        "Component renders JSX but has no detected state, effects, browser API, event handler, or client-only library.",
      metrics,
    });
  }

  return createSignal({
    source,
    line: directiveLine,
    kind: "use-client-without-client-api",
    evidence:
      "use client directive is present, but no clear client-only API usage was detected.",
    metrics,
  });
}

function hasClearClientNeed(metrics: ClientComponentSignal["metrics"]): boolean {
  return (
    metrics.hasReactStateHook ||
    metrics.hasReactEffectHook ||
    metrics.hasBrowserApi ||
    metrics.hasEventHandler ||
    metrics.hasClientOnlyLibrary
  );
}

function createSignal(input: {
  source: string;
  line: number;
  kind: ClientComponentSignal["kind"];
  evidence: string;
  metrics: ClientComponentSignal["metrics"];
}): ClientComponentSignal {
  return {
    line: input.line,
    column: 1,
    kind: input.kind,
    statement: getUseClientStatement(input.source),
    evidence: input.evidence,
    metrics: input.metrics,
  };
}

function findUseClientLine(source: string): number {
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*["'`]use client["'`]\s*;?/.test(lines[index] ?? "")) {
      return index + 1;
    }
  }

  return 1;
}

function getUseClientStatement(source: string): string {
  const lines = source.split(/\r?\n/);
  const line = lines.find((candidate) => /^\s*["'`]use client["'`]\s*;?/.test(candidate));

  return line?.trim() ?? '"use client";';
}

function inferSeverity(
  signal: ClientComponentSignal,
  filePath: string,
): Finding["severity"] {
  if (signal.metrics.hasServerOnlySignal) {
    return "warning";
  }

  if (
    LAYOUT_FILE_RE.test(normalizePath(filePath)) ||
    signal.kind === LAYOUT_MARKED_CLIENT_WITHOUT_NEED_TEXT ||
    signal.kind === PAGE_MARKED_CLIENT_WITHOUT_NEED_TEXT
  ) {
    return "warning";
  }

  return b011UnnecessaryClientComponent.defaultSeverity;
}

function inferConfidence(signal: ClientComponentSignal): Finding["confidence"] {
  if (
    signal.kind === LAYOUT_MARKED_CLIENT_WITHOUT_NEED_TEXT ||
    signal.kind === PAGE_MARKED_CLIENT_WITHOUT_NEED_TEXT ||
    signal.metrics.hasServerOnlySignal
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: ClientComponentSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Has use client: ${String(signal.metrics.hasUseClient)}.`,
    `Uses state/reducer hook: ${String(signal.metrics.hasReactStateHook)}.`,
    `Uses effect hook: ${String(signal.metrics.hasReactEffectHook)}.`,
    `Uses browser API: ${String(signal.metrics.hasBrowserApi)}.`,
    `Uses event handler: ${String(signal.metrics.hasEventHandler)}.`,
    `Uses client-only library signal: ${String(signal.metrics.hasClientOnlyLibrary)}.`,
    `Uses server-only signal: ${String(signal.metrics.hasServerOnlySignal)}.`,
    `JSX line count: ${signal.metrics.jsxLineCount}.`,
    `Statement: ${signal.statement}`,
  ];
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  column: number;
  kind: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
  ].join(":");
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}