import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const ARIA_HIDDEN_FOCUSABLE_TEXT = "aria-hidden-focusable";
const POSITIVE_TABINDEX_TEXT = "positive-tabindex";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_60 = 60;
const RULE_SCORE_120 = 120;
const RULE_SCORE_5381 = 5381;

const ANCHOR_WITHOUT_HREF = "anchor-without-href";
const CLICKABLE_NON_INTERACTIVE_ELEMENT = "clickable-non-interactive-element";
const BUTTON_WITHOUT_TYPE = "button-without-type";
const IMAGE_WITHOUT_ALT = "image-without-alt";
const INPUT_WITHOUT_LABEL = "input-without-label";
const ICON_BUTTON_WITHOUT_LABEL = "icon-button-without-label";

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

type AccessibilityRiskSignal = {
  line: number;
  column: number;
  kind:
    | "clickable-non-interactive-element"
    | "interactive-without-keyboard-support"
    | "button-without-type"
    | "image-without-alt"
    | "input-without-label"
    | "icon-button-without-label"
    | "anchor-without-href"
    | "positive-tabindex"
    | "aria-hidden-focusable"
    | "dialog-without-accessible-name"
    | "unknown";
  elementName: string;
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const CLICKABLE_NON_INTERACTIVE_RE =
  /<(div|span|p|section|article|li|img|svg)\b[^>]*\bonClick\s*=\s*\{/i;

const KEYBOARD_HANDLER_RE =
  /\bon(KeyDown|KeyUp|KeyPress)\s*=\s*\{/i;

const ROLE_BUTTON_OR_LINK_RE =
  /\brole\s*=\s*["'`](button|link|menuitem|tab|switch|checkbox)["'`]/i;

const BUTTON_WITHOUT_TYPE_RE =
  /<button\b(?![^>]*\btype\s*=)[^>]*>/i;

const IMAGE_WITHOUT_ALT_RE =
  /<(img|Image)\b(?![^>]*\balt\s*=)[^>]*>/i;

const EMPTY_ALT_RE =
  /<(img|Image)\b[^>]*\balt\s*=\s*["'`]\s*["'`][^>]*>/i;

const INPUT_RE =
  /<(input|textarea|select|Input|Textarea|Select)\b[^>]*>/i;

const INPUT_HAS_LABEL_RE =
  /\b(aria-label|aria-labelledby|id|name|placeholder)\s*=/i;

const ICON_BUTTON_RE =
  /<(button|Button|IconButton)\b[^>]*>(?:\s*<(?:Icon|[A-Z][A-Za-z0-9_]*Icon|svg)\b[^>]*\/?>\s*)<\/\1>|<(IconButton)\b[^>]*\/?>/i;

const ACCESSIBLE_NAME_RE =
  /\b(aria-label|aria-labelledby|title)\s*=/i;

const ANCHOR_WITHOUT_HREF_RE =
  /<a\b(?![^>]*\bhref\s*=)[^>]*>/i;

const POSITIVE_TABINDEX_RE =
  /\btabIndex\s*=\s*(?:["'`][1-9]\d*["'`]|\{\s*[1-9]\d*\s*\})/i;

const ARIA_HIDDEN_FOCUSABLE_RE =
  /\baria-hidden\s*=\s*(?:["'`]true["'`]|\{\s*true\s*\})[\s\S]*(?:tabIndex\s*=\s*(?:["'`]0["'`]|\{\s*0\s*\})|onClick\s*=|href\s*=)|(?:tabIndex\s*=\s*(?:["'`]0["'`]|\{\s*0\s*\})|onClick\s*=|href\s*=)[\s\S]*\baria-hidden\s*=\s*(?:["'`]true["'`]|\{\s*true\s*\})/i;

const DIALOG_RE =
  /<(dialog|Dialog|Modal|AlertDialog)\b[^>]*>/i;

const DIALOG_ACCESSIBLE_NAME_RE =
  /\b(aria-label|aria-labelledby|title)\s*=/i;

const SAFE_COMMENT_RE =
  /\/\/\s*a11y-ok|\/\/\s*accessibility-ok|\/\*\s*a11y-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b015AccessibilityRiskElements: QualityRule = {
  id: "B-015",
  name: "Accessibility risk elements",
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

      const signals = findAccessibilityRiskSignals(source);

      for (const signal of signals) {
        // Keep B-015 for mixed accessibility patterns that do not have a
        // clearer U-rule. Specific U-rules own the common one-pattern cases,
        // and U-006 limits missing button type to buttons inside forms.
        if (isOwnedBySpecificUiRule(signal.kind)) {
          continue;
        }

        findings.push(
          createFinding({
            ruleId: b015AccessibilityRiskElements.id,
            ruleName: b015AccessibilityRiskElements.name,
            category: b015AccessibilityRiskElements.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b015AccessibilityRiskElements.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Element has an accessibility risk",
            problem:
              "This JSX element appears to have an accessibility issue that may make it harder or impossible to use with keyboard navigation, screen readers, or assistive technology.",
            evidence: buildEvidence(signal),
            whyItMatters: b015AccessibilityRiskElements.docs.whyItMatters,
            recommendation:
              "Use semantic HTML first. Add accessible names, labels, keyboard support, correct roles, safe tab order, and proper control attributes where needed.",
            impactAreas: ["accessibility", "user-experience", "quality"],
            dedupeKey: buildDedupeKey({
              ruleId: b015AccessibilityRiskElements.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "accessibility", "a11y", "jsx"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Accessibility issues block real users from completing tasks. They also create keyboard traps, unreadable controls, invisible actions, and inconsistent behavior across assistive technologies.",
    goodPattern:
      "Use native semantic elements, give every control an accessible name, connect labels to inputs, keep keyboard support complete, and avoid hiding focusable elements from assistive technology.",
    badPattern:
      "Use div/span with onClick, icon-only buttons without labels, images without alt text, buttons without type, inputs without labels, anchors without href, or positive tabIndex values.",
  },
};

export default b015AccessibilityRiskElements;

function isOwnedBySpecificUiRule(
  kind: AccessibilityRiskSignal["kind"],
): boolean {
  return (
    kind === CLICKABLE_NON_INTERACTIVE_ELEMENT ||
    kind === BUTTON_WITHOUT_TYPE ||
    kind === IMAGE_WITHOUT_ALT ||
    kind === INPUT_WITHOUT_LABEL ||
    kind === ICON_BUTTON_WITHOUT_LABEL ||
    kind === ANCHOR_WITHOUT_HREF
  );
}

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

function findAccessibilityRiskSignals(source: string): AccessibilityRiskSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: AccessibilityRiskSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (SAFE_COMMENT_RE.test(rawLine)) {
      continue;
    }

    const statement = collectJsxStatement(lines, index);
    const detectedSignals = detectAccessibilityRisks({
      rawLine,
      line,
      statement,
      contextBlock: collectFollowingLines(lines, index, RULE_SCORE_60),
      lineNumber: index + 1,
    });

    signals.push(...detectedSignals);
  }

  return reduceSignals(signals);
}

function detectAccessibilityRisks(input: {
  rawLine: string;
  line: string;
  statement: string;
  contextBlock: string;
  lineNumber: number;
}): AccessibilityRiskSignal[] {
  const signals: AccessibilityRiskSignal[] = [];

  const clickableMatch = CLICKABLE_NON_INTERACTIVE_RE.exec(input.statement);
  if (clickableMatch?.[1]) {
    const hasKeyboardSupport =
      KEYBOARD_HANDLER_RE.test(input.statement) || ROLE_BUTTON_OR_LINK_RE.test(input.statement);

    if (!hasKeyboardSupport) {
      signals.push(
        createSignal({
          rawLine: input.rawLine,
          lineNumber: input.lineNumber,
          kind: CLICKABLE_NON_INTERACTIVE_ELEMENT,
          elementName: clickableMatch[1],
          statement: input.statement,
          evidence:
            "Non-interactive element has onClick without a clear semantic role or keyboard support.",
        }),
      );
    } else if (!KEYBOARD_HANDLER_RE.test(input.statement)) {
      signals.push(
        createSignal({
          rawLine: input.rawLine,
          lineNumber: input.lineNumber,
          kind: "interactive-without-keyboard-support",
          elementName: clickableMatch[1],
          statement: input.statement,
          evidence:
            "Custom interactive element has onClick but no visible keyboard event handler.",
        }),
      );
    }
  }

  const buttonMatch = BUTTON_WITHOUT_TYPE_RE.exec(input.statement);
  if (buttonMatch) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: BUTTON_WITHOUT_TYPE,
        elementName: "button",
        statement: input.statement,
        evidence:
          "Button is missing an explicit type attribute.",
      }),
    );
  }

  const imageMatch = IMAGE_WITHOUT_ALT_RE.exec(input.statement);
  if (imageMatch?.[1] && !EMPTY_ALT_RE.test(input.statement)) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: IMAGE_WITHOUT_ALT,
        elementName: imageMatch[1],
        statement: input.statement,
        evidence:
          "Image element is missing alt text.",
      }),
    );
  }

  const inputMatch = INPUT_RE.exec(input.statement);
  if (inputMatch?.[1] && !INPUT_HAS_LABEL_RE.test(input.statement)) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: INPUT_WITHOUT_LABEL,
        elementName: inputMatch[1],
        statement: input.statement,
        evidence:
          "Form control has no visible label linkage or accessible naming prop.",
      }),
    );
  }

  const iconButtonMatch = ICON_BUTTON_RE.exec(input.statement);
  if (iconButtonMatch && !ACCESSIBLE_NAME_RE.test(input.statement)) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: ICON_BUTTON_WITHOUT_LABEL,
        elementName: iconButtonMatch[1] ?? iconButtonMatch[2] ?? "IconButton",
        statement: input.statement,
        evidence:
          "Icon-only button has no accessible name.",
      }),
    );
  }

  const anchorMatch = ANCHOR_WITHOUT_HREF_RE.exec(input.statement);
  if (anchorMatch) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: ANCHOR_WITHOUT_HREF,
        elementName: "a",
        statement: input.statement,
        evidence:
          "Anchor element is missing href. Use a button for actions or provide a valid href for navigation.",
      }),
    );
  }

  const tabindexMatch = POSITIVE_TABINDEX_RE.exec(input.statement);
  if (tabindexMatch) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: POSITIVE_TABINDEX_TEXT,
        elementName: "tabIndex",
        statement: input.statement,
        evidence:
          "Positive tabIndex changes natural keyboard order.",
      }),
    );
  }

  const ariaHiddenFocusableMatch = ARIA_HIDDEN_FOCUSABLE_RE.exec(input.statement);
  if (ariaHiddenFocusableMatch) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: ARIA_HIDDEN_FOCUSABLE_TEXT,
        elementName: "aria-hidden",
        statement: input.statement,
        evidence:
          "Focusable or interactive element appears to be hidden from assistive technology.",
      }),
    );
  }

  const dialogMatch = DIALOG_RE.exec(input.line);
  if (dialogMatch?.[1] && !hasDialogAccessibleName(input.contextBlock)) {
    signals.push(
      createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: "dialog-without-accessible-name",
        elementName: dialogMatch[1],
        statement: input.statement,
        evidence:
          "Dialog/modal element has no visible accessible name.",
      }),
    );
  }

  return signals;
}

