import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { createWave3Finding } from "../shared/wave3-detection-support";
const RULE_SCORE_12 = 12;
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_25 = 25;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const SERIALIZER_TEXT = "serializer";
const DATE_FORMAT_TEXT = "date-format";
const CURRENCY_FORMAT = "currency-format";
const RESPONSE_TRANSFORM = "response-transform";
const RESPONSE_ENVELOPE = "response-envelope";
const MAP_OBJECT_TEXT = "map-object";
const ARRAY_MAP_TEXT = "array-map";
const FIELD_RENAME = "field-rename";
const NORMALIZE_FUNCTION = "normalize-function";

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

type TransformationSignal = {
  filePath: string;
  line: number;
  column: number;
  kind:
    | "map-object"
    | "normalize-function"
    | "serializer"
    | "adapter"
    | "date-format"
    | "currency-format"
    | "field-rename"
    | "array-map"
    | "response-envelope"
    | "response-transform"
    | "unknown";
  fingerprint: string;
  statement: string;
  evidence: string;
};

type DuplicatedTransformationGroup = {
  kind: TransformationSignal["kind"];
  fingerprint: string;
  signals: TransformationSignal[];
};

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const GENERATED_PATH_RE =
  /\/(__generated__|generated)\//i;

const TRANSFORMATION_PATTERNS: Array<{
  kind: TransformationSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: MAP_OBJECT_TEXT,
    pattern: /\breturn\s+\{[\s\S]*(id|name|title|email|status|createdAt|updatedAt|date|amount|price|total)\s*:/i,
    evidence: "Object mapping/DTO transformation detected.",
  },
  {
    kind: NORMALIZE_FUNCTION,
    pattern: /\b(?:normalize|transform|map|toDto|toDTO|toViewModel|toResponse|format)[A-Z][A-Za-z0-9_]*\s*\(/,
    evidence: "Named normalization/transformation helper call detected.",
  },
  {
    kind: SERIALIZER_TEXT,
    pattern: /\b(?:serialize|deserialize|toJSON|fromJSON|jsonify)[A-Z_a-z0-9]*\s*\(/,
    evidence: "Serializer/deserializer logic detected.",
  },
  {
    kind: "adapter",
    pattern: /\b(?:adapter|adapt|mapper|mapTo|fromApi|toApi|fromDb|toDb)[A-Z_a-z0-9]*\s*\(/i,
    evidence: "Adapter/mapper logic detected.",
  },
  {
    kind: DATE_FORMAT_TEXT,
    pattern: /\b(?:new\s+Date|formatDate|toLocaleDateString|toISOString|date-fns|dayjs|moment)\b/i,
    evidence: "Date transformation/formatting detected.",
  },
  {
    kind: CURRENCY_FORMAT,
    pattern: /\b(?:Intl\.NumberFormat|formatCurrency|toLocaleString)\s*\(|\bcurrency\s*:/i,
    evidence: "Currency/number transformation detected.",
  },
  {
    kind: FIELD_RENAME,
    pattern: /\b([a-zA-Z_$][\w$]*)\s*:\s*(?:item|row|record|data|user|order|result)\s*\.\s*([a-zA-Z_$][\w$]*)/i,
    evidence: "Field rename/copy transformation detected.",
  },
  {
    kind: ARRAY_MAP_TEXT,
    pattern: /\.map\s*\(\s*(?:\([^)]*\)|[a-zA-Z_$][\w$]*)\s*=>\s*(?:\(\s*)?\{/,
    evidence: "Array-to-object mapping transformation detected.",
  },
  {
    kind: RESPONSE_ENVELOPE,
    pattern: /\b(?:Response|NextResponse)\.json\s*\(\s*\{[\s\S]*(ok|success|data|error|message)\s*:/i,
    evidence: "API response envelope shaping detected.",
  },
  {
    kind: RESPONSE_TRANSFORM,
    pattern: /\b(?:data|result|response|payload)\s*\.\s*(map|filter|reduce)\s*\(|\breturn\s+(?:data|result|response|payload)\s*\.\s*map\s*\(/i,
    evidence: "API response transformation detected.",
  },
];

const CENTRAL_TRANSFORM_PATH_RE =
  /\/(mappers|mapper|adapters|adapter|serializers|serializer|transforms|transformers|normalizers|normalizer|dto)\//i;

const CENTRAL_TRANSFORM_NAME_RE =
  /\b(createMapper|createAdapter|mapperFactory|transformer|serializer|normalizer|toDto|toDTO|fromDto|fromDTO)\b/i;

export const d013DuplicatedDataTransformation: QualityRule = {
  id: "D-013",
  name: "Duplicated data transformation",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository", "ui_component", "page", "utility"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    const allSignals: TransformationSignal[] = [];

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (isCentralTransformationFile(filePath, source)) {
        continue;
      }

      allSignals.push(...findTransformationSignals(filePath, source));
    }

    const duplicatedGroups = findDuplicatedGroups(allSignals);

    for (const group of duplicatedGroups) {
      const firstSignal = group.signals[0];

      if (!firstSignal) {
        continue;
      }

      const finding = createWave3Finding({
          ruleId: d013DuplicatedDataTransformation.id,
          ruleName: d013DuplicatedDataTransformation.name,
          category: d013DuplicatedDataTransformation.category,
          positiveSignals: [
            {
              id: "repeated_across_files",
              evidence: `Data transformation repeats across ${uniqueSorted(group.signals.map((signal) => signal.filePath)).length} file(s).`,
            },
          ],
          severity: d013DuplicatedDataTransformation.defaultSeverity,
          confidence: inferConfidence(group),
          maturity: d013DuplicatedDataTransformation.maturity,
          filePath: firstSignal.filePath,
          startLine: firstSignal.line,
          startColumn: firstSignal.column,
          title: "Data transformation logic is duplicated",
          problem:
            "Similar data transformation logic appears in multiple files instead of being centralized in one mapper, adapter, serializer, or view-model transformer.",
          evidence: buildEvidence(group),
          whyItMatters: d013DuplicatedDataTransformation.docs.whyItMatters,
          recommendation:
            group.kind === RESPONSE_ENVELOPE
              ? "Extract the repeated response envelope into a shared response mapper or helper. Preserve the returned JSON shape, status behavior, and route ownership while removing the copy-pasted object construction."
              : "Move the repeated transformation into a shared mapper/adapter/serializer function. Keep API, service, and UI files focused on their own boundary and call the shared transformation.",
          impactAreas: ["maintainability", "testability", "data-integrity", "developer-experience"],
          dedupeKey: buildDedupeKey({
            ruleId: d013DuplicatedDataTransformation.id,
            kind: group.kind,
            fingerprint: group.fingerprint,
          }),
          relatedFiles: uniqueSorted(group.signals.map((signal) => signal.filePath)).filter(
            (filePath) => filePath !== firstSignal.filePath,
          ),
          tags: ["api", "duplicate-logic", "data-transformation", "cross-file"],
        });

      if (finding) findings.push(finding);
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Duplicated transformation logic drifts over time. One screen, route, or service may rename fields, format dates, or normalize response data differently from another, which creates inconsistent behavior and hard-to-find data bugs.",
    goodPattern:
      "Use a shared mapper, adapter, serializer, or view-model transformer for repeated data shape conversion.",
    badPattern:
      "Multiple files independently map the same response/database shape into similar objects, field names, dates, or display values.",
  },
};

export default d013DuplicatedDataTransformation;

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

  return (
    TEST_PATH_RE.test(normalizedPath) ||
    GENERATED_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

function isCentralTransformationFile(filePath: string, source: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return CENTRAL_TRANSFORM_PATH_RE.test(normalizedPath) || CENTRAL_TRANSFORM_NAME_RE.test(source);
}

function findTransformationSignals(
  filePath: string,
  source: string,
): TransformationSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: TransformationSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const pattern of TRANSFORMATION_PATTERNS) {
      const matchIndex = line.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      const statement = collectTransformationStatement(lines, index);
      const fingerprint = fingerprintTransformation(pattern.kind, statement);

      if (fingerprint.length === 0) {
        continue;
      }

      signals.push({
        filePath,
        line: index + 1,
        column: Math.max(1, matchIndex + 1),
        kind: pattern.kind,
        fingerprint,
        statement,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSignals(signals);
}

function findDuplicatedGroups(
  signals: TransformationSignal[],
): DuplicatedTransformationGroup[] {
  const byKey = new Map<string, TransformationSignal[]>();

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.fingerprint}`;
    const existing = byKey.get(key) ?? [];
    existing.push(signal);
    byKey.set(key, existing);
  }

  return [...byKey.entries()]
    .map(([key, groupSignals]) => {
      const separatorIndex = key.indexOf(":");
      const kind = key.slice(0, separatorIndex) as TransformationSignal["kind"];
      const fingerprint = key.slice(separatorIndex + 1);

      return {
        kind,
        fingerprint,
        signals: groupSignals,
      };
    })
    .filter((group) => {
      const uniqueFiles = new Set(group.signals.map((signal) => signal.filePath));

      if (uniqueFiles.size >= 3) {
        return true;
      }

      if (
        group.kind === RESPONSE_ENVELOPE &&
        uniqueFiles.size >= 2 &&
        hasApiRouteEvidence(group.signals) &&
        group.fingerprint.startsWith("fields:")
      ) {
        return true;
      }

      if (uniqueFiles.size >= 2 && group.signals.length >= 4) {
        return true;
      }

      return false;
    })
    .sort((left, right) => {
      const leftFileCount = new Set(left.signals.map((signal) => signal.filePath)).size;
      const rightFileCount = new Set(right.signals.map((signal) => signal.filePath)).size;

      if (rightFileCount !== leftFileCount) {
        return rightFileCount - leftFileCount;
      }

      return right.signals.length - left.signals.length;
    })
    .slice(0, RULE_SCORE_25);
}

function inferConfidence(group: DuplicatedTransformationGroup): Finding["confidence"] {
  const uniqueFileCount = new Set(group.signals.map((signal) => signal.filePath)).size;

  if (uniqueFileCount >= 4) {
    return "confirmed";
  }

  if (
    group.kind === MAP_OBJECT_TEXT ||
    group.kind === ARRAY_MAP_TEXT ||
    group.kind === FIELD_RENAME ||
    group.kind === RESPONSE_ENVELOPE
  ) {
    return "likely";
  }

  return "possible";
}

function buildEvidence(group: DuplicatedTransformationGroup): string[] {
  const uniqueFiles = uniqueSorted(group.signals.map((signal) => signal.filePath));
  const evidence = [
    `${formatKind(group.kind)} appears repeatedly in ${uniqueFiles.length} file(s).`,
  ];

  for (const filePath of uniqueFiles.slice(0, 8)) {
    const signal = group.signals.find((candidate) => candidate.filePath === filePath);

    evidence.push(
      `${filePath}:${signal?.line ?? "?"} - ${
        signal?.evidence ?? "Duplicated transformation logic."
      }`,
    );
  }

  if (uniqueFiles.length > 8) {
    evidence.push(`... ${uniqueFiles.length - 8} more file(s).`);
  }

  return evidence;
}

function formatKind(kind: TransformationSignal["kind"]): string {
  switch (kind) {
    case MAP_OBJECT_TEXT:
      return "Object mapping transformation";

    case NORMALIZE_FUNCTION:
      return "Normalization helper call";

    case SERIALIZER_TEXT:
      return "Serialization/deserialization logic";

    case "adapter":
      return "Adapter/mapper logic";

    case DATE_FORMAT_TEXT:
      return "Date formatting/transformation";

    case CURRENCY_FORMAT:
      return "Currency/number formatting";

    case FIELD_RENAME:
      return "Field rename/copy transformation";

    case ARRAY_MAP_TEXT:
      return "Array mapping transformation";

    case RESPONSE_ENVELOPE:
      return "API response envelope shaping";

    case RESPONSE_TRANSFORM:
      return "API response transformation";

    case "unknown":
      return "Unknown transformation";

    default:
      return assertNeverKind(kind);
  }
}

function fingerprintTransformation(
  kind: TransformationSignal["kind"],
  statement: string,
): string {
  const normalized = normalizeStatement(statement);

  if (kind === DATE_FORMAT_TEXT) {
    return fingerprintDateTransformation(normalized);
  }

  if (kind === CURRENCY_FORMAT) {
    return fingerprintCurrencyTransformation(normalized);
  }

  if (
    kind === FIELD_RENAME ||
    kind === MAP_OBJECT_TEXT ||
    kind === ARRAY_MAP_TEXT ||
    kind === RESPONSE_ENVELOPE
  ) {
    const fieldNames = extractMappedFieldNames(normalized);

    if (fieldNames.length >= 3) {
      return `fields:${fieldNames.slice(0, RULE_SCORE_12).join(",")}`;
    }
  }

  if (kind === NORMALIZE_FUNCTION || kind === SERIALIZER_TEXT || kind === "adapter") {
    const functionNames = extractFunctionNames(normalized);

    if (functionNames.length > 0) {
      return `fn:${functionNames.join(",")}`;
    }
  }

  if (kind === RESPONSE_TRANSFORM) {
    const transformOps = extractTransformOps(normalized);

    if (transformOps.length > 0) {
      return `ops:${transformOps.join(",")}`;
    }
  }

  return stableHash(normalized).slice(0, RULE_SCORE_14);
}

function normalizeStatement(statement: string): string {
  return statement
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .replace(/\d+/g, "<number>")
    .replace(/\b(item|row|record|data|result|response|payload|user|order|entry)\b/g, "<var>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function extractMappedFieldNames(statement: string): string[] {
  const matches = [...statement.matchAll(/\b([a-zA-Z_$][\w$]*)\s*:/g)]
    .map((match) => match[1])
    .filter((value): value is string => Boolean(value))
    .filter((value) => !["if", "for", "while", "switch", "return"].includes(value));

  return uniqueSorted(matches);
}

function extractFunctionNames(statement: string): string[] {
  const matches = [...statement.matchAll(/\b([a-zA-Z_$][\w$]*(?:dto|json|viewmodel|response|api|db|serialize|deserialize|normalize|transform|map|adapt)[a-zA-Z0-9_]*)\s*\(/gi)]
    .map((match) => match[1])
    .filter((value): value is string => Boolean(value));

  return uniqueSorted(matches.map((value) => value.toLowerCase())).slice(0, 8);
}

function extractTransformOps(statement: string): string[] {
  const operations = ["map", "filter", "reduce", "flatmap"]
    .filter((operation) => statement.includes(`.${operation}(`));

  return uniqueSorted(operations);
}

function fingerprintDateTransformation(statement: string): string {
  if (statement.includes("tolocaledatestring")) {
    return "date:locale-date";
  }

  if (statement.includes("toisostring")) {
    return "date:iso";
  }

  if (statement.includes("dayjs")) {
    return "date:dayjs";
  }

  if (statement.includes("date-fns")) {
    return "date:date-fns";
  }

  if (statement.includes("moment")) {
    return "date:moment";
  }

  return "date:generic";
}

function fingerprintCurrencyTransformation(statement: string): string {
  if (statement.includes("intl.numberformat")) {
    return "currency:intl-number-format";
  }

  if (statement.includes("formatcurrency")) {
    return "currency:format-currency";
  }

  if (statement.includes("tolocalestring")) {
    return "currency:locale-string";
  }

  return "currency:generic";
}

function collectTransformationStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + RULE_SCORE_14);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("});") ||
      line.includes("})") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function hasApiRouteEvidence(signals: TransformationSignal[]): boolean {
  return signals.every((signal) =>
    /\/app\/api\/|\/pages\/api\/|\/api\//i.test(signal.filePath.replace(/\\/g, "/")),
  );
}

function reduceSignals(signals: TransformationSignal[]): TransformationSignal[] {
  const seen = new Set<string>();
  const reduced: TransformationSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.filePath}:${signal.line}:${signal.kind}:${signal.fingerprint}`;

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
  kind: TransformationSignal["kind"];
  fingerprint: string;
}): string {
  return [
    input.ruleId,
    input.kind,
    stableHash(input.fingerprint),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}

function assertNeverKind(value: never): never {
  throw new Error(`Unsupported transformation kind: ${String(value)}`);
}
