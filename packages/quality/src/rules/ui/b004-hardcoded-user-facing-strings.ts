import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const ERROR_MESSAGE_STRING_MESSAGE = "error-message-string";
const BUTTON_LABEL_STRING_TEXT = "button-label-string";
const PLACEHOLDER_STRING_TEXT = "placeholder-string";
const ARIA_LABEL_STRING_TEXT = "aria-label-string";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TOAST_OR_ALERT_STRING = "toast-or-alert-string";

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

type HardcodedStringSignal = {
  line: number;
  column: number;
  kind:
    | "jsx-text-node"
    | "jsx-string-prop"
    | "aria-label-string"
    | "placeholder-string"
    | "title-string"
    | "toast-or-alert-string"
    | "button-label-string"
    | "error-message-string"
    | "unknown";
  value: string;
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const JSX_TEXT_RE =
  />\s*([A-Z_a-z0-9][^<>{}\n]{2,120}[.!?؛؟:]?)\s*</;

const JSX_USER_STRING_PROP_RE =
  /\b(label|title|alt|placeholder|description|helperText|emptyText|message|text|tooltip|caption)\s*=\s*["'`]([^"'`]{3,140})["'`]/i;

const ARIA_LABEL_RE =
  /\b(aria-label|aria-description)\s*=\s*["'`]([^"'`]{3,140})["'`]/i;

const PLACEHOLDER_RE =
  /\bplaceholder\s*=\s*["'`]([^"'`]{3,140})["'`]/i;

const TITLE_RE =
  /\btitle\s*=\s*["'`]([^"'`]{3,140})["'`]/i;

const TOAST_ALERT_RE =
  /\b(toast|alert|confirm|prompt|notify|notification|setError|setMessage|showToast|enqueueSnackbar)\s*\(\s*["'`]([^"'`]{3,180})["'`]/i;

const ERROR_MESSAGE_RE =
  /\b(?:throw\s+new\s+Error|Error)\s*\(\s*["'`]([^"'`]{3,180})["'`]\s*\)|\berror\s*:\s*["'`]([^"'`]{3,180})["'`]/i;

const BUTTON_COMPONENT_RE =
  /<(Button|button|Link|MenuItem|DropdownItem|Tab|Chip|Badge)\b[^>]*>([^<>{}\n]{2,100})<\/\1>/i;

const SAFE_STRING_RE =
  /^(\s*|[a-z0-9_-]+|#[a-f0-9]{3,8}|https?:\/\/|\/[a-z0-9/_-]+|[0-9.,:%+\-/]+|px|rem|em|auto|true|false|null|undefined)$/i;

const CLASSNAME_OR_TECHNICAL_PROP_RE =
  /\b(className|id|key|href|src|to|type|name|value|role|data-testid|testID|variant|size|color|width|height|target|rel|method|action)\s*=/i;

const TRANSLATION_CONTEXT_RE =
  /\b(t|i18n\.t|translate|intl\.formatMessage|formatMessage|dictionary|messages|locale|translations)\s*\(|<Trans\b|useTranslation\s*\(/;

const SAFE_COMMENT_RE =
  /\/\/\s*hardcoded-string-ok|\/\/\s*i18n-ok|\/\*\s*i18n-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b004HardcodedUserFacingString: QualityRule = {
  id: "B-004",
  name: "Hardcoded user-facing string",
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

      const signals = findHardcodedStringSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: b004HardcodedUserFacingString.id,
            ruleName: b004HardcodedUserFacingString.name,
            category: b004HardcodedUserFacingString.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b004HardcodedUserFacingString.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "User-facing string is hardcoded in JSX",
            problem:
              "This component appears to contain a user-facing string directly in JSX or UI logic instead of using a translation/content layer.",
            evidence: buildEvidence(signal),
            whyItMatters: b004HardcodedUserFacingString.docs.whyItMatters,
            recommendation:
              "Move user-facing copy into a translation file, content constant, dictionary, or message catalog. Keep technical identifiers, class names, and test IDs inline only when they are not visible to users.",
            impactAreas: ["localization", "maintainability", "content-consistency"],
            dedupeKey: buildDedupeKey({
              ruleId: b004HardcodedUserFacingString.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              value: signal.value,
            }),
            relatedFiles: [],
            tags: ["components", "i18n", "copy", "user-facing"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Hardcoded UI copy makes localization, content review, wording consistency, and product copy changes harder. It also spreads business language across components instead of keeping it in one content layer.",
    goodPattern:
      "Visible labels, messages, placeholders, errors, and empty states come from a translation function, dictionary, content constant, or message catalog.",
    badPattern:
      "JSX contains text like <button>Save changes</button>, placeholder=\"Search users\", toast(\"Saved successfully\"), or aria-label=\"Close modal\" directly inside the component.",
  },
};

export default b004HardcodedUserFacingString;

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

function findHardcodedStringSignals(source: string): HardcodedStringSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: HardcodedStringSignal[] = [];

  if (TRANSLATION_CONTEXT_RE.test(source)) {
    return [];
  }

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (SAFE_COMMENT_RE.test(rawLine)) {
      continue;
    }

    const signal = detectHardcodedString({
      rawLine,
      line,
      statement: collectStatement(lines, index),
      lineNumber: index + 1,
    });

    if (signal) {
      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function detectHardcodedString(input: {
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
}): HardcodedStringSignal | undefined {
  if (CLASSNAME_OR_TECHNICAL_PROP_RE.test(input.line) && !hasExplicitUserFacingProp(input.line)) {
    return undefined;
  }

  const buttonMatch = BUTTON_COMPONENT_RE.exec(input.statement);
  if (buttonMatch?.[2] && isUserFacingString(buttonMatch[2])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: BUTTON_LABEL_STRING_TEXT,
      value: buttonMatch[2],
      statement: input.statement,
      evidence: "Button/link-like component contains a hardcoded visible label.",
    });
  }

  const ariaMatch = ARIA_LABEL_RE.exec(input.line);
  if (ariaMatch?.[2] && isUserFacingString(ariaMatch[2])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: ARIA_LABEL_STRING_TEXT,
      value: ariaMatch[2],
      statement: input.statement,
      evidence: "Accessibility label is hardcoded.",
    });
  }

  const placeholderMatch = PLACEHOLDER_RE.exec(input.line);
  if (placeholderMatch?.[1] && isUserFacingString(placeholderMatch[1])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: PLACEHOLDER_STRING_TEXT,
      value: placeholderMatch[1],
      statement: input.statement,
      evidence: "Input placeholder is hardcoded.",
    });
  }

  const titleMatch = TITLE_RE.exec(input.line);
  if (titleMatch?.[1] && isUserFacingString(titleMatch[1])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "title-string",
      value: titleMatch[1],
      statement: input.statement,
      evidence: "Title/tooltip string is hardcoded.",
    });
  }

  const toastMatch = TOAST_ALERT_RE.exec(input.statement);
  if (toastMatch?.[2] && isUserFacingString(toastMatch[2])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: TOAST_OR_ALERT_STRING,
      value: toastMatch[2],
      statement: input.statement,
      evidence: "Toast/alert/notification message is hardcoded.",
    });
  }

  const errorMatch = ERROR_MESSAGE_RE.exec(input.statement);
  const errorValue = errorMatch?.[1] ?? errorMatch?.[2];
  if (errorValue && isUserFacingString(errorValue)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: ERROR_MESSAGE_STRING_MESSAGE,
      value: errorValue,
      statement: input.statement,
      evidence: "Error/message text is hardcoded.",
    });
  }

  const propMatch = JSX_USER_STRING_PROP_RE.exec(input.line);
  if (propMatch?.[2] && isUserFacingString(propMatch[2])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "jsx-string-prop",
      value: propMatch[2],
      statement: input.statement,
      evidence: `User-facing JSX prop "${propMatch[1]}" is hardcoded.`,
    });
  }

  const textMatch = JSX_TEXT_RE.exec(input.line);
  if (textMatch?.[1] && isUserFacingString(textMatch[1])) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "jsx-text-node",
      value: textMatch[1],
      statement: input.statement,
      evidence: "JSX text node contains hardcoded visible copy.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  kind: HardcodedStringSignal["kind"];
  value: string;
  statement: string;
  evidence: string;
}): HardcodedStringSignal {
  const trimmedValue = input.value.trim();

  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.value) + 1),
    kind: input.kind,
    value: trimmedValue,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function hasExplicitUserFacingProp(line: string): boolean {
  return (
    JSX_USER_STRING_PROP_RE.test(line) ||
    ARIA_LABEL_RE.test(line) ||
    PLACEHOLDER_RE.test(line) ||
    TITLE_RE.test(line)
  );
}

