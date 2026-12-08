import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { isExecutableSourceFile } from "../../files/source-file-kind";
import { createWave3Finding } from "../shared/wave3-detection-support";
import {
  findBoundaryAstFunctions,
  findSchemaAstSignals,
} from "./d007-schema-ast-signals";
import type { BoundaryFunction, SchemaSignal } from "./d007-schema-types";

export type { BoundaryFunction, SchemaSignal } from "./d007-schema-types";

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  ast?: unknown;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

const REQUEST_JSON_INPUT_KIND = "request-json" as const;
const FORM_DATA_INPUT_KIND = "form-data" as const;
const SCHEMA_NEAR_BOUNDARY_LOOKBACK_LINES = 25;
const FALLBACK_BLOCK_SCAN_LINES = 120;
const STABLE_HASH_SEED = 5381;
const STABLE_HASH_MULTIPLIER = 33;
const STABLE_HASH_RADIX = 16;
const STABLE_HASH_PADDING = 8;
const UNSIGNED_SHIFT = 0;

type InputSignal = {
  line: number;
  column: number;
  kind:
    | typeof REQUEST_JSON_INPUT_KIND
    | typeof FORM_DATA_INPUT_KIND
    | "route-params"
    | "search-params"
    | "server-action-args"
    | "unknown-input";
  evidence: string;
};

