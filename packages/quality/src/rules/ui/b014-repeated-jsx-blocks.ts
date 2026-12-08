import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
const REPEATED_FORM_FIELD_BLOCK_TEXT = "repeated-form-field-block";
const REPEATED_SECTION_BLOCK_TEXT = "repeated-section-block";
const DUPLICATE_JSX_BLOCK_TEXT = "duplicate-jsx-block";
const REPEATED_CARD_BLOCK_TEXT = "repeated-card-block";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_40 = 40;
const RULE_SCORE_80 = 80;
const RULE_SCORE_5381 = 5381;

const DEFAULT_SCAN_LIMIT = 500;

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

type JsxBlock = {
  line: number;
  column: number;
  tagName: string;
  rawBlock: string;
  normalizedBlock: string;
  textSignature: string;
  propSignature: string;
};

type RepeatedJsxSignal = {
  line: number;
  column: number;
  kind:
    | "duplicate-jsx-block"
    | "near-duplicate-jsx-block"
    | "repeated-card-block"
    | "repeated-list-item-block"
    | "repeated-section-block"
    | "repeated-form-field-block"
    | "unknown";
  tagName: string;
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

const JSX_OPEN_TAG_RE =
  /<([A-Z][A-Za-z0-9_]*|div|section|article|li|tr|td|Card|Panel|Field|FormField|Input|Button|Label)\b[^>]*>/;

const JSX_SELF_CLOSING_RE =
  /<([A-Z][A-Za-z0-9_]*|div|section|article|li|tr|td|Card|Panel|Field|FormField|Input|Button|Label)\b[^>]*/;

const CARD_TAG_RE = /^(Card|.*Card|Panel|Tile|Widget|Box|Surface|Paper|article|section|div)$/;

const LIST_ITEM_TAG_RE = /^(li|ListItem|MenuItem|DropdownItem|Option|Row|tr)$/;

const SECTION_TAG_RE = /^(section|article|FeatureSection|PricingSection|HeroSection|StatsSection|.*Section)$/;

const FORM_FIELD_TAG_RE = /^(Field|FormField|Input|Textarea|Select|Checkbox|Radio|Label)$/;

const PROP_RE = /\b([a-zA-Z_$][\w$-]*)\s*=\s*(?:"[^"]*"|'[^']*'|`[^`]*`|\{[^}]*\})/g;

const TEXT_RE = />\s*([^<>{}\n]{2,160})\s*</g;

const SAFE_REPEAT_COMMENT_RE =
  /\/\/\s*jsx-repeat-ok|\/\/\s*intentional-repeat|\/\*\s*jsx-repeat-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b014RepeatedJsxBlocks: QualityRule = {
  id: "B-014",
  name: "Repeated JSX blocks",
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

      const signals = findRepeatedJsxSignals(source, filePath);

      for (const signal of signals) {
        const finding = createWave3Finding({
            ruleId: b014RepeatedJsxBlocks.id,
            ruleName: b014RepeatedJsxBlocks.name,
            category: b014RepeatedJsxBlocks.category,
            source,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: b014RepeatedJsxBlocks.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "JSX block is repeated",
            problem:
              "This component contains repeated or near-repeated JSX blocks that should likely be extracted into a reusable component, mapped from data, or represented as a configuration array.",
            evidence: buildEvidence(signal),
            whyItMatters: b014RepeatedJsxBlocks.docs.whyItMatters,
            recommendation:
              "Extract the repeated JSX into a small component or render it from an array of data. Keep repeated structure in one place and pass the changing values as props.",
            impactAreas: ["maintainability", "readability", "component-architecture"],
            dedupeKey: buildDedupeKey({
              ruleId: b014RepeatedJsxBlocks.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              tagName: signal.tagName,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "jsx", "duplication", "reuse"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Repeated JSX makes UI changes slow and risky. When the same card, row, field, or section is copied several times, one copy can be updated while the others silently drift.",
    goodPattern:
      "Use a reusable child component or map over a typed data array when several JSX blocks share the same structure.",
    badPattern:
      "Copy the same card, list item, form field, table row, or section markup several times with only small text or prop changes.",
  },
};

export default b014RepeatedJsxBlocks;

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

function findRepeatedJsxSignals(source: string, filePath: string): RepeatedJsxSignal[] {
  if (SAFE_REPEAT_COMMENT_RE.test(source)) {
    return [];
  }

  const blocks = findJsxBlocks(source);
  const exactGroups = groupBlocksBySignature(blocks, "normalizedBlock");
  const nearGroups = groupBlocksBySignature(blocks, "propSignature");
  const signals: RepeatedJsxSignal[] = [];

  for (const group of exactGroups) {
    if (group.length < 2) {
      continue;
    }

    const first = group[0];

    if (!first) {
      continue;
    }

    signals.push({
      line: first.line,
      column: first.column,
      kind: classifyRepeatedBlock(first, DUPLICATE_JSX_BLOCK_TEXT),
      tagName: first.tagName,
      occurrenceCount: group.length,
      locations: group.map((block) => `${filePath}:${block.line}`),
      statement: first.rawBlock.slice(0, DEFAULT_SCAN_LIMIT),
      evidence: `The same JSX block shape appears ${group.length} time(s).`,
    });
  }

  for (const group of nearGroups) {
    if (group.length < 3) {
      continue;
    }

    const first = group[0];

    if (!first) {
      continue;
    }

    if (signals.some((signal) => signal.line === first.line && signal.tagName === first.tagName)) {
      continue;
    }

    signals.push({
      line: first.line,
      column: first.column,
      kind: classifyRepeatedBlock(first, "near-duplicate-jsx-block"),
      tagName: first.tagName,
      occurrenceCount: group.length,
      locations: group.map((block) => `${filePath}:${block.line}`),
      statement: first.rawBlock.slice(0, DEFAULT_SCAN_LIMIT),
      evidence:
        `Similar JSX blocks with the same tag/prop structure appear ${group.length} time(s).`,
    });
  }

  return reduceSignals(signals);
}

function findJsxBlocks(source: string): JsxBlock[] {
  const lines = source.split(/\r?\n/);
  const blocks: JsxBlock[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const openMatch = JSX_OPEN_TAG_RE.exec(line);

    if (!openMatch?.[1]) {
      continue;
    }

    const tagName = openMatch[1];
    const block = collectJsxBlock(lines, index, tagName);

    if (!isUsefulJsxBlock(block, tagName)) {
      continue;
    }

    blocks.push({
      line: index + 1,
      column: Math.max(1, rawLine.indexOf("<") + 1),
      tagName,
      rawBlock: block,
      normalizedBlock: normalizeJsxBlock(block),
      textSignature: extractTextSignature(block),
      propSignature: buildPropSignature(tagName, block),
    });
  }

  return reduceBlocks(blocks);
}

function collectJsxBlock(lines: string[], startIndex: number, tagName: string): string {
  const collected: string[] = [];
  const closingTag = `</${tagName}>`;

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + RULE_SCORE_40);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (line.includes("/>")) {
      break;
    }

    if (line.includes(closingTag)) {
      break;
    }

    if (collected.length > 1 && hasBalancedJsxLikeBrackets(collected.join("\n"))) {
      break;
    }
  }

  return collected.join("\n").trim();
}

function isUsefulJsxBlock(block: string, tagName: string): boolean {
  if (block.length < RULE_SCORE_80) {
    return false;
  }

  if (block.split(/\r?\n/).length < 3 && !CARD_TAG_RE.test(tagName) && !FORM_FIELD_TAG_RE.test(tagName)) {
    return false;
  }

  if (!/[A-Za-z\u0600-\u06FF]/.test(block)) {
    return false;
  }

  return true;
}

function normalizeJsxBlock(block: string): string {
  return block
    .replace(/\s+/g, " ")
    .replace(/["'`][^"'`]*["'`]/g, "\"__TEXT__\"")
    .replace(/\{[^{}]*\}/g, "{__EXPR__}")
    .replace(/\bkey\s*=\s*(?:"[^"]*"|'[^']*'|`[^`]*`|\{[^}]*\})/g, "key={__KEY__}")
    .replace(/>\s*[^<>{}]{2,160}\s*</g, ">__TEXT__<")
    .trim();
}

function extractTextSignature(block: string): string {
  const values: string[] = [];

  for (const match of block.matchAll(new RegExp(TEXT_RE, "g"))) {
    const text = match[1]?.trim();

    if (text) {
      values.push(text.replace(/\s+/g, " ").toLowerCase());
    }
  }

  return values.join("|");
}

function buildPropSignature(tagName: string, block: string): string {
  const props = new Set<string>();

  for (const match of block.matchAll(new RegExp(PROP_RE, "g"))) {
    const propName = match[1];

    if (propName && propName !== "key") {
      props.add(propName);
    }
  }

  const childShape = block
    .replace(/["'`][^"'`]*["'`]/g, "\"__TEXT__\"")
    .replace(/\{[^{}]*\}/g, "{__EXPR__}")
    .replace(/>\s*[^<>{}]{2,160}\s*</g, ">__TEXT__<")
    .replace(/\s+/g, " ")
    .slice(0, DEFAULT_SCAN_LIMIT);

  return [tagName, [...props].sort().join(","), stableHash(childShape)].join(":");
}

function groupBlocksBySignature(
  blocks: JsxBlock[],
  key: "normalizedBlock" | "propSignature",
): JsxBlock[][] {
  const groups = new Map<string, JsxBlock[]>();

  for (const block of blocks) {
    const signature = block[key];

    if (!signature || signature.length < 10) {
      continue;
    }

    const current = groups.get(signature) ?? [];
    current.push(block);
    groups.set(signature, current);
  }

  return [...groups.values()].filter((group) => group.length >= 2);
}

function classifyRepeatedBlock(
  block: JsxBlock,
  fallback: RepeatedJsxSignal["kind"],
): RepeatedJsxSignal["kind"] {
  if (CARD_TAG_RE.test(block.tagName)) {
    return REPEATED_CARD_BLOCK_TEXT;
  }

  if (LIST_ITEM_TAG_RE.test(block.tagName)) {
    return "repeated-list-item-block";
  }

  if (SECTION_TAG_RE.test(block.tagName)) {
    return REPEATED_SECTION_BLOCK_TEXT;
  }

  if (FORM_FIELD_TAG_RE.test(block.tagName)) {
    return REPEATED_FORM_FIELD_BLOCK_TEXT;
  }

  return fallback;
}

function inferSeverity(signal: RepeatedJsxSignal, filePath: string): Finding["severity"] {
  if (/\/(pages|app)\//i.test(normalizePath(filePath)) && signal.kind === REPEATED_SECTION_BLOCK_TEXT) {
    return "info";
  }

  if (
    signal.occurrenceCount >= 4 ||
    signal.kind === REPEATED_FORM_FIELD_BLOCK_TEXT ||
    signal.kind === REPEATED_CARD_BLOCK_TEXT
  ) {
    return "warning";
  }

  return b014RepeatedJsxBlocks.defaultSeverity;
}

function inferConfidence(signal: RepeatedJsxSignal): Finding["confidence"] {
  if (
    signal.kind === DUPLICATE_JSX_BLOCK_TEXT ||
    signal.occurrenceCount >= 4 ||
    signal.locations.length >= 4
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: RepeatedJsxSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Repeated tag/block: ${signal.tagName}.`,
    `Occurrence count: ${signal.occurrenceCount}.`,
    `Locations: ${signal.locations.slice(0, 8).join(", ")}.`,
    `Example block: ${signal.statement}`,
  ];
}

function hasBalancedJsxLikeBrackets(value: string): boolean {
  let angleDepth = 0;
  let braceDepth = 0;
  let parenDepth = 0;

  for (const char of value) {
    if (char === "<") angleDepth += 1;
    if (char === ">") angleDepth -= 1;
    if (char === "{") braceDepth += 1;
    if (char === "}") braceDepth -= 1;
    if (char === "(") parenDepth += 1;
    if (char === ")") parenDepth -= 1;
  }

  return angleDepth <= 0 && braceDepth <= 0 && parenDepth <= 0;
}

function reduceBlocks(blocks: JsxBlock[]): JsxBlock[] {
  const seen = new Set<string>();
  const reduced: JsxBlock[] = [];

  for (const block of blocks) {
    const key = `${block.line}:${block.tagName}:${block.normalizedBlock}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(block);
  }

  return reduced;
}

function reduceSignals(signals: RepeatedJsxSignal[]): RepeatedJsxSignal[] {
  const seen = new Set<string>();
  const reduced: RepeatedJsxSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.tagName}:${signal.occurrenceCount}`;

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
  tagName: string;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    String(input.column),
    input.kind,
    input.tagName,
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
