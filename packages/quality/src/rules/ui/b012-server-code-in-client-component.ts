import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { FindingImpact } from "../../classification";
import { toLegacySeverity } from "../../classification";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const NODE_CORE_IMPORT_IN_CLIENT_TEXT = "node-core-import-in-client";
const SECRET_LIKE_CODE_IN_CLIENT_TEXT = "secret-like-code-in-client";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const SERVER_FRAMEWORK_API_IN = "server-framework-api-in-client";
const DATABASE_CLIENT_IN_CLIENT = "database-client-in-client";
const SERVER_ONLY_IMPORT_IN = "server-only-import-in-client";
const SERVER_ENV_IN_CLIENT = "server-env-in-client";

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

type ServerCodeSignal = {
  line: number;
  column: number;
  kind:
    | "server-only-import-in-client"
    | "node-core-import-in-client"
    | "database-client-in-client"
    | "server-env-in-client"
    | "server-framework-api-in-client"
    | "filesystem-code-in-client"
    | "server-action-in-client-file"
    | "secret-like-code-in-client"
    | "unknown";
  serverExpression: string;
  statement: string;
  evidence: string;
};

type ImpactDecision = {
  impact: FindingImpact;
  reason: string;
};

const SOURCE_FILE_RE = /\.(tsx|jsx)$/i;

const TEST_FILE_RE =
  /(\.test|\.spec|\.e2e|\.integration|\.stories)\.(tsx|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec|stories)\//i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const USE_CLIENT_RE = /^\s*["'`]use client["'`]\s*;?/m;

const IMPORT_LINE_RE =
  /^\s*import\s+(?:type\s+)?(?:.+?\s+from\s+)?["'`]([^"'`]+)["'`]\s*;?/;

const REQUIRE_LINE_RE =
  /\brequire\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/;

const SERVER_ONLY_IMPORT_RE =
  /^\s*import\s+["'`]server-only["'`]\s*;?|from\s+["'`]server-only["'`]/;

const NODE_CORE_IMPORT_RE =
  /^(node:)?(fs|path|crypto|os|net|tls|dns|http|https|child_process|worker_threads|stream|zlib|buffer|process)$/;

const DATABASE_IMPORT_RE =
  /(@prisma\/client|prisma|drizzle-orm|mongoose|mongodb|mysql2|pg|postgres|better-sqlite3|sqlite3|typeorm|sequelize|redis|ioredis|@neondatabase\/serverless|kysely)/i;

const SERVER_FRAMEWORK_IMPORT_RE =
  /(next\/headers|next\/server|next\/cache|next-auth\/server|server-only|@vercel\/kv|@vercel\/postgres)/i;

const SERVER_ENV_RE =
  /\bprocess\.env\.(?!NEXT_PUBLIC_|PUBLIC_|VITE_|REACT_APP_)[A-Z0-9_]+\b/;

const SECRET_NAME_RE =
  /\b(API_SECRET|SECRET|PRIVATE_KEY|SERVICE_ROLE|DATABASE_URL|DB_URL|TOKEN|ACCESS_KEY|CLIENT_SECRET|WEBHOOK_SECRET|JWT_SECRET)\b/;

const SERVER_FRAMEWORK_API_RE =
  /\b(cookies|headers|draftMode|redirect|notFound|permanentRedirect|revalidatePath|revalidateTag|unstable_cache)\s*\(/;

const FILESYSTEM_RE =
  /\b(fs|readFile|readFileSync|writeFile|writeFileSync|createReadStream|createWriteStream)\s*\(|\bpath\.(join|resolve|dirname|basename)\s*\(/;

const DATABASE_USAGE_RE =
  /\b(prisma|db|database|sql|pool|connection|mongoose|redis)\.(findMany|findFirst|findUnique|create|update|delete|query|execute|connect|collection|get|set)\b/i;

const SERVER_ACTION_RE =
  /^\s*["'`]use server["'`]\s*;?|async\s+function\s+[a-zA-Z_$][\w$]*\s*\([^)]*\)\s*\{[\s\S]*["'`]use server["'`]/m;

const SAFE_COMMENT_RE =
  /\/\/\s*server-code-ok|\/\/\s*client-bundle-ok|\/\*\s*server-code-ok\s*\*\//i;

const COMMENT_ONLY_RE = /^\s*(\/\/|\/\*|\*)/;

export const b012ServerCodeInClientComponent: QualityRule = {
  id: "B-012",
  name: "Server code in client component",
  category: "ui",
  defaultImpact: "high",
  defaultScope: "component",
  defaultSeverity: "warning",
  defaultConfidence: "confirmed",
  maturity: "stable",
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

      const signals = findServerCodeInClientSignals(source);

      for (const signal of signals) {
        const impactDecision = classifyImpact(signal);

        findings.push(
          createFinding({
            ruleId: b012ServerCodeInClientComponent.id,
            ruleName: b012ServerCodeInClientComponent.name,
            category: b012ServerCodeInClientComponent.category,
            severity: toLegacySeverity(impactDecision.impact),
            impact: impactDecision.impact,
            scope: b012ServerCodeInClientComponent.defaultScope,
            riskSource: "rule-threshold",
            riskReasons: [impactDecision.reason],
            confidence: inferConfidence(signal),
            maturity: b012ServerCodeInClientComponent.maturity,
            filePath,
            startLine: signal.line,
            startColumn: signal.column,
            title: "Server-only code is inside a client component",
            problem:
              "This file is marked with use client, but it appears to import or use server-only code that should not run in the browser bundle.",
            evidence: buildEvidence(signal),
            whyItMatters: b012ServerCodeInClientComponent.docs.whyItMatters,
            recommendation:
              "Move server-only logic into a server component, route handler, server action, or service that runs only on the server. Pass safe data into the client component through props or call an API boundary.",
            impactAreas: ["runtime", "security", "architecture", "performance"],
            dedupeKey: buildDedupeKey({
              ruleId: b012ServerCodeInClientComponent.id,
              filePath,
              line: signal.line,
              column: signal.column,
              kind: signal.kind,
              statement: signal.statement,
            }),
            relatedFiles: [],
            tags: ["components", "nextjs", "server-client-boundary", "runtime"],
          }),
        );
      }
    }

    return findings;
  },
  docs: {
    whyItMatters:
      "Client components are bundled for the browser. Server-only imports, database clients, filesystem access, private environment variables, and server framework APIs can break builds, leak sensitive assumptions, or fail at runtime.",
    goodPattern:
      "Keep server-only work in server components, route handlers, server actions, or backend services. Client components receive already-safe data and only handle browser interaction.",
    badPattern:
      "A file with use client imports Prisma, fs, next/headers, server-only, reads process.env.SECRET, or calls cookies(), headers(), revalidatePath(), or database methods.",
  },
};

export default b012ServerCodeInClientComponent;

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

function findServerCodeInClientSignals(source: string): ServerCodeSignal[] {
  if (!USE_CLIENT_RE.test(source)) {
    return [];
  }

  if (SAFE_COMMENT_RE.test(source)) {
    return [];
  }

  const lines = source.split(/\r?\n/);
  const signals: ServerCodeSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    if (!line.trim() || COMMENT_ONLY_RE.test(rawLine)) {
      continue;
    }

    const statement = collectStatement(lines, index, 8);
    const detected = detectServerCode({
      rawLine,
      line,
      statement,
      lineNumber: index + 1,
    });

    if (detected) {
      signals.push(detected);
    }
  }

  return reduceSignals(signals);
}

function detectServerCode(input: {
  rawLine: string;
  line: string;
  statement: string;
  lineNumber: number;
}): ServerCodeSignal | undefined {
  if (SERVER_ONLY_IMPORT_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: SERVER_ONLY_IMPORT_IN,
      serverExpression: "server-only",
      statement: input.statement,
      evidence:
        "Client component imports server-only, which explicitly marks code as server-only.",
    });
  }

  const importModule = extractImportModule(input.statement);
  if (importModule) {
    if (NODE_CORE_IMPORT_RE.test(importModule)) {
      return createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: NODE_CORE_IMPORT_IN_CLIENT_TEXT,
        serverExpression: importModule,
        statement: input.statement,
        evidence:
          "Client component imports a Node.js core module.",
      });
    }

    if (DATABASE_IMPORT_RE.test(importModule)) {
      return createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: DATABASE_CLIENT_IN_CLIENT,
        serverExpression: importModule,
        statement: input.statement,
        evidence:
          "Client component imports a database/server data client.",
      });
    }

    if (SERVER_FRAMEWORK_IMPORT_RE.test(importModule)) {
      return createSignal({
        rawLine: input.rawLine,
        lineNumber: input.lineNumber,
        kind: SERVER_FRAMEWORK_API_IN,
        serverExpression: importModule,
        statement: input.statement,
        evidence:
          "Client component imports a server-only framework module.",
      });
    }
  }

  const envMatch = SERVER_ENV_RE.exec(input.statement);
  if (envMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: SERVER_ENV_IN_CLIENT,
      serverExpression: envMatch[0],
      statement: input.statement,
      evidence:
        "Client component reads a non-public environment variable.",
    });
  }

  const secretMatch = SECRET_NAME_RE.exec(input.statement);
  if (secretMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: SECRET_LIKE_CODE_IN_CLIENT_TEXT,
      serverExpression: secretMatch[0],
      statement: input.statement,
      evidence:
        "Client component contains a secret-like identifier.",
    });
  }

  const serverApiMatch = SERVER_FRAMEWORK_API_RE.exec(input.statement);
  if (serverApiMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: SERVER_FRAMEWORK_API_IN,
      serverExpression: serverApiMatch[0],
      statement: input.statement,
      evidence:
        "Client component calls a server-only framework API.",
    });
  }

  const fsMatch = FILESYSTEM_RE.exec(input.statement);
  if (fsMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "filesystem-code-in-client",
      serverExpression: fsMatch[0],
      statement: input.statement,
      evidence:
        "Client component appears to use filesystem/path logic.",
    });
  }

  const dbMatch = DATABASE_USAGE_RE.exec(input.statement);
  if (dbMatch?.[0]) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: DATABASE_CLIENT_IN_CLIENT,
      serverExpression: dbMatch[0],
      statement: input.statement,
      evidence:
        "Client component appears to call database/server data logic.",
    });
  }

  if (SERVER_ACTION_RE.test(input.statement)) {
    return createSignal({
      rawLine: input.rawLine,
      lineNumber: input.lineNumber,
      kind: "server-action-in-client-file",
      serverExpression: "use server",
      statement: input.statement,
      evidence:
        "Client component file appears to contain a server action directive.",
    });
  }

  return undefined;
}

function createSignal(input: {
  rawLine: string;
  lineNumber: number;
  kind: ServerCodeSignal["kind"];
  serverExpression: string;
  statement: string;
  evidence: string;
}): ServerCodeSignal {
  return {
    line: input.lineNumber,
    column: Math.max(1, input.rawLine.indexOf(input.serverExpression) + 1),
    kind: input.kind,
    serverExpression: input.serverExpression,
    statement: input.statement,
    evidence: input.evidence,
  };
}

function extractImportModule(statement: string): string | undefined {
  const importMatch = IMPORT_LINE_RE.exec(statement);
  const requireMatch = REQUIRE_LINE_RE.exec(statement);

  return importMatch?.[1] ?? requireMatch?.[1];
}

function classifyImpact(signal: ServerCodeSignal): ImpactDecision {
  if (signal.kind === SERVER_ENV_IN_CLIENT) {
    return {
      impact: "critical",
      reason:
        "A non-public server environment variable is referenced inside a client bundle boundary.",
    };
  }

  if (signal.kind === SERVER_ONLY_IMPORT_IN) {
    return {
      impact: "critical",
      reason:
        "The client component imports server-only, which is a deterministic server/client boundary violation.",
    };
  }

  if (signal.kind === DATABASE_CLIENT_IN_CLIENT) {
    return {
      impact: "high",
      reason:
        "A database or server data client is imported or used inside a client component boundary.",
    };
  }

  if (
    signal.kind === NODE_CORE_IMPORT_IN_CLIENT_TEXT ||
    signal.kind === SERVER_FRAMEWORK_API_IN ||
    signal.kind === "filesystem-code-in-client" ||
    signal.kind === "server-action-in-client-file"
  ) {
    return {
      impact: "high",
      reason:
        "Server-only runtime behavior is present inside a client component and is likely to break browser build or runtime behavior.",
    };
  }

  if (signal.kind === SECRET_LIKE_CODE_IN_CLIENT_TEXT) {
    return {
      impact: "high",
      reason:
        "A secret-like identifier appears in a client component, but the detector has not proven a concrete secret value exposure.",
    };
  }

  return {
    impact: b012ServerCodeInClientComponent.defaultImpact ?? "high",
    reason: "Server-only behavior is present inside a client component boundary.",
  };
}

function inferConfidence(signal: ServerCodeSignal): Finding["confidence"] {
  if (
    signal.kind === SERVER_ONLY_IMPORT_IN ||
    signal.kind === NODE_CORE_IMPORT_IN_CLIENT_TEXT ||
    signal.kind === SERVER_FRAMEWORK_API_IN ||
    signal.kind === SERVER_ENV_IN_CLIENT
  ) {
    return "confirmed";
  }

  if (signal.kind === SECRET_LIKE_CODE_IN_CLIENT_TEXT) {
    return "possible";
  }

  return "likely";
}

function buildEvidence(signal: ServerCodeSignal): string[] {
  return [
    `${signal.evidence} Line ${signal.line}.`,
    `Detected pattern: ${signal.kind}.`,
    `Server expression: ${signal.serverExpression}.`,
    `Statement: ${signal.statement}`,
  ];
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

    if (
      line.includes(";") ||
      line.includes(");") ||
      line.includes("})") ||
      line.trim() === "}" ||
      line.trim().endsWith(")")
    ) {
      break;
    }
  }

  return collected.join("\n").replace(/\s+/g, " ").trim();
}

function reduceSignals(signals: ServerCodeSignal[]): ServerCodeSignal[] {
  const seen = new Set<string>();
  const reduced: ServerCodeSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.kind}:${signal.serverExpression}`;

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