const BOUNDARY_FUNCTION_RE =
  /^\s*export\s+(?:async\s+)?function\s+([A-Z]+|[a-zA-Z_$][\w$]*)\s*\(|^\s*export\s+const\s+([A-Z]+|[a-zA-Z_$][\w$]*)\s*=/;

const ROUTE_HANDLER_NAME_RE = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;

const INPUT_PATTERNS: Array<{
  kind: InputSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: REQUEST_JSON_INPUT_KIND,
    pattern: /\b(?:request|req)\s*\.\s*json\s*\(/i,
    evidence: "Request JSON body is read.",
  },
  {
    kind: FORM_DATA_INPUT_KIND,
    pattern: /\b(?:request|req)\s*\.\s*formData\s*\(/i,
    evidence: "Form data is read.",
  },
  {
    kind: "route-params",
    pattern: /\bparams\s*[:.]|\bcontext\s*\.\s*params\b/i,
    evidence: "Route params are read.",
  },
  {
    kind: "search-params",
    pattern: /\bsearchParams\b|\bnextUrl\s*\.\s*searchParams\b|\bnew\s+URL\s*\(/i,
    evidence: "Search params are read.",
  },
  {
    kind: "server-action-args",
    pattern: /^\s*export\s+async\s+function\s+[a-zA-Z_$][\w$]*\s*\([^)]*[a-zA-Z_$][\w$]*[^)]*\)/,
    evidence: "Exported async boundary function accepts input arguments.",
  },
];

const SCHEMA_PATTERNS: Array<{
  kind: SchemaSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: "zod",
    pattern: /\bz\s*\.\s*object\s*\(|\bzod\b/i,
    evidence: "Zod schema definition detected.",
  },
  {
    kind: "yup",
    pattern: /\byup\s*\.\s*object\s*\(|\byup\b/i,
    evidence: "Yup schema definition detected.",
  },
  {
    kind: "joi",
    pattern: /\bJoi\s*\.\s*object\s*\(|\bjoi\b/i,
    evidence: "Joi schema definition detected.",
  },
  {
    kind: "valibot",
    pattern: /\bv\s*\.\s*object\s*\(|\bvalibot\b/i,
    evidence: "Valibot schema definition detected.",
  },
  {
    kind: "arktype",
    pattern: /\btype\s*\(\s*["'`{]|\barktype\b/i,
    evidence: "ArkType schema definition detected.",
  },
  {
    kind: "schema-object",
    pattern: /\b[a-zA-Z_$][\w$]*(Schema|Contract|Validator)\s*=/,
    evidence: "Schema/contract/validator object detected.",
  },
  {
    kind: "safe-parse",
    pattern: /\.\s*safeParse\s*\(/,
    evidence: "safeParse validation call detected.",
  },
  {
    kind: "parse",
    pattern: /\.\s*parse\s*\(/,
    evidence: "parse validation call detected.",
  },
];

const MANUAL_CHECK_RE =
  /\bif\s*\([^)]*(typeof|Array\.isArray|Number\.isFinite|===\s*undefined|===\s*null|!\s*[a-zA-Z_$][\w$]*)[^)]*\)/;

const VALIDATION_HELPER_RE =
  /\b(validate|parse|sanitize|normalize|assertValid|ensureValid|requireFields|validateInput|parseInput)[A-Z_a-z0-9]*\s*\(/i;

export const d007MissingSchemaValidation: QualityRule = {
  id: "D-007",
  name: "Missing schema validation",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["api_route", "route_handler", "service", "repository"],
  },
  requiresAst: false,
  supportsSingleFile: true,
  supportsCrossFile: false,
  detect(context): Finding[] {
    const findings: Finding[] = [];
    const parsedFiles = getParsedFiles(context);

    for (const file of parsedFiles) {
      const source = getSource(file);
      const filePath = getFilePath(file);

      if (!filePath || !isExecutableSourceFile(filePath)) {
        continue;
      }


      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (!isSchemaRelevantBoundary(filePath, source)) {
        continue;
      }

      const schemaSignals = findSchemaSignals(file, source);
      const boundaries = findBoundaryFunctions(file, source);

      for (const boundary of boundaries) {
        const inputSignals = findInputSignals(boundary.source, boundary.startLine);

        if (inputSignals.length === 0) {
          continue;
        }

        // Ignore low-risk / framework-provided inputs so a schema is only
        // required for genuine user input. Query-string reads (searchParams)
        // used for a scoped lookup are idiomatic without a schema, and an HTTP
        // route handler's `request`/`context` parameter is framework-provided,
        // not a user-supplied action argument. Request bodies, form data, route
        // params, and real server-action arguments still require validation.
        const isRouteHandler = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(
          boundary.name,
        );
        const meaningfulInputs = inputSignals.filter(
          (signal) =>
            signal.kind !== "search-params" &&
            !(isRouteHandler && signal.kind === "server-action-args"),
        );
        if (meaningfulInputs.length === 0) {
          continue;
        }

        if (hasSchemaValidation(boundary, schemaSignals, source)) {
          continue;
        }

        if (hasStrongManualValidation(boundary.source)) {
          continue;
        }

        const firstInput = inputSignals[0];

        const finding = createWave3Finding({
            ruleId: d007MissingSchemaValidation.id,
            ruleName: d007MissingSchemaValidation.name,
            category: d007MissingSchemaValidation.category,
            source,
            severity: d007MissingSchemaValidation.defaultSeverity,
            confidence: inferConfidence(boundary, inputSignals, schemaSignals),
            maturity: d007MissingSchemaValidation.maturity,
            filePath,
            startLine: firstInput?.line ?? boundary.startLine,
            startColumn: firstInput?.column ?? 1,
            endLine: boundary.endLine,
            title: "Input boundary has no schema validation",
            problem:
              "This API/data boundary reads input but does not show a schema validation contract such as parse, safeParse, or a named schema/validator.",
            evidence: buildEvidence(boundary, inputSignals, schemaSignals),
            whyItMatters: d007MissingSchemaValidation.docs.whyItMatters,
            recommendation:
              "Add a clear schema validation boundary near the input read. Prefer a named schema/contract and parse the raw input before it reaches business or data logic.",
            impactAreas: ["data-integrity", "testability", "maintainability"],
            dedupeKey: buildDedupeKey({
              ruleId: d007MissingSchemaValidation.id,
              filePath,
              boundaryName: boundary.name,
              startLine: boundary.startLine,
              evidence: inputSignals.map((signal) => signal.evidence),
            }),
            relatedFiles: [],
            tags: ["api", "schema-validation", "data-boundary"],
          });

        if (finding) findings.push(finding);
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Schema validation makes the expected input shape explicit. Without it, the boundary depends on assumptions and callers may pass incomplete or differently shaped data that is hard to test and debug.",
    goodPattern:
      "Define a named schema or contract, parse raw input at the boundary, and pass only validated data into services or repositories.",
    badPattern:
      "Read request.json(), params, formData, or action arguments and use those values directly without a schema or validation contract.",
  },
};

export default d007MissingSchemaValidation;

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

  const lowerPath = filePath.toLowerCase();

  return (
    lowerPath.endsWith(".test.ts") ||
    lowerPath.endsWith(".test.tsx") ||
    lowerPath.endsWith(".test.js") ||
    lowerPath.endsWith(".test.jsx") ||
    lowerPath.endsWith(".spec.ts") ||
    lowerPath.endsWith(".spec.tsx") ||
    lowerPath.endsWith(".spec.js") ||
    lowerPath.endsWith(".spec.jsx") ||
    lowerPath.includes("/__tests__/") ||
    lowerPath.includes("/tests/")
  );
}

function isSchemaRelevantBoundary(filePath: string, source: string): boolean {
  const normalizedPath = filePath.toLowerCase();

  return (
    normalizedPath.includes("/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.tsx") ||
    normalizedPath.endsWith("/route.js") ||
    normalizedPath.endsWith("/route.jsx") ||
    normalizedPath.includes("/actions/") ||
    normalizedPath.includes("/server/") ||
    normalizedPath.includes("/services/") ||
    /\brequest\s*\.\s*(json|formData)\s*\(/i.test(source) ||
    /\bparams\b|\bsearchParams\b/i.test(source)
  );
}

function findBoundaryFunctions(file: MinimalParsedFile, source: string): BoundaryFunction[] {
  const astBoundaries = findBoundaryAstFunctions(file.ast, source);

  if (astBoundaries.length > 0) {
    return astBoundaries;
  }

  return findBoundaryTextFunctions(source);
}

function findBoundaryTextFunctions(source: string): BoundaryFunction[] {
  const lines = source.split(/\r?\n/);
  const boundaries: BoundaryFunction[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = BOUNDARY_FUNCTION_RE.exec(line);

    if (!match) {
      continue;
    }

    const name = match[1] ?? match[2] ?? "boundary";

    if (!ROUTE_HANDLER_NAME_RE.test(name) && !looksLikeServerBoundaryName(name, line)) {
      continue;
    }

    const endIndex = findBlockEndLine(lines, index);

    boundaries.push({
      name,
      startLine: index + 1,
      endLine: endIndex + 1,
      source: lines.slice(index, endIndex + 1).join("\n"),
    });

    index = endIndex;
  }

  if (boundaries.length === 0 && source.length > 0) {
    boundaries.push({
      name: "file-boundary",
      startLine: 1,
      endLine: source.split(/\r?\n/).length,
      source,
    });
  }

  return boundaries;
}

function looksLikeServerBoundaryName(name: string, line: string): boolean {
  return (
    /action|handler|route|submit|create|update|delete|save|process/i.test(name) ||
    /\basync\b/.test(line)
  );
}

function findInputSignals(source: string, sourceStartLine: number): InputSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: InputSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const pattern of INPUT_PATTERNS) {
      const matchIndex = line.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      signals.push({
        line: sourceStartLine + index,
        column: Math.max(1, matchIndex + 1),
        kind: pattern.kind,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceInputSignals(signals);
}

function findSchemaSignals(file: MinimalParsedFile, source: string): SchemaSignal[] {
  const astSignals = findSchemaAstSignals(file.ast, source);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findSchemaTextSignals(source);
}

function findSchemaTextSignals(source: string): SchemaSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: SchemaSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = stripLineComment(lines[index] ?? "");

    for (const pattern of SCHEMA_PATTERNS) {
      if (!pattern.pattern.test(line)) {
        continue;
      }

      signals.push({
        line: index + 1,
        kind: pattern.kind,
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSchemaSignals(signals);
}

function hasSchemaValidation(
  boundary: BoundaryFunction,
  schemaSignals: SchemaSignal[],
  fullSource: string,
): boolean {
  const schemaInsideBoundary = schemaSignals.some(
    (signal) => signal.line >= boundary.startLine && signal.line <= boundary.endLine,
  );

  if (schemaInsideBoundary) {
    return true;
  }

  const nearbySchemaBeforeBoundary = schemaSignals.some(
    (signal) =>
      signal.line >=
        Math.max(1, boundary.startLine - SCHEMA_NEAR_BOUNDARY_LOOKBACK_LINES) &&
      signal.line < boundary.startLine,
  );

  if (nearbySchemaBeforeBoundary && /\b(parse|safeParse)\s*\(/.test(boundary.source)) {
    return true;
  }

  if (VALIDATION_HELPER_RE.test(boundary.source)) {
    return true;
  }

  const fileHasSchema = schemaSignals.some(
    (signal) =>
      signal.kind === "schema-object" ||
      signal.kind === "zod" ||
      signal.kind === "yup" ||
      signal.kind === "joi" ||
      signal.kind === "valibot" ||
      signal.kind === "arktype",
  );

  if (fileHasSchema && hasSchemaNameUsedInBoundary(fullSource, boundary.source)) {
    return true;
  }

  return false;
}

function hasSchemaNameUsedInBoundary(fullSource: string, boundarySource: string): boolean {
  const schemaNames = [...fullSource.matchAll(/\b([a-zA-Z_$][\w$]*(?:Schema|Contract|Validator))\b/g)]
    .map((match) => match[1])
    .filter((value): value is string => Boolean(value));

  return schemaNames.some((name) => new RegExp(`\\b${escapeRegExp(name)}\\b`).test(boundarySource));
}

function hasStrongManualValidation(source: string): boolean {
  const checks = source
    .split(/\r?\n/)
    .filter((line) => MANUAL_CHECK_RE.test(stripLineComment(line)));

  return checks.length >= 3;
}

function inferConfidence(
  boundary: BoundaryFunction,
  inputSignals: InputSignal[],
  schemaSignals: SchemaSignal[],
): Finding["confidence"] {
  if (schemaSignals.length === 0 && inputSignals.length >= 1) {
    return "confirmed";
  }

  if (
    inputSignals.some(
      (signal) =>
        signal.kind === REQUEST_JSON_INPUT_KIND ||
        signal.kind === FORM_DATA_INPUT_KIND,
    )
  ) {
    return "likely";
  }

  if (boundary.name === "file-boundary") {
    return "possible";
  }

  return "likely";
}

function buildEvidence(
  boundary: BoundaryFunction,
  inputSignals: InputSignal[],
  schemaSignals: SchemaSignal[],
): string[] {
  const evidence = [
    `Boundary "${boundary.name}" reads input but no schema validation was found inside the boundary.`,
  ];

  for (const signal of inputSignals.slice(0, 5)) {
    evidence.push(`${signal.evidence} Line ${signal.line}.`);
  }

  if (schemaSignals.length === 0) {
    evidence.push("No schema/contract/validator definition was detected in the file.");
  } else {
    evidence.push(
      "Schema-like signals exist in the file, but this boundary does not clearly use them to parse the raw input.",
    );
  }

  return evidence;
}

function reduceInputSignals(signals: InputSignal[]): InputSignal[] {
  const seen = new Set<string>();
  const reduced: InputSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function reduceSchemaSignals(signals: SchemaSignal[]): SchemaSignal[] {
  const seen = new Set<string>();
  const reduced: SchemaSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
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

    if (started && depth <= 0) {
      return index;
    }
  }

  return Math.min(lines.length - 1, startIndex + FALLBACK_BLOCK_SCAN_LINES);
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  boundaryName: string;
  startLine: number;
  evidence: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    input.boundaryName,
    String(input.startLine),
    stableHash(input.evidence.join("|")),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function stableHash(value: string): string {
  let hash = STABLE_HASH_SEED;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * STABLE_HASH_MULTIPLIER) ^ value.charCodeAt(index);
  }

  return (hash >>> UNSIGNED_SHIFT)
    .toString(STABLE_HASH_RADIX)
    .padStart(STABLE_HASH_PADDING, "0");
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}
