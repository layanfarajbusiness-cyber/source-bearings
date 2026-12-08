import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_28 = 28;
const RULE_SCORE_33 = 33;
const RULE_SCORE_35 = 35;
const RULE_SCORE_42 = 42;
const RULE_SCORE_50 = 50;
const RULE_SCORE_60 = 60;
const RULE_SCORE_62 = 62;
const RULE_SCORE_84 = 84;
const RULE_SCORE_5381 = 5381;

const E005_DUPLICATE_INLINE_30_THRESHOLD = 30;
const TYPESCRIPT_TEXT = "typescript";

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

type InlineShape = {
  filePath: string;
  line: number;
  column: number;
  ownerName?: string;
  kind:
    | "function-parameter"
    | "function-return"
    | "variable-annotation"
    | "generic-argument"
    | "type-alias"
    | "unknown";
  rawShape: string;
  normalizedShape: string;
  propertyNames: string[];
  statement: string;
};

type DuplicateShapeGroup = {
  normalizedShape: string;
  propertyNames: string[];
  shapes: InlineShape[];
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const OBJECT_TYPE_START_RE =
  /:\s*\{|<\s*\{|=>\s*\{|=\s*\{|type\s+[A-Z_a-z][A-Za-z0-9_]*\s*=\s*\{/;

const PROPERTY_RE =
  /\b([a-zA-Z_$][\w$]*)\??\s*:\s*([^;,{}]+)(?:;|,)?/g;

const LOW_SIGNAL_PROPERTY_NAMES = new Set([
  "id",
  "key",
  "value",
  "label",
  "name",
  "children",
  "className",
  "style",
]);

const SAFE_SMALL_SHAPE_RE =
  /^\{\s*(id|key|value|label|name)\??\s*:\s*(string|number)\s*[;,]?\s*\}$/;

const EXPORTED_TYPE_RE = /\bexport\s+type\s+[A-Z_a-z][A-Za-z0-9_]*\s*=/;

export const e005Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_84,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    duplicate_shape_group: E005_DUPLICATE_INLINE_30_THRESHOLD,
    repeated_across_files: RULE_SCORE_28,
    meaningful_field_set: RULE_SCORE_18,
    api_or_domain_shape: RULE_SCORE_18,
  },
  negativeSignalWeights: {
    small_one_off_shape: E005_DUPLICATE_INLINE_30_THRESHOLD,
    test_fixture_shape: RULE_SCORE_50,
    generated_shape: RULE_SCORE_60,
    exported_type_only_copy: E005_DUPLICATE_INLINE_30_THRESHOLD,
  },
  maxVisiblePerFile: 2,
};

export const e005DuplicateInlineTypeShapes: QualityRule = {
  id: "E-005",
  name: "Duplicate inline type shapes",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "ui_component", "page", "state"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: true,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);
    const allShapes: InlineShape[] = [];

    for (const file of parsedFiles) {
      const filePath = getFilePath(file);
      const source = getSource(file);

      if (!filePath || !source) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      allShapes.push(...findInlineTypeShapes(source, filePath));
    }

    const duplicateGroups = findDuplicateShapeGroups(allShapes);

    for (const group of duplicateGroups) {
      const firstShape = group.shapes[0];

      if (!firstShape) {
        continue;
      }

      const evaluation = evaluateDetection({
        positiveSignals: collectPositiveSignals(group),
        negativeSignals: collectNegativeSignals(group),
        calibration: e005Calibration,
        strongContext: new Set(group.shapes.map((shape) => shape.filePath)).size >= 2 && group.propertyNames.length >= 4,
        baseScore: 8,
      });
      const finding = createVisibleFindingOrShadowFinding({
          evaluation,
          ruleId: e005DuplicateInlineTypeShapes.id,
          ruleName: e005DuplicateInlineTypeShapes.name,
          category: e005DuplicateInlineTypeShapes.category,
          severity: inferSeverity(group),
          confidence: inferConfidence(group),
          maturity: e005DuplicateInlineTypeShapes.maturity,
          filePath: firstShape.filePath,
          startLine: firstShape.line,
          startColumn: firstShape.column,
          title: "Inline TypeScript object shape is duplicated",
          problem:
            "The same inline object type shape appears in multiple places instead of being named once and reused.",
          evidence: buildEvidence(group),
          whyItMatters: e005DuplicateInlineTypeShapes.docs.whyItMatters,
          recommendation:
            "Extract the repeated object shape into a named type or interface near the domain boundary, then reuse it in function parameters, returns, props, and API/client contracts.",
          impactAreas: ["maintainability", "developer-experience", "type-safety"],
          dedupeKey: buildDedupeKey({
            ruleId: e005DuplicateInlineTypeShapes.id,
            normalizedShape: group.normalizedShape,
            files: group.shapes.map((shape) => shape.filePath),
          }),
          relatedFiles: uniqueSorted(group.shapes.map((shape) => shape.filePath)),
          tags: [TYPESCRIPT_TEXT, "types", "duplication", "inline-shape"],
        });

      if (finding) findings.push(finding);
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Duplicated inline type shapes drift over time. One place gets a new property or nullability rule while another copy stays old, making the type system look safer than it really is.",
    goodPattern:
      "Extract repeated shapes into a named type or interface such as UserSummary, CreateOrderInput, ApiResult, or ProductCardProps and reuse it consistently.",
    badPattern:
      "Repeat { id: string; name: string; email?: string } across function parameters, return values, props, and API handlers instead of naming the shape once.",
  },
};

export default e005DuplicateInlineTypeShapes;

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

function findInlineTypeShapes(source: string, filePath: string): InlineShape[] {
  const lines = source.split(/\r?\n/);
  const shapes: InlineShape[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!OBJECT_TYPE_START_RE.test(line)) {
      continue;
    }

    const statement = collectStatement(lines, index, RULE_SCORE_16);

    if (SAFE_SMALL_SHAPE_RE.test(statement)) {
      continue;
    }

    const extractedShapes = extractObjectTypeShapes(statement);

    for (const rawShape of extractedShapes) {
      const propertyNames = extractPropertyNames(rawShape);

      if (!isUsefulShape(propertyNames, rawShape)) {
        continue;
      }

      shapes.push({
        filePath,
        line: index + 1,
        column: Math.max(1, rawLine.indexOf("{") + 1),
        ownerName: extractOwnerName(statement),
        kind: classifyShapeKind(statement),
        rawShape,
        normalizedShape: normalizeShape(rawShape),
        propertyNames,
        statement,
      });
    }
  }

  return reduceShapes(shapes);
}

function extractObjectTypeShapes(statement: string): string[] {
  const shapes: string[] = [];

  for (let index = 0; index < statement.length; index += 1) {
    if (statement[index] !== "{") {
      continue;
    }

    const end = findMatchingBrace(statement, index);

    if (end === -1) {
      continue;
    }

    const rawShape = statement.slice(index, end + 1);

    if (PROPERTY_RE.test(rawShape)) {
      shapes.push(rawShape);
    }

    PROPERTY_RE.lastIndex = 0;
  }

  return shapes;
}

function findMatchingBrace(value: string, startIndex: number): number {
  let depth = 0;

  for (let index = startIndex; index < value.length; index += 1) {
    const char = value[index];

    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;

      if (depth === 0) {
        return index;
      }
    }
  }

  return -1;
}

function extractPropertyNames(rawShape: string): string[] {
  const names: string[] = [];

  for (const match of rawShape.matchAll(new RegExp(PROPERTY_RE, "g"))) {
    const propertyName = match[1];

    if (propertyName) {
      names.push(propertyName);
    }
  }

  return uniqueSorted(names);
}

function isUsefulShape(propertyNames: string[], rawShape: string): boolean {
  if (propertyNames.length < 3) {
    return false;
  }

  if (propertyNames.every((name) => LOW_SIGNAL_PROPERTY_NAMES.has(name))) {
    return false;
  }

  if (rawShape.length < RULE_SCORE_35) {
    return false;
  }

  return true;
}

function normalizeShape(rawShape: string): string {
  const properties: string[] = [];

  for (const match of rawShape.matchAll(new RegExp(PROPERTY_RE, "g"))) {
    const propertyName = match[1];
    const propertyType = match[2];

    if (!propertyName || !propertyType) {
      continue;
    }

    properties.push(
      `${propertyName}:${normalizeTypeExpression(propertyType)}`,
    );
  }

  return properties.sort((left, right) => left.localeCompare(right)).join("|");
}

function normalizeTypeExpression(value: string): string {
  return value
    .replace(/\s+/g, "")
    .replace(/ReadonlyArray</g, "Array<")
    .replace(/\bstring\|null\b/g, "nullable-string")
    .replace(/\bnull\|string\b/g, "nullable-string")
    .replace(/\bnumber\|null\b/g, "nullable-number")
    .replace(/\bnull\|number\b/g, "nullable-number")
    .replace(/[;,]+$/g, "")
    .trim();
}

function findDuplicateShapeGroups(shapes: InlineShape[]): DuplicateShapeGroup[] {
  const byShape = new Map<string, InlineShape[]>();

  for (const shape of shapes) {
    const existing = byShape.get(shape.normalizedShape) ?? [];
    existing.push(shape);
    byShape.set(shape.normalizedShape, existing);
  }

  return [...byShape.entries()]
    .map(([normalizedShape, groupShapes]) => ({
      normalizedShape,
      propertyNames: groupShapes[0]?.propertyNames ?? [],
      shapes: groupShapes,
    }))
    .filter((group) => {
      if (group.shapes.length < 2) {
        return false;
      }

      const uniqueLocations = new Set(
        group.shapes.map((shape) => `${shape.filePath}:${shape.line}`),
      );

      if (uniqueLocations.size < 2) {
        return false;
      }

      const isOnlyExportedTypeCopy = group.shapes.every((shape) =>
        EXPORTED_TYPE_RE.test(shape.statement),
      );

      return !isOnlyExportedTypeCopy;
    })
    .sort((left, right) => {
      const sizeCompare = right.shapes.length - left.shapes.length;

      if (sizeCompare !== 0) {
        return sizeCompare;
      }

      return right.propertyNames.length - left.propertyNames.length;
    });
}

function classifyShapeKind(statement: string): InlineShape["kind"] {
  if (/type\s+[A-Z_a-z][A-Za-z0-9_]*\s*=/.test(statement)) {
    return "type-alias";
  }

  if (/\)\s*:\s*\{/.test(statement) || /=>\s*\{/.test(statement)) {
    return "function-return";
  }

  if (/\([^)]*:\s*\{/.test(statement)) {
    return "function-parameter";
  }

  if (/<\s*\{/.test(statement)) {
    return "generic-argument";
  }

  if (/\b(?:const|let|var)\b/.test(statement)) {
    return "variable-annotation";
  }

  return "unknown";
}

function extractOwnerName(statement: string): string | undefined {
  const functionMatch = /\bfunction\s+([a-zA-Z_$][\w$]*)\b/.exec(statement);
  const constMatch = /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\b/.exec(statement);
  const typeMatch = /\btype\s+([A-Z_a-z][A-Za-z0-9_]*)\b/.exec(statement);

  return functionMatch?.[1] ?? constMatch?.[1] ?? typeMatch?.[1];
}

function inferSeverity(group: DuplicateShapeGroup): Finding["severity"] {
  if (group.shapes.length >= 4 || group.propertyNames.length >= 6) {
    return "warning";
  }

  if (group.shapes.some((shape) => TEST_FILE_RE.test(normalizePath(shape.filePath)))) {
    return "info";
  }

  return e005DuplicateInlineTypeShapes.defaultSeverity;
}

function inferConfidence(group: DuplicateShapeGroup): Finding["confidence"] {
  const uniqueFiles = new Set(group.shapes.map((shape) => shape.filePath));

  if (uniqueFiles.size >= 2 || group.shapes.length >= 3) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(group: DuplicateShapeGroup): string[] {
  const evidence = [
    `Repeated inline shape properties: ${group.propertyNames.join(", ")}.`,
    `Duplicate occurrences: ${group.shapes.length}.`,
  ];

  for (const shape of group.shapes.slice(0, 8)) {
    const owner = shape.ownerName ? ` in ${shape.ownerName}` : "";

    evidence.push(
      `${shape.kind}${owner} at ${shape.filePath}:${shape.line}.`,
    );
  }

  return evidence;
}

function collectPositiveSignals(group: DuplicateShapeGroup): DetectionSignal[] {
  const uniqueFiles = new Set(group.shapes.map((shape) => shape.filePath));
  const signals: DetectionSignal[] = [
    {
      id: "duplicate_shape_group",
      evidence: `Repeated inline type shape appears ${group.shapes.length} time(s).`,
    },
  ];

  if (uniqueFiles.size >= 2) {
    signals.push({
      id: "repeated_across_files",
      evidence: `Shape appears across ${uniqueFiles.size} file(s).`,
    });
  }

  if (group.propertyNames.length >= 4) {
    signals.push({
      id: "meaningful_field_set",
      evidence: `Shape includes ${group.propertyNames.length} property names.`,
    });
  }

  if (group.shapes.some((shape) => /api|dto|request|response|payload|result|user|order|product|account/i.test(`${shape.ownerName ?? ""} ${shape.statement}`))) {
    signals.push({
      id: "api_or_domain_shape",
      evidence: "Repeated shape looks like an API/domain/request/response contract.",
    });
  }

  return signals;
}

function collectNegativeSignals(group: DuplicateShapeGroup): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (group.propertyNames.length <= 3 && group.shapes.length <= 2) {
    signals.push({
      id: "small_one_off_shape",
      evidence: "Shape is small and only repeated once.",
    });
  }

  if (group.shapes.every((shape) => TEST_FILE_RE.test(normalizePath(shape.filePath)))) {
    signals.push({
      id: "test_fixture_shape",
      evidence: "Duplicate shape appears only in test/fixture files.",
    });
  }

  if (group.shapes.some((shape) => GENERATED_OR_VENDOR_RE.test(normalizePath(shape.filePath)))) {
    signals.push({
      id: "generated_shape",
      evidence: "Generated/vendor shape is not treated as a production type-model issue.",
    });
  }

  if (group.shapes.every((shape) => EXPORTED_TYPE_RE.test(shape.statement))) {
    signals.push({
      id: "exported_type_only_copy",
      evidence: "Repeated shape appears as exported type-only declarations.",
    });
  }

  return signals;
}

function collectStatement(lines: string[], startIndex: number, maxLines: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + maxLines);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    const joined = collected.join("\n");

    if (hasBalancedBraces(joined) && (line.includes(";") || line.includes(")") || line.includes("}"))) {
      break;
    }
  }

  return collected.join("\n").trim();
}

function hasBalancedBraces(value: string): boolean {
  let depth = 0;

  for (const char of value) {
    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
    }
  }

  return depth === 0;
}

function reduceShapes(shapes: InlineShape[]): InlineShape[] {
  const seen = new Set<string>();
  const reduced: InlineShape[] = [];

  for (const shape of shapes) {
    const key = `${shape.filePath}:${shape.line}:${shape.normalizedShape}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(shape);
  }

  return reduced;
}

function buildDedupeKey(input: {
  ruleId: string;
  normalizedShape: string;
  files: string[];
}): string {
  return [
    input.ruleId,
    stableHash(input.normalizedShape),
    stableHash(uniqueSorted(input.files).join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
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
