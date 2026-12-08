import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const WINDOW_IN_SERVER_COMPONENT = "window-in-server-component";
const DOCUMENT_IN_SERVER_COMPONENT = "document-in-server-component";
const STORAGE_IN_SERVER_COMPONENT = "storage-in-server-component";
const CLIENT_ONLY_LIBRARY_IN = "client-only-library-in-server-component";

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

type BrowserCodeSignal = {
  line: number;
  column: number;
  kind:
    | "window-in-server-component"
    | "document-in-server-component"
    | "storage-in-server-component"
    | "navigator-in-server-component"
    | "browser-observer-in-server-component"
    | "browser-event-listener-in-server-component"
    | "browser-timer-or-animation-in-server-component"
    | "client-only-library-in-server-component"
    | "browser-global-in-server-component"
    | "unknown";
  browserExpression: string;
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const USE_CLIENT_RE = /^\s*["'`]use client["'`]\s*;?/m;

const SERVER_COMPONENT_PATH_RE =
  /\/(app|pages|routes|server|components|ui|layouts|sections)\//i;

const IMPORT_LINE_RE =
  /^\s*import\s+(?:type\s+)?(?:.+?\s+from\s+)?["'`]([^"'`]+)["'`]\s*;?/;

const CLIENT_ONLY_LIBRARY_IMPORT_RE =
  /(framer-motion|motion\/react|react-use|usehooks-ts|@react-spring|gsap|lottie-react|swiper|embla-carousel-react|react-hot-toast|sonner|@tanstack\/react-query|swr|zustand|jotai|valtio|redux|@reduxjs\/toolkit|react-hook-form)/i;

const WINDOW_RE = /\bwindow\b(?:\.[a-zA-Z_$][\w$]*)?/;

const DOCUMENT_RE = /\bdocument\b(?:\.[a-zA-Z_$][\w$]*)?/;

const STORAGE_RE =
  /\b(localStorage|sessionStorage|indexedDB|caches|cookieStore)\b(?:\.[a-zA-Z_$][\w$]*)?/;

const NAVIGATOR_RE =
  /\bnavigator\b(?:\.[a-zA-Z_$][\w$]*)?/;

const BROWSER_OBSERVER_RE =
  /\b(ResizeObserver|IntersectionObserver|MutationObserver|PerformanceObserver)\b/;

const BROWSER_EVENT_LISTENER_RE =
  /\b(window|document|globalThis)\.addEventListener\s*\(|\b(window|document|globalThis)\.removeEventListener\s*\(/;

const BROWSER_TIMER_OR_ANIMATION_RE =
  /\b(requestAnimationFrame|cancelAnimationFrame|requestIdleCallback|cancelIdleCallback)\s*\(/;

const BROWSER_GLOBAL_RE =
  /\b(screen|visualViewport|matchMedia|history|location|performance|crypto\.subtle|FileReader|Blob|File|URL\.createObjectURL|DOMParser|HTMLElement|HTMLDivElement|HTMLInputElement)\b/;

const SAFE_GUARD_RE =
  /typeof\s+window\s+!==\s+["'`]undefined["'`]|typeof\s+document\s+!==\s+["'`]undefined["'`]|isBrowser\s*\(|canUseDOM|dynamic\s*\([^)]*ssr\s*:\s*false/;

const SAFE_COMMENT_RE =
  /\/\/\s*browser-code-ok|\/\/\s*server-safe-browser-guard|\/\*\s*browser-code-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b013BrowserCodeInServerComponent: QualityRule = {
  id: "B-013",
  name: "Browser code in server component",
  category: "ui",
  defaultSeverity: "critical",
  defaultConfidence: "confirmed",
  maturity: "stable",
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

      const signals = findBrowserCodeInServerSignals(source, filePath);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: b013BrowserCodeInServerComponent.id,
            ruleName: b013BrowserCodeInServerComponent.name,
            category: b013BrowserCodeInServerComponent.category,
            severity: inferSeverity(signal),
            confidence: inferConfidence(signal),
            maturity: b013BrowserCodeInServerComponent.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Browser-only code is inside a server component",
            problem:
              "This file appears to be a server component, but it uses browser-only APIs or client-only libraries.",
            evidence: buildEvidence(signal),
            whyItMatters: b013BrowserCodeInServerComponent.docs.whyItMatters,
            recommendation:
              "Move browser-only logic into a small client component marked with use client, or guard it inside an effect that only runs on the client. Keep the server component focused on data loading and static rendering.",
            impactAreas: ["runtime", "architecture", "performance", "user-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: b013BrowserCodeInServerComponent.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "nextjs", "server-component", "browser-api"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Server components run on the server, where browser APIs such as window, document, localStorage, and navigator do not exist. Using them can break rendering, hydration, or builds.",
    goodPattern:
      "Server components load data and render static structure. Browser behavior lives in focused client components that use use client and receive safe props from the server component.",
    badPattern:
      "A server component reads window.location, document.body, localStorage, navigator, matchMedia, ResizeObserver, or imports client-only UI/state libraries without use client.",
  },
};

export default b013BrowserCodeInServerComponent;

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

function findBrowserCodeInServerSignals(
  source: string,
  filePath: string,
): BrowserCodeSignal[] {
  if (USE_CLIENT_RE.test(source)) {
    return [];
  }

  if (SAFE_COMMENT_RE.test(source)) {
    return [];
  }

  if (!isLikelyServerComponentFile(filePath, source)) {
    return [];
  }

  const lines = source.split(/\r?\n/);
  const signals: BrowserCodeSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const statement = collectStatement(lines, index, 8);

    if (SAFE_GUARD_RE.test(statement)) {
      continue;
    }

    const detected = detectBrowserCode({
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
    });

    if (detected) {
      signals.push(detected);
    }
  }

  return reduceSignals(signals);
}

function isLikelyServerComponentFile(filePath: string, source: string): boolean {
  const normalizedPath = normalizePath(filePath);

  if (/\/(page|layout|template|loading|error|not-found)\.(tsx|jsx)$/i.test(normalizedPath)) {
    return true;
  }

  if (SERVER_COMPONENT_PATH_RE.test(normalizedPath) && /<[^>]+>/.test(source)) {
    return true;
  }

  return /export\s+default\s+(async\s+)?function\s+[A-Z][A-Za-z0-9_]*|export\s+(async\s+)?function\s+[A-Z][A-Za-z0-9_]*/.test(
    source,
  );
}

function detectBrowserCode(input: {
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
}): BrowserCodeSignal | undefined {
  const importModule = extractImportModule(input.statement);

  if (importModule && CLIENT_ONLY_LIBRARY_IMPORT_RE.test(importModule)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: CLIENT_ONLY_LIBRARY_IN,
      browserExpression: importModule,
      statement: input.statement,
      evidence:
        "Server component imports a client-only or browser-oriented library.",
    });
  }

  const eventListenerMatch = BROWSER_EVENT_LISTENER_RE.exec(input.statement);
  if (eventListenerMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "browser-event-listener-in-server-component",
      browserExpression: eventListenerMatch[0],
      statement: input.statement,
      evidence:
        "Server component uses browser event listener APIs.",
    });
  }

  const windowMatch = WINDOW_RE.exec(input.statement);
  if (windowMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: WINDOW_IN_SERVER_COMPONENT,
      browserExpression: windowMatch[0],
      statement: input.statement,
      evidence:
        "Server component references window.",
    });
  }

  const documentMatch = DOCUMENT_RE.exec(input.statement);
  if (documentMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: DOCUMENT_IN_SERVER_COMPONENT,
      browserExpression: documentMatch[0],
      statement: input.statement,
      evidence:
        "Server component references document.",
    });
  }

  const storageMatch = STORAGE_RE.exec(input.statement);
  if (storageMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: STORAGE_IN_SERVER_COMPONENT,
      browserExpression: storageMatch[0],
      statement: input.statement,
      evidence:
        "Server component references browser storage or browser cache APIs.",
    });
  }

  const navigatorMatch = NAVIGATOR_RE.exec(input.statement);
  if (navigatorMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "navigator-in-server-component",
      browserExpression: navigatorMatch[0],
      statement: input.statement,
      evidence:
        "Server component references navigator.",
    });
  }

  const observerMatch = BROWSER_OBSERVER_RE.exec(input.statement);
  if (observerMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "browser-observer-in-server-component",
      browserExpression: observerMatch[0],
      statement: input.statement,
      evidence:
        "Server component references a browser observer API.",
    });
  }

  const timerMatch = BROWSER_TIMER_OR_ANIMATION_RE.exec(input.statement);
  if (timerMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "browser-timer-or-animation-in-server-component",
      browserExpression: timerMatch[0],
      statement: input.statement,
      evidence:
        "Server component references a browser animation/idle callback API.",
    });
  }

  const browserGlobalMatch = BROWSER_GLOBAL_RE.exec(input.statement);
  if (browserGlobalMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "browser-global-in-server-component",
      browserExpression: browserGlobalMatch[0],
      statement: input.statement,
      evidence:
        "Server component references a browser global API.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  kind: BrowserCodeSignal["kind"];
  browserExpression: string;
  statement: string;
  evidence: string;
}): BrowserCodeSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.browserExpression) + 1),
    kind: input.kind,
    browserExpression: input.browserExpression,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function extractImportModule(statement: string): string | undefined {
  const match = IMPORT_LINE_RE.exec(statement);

  return match?.[1];
}

function inferSeverity(signal: BrowserCodeSignal): Finding["severity"] {
  if (
    signal.kind === WINDOW_IN_SERVER_COMPONENT ||
    signal.kind === DOCUMENT_IN_SERVER_COMPONENT ||
    signal.kind === STORAGE_IN_SERVER_COMPONENT ||
    signal.kind === CLIENT_ONLY_LIBRARY_IN
  ) {
    return "critical";
  }

  return b013BrowserCodeInServerComponent.defaultSeverity;
}

function inferConfidence(signal: BrowserCodeSignal): Finding["confidence"] {
  if (
    signal.kind === WINDOW_IN_SERVER_COMPONENT ||
    signal.kind === DOCUMENT_IN_SERVER_COMPONENT ||
    signal.kind === STORAGE_IN_SERVER_COMPONENT ||
    signal.kind === CLIENT_ONLY_LIBRARY_IN
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: BrowserCodeSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Browser expression: ${signal.browserExpression}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectStatement(
  lines: string[],
  startIndex: number,
  maxLines: number,
): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + maxLines);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes(");") ||
      line.includes("})") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function reduceSignals(signals: BrowserCodeSignal[]): BrowserCodeSignal[] {
  const seen = new Set<string>();
  const reduced: BrowserCodeSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.browserExpression}`;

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