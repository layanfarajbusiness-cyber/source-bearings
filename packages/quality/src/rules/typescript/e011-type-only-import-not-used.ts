import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const NAMESPACE_TEXT = "namespace";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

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

type ImportTypeSpecifier = {
  importedName: string;
  localName: string;
};

type TypeOnlyImport = {
  line: number;
  column: number;
  moduleSpecifier: string;
  importKind: "default" | "named" | "namespace" | "mixed" | "unknown";
  specifiers: ImportTypeSpecifier[];
  statement: string;
};

type UnusedTypeOnlyImportSignal = {
  line: number;
  column: number;
  moduleSpecifier: string;
  localName: string;
  importedName: string;
  importKind: TypeOnlyImport["importKind"];
  statement: string;
  evidence: string;
};

const SOURCE_FILE_RE = /\.(ts|tsx)$/i;

const DECLARATION_FILE_RE = /\.d\.ts$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i;

const IMPORT_TYPE_NAMED_RE =
  /^\s*import\s+type\s+\{([^}]+)\}\s+from\s+["'`]([^"'`]+)["'`]\s*;?/;

const IMPORT_TYPE_DEFAULT_RE =
  /^\s*import\s+type\s+([a-zA-Z_$][\w$]*)\s+from\s+["'`]([^"'`]+)["'`]\s*;?/;

const IMPORT_TYPE_NAMESPACE_RE =
  /^\s*import\s+type\s+\*\s+as\s+([a-zA-Z_$][\w$]*)\s+from\s+["'`]([^"'`]+)["'`]\s*;?/;

const IMPORT_TYPE_MIXED_RE =
  /^\s*import\s+type\s+([a-zA-Z_$][\w$]*)\s*,\s*\{([^}]+)\}\s+from\s+["'`]([^"'`]+)["'`]\s*;?/;

const INLINE_TYPE_IMPORT_RE =
  /^\s*import\s+\{([^}]*\btype\s+[^}]+)\}\s+from\s+["'`]([^"'`]+)["'`]\s*;?/;

// A line that carries an import's module specifier (`from "..."`) or a bare
// side-effect import (`import "..."`) ends the import statement, even without a
// trailing semicolon.
const IMPORT_TERMINATOR_RE =
  /\bfrom\s+["'`][^"'`]+["'`]|^\s*import\s+["'`][^"'`]+["'`]/;

const TYPE_USAGE_CONTEXT_RE =
  /\b(type|interface|extends|implements|satisfies|as|keyof|typeof|infer|new\s*\(|readonly|Record|Partial|Pick|Omit|Extract|Exclude|ReturnType|Parameters|Awaited|Promise|Array|ReadonlyArray|Map|Set)\b|[<:|&]\s*$/;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const e011TypeOnlyImportNotUsed: QualityRule = {
  id: "E-011",
  name: "Type-only import not used",
  category: TYPESCRIPT_TEXT,
  defaultSeverity: "info",
  defaultConfidence: "confirmed",
  maturity: "stable",
  appliesTo: {
    languages: [TYPESCRIPT_TEXT, "tsx"],
    roles: ["utility", "service", "ui_component", "page", "state"],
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

      const signals = findUnusedTypeOnlyImportSignals(source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: e011TypeOnlyImportNotUsed.id,
            ruleName: e011TypeOnlyImportNotUsed.name,
            category: e011TypeOnlyImportNotUsed.category,
            severity: inferSeverity(signal, filePath),
            confidence: e011TypeOnlyImportNotUsed.defaultConfidence,
            maturity: e011TypeOnlyImportNotUsed.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Type-only import is not used",
            problem:
              "This file imports a type-only symbol, but the imported type does not appear to be referenced anywhere else in the file.",
            evidence: buildEvidence(signal),
            whyItMatters: e011TypeOnlyImportNotUsed.docs.whyItMatters,
            recommendation:
              "Remove the unused type-only import. If the type is needed, reference it explicitly in a type annotation, interface, return type, generic, or exported contract.",
            impactAreas: ["maintainability", "developer-experience", "bundle-hygiene"],
            dedupeKey: buildDedupeKey({
              ruleId: e011TypeOnlyImportNotUsed.id,
              filePath,
              line: signal.line,
              localName: signal.localName,
              moduleSpecifier: signal.moduleSpecifier,
            }),
            relatedFiles: [],
            tags: [TYPESCRIPT_TEXT, "imports", "type-only", "unused-code"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Unused type-only imports add noise and make the type contract look larger than it really is. They also make refactoring harder because developers cannot tell which imported types are actually part of the file's design.",
    goodPattern:
      "Every imported type is referenced in a type annotation, interface, generic, return type, exported contract, or helper type.",
    badPattern:
      "A file has import type { UserDto } from './types'; but UserDto is never used anywhere else in the file.",
  },
};

export default e011TypeOnlyImportNotUsed;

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

function findUnusedTypeOnlyImportSignals(source: string): UnusedTypeOnlyImportSignal[] {
  const imports = findTypeOnlyImports(source);
  const bodyWithoutImports = removeImportStatements(source);
  const signals: UnusedTypeOnlyImportSignal[] = [];

  for (const importItem of imports) {
    for (const specifier of importItem.specifiers) {
      if (isTypeNameUsed(bodyWithoutImports, specifier.localName)) {
        continue;
      }

      signals.push({
        line: importItem.line,
        column: Math.max(1, importItem.statement.indexOf(specifier.localName) + 1),
        moduleSpecifier: importItem.moduleSpecifier,
        localName: specifier.localName,
        importedName: specifier.importedName,
        importKind: importItem.importKind,
        statement: importItem.statement,
        evidence: `Type-only import "${specifier.localName}" from "${importItem.moduleSpecifier}" is not referenced after the import statement.`,
      });
    }
  }

  return reduceSignals(signals);
}

function findTypeOnlyImports(source: string): TypeOnlyImport[] {
  const lines = source.split(/\r?\n/);
  const imports: TypeOnlyImport[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";

    if (!rawLine.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    if (!/^\s*import\b/.test(rawLine)) {
      continue;
    }

    const statement = collectImportStatement(lines, index);
    const parsedImport = parseTypeOnlyImportStatement({
      statement,
      line: index + 1,
      rawLine,
    });

    if (parsedImport) {
      imports.push(parsedImport);
    }
  }

  return reduceImports(imports);
}

function parseTypeOnlyImportStatement(input: {
  statement: string;
  line: number;
  rawLine: string;
}): TypeOnlyImport | undefined {
  const mixedMatch = IMPORT_TYPE_MIXED_RE.exec(input.statement);

  if (mixedMatch?.[1] && mixedMatch[2] && mixedMatch[3]) {
    return {
      line: input.line,
      column: Math.max(1, input.rawLine.indexOf("import") + 1),
      moduleSpecifier: mixedMatch[3],
      importKind: "mixed",
      specifiers: [
        {
          importedName: "default",
          localName: mixedMatch[1],
        },
        ...parseNamedSpecifiers(mixedMatch[2]),
      ],
      statement: input.statement,
    };
  }

  const namedMatch = IMPORT_TYPE_NAMED_RE.exec(input.statement);

  if (namedMatch?.[1] && namedMatch[2]) {
    return {
      line: input.line,
      column: Math.max(1, input.rawLine.indexOf("import") + 1),
      moduleSpecifier: namedMatch[2],
      importKind: "named",
      specifiers: parseNamedSpecifiers(namedMatch[1]),
      statement: input.statement,
    };
  }

  const namespaceMatch = IMPORT_TYPE_NAMESPACE_RE.exec(input.statement);

  if (namespaceMatch?.[1] && namespaceMatch[2]) {
    return {
      line: input.line,
      column: Math.max(1, input.rawLine.indexOf("import") + 1),
      moduleSpecifier: namespaceMatch[2],
      importKind: NAMESPACE_TEXT,
      specifiers: [
        {
          importedName: "*",
          localName: namespaceMatch[1],
        },
      ],
      statement: input.statement,
    };
  }

  const defaultMatch = IMPORT_TYPE_DEFAULT_RE.exec(input.statement);

  if (defaultMatch?.[1] && defaultMatch[2]) {
    return {
      line: input.line,
      column: Math.max(1, input.rawLine.indexOf("import") + 1),
      moduleSpecifier: defaultMatch[2],
      importKind: "default",
      specifiers: [
        {
          importedName: "default",
          localName: defaultMatch[1],
        },
      ],
      statement: input.statement,
    };
  }

  const inlineTypeMatch = INLINE_TYPE_IMPORT_RE.exec(input.statement);

  if (inlineTypeMatch?.[1] && inlineTypeMatch[2]) {
    const typeSpecifiers = inlineTypeMatch[1]
      .split(",")
      .map((part) => part.trim())
      .filter((part) => /^type\s+/.test(part))
      .map((part) => part.replace(/^type\s+/, ""));

    return {
      line: input.line,
      column: Math.max(1, input.rawLine.indexOf("import") + 1),
      moduleSpecifier: inlineTypeMatch[2],
      importKind: "named",
      specifiers: typeSpecifiers.flatMap(parseNamedSpecifiers),
      statement: input.statement,
    };
  }

  return undefined;
}

function parseNamedSpecifiers(value: string): ImportTypeSpecifier[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => part.replace(/^type\s+/, "").trim())
    .map((part) => {
      const [importedName, localAlias] = part.split(/\s+as\s+/).map((item) => item.trim());
      const localName = localAlias || importedName || "";

      return {
        importedName: importedName || localName,
        localName,
      };
    })
    .filter((specifier) => isIdentifier(specifier.localName));
}

function isTypeNameUsed(source: string, localName: string): boolean {
  const escapedName = escapeRegExp(localName);
  const usagePattern = new RegExp(`\\b${escapedName}\\b`);

  // Be conservative: this rule should not report a type-only import as unused
  // when the symbol appears anywhere after import statements. A false positive
  // can lead users to delete valid type contracts. A future AST-backed version
  // can distinguish comments/strings more precisely.
  if (usagePattern.test(source)) {
    return true;
  }

  const strippedSource = stripCommentsAndStrings(source);
  return usagePattern.test(strippedSource);
}

function stripCommentsAndStrings(source: string): string {
  let output = "";
  let index = 0;

  while (index < source.length) {
    const current = source[index] ?? "";
    const next = source[index + 1] ?? "";

    if (current === "/" && next === "/") {
      output += "  ";
      index += 2;

      while (index < source.length) {
        const char = source[index] ?? "";

        if (char === "\n" || char === "\r") {
          output += char;
          index += 1;
          break;
        }

        output += " ";
        index += 1;
      }

      continue;
    }

    if (current === "/" && next === "*") {
      output += "  ";
      index += 2;

      while (index < source.length) {
        const char = source[index] ?? "";
        const following = source[index + 1] ?? "";

        if (char === "*" && following === "/") {
          output += "  ";
          index += 2;
          break;
        }

        output += char === "\n" || char === "\r" ? char : " ";
        index += 1;
      }

      continue;
    }

    if (current === "\"" || current === "'" || current === "`") {
      const quote = current;
      output += " ";
      index += 1;

      while (index < source.length) {
        const char = source[index] ?? "";
        const following = source[index + 1] ?? "";

        if (char === "\\") {
          output += " ";
          if (following) {
            output += following === "\n" || following === "\r" ? following : " ";
          }
          index += 2;
          continue;
        }

        if (char === quote) {
          output += " ";
          index += 1;
          break;
        }

        output += char === "\n" || char === "\r" ? char : " ";
        index += 1;
      }

      continue;
    }

    output += current;
    index += 1;
  }

  return output;
}

function isLikelyTypeUsageContext(
  before: string,
  after: string,
  localName: string,
): boolean {
  if (TYPE_USAGE_CONTEXT_RE.test(before)) {
    return true;
  }

  if (/^\s*($begin:math:display$$end:math:display$|\||&|>|,|\)|;|=|\{)/.test(after)) {
    return true;
  }

  if (new RegExp(`\\b${escapeRegExp(localName)}\\s*<`).test(`${localName}${after}`)) {
    return true;
  }

  if (/\bextends\s+$|\bimplements\s+$|\bsatisfies\s+$|\bas\s+$/.test(before)) {
    return true;
  }

  return false;
}

function importStatementCompletesOnLine(line: string): boolean {
  return line.includes(";") || IMPORT_TERMINATOR_RE.test(line);
}

function removeImportStatements(source: string): string {
  const lines = source.split(/\r?\n/);
  const output: string[] = [];
  let inImport = false;

  for (const line of lines) {
    if (!inImport && /^\s*import\b/.test(line)) {
      // A single-line import completes on its own line (it has a `from "..."`
      // specifier or a semicolon). Only genuinely multi-line imports keep
      // inImport true. Without this, a semicolon-free import would cause the
      // whole file body to be treated as part of the import and stripped, making
      // every imported type look unused.
      inImport = !importStatementCompletesOnLine(line);
      output.push("");
      continue;
    }

    if (inImport) {
      if (importStatementCompletesOnLine(line)) {
        inImport = false;
      }

      output.push("");
      continue;
    }

    output.push(line);
  }

  return output.join("\n");
}

function collectImportStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 8);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    // An import statement ends at its module specifier (`from "..."`) or a
    // semicolon. Relying on `;` alone over-collects in semicolon-free codebases
    // (Prettier no-semi, standard.js), swallowing following body lines.
    if (line.includes(";") || IMPORT_TERMINATOR_RE.test(line)) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function inferSeverity(
  signal: UnusedTypeOnlyImportSignal,
  filePath: string,
): Finding["severity"] {
  if (TEST_FILE_RE.test(normalizePath(filePath))) {
    return "info";
  }

  if (signal.importKind === NAMESPACE_TEXT || signal.importKind === "default") {
    return "warning";
  }

  return e011TypeOnlyImportNotUsed.defaultSeverity;
}

function buildEvidence(signal: UnusedTypeOnlyImportSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Imported name: ${signal.importedName}.`,
    `Local name: ${signal.localName}.`,
    `Import kind: ${signal.importKind}.`,
    `Statement: ${signal.statement}`,
  ];
}

function reduceImports(imports: TypeOnlyImport[]): TypeOnlyImport[] {
  const seen = new Set<string>();
  const reduced: TypeOnlyImport[] = [];

  for (const importItem of imports) {
    const key = `${importItem.line}:${importItem.moduleSpecifier}:${importItem.specifiers
      .map((specifier) => specifier.localName)
      .join("|")}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(importItem);
  }

  return reduced;
}

function reduceSignals(
  signals: UnusedTypeOnlyImportSignal[],
): UnusedTypeOnlyImportSignal[] {
  const seen = new Set<string>();
  const reduced: UnusedTypeOnlyImportSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.moduleSpecifier}:${signal.localName}`;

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
  localName: string;
  moduleSpecifier: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    input.localName,
    stableHash(input.moduleSpecifier),
  ].join(":");
}

function isIdentifier(value: string): boolean {
  return /^[a-zA-Z_$][\w$]*$/.test(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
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