function hasDialogAccessibleName(value: string): boolean {
  return (
    DIALOG_ACCESSIBLE_NAME_RE.test(value) ||
    /<(DialogTitle|AlertDialogTitle)\b/i.test(value)
  );
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  kind: AccessibilityRiskSignal["kind"];
  elementName: string;
  statement: string;
  evidence: string;
}): AccessibilityRiskSignal {
  const elementIndex = input.rawLine.indexOf(input.elementName);

  return {
    line: input.lineNumber,
    column: Math.max(1, elementIndex + 1),
    kind: input.kind,
    elementName: input.elementName,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function inferSeverity(
  signal: AccessibilityRiskSignal,
  filePath: string,
): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.kind === BUTTON_WITHOUT_TYPE) {
    return "info";
  }

  if (
    signal.kind === CLICKABLE_NON_INTERACTIVE_ELEMENT ||
    signal.kind === IMAGE_WITHOUT_ALT ||
    signal.kind === INPUT_WITHOUT_LABEL ||
    signal.kind === ICON_BUTTON_WITHOUT_LABEL ||
    signal.kind === ARIA_HIDDEN_FOCUSABLE_TEXT
  ) {
    return "warning";
  }

  return b015AccessibilityRiskElements.defaultSeverity;
}

function inferConfidence(signal: AccessibilityRiskSignal): Finding["confidence"] {
  if (
    signal.kind === IMAGE_WITHOUT_ALT ||
    signal.kind === BUTTON_WITHOUT_TYPE ||
    signal.kind === POSITIVE_TABINDEX_TEXT ||
    signal.kind === ANCHOR_WITHOUT_HREF
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: AccessibilityRiskSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Element: ${signal.elementName}.`,
    `Statement: ${signal.statement}`,
  ];
}

function collectJsxStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 10);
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

function collectFollowingLines(
  lines: string[],
  startIndex: number,
  maxLines: number,
): string {
  return lines
    .slice(startIndex, Math.min(lines.length, startIndex + maxLines))
    .join("\n")
    .replace(/\s+/g, " ")
    .trim();
}

function reduceSignals(signals: AccessibilityRiskSignal[]): AccessibilityRiskSignal[] {
  const seen = new Set<string>();
  const reduced: AccessibilityRiskSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.elementName}:${signal.statement.slice(0, RULE_SCORE_120)}`;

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
