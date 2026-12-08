import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const REPOSITORY_IMPORT_TEXT = "repository-import";
const SQL_QUERY_TEXT = "sql-query";
const RULE_SCORE_16 = 16;
const RULE_SCORE_30 = 30;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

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

type DatabaseSignal = {
  line: number;
  column: number;
  kind:
    | "prisma"
    | "supabase"
    | "mongoose"
    | "drizzle"
    | "kysely"
    | "database-client"
    | "sql-query"
    | "repository-import"
    | "unknown";
  statement: string;
  evidence: string;
};

const UI_FILE_EXTENSIONS = [".tsx", ".jsx"];
const UI_PATH_RE =
  /(^|\/)(components|pages|app|ui|views|screens|layouts|widgets)(\/|$)/i;

const API_ROUTE_PATH_RE =
  /(^|\/)api(\/|$)|\/route\.(ts|tsx|js|jsx)$/i;

const SERVER_ONLY_HINT_RE =
  /(^|\n)\s*["']use server["']\s*;|server-only|import\s+["']server-only["']/;

const DATABASE_PATTERNS: Array<{
  kind: DatabaseSignal["kind"];
  pattern: RegExp;
  evidence: string;
}> = [
  {
    kind: "prisma",
    pattern: /\bprisma\s*\.\s*[a-zA-Z_$][\w$]*\s*\.\s*(findMany|findUnique|findFirst|create|update|delete|upsert|count|aggregate|groupBy)\s*\(/,
    evidence: "Prisma model query appears inside a UI file.",
  },
  {
    kind: "supabase",
    pattern: /\bsupabase\s*\.\s*from\s*\(|\bcreateClient\s*\([^)]*supabase/i,
    evidence: "Supabase data access appears inside a UI file.",
  },
  {
    kind: "mongoose",
    pattern: /\b(mongoose|Model)\s*\.\s*(model|find|findOne|create|updateOne|deleteOne|aggregate)\s*\(|\b[a-zA-Z_$][\w$]*Model\s*\.\s*(find|findOne|create|updateOne|deleteOne|aggregate)\s*\(/,
    evidence: "Mongoose/model data access appears inside a UI file.",
  },
  {
    kind: "drizzle",
    pattern: /\bdb\s*\.\s*(select|insert|update|delete|query)\s*\(|\bdrizzle\s*\(/,
    evidence: "Drizzle/database client call appears inside a UI file.",
  },
  {
    kind: "kysely",
    pattern: /\bdb\s*\.\s*(selectFrom|insertInto|updateTable|deleteFrom)\s*\(/,
    evidence: "Kysely database query appears inside a UI file.",
  },
  {
    kind: "database-client",
    pattern: /\b(database|db|client)\s*\.\s*(query|execute|transaction|findMany|findUnique|insert|update|delete)\s*\(/i,
    evidence: "Database client call appears inside a UI file.",
  },
  {
    kind: SQL_QUERY_TEXT,
    pattern: /\b(sql|raw|queryRaw|executeRaw)\s*`|\bSELECT\b[\s\S]*\bFROM\b|\bINSERT\s+INTO\b|\bUPDATE\b[\s\S]*\bSET\b|\bDELETE\s+FROM\b/i,
    evidence: "Raw SQL or query template appears inside a UI file.",
  },
  {
    kind: REPOSITORY_IMPORT_TEXT,
    pattern: /import\s+.*\b(repository|Repository|db|database|prisma|supabase)\b.*from\s+["'][^"']*(db|database|repository|repositories|prisma|supabase)[^"']*["']/,
    evidence: "Repository/database module is imported into a UI file.",
  },
];

export const d008DatabaseCallInsideUi: QualityRule = {
  id: "D-008",
  name: "Database call inside UI",
  category: "api",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["ui_component", "page"],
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

      if (!source || !filePath) {
        continue;
      }

      if (shouldSkipFile(filePath, context)) {
        continue;
      }

      if (!isUiFile(filePath)) {
        continue;
      }

      if (isApiRouteFile(filePath)) {
        continue;
      }

      const databaseSignals = findDatabaseSignals(source);

      for (const signal of databaseSignals) {
        findings.push(
          createFinding({
            ruleId: d008DatabaseCallInsideUi.id,
            ruleName: d008DatabaseCallInsideUi.name,
            category: d008DatabaseCallInsideUi.category,
            severity: d008DatabaseCallInsideUi.defaultSeverity,
            confidence: inferConfidence(filePath, source, signal),
            maturity: d008DatabaseCallInsideUi.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "UI file directly accesses the database/data layer",
            problem:
              "This UI file appears to call or import database/data-layer logic directly instead of using a service, server action, route handler, or data-fetching boundary.",
            evidence: buildEvidence(filePath, source, signal),
            whyItMatters: d008DatabaseCallInsideUi.docs.whyItMatters,
            recommendation:
              "Move the database access into a server-side service, repository, route handler, or server action. Keep the UI focused on rendering, user interaction, and calling a clear data boundary.",
            impactAreas: ["architecture", "maintainability", "testability", "data-integrity"],
            dedupeKey: buildDedupeKey({
              ruleId: d008DatabaseCallInsideUi.id,
              filePath,
              line: signal.line,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["api", "ui", "database", "layer-boundary"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "When UI files directly access the database, presentation, data access, and business/data boundaries become coupled. This makes the component harder to test, harder to reuse, and more fragile when the data model changes.",
    goodPattern:
      "UI calls a hook, server action, route handler, or service boundary. Database access stays inside server/data-layer files.",
    badPattern:
      "A component or page imports prisma/db/repository modules or runs queries directly in the render/data-loading path.",
  },
};

export default d008DatabaseCallInsideUi;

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
    lowerPath.includes("/tests/") ||
    lowerPath.endsWith(".stories.tsx") ||
    lowerPath.endsWith(".stories.jsx")
  );
}

function isUiFile(filePath: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    UI_FILE_EXTENSIONS.some((extension) => normalizedPath.endsWith(extension)) &&
    UI_PATH_RE.test(normalizedPath)
  );
}

function isApiRouteFile(filePath: string): boolean {
  return API_ROUTE_PATH_RE.test(filePath.replace(/\\/g, "/"));
}

function findDatabaseSignals(source: string): DatabaseSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: DatabaseSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    for (const pattern of DATABASE_PATTERNS) {
      const matchIndex = line.search(pattern.pattern);

      if (matchIndex === -1) {
        continue;
      }

      signals.push({
        line: index + 1,
        column: Math.max(1, matchIndex + 1),
        kind: pattern.kind,
        statement: collectStatement(lines, index),
        evidence: pattern.evidence,
      });
    }
  }

  return reduceSignals(signals);
}

function inferConfidence(
  filePath: string,
  source: string,
  signal: DatabaseSignal,
): Finding["confidence"] {
  if (signal.kind === REPOSITORY_IMPORT_TEXT) {
    return "likely";
  }

  if (SERVER_ONLY_HINT_RE.test(source)) {
    return isNextServerPage(filePath, source) ? "likely" : "confirmed";
  }

  if (signal.kind === SQL_QUERY_TEXT || signal.kind === "prisma") {
    return "confirmed";
  }

  return "likely";
}

function isNextServerPage(filePath: string, source: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return (
    /\/app\/.*\/page\.(tsx|jsx)$/.test(normalizedPath) &&
    !/^\s*["']use client["']\s*;/.test(source)
  );
}

function buildEvidence(
  filePath: string,
  source: string,
  signal: DatabaseSignal,
): string[] {
  const evidence = [
    `${signal.evidence} Line ${signal.line}.`,
    "The file path looks like a UI component/page boundary.",
  ];

  if (/^\s*["']use client["']\s*;/.test(source)) {
    evidence.push("The file is marked as a client component.");
  }

  if (isNextServerPage(filePath, source)) {
    evidence.push(
      "This may be a server-rendered page, but the UI file still owns data access directly; consider a service/data boundary for maintainability.",
    );
  }

  return evidence;
}

function reduceSignals(signals: DatabaseSignal[]): DatabaseSignal[] {
  const seen = new Set<string>();
  const reduced: DatabaseSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced.slice(0, RULE_SCORE_30);
}

function collectStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (
    let index = startIndex;
    index < Math.min(lines.length, startIndex + 8);
    index += 1
  ) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      line.includes("})") ||
      line.includes("});") ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n");
}

function buildDedupeKey(input: {
  ruleId: string;
  filePath: string;
  line: number;
  statement: string;
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.line),
    stableHash(normalizeForHash(input.statement)),
  ].join(":");
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function normalizeForHash(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/['"`][^'"`]*['"`]/g, "<string>")
    .replace(/\d+/g, "<number>")
    .trim()
    .toLowerCase();
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
