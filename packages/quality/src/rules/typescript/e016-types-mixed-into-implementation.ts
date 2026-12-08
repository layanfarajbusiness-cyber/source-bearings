import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
const DOMAIN_TYPE_IN_COMPONENT_TEXT = "domain-type-in-component";
const API_TYPE_IN_SERVICE_LABEL = "api-type-in-service";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_22 = 22;
const RULE_SCORE_26 = 26;
const RULE_SCORE_28 = 28;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_40 = 40;
const RULE_SCORE_42 = 42;
const RULE_SCORE_50 = 50;
const RULE_SCORE_62 = 62;
const RULE_SCORE_80 = 80;
const RULE_SCORE_84 = 84;
const RULE_SCORE_100 = 100;
const RULE_SCORE_120 = 120;
const HTTP_STATUS_500 = 500;
const RULE_SCORE_900 = 900;
const RULE_SCORE_5381 = 5381;

const E016_TYPES_MIXED_20_THRESHOLD = 20;
const TYPESCRIPT_TEXT = "typescript";
const EXPORTED_TYPE_IN_IMPLEMENTATION = "exported-type-in-implementation";
const LARGE_INLINE_TYPE_BLOCK = "large-inline-type-block";
const SCHEMA_AND_TYPES_AND = "schema-and-types-and-logic";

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

type TypeDeclarationSignal = {
  line: number;
  column: number;
  kind:
    | "many-type-declarations"
    | "exported-type-in-implementation"
    | "domain-type-in-component"
    | "api-type-in-service"
    | "large-inline-type-block"
    | "schema-and-types-and-logic"
    | "unknown";
  typeNames: string[];
  implementationSignals: string[];
  statement: string;
  evidence: string;
};

type FileTypeProfile = {
  filePath: string;
  source: string;
  typeDeclarations: TypeDeclaration[];
  implementationSignals: string[];
  schemaSignals: string[];
  lineCount: number;
};