function isUserFacingString(value: string): boolean {
  const cleaned = value.trim();

  if (cleaned.length < 3) {
    return false;
  }

  if (SAFE_STRING_RE.test(cleaned)) {
    return false;
  }

  if (!/[A-Za-z\u0600-\u06FF]/.test(cleaned)) {
    return false;
  }

  if (/^[a-z0-9_.:-]+$/i.test(cleaned) && !cleaned.includes(" ")) {
    return false;
  }

  return true;
}

function inferSeverity(
  signal: HardcodedStringSignal,
  filePath: string,
): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === TOAST_OR_ALERT_STRING ||
    signal.kind === ERROR_MESSAGE_STRING_MESSAGE ||
    signal.kind === PLACEHOLDER_STRING_TEXT ||
    signal.kind === BUTTON_LABEL_STRING_TEXT
  ) {
    return "warning";
  }

  return b004HardcodedUserFacingString.defaultSeverity;
}

function inferConfidence(signal: HardcodedStringSignal): Finding["confidence"] {
  if (
    signal.kind === BUTTON_LABEL_STRING_TEXT ||
    signal.kind === TOAST_OR_ALERT_STRING ||
    signal.kind === ARIA_LABEL_STRING_TEXT ||
    signal.kind === PLACEHOLDER_STRING_TEXT
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: HardcodedStringSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `String value: "${signal.value}".`,
    `Statement: ${signal.statement}`,
  ];
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 6);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("/>") ||
      line.includes("</") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function reduceSignals(signals: HardcodedStringSignal[]): HardcodedStringSignal[] {
  const seen = new Set<string>();
  const reduced: HardcodedStringSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.value}`;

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
  value: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    stableHash(input.value),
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