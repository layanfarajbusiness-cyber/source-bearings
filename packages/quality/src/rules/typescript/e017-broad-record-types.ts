import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const TYPESCRIPT_TEXT = "typescript";
const RECORD_STRING_ANY = "record-string-any";
const INDEX_SIGNATURE_ANY = "index-signature-any";
const DICTIONARY_ANY = "dictionary-any";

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

type BroadRecordSignal = {
  line: number;
  column: number;
  kind:
    | "record-string-any"
    | "record-string-unknown"
    | "record-string-object"
    | "index-signature-any"
    | "index-signature-unknown"
    | "dictionary-any"
    | "loose-object-map"
    | "unknown";
  recordType: string;
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

const BROAD_RECORD_CANDIDATE_RE =
  /\bRecord\s*<|\[\s*(?:key|k|name|field|prop|id)?\s*:\s*(?:string|number|symbol)\s*\]\s*:\s*(?:any|unknown)\b|\b(?:Dictionary|Dict|MapLike|ObjectMap|AnyObject|JsonObject|LooseObject)\b/i;

const RECORD_STRING_ANY_RE =
  /\bRecord\s*<\s*(?:string|PropertyKey|keyof\s+any)\s*,\s*any\s*>/;

const RECORD_STRING_UNKNOWN_RE =
  /\bRecord\s*<\s*(?:string|PropertyKey|keyof\s+any)\s*,\s*unknown\s*>/;

const RECORD_STRING_OBJECT_RE =
  /\bRecord\s*<\s*(?:string|PropertyKey|keyof\s+any)\s*,\s*(?:object|Object|\{\})\s*>/;

const INDEX_SIGNATURE_ANY_RE =
  /\[\s*(?:key|k|name|field|prop|id)?\s*:\s*(?:string|number|symbol)\s*\]\s*:\s*any\b/;

const INDEX_SIGNATURE_UNKNOWN_RE =
  /\[\s*(?:key|k|name|field|prop|id)?\s*:\s*(?:string|number|symbol)\s*\]\s*:\s*unknown\b/;

const DICTIONARY_ANY_RE =
  /\b(?:Dictionary|Dict|MapLike|ObjectMap|AnyObject|JsonObject|LooseObject)\s*(?:=|:)\s*(?:Record\s*<\s*string\s*,\s*any\s*>|\{\s*\[\s*[a-zA-Z_$][\w$]*\s*:\s*string\s*\]\s*:\s*any\s*\})/i;

const SAFE_BROAD_RECORD_CONTEXT_RE =
  /\/\/\s*broad-record-ok|\/\/\s*dynamic-map-ok|JsonValue|JSONValue|unknown\s+until\s+validated|schema\.|safeParse|parse\s*\(|validate\s*\(|z\.record|Record\s*<\s*string\s*,\s*never\s*>/i;

const CONFIG_OR_METADATA_RE =
  /\b(metadata|headers|searchParams|queryParams|params|labels|tags|attributes|config|settings|flags|translations|messages)\b/i;

export const e017BroadRecordTypes: QualityRule = {
  id: "E-017",
  name: "Broad record types",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "api_route", "ui_component", "state"],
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

      const signals = findBroadRecordSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: e017BroadRecordTypes.id,
            ruleName: e017BroadRecordTypes.name,
            category: e017BroadRecordTypes.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e017BroadRecordTypes.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Record type is too broad",
            problem:
              "This code uses a broad record or index-signature type that does not describe the real allowed keys or value shape.",
            evidence: buildEvidence(signal),
            whyItMatters: e017BroadRecordTypes.docs.whyItMatters,
            recommendation:
              "Replace broad records with a named object type, a union of allowed keys, a mapped type, or a validated dictionary. Use unknown only at boundaries and narrow before reading values.",
            impactAreas: ["type-safety", "maintainability", "runtime"],
            dedupeKey: buildDedupeKey({
              ruleId: e017BroadRecordTypes.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "record", "index-signature", "type-safety"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Broad record types make TypeScript accept almost any key and value. They are sometimes valid for dynamic maps, but overuse hides real contracts and pushes errors to runtime.",
    goodPattern:
      "Use explicit object types, mapped types like Record<AllowedKey, Value>, schema-validated dictionaries, or unknown values that are narrowed before use.",
    badPattern:
      "Use Record<string, any>, Record<string, object>, { [key: string]: any }, or loose dictionary aliases for domain data, API responses, state, or configuration contracts.",
  },
};

export default e017BroadRecordTypes;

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
    DECLARATION_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function findBroadRecordSignals(source: string): BroadRecordSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: BroadRecordSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (!BROAD_RECORD_CANDIDATE_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index, 8);

    if (SAFE_BROAD_RECORD_CONTEXT_RE.test(statement)) {
      continue;
    }

    const signal = detectBroadRecord({
      rawLine,
      statement,
      lineNumber: index + 1,
    });

    if (signal) {
      signals.push(signal);
    }
  }

  return reduceSignals(signals);
}

function detectBroadRecord(input: {
  rawLine: string;
  statement: string;
  lineNumber: number;
}): BroadRecordSignal | undefined {
  if (RECORD_STRING_ANY_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: RECORD_STRING_ANY,
      recordType: getMatchedType(input.statement, RECORD_STRING_ANY_RE),
      statement: input.statement,
      evidence: "Record uses string-like keys with any values.",
    });
  }

  if (RECORD_STRING_OBJECT_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "record-string-object",
      recordType: getMatchedType(input.statement, RECORD_STRING_OBJECT_RE),
      statement: input.statement,
      evidence: "Record uses string-like keys with broad object values.",
    });
  }

  if (RECORD_STRING_UNKNOWN_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "record-string-unknown",
      recordType: getMatchedType(input.statement, RECORD_STRING_UNKNOWN_RE),
      statement: input.statement,
      evidence: "Record uses string-like keys with unknown values without a visible narrowing contract.",
    });
  }

  if (INDEX_SIGNATURE_ANY_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: INDEX_SIGNATURE_ANY,
      recordType: getMatchedType(input.statement, INDEX_SIGNATURE_ANY_RE),
      statement: input.statement,
      evidence: "Index signature allows any value for arbitrary keys.",
    });
  }

  if (INDEX_SIGNATURE_UNKNOWN_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "index-signature-unknown",
      recordType: getMatchedType(input.statement, INDEX_SIGNATURE_UNKNOWN_RE),
      statement: input.statement,
      evidence: "Index signature allows unknown values for arbitrary keys without visible narrowing.",
    });
  }

  if (DICTIONARY_ANY_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: DICTIONARY_ANY,
      recordType: getMatchedType(input.statement, DICTIONARY_ANY_RE),
      statement: input.statement,
      evidence: "Dictionary-like alias is backed by any or a loose object map.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  kind: BroadRecordSignal["kind"];
  recordType: string;
  statement: string;
  evidence: string;
}): BroadRecordSignal {
  const columnToken =
    input.recordType.trim().length > 0 ? input.recordType.split(/\s+/)[0] ?? "Record" : "Record";

  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(columnToken) + 1),
    kind: input.kind,
    recordType: input.recordType,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function inferSeverity(signal: BroadRecordSignal, filePath: string): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === RECORD_STRING_ANY ||
    signal.kind === INDEX_SIGNATURE_ANY ||
    signal.kind === DICTIONARY_ANY
  ) {
    return "warning";
  }

  if (CONFIG_OR_METADATA_RE.test(signal.statement)) {
    return "info";
  }

  return e017BroadRecordTypes.defaultSeverity;
}