type TypeDeclaration = {
  line: number;
  column: number;
  name: string;
  kind: "type" | "interface" | "enum";
  exported: boolean;
  statement: string;
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const TYPE_ONLY_FILE_RE =
  /(^|\/)(types|type|interfaces|contracts|schemas|dto|dtos|models|entities)(\/|\.|-)|(\.types|\.type|\.interfaces|\.contracts|\.schema|\.schemas|\.dto|\.model|\.entity)\.ts$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const TYPE_DECLARATION_RE =
  /^\s*(export\s+)?(type|interface|enum)\s+([A-Z_a-z][A-Za-z0-9_]*)\b/;

const IMPLEMENTATION_SIGNAL_PATTERNS: Array<{
  name: string;
  pattern: RegExp;
}> = [
  {
    name: "function implementation",
    pattern: /^\s*(export\s+)?(async\s+)?function\s+[a-zA-Z_$][\w$]*\s*\(/m,
  },
  {
    name: "component implementation",
    pattern: /^\s*(export\s+)?(?:const|function)\s+[A-Z][A-Za-z0-9_]*\b[\s\S]*(?:return\s*\(|<[^>]+>)/m,
  },
  {
    name: "class implementation",
    pattern: /^\s*(export\s+)?class\s+[A-Z][A-Za-z0-9_]*\b/m,
  },
  {
    name: "service logic",
    pattern: /\b(fetch|axios|prisma|db\.|supabase|client\.|repository\.|await\s+)\b/,
  },
  {
    name: "state/render logic",
    pattern: /\b(useState|useEffect|useMemo|useCallback|return\s*\(|jsx|tsx)\b/,
  },
  {
    name: "business logic",
    pattern: /\b(if|switch|for|while|reduce|map|filter|throw\s+new|try\s*\{)\b/,
  },
];

const SCHEMA_SIGNAL_RE =
  /\b(z\.object|zod|yup\.object|valibot|schema\s*=|Schema\s*=|safeParse|parse\s*\()\b/;

const DOMAIN_TYPE_NAME_RE =
  /(User|Account|Order|Product|Customer|Invoice|Payment|Subscription|Session|Profile|Project|Task|Role|Permission|Policy|Config|Settings|Request|Response|Dto|DTO|Payload|Result|Entity|Model|Record)$/;

const COMPONENT_PATH_RE =
  /\/(components|ui|views|screens|pages|app|widgets|layouts)\//i;

const SERVICE_PATH_RE =
  /\/(services|service|api|routes|repositories|repository|clients|server|data)\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const e016Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_84,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    type_declarations_with_logic: RULE_SCORE_26,
    exported_types_in_implementation: RULE_SCORE_28,
    domain_api_types_mixed: RULE_SCORE_22,
    large_type_block: E016_TYPES_MIXED_20_THRESHOLD,
    schema_types_logic_mixed: E016_TYPES_MIXED_20_THRESHOLD,
  },
  negativeSignalWeights: {
    small_local_colocated_type: RULE_SCORE_30,
    type_only_file: RULE_SCORE_50,
    test_or_generated: RULE_SCORE_50,
    dedicated_schema_or_model_file: RULE_SCORE_40,
  },
  maxVisiblePerFile: 2,
};

export const e016TypesMixedIntoImplementations: QualityRule = {
  id: "E-016",
  name: "Types mixed into implementations",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "api_route", "ui_component", "page", "state"],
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

      const profile = buildFileTypeProfile(filePath, source);
      const signals = findTypeMixedIntoImplementationSignals(profile);

      for (const signal of signals) {
        const evaluation = evaluateDetection({
          positiveSignals: collectPositiveSignals(signal),
          negativeSignals: collectNegativeSignals(signal, profile),
          calibration: e016Calibration,
          strongContext: signal.typeNames.length >= 4 ||
            signal.kind === EXPORTED_TYPE_IN_IMPLEMENTATION ||
            signal.kind === SCHEMA_AND_TYPES_AND ||
            signal.kind === LARGE_INLINE_TYPE_BLOCK,
          baseScore: 8,
        });
        const finding = createVisibleFindingOrShadowFinding({
            evaluation,
            ruleId: e016TypesMixedIntoImplementations.id,
            ruleName: e016TypesMixedIntoImplementations.name,
            category: e016TypesMixedIntoImplementations.category,
            severity: inferSeverity(signal, filePath),
            confidence: inferConfidence(signal),
            maturity: e016TypesMixedIntoImplementations.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Type declarations are mixed into implementation code",
            problem:
              "This file appears to combine reusable type contracts with implementation logic, making boundaries harder to reuse, test, and maintain.",
            evidence: buildEvidence(signal),
            whyItMatters: e016TypesMixedIntoImplementations.docs.whyItMatters,
            recommendation:
              "Move reusable contracts into a focused types, contracts, dto, schema, or model file. Keep implementation files focused on behavior and import the named types they need.",
            impactAreas: ["maintainability", "architecture", "developer-experience"],
            dedupeKey: buildDedupeKey({
              ruleId: e016TypesMixedIntoImplementations.id,
              filePath,
              line: signal.line,
              kind: signal.kind,
              typeNames: signal.typeNames,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "types", "architecture", "separation-of-concerns"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Types are contracts. When reusable contracts live inside implementation files, other parts of the project either duplicate them or import from behavior-heavy modules, increasing coupling and drift.",
    goodPattern:
      "Keep reusable DTOs, API contracts, domain models, and shared props in dedicated type/contract/schema files, while implementation files import and use them.",
    badPattern:
      "A component, service, route handler, or utility file defines several exported domain/API types and also contains rendering, fetching, state, or business logic.",
  },
};

export default e016TypesMixedIntoImplementations;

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
    TYPE_ONLY_FILE_RE.test(normalizedPath) ||
    GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function buildFileTypeProfile(filePath: string, source: string): FileTypeProfile {
  return {
    filePath,
    source,
    typeDeclarations: findTypeDeclarations(source),
    implementationSignals: findImplementationSignals(source),
    schemaSignals: findSchemaSignals(source),
    lineCount: source.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n").length,
  };
}

function findTypeDeclarations(source: string): TypeDeclaration[] {
  const lines = source.split(/\r?\n/);
  const declarations: TypeDeclaration[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const match = TYPE_DECLARATION_RE.exec(line);

    if (!match?.[2] || !match[3]) {
      continue;
    }

    declarations.push({
      line: index + 1,
      column: Math.max(1, rawLine.indexOf(match[3]) + 1),
      name: match[3],
      kind: match[2] as TypeDeclaration["kind"],
      exported: Boolean(match[1]),
      statement: collectTypeStatement(lines, index),
    });
  }

  return declarations;
}

function findImplementationSignals(source: string): string[] {
  const signals: string[] = [];

  for (const candidate of IMPLEMENTATION_SIGNAL_PATTERNS) {
    if (candidate.pattern.test(source)) {
      signals.push(candidate.name);
    }
  }

  return uniqueSorted(signals);
}

function findSchemaSignals(source: string): string[] {
  if (!SCHEMA_SIGNAL_RE.test(source)) {
    return [];
  }

  return ["runtime schema/validation"];
}

function findTypeMixedIntoImplementationSignals(
  profile: FileTypeProfile,
): TypeDeclarationSignal[] {
  const signals: TypeDeclarationSignal[] = [];

  if (profile.typeDeclarations.length === 0 || profile.implementationSignals.length === 0) {
    return signals;
  }

  const exportedTypes = profile.typeDeclarations.filter((type) => type.exported);
  const domainTypes = profile.typeDeclarations.filter((type) =>
    DOMAIN_TYPE_NAME_RE.test(type.name),
  );

  if (profile.typeDeclarations.length >= 5 && profile.implementationSignals.length >= 2) {
    const first = profile.typeDeclarations[0];

    if (first) {
      signals.push({
        line: first.line,
        column: first.column,
        kind: "many-type-declarations",
        typeNames: profile.typeDeclarations.map((type) => type.name),
        implementationSignals: profile.implementationSignals,
        statement: first.statement,
        evidence: `File contains ${profile.typeDeclarations.length} type declaration(s) and implementation logic.`,
      });
    }
  }

  if (exportedTypes.length >= 2 && profile.implementationSignals.length >= 2) {
    const first = exportedTypes[0];

    if (first) {
      signals.push({
        line: first.line,
        column: first.column,
        kind: EXPORTED_TYPE_IN_IMPLEMENTATION,
        typeNames: exportedTypes.map((type) => type.name),
        implementationSignals: profile.implementationSignals,
        statement: first.statement,
        evidence:
          "Exported reusable type declarations are located inside an implementation-heavy file.",
      });
    }
  }

  if (
    COMPONENT_PATH_RE.test(normalizePath(profile.filePath)) &&
    domainTypes.length >= 2 &&
    profile.implementationSignals.some((signal) => signal.includes("component") || signal.includes("state"))
  ) {
    const first = domainTypes[0];

    if (first) {
      signals.push({
        line: first.line,
        column: first.column,
        kind: DOMAIN_TYPE_IN_COMPONENT_TEXT,
        typeNames: domainTypes.map((type) => type.name),
        implementationSignals: profile.implementationSignals,
        statement: first.statement,
        evidence:
          "Domain/API-looking types are defined inside a component or UI implementation file.",
      });
    }
  }

  if (
    SERVICE_PATH_RE.test(normalizePath(profile.filePath)) &&
    domainTypes.length >= 2 &&
    profile.implementationSignals.some((signal) => signal.includes("service") || signal.includes("business"))
  ) {
    const first = domainTypes[0];

    if (first) {
      signals.push({
        line: first.line,
        column: first.column,
        kind: API_TYPE_IN_SERVICE_LABEL,
        typeNames: domainTypes.map((type) => type.name),
        implementationSignals: profile.implementationSignals,
        statement: first.statement,
        evidence:
          "API/domain response types are defined inside service or data implementation code.",
      });
    }
  }

  const largeType = profile.typeDeclarations.find(
    (type) => type.statement.split(/\r?\n/).length >= E016_TYPES_MIXED_20_THRESHOLD || type.statement.length >= RULE_SCORE_900,
  );

  if (largeType && profile.lineCount >= RULE_SCORE_120) {
    signals.push({
      line: largeType.line,
      column: largeType.column,
      kind: LARGE_INLINE_TYPE_BLOCK,
      typeNames: [largeType.name],
      implementationSignals: profile.implementationSignals,
      statement: largeType.statement.slice(0, HTTP_STATUS_500),
      evidence:
        "Large type declaration block appears inside a larger implementation file.",
    });
  }

  if (
    profile.schemaSignals.length > 0 &&
    profile.typeDeclarations.length >= 3 &&
    profile.implementationSignals.length >= 2
  ) {
    const first = profile.typeDeclarations[0];

    if (first) {
      signals.push({
        line: first.line,
        column: first.column,
        kind: SCHEMA_AND_TYPES_AND,
        typeNames: profile.typeDeclarations.map((type) => type.name),
        implementationSignals: [...profile.implementationSignals, ...profile.schemaSignals],
        statement: first.statement,
        evidence:
          "File mixes runtime schema/validation, reusable type declarations, and implementation logic.",
      });
    }
  }

  return reduceSignals(signals);
}

function inferSeverity(signal: TypeDeclarationSignal, filePath: string): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (
    signal.kind === EXPORTED_TYPE_IN_IMPLEMENTATION ||
    signal.kind === SCHEMA_AND_TYPES_AND ||
    signal.kind === LARGE_INLINE_TYPE_BLOCK
  ) {
    return "warning";
  }

  return e016TypesMixedIntoImplementations.defaultSeverity;
}

function inferConfidence(signal: TypeDeclarationSignal): Finding["confidence"] {
  if (
    signal.kind === EXPORTED_TYPE_IN_IMPLEMENTATION ||
    signal.kind === LARGE_INLINE_TYPE_BLOCK ||
    signal.typeNames.length >= 5
  ) {
    return "confirmed";
  }

  return "likely";
}

function buildEvidence(signal: TypeDeclarationSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Type declaration(s): ${signal.typeNames.slice(0, RULE_SCORE_12).join(", ")}.`,
    `Implementation signal(s): ${signal.implementationSignals.join(", ")}.`,
    `Detected pattern: ${signal.kind}.`,
  ];
}

function collectPositiveSignals(signal: TypeDeclarationSignal): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    { id: "type_declarations_with_logic", evidence: signal.evidence },
  ];

  if (signal.kind === EXPORTED_TYPE_IN_IMPLEMENTATION || signal.typeNames.length >= 4) {
    signals.push({
      id: "exported_types_in_implementation",
      evidence: `${signal.typeNames.length} type declaration(s) appear with implementation logic.`,
    });
  }
  if (signal.kind === DOMAIN_TYPE_IN_COMPONENT_TEXT || signal.kind === API_TYPE_IN_SERVICE_LABEL) {
    signals.push({ id: "domain_api_types_mixed", evidence: "Domain/API-looking types are mixed into implementation code." });
  }
  if (signal.kind === LARGE_INLINE_TYPE_BLOCK) {
    signals.push({ id: "large_type_block", evidence: "A large type block appears in an implementation-heavy file." });
  }
  if (signal.kind === SCHEMA_AND_TYPES_AND) {
    signals.push({ id: "schema_types_logic_mixed", evidence: "Runtime schema, types, and behavior are mixed in one file." });
  }

  return signals;
}

function collectNegativeSignals(
  signal: TypeDeclarationSignal,
  profile: FileTypeProfile,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [];
  const normalizedPath = normalizePath(profile.filePath);

  if (TEST_FILE_RE.test(normalizedPath) || GENERATED_OR_VENDOR_RE.test(normalizedPath)) {
    signals.push({ id: "test_or_generated", evidence: "Test/generated files are downgraded." });
  }
  if (TYPE_ONLY_FILE_RE.test(normalizedPath)) {
    signals.push({ id: "type_only_file", evidence: "File path is type/schema/model oriented." });
  }
  if (/(\.schema|\.model|\.dto|\.types?)\.ts$/i.test(normalizedPath)) {
    signals.push({ id: "dedicated_schema_or_model_file", evidence: "File appears dedicated to schema/model/type contracts." });
  }
  if (
    profile.typeDeclarations.length <= 2 &&
    signal.typeNames.length <= 2 &&
    profile.lineCount < RULE_SCORE_100 &&
    !signal.typeNames.some((name) => DOMAIN_TYPE_NAME_RE.test(name))
  ) {
    signals.push({ id: "small_local_colocated_type", evidence: "Small local colocated types are acceptable near their implementation." });
  }

  return signals;
}

function collectTypeStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + RULE_SCORE_80);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    const joined = collected.join("\n");

    if (hasBalancedTypeBlock(joined) && (line.includes(";") || line.trim() === "}" || line.trim().endsWith("}"))) {
      break;
    }
  }

  return collected.join("\n").trim();
}

function hasBalancedTypeBlock(value: string): boolean {
  let braceDepth = 0;
  let angleDepth = 0;

  for (const char of value) {
    if (char === "{") {
      braceDepth += 1;
    } else if (char === "}") {
      braceDepth -= 1;
    } else if (char === "<") {
      angleDepth += 1;
    } else if (char === ">") {
      angleDepth -= 1;
    }
  }

  return braceDepth <= 0 && angleDepth <= 0;
}

function reduceSignals(signals: TypeDeclarationSignal[]): TypeDeclarationSignal[] {
  const seen = new Set<string>();
  const reduced: TypeDeclarationSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.typeNames.join("|")}`;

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
  kind: string;
  typeNames: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    input.kind,
    stableHash(input.typeNames.join("|")),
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