function inferConfidence(signal: BroadRecordSignal): Finding["confidence"] {
  if (
    signal.kind === RECORD_STRING_ANY ||
    signal.kind === INDEX_SIGNATURE_ANY ||
    signal.kind === DICTIONARY_ANY
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: BroadRecordSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected type: ${signal.recordType}.`,
    `Detected pattern: ${signal.kind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function getMatchedType(statement: string, pattern: RegExp): string {
  const match = pattern.exec(statement);

  return match?.[0]?.replace(/\s+/g, " ").trim() ?? "unknown broad record";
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

    const joined = collected.join("\n");

    if (
      hasBalancedBrackets(joined) &&
      (line.includes(";") || line.trim().endsWith("}") || line.trim().endsWith(">"))
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function hasBalancedBrackets(value: string): boolean {
  let angleDepth = 0;
  let braceDepth = 0;

  for (const char of value) {
    if (char === "<") {
      angleDepth += 1;
    } else if (char === ">") {
      angleDepth -= 1;
    } else if (char === "{") {
      braceDepth += 1;
    } else if (char === "}") {
      braceDepth -= 1;
    }
  }

  return angleDepth <= 0 && braceDepth <= 0;
}

function reduceSignals(signals: BroadRecordSignal[]): BroadRecordSignal[] {
  const seen = new Set<string>();
  const reduced: BroadRecordSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.recordType}`;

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
