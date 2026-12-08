import { createAstProjectFromFiles, getSourceFile } from "../ast/ast-project";
import { analyzeTaint } from "../flow/taint-tracker";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";

const RULE_ID = "SEC-SQL-RAW-INTERPOLATION-001";
const SQL_KEYWORD_RE =
  /\b(?:SELECT|INSERT|UPDATE|DELETE|UPSERT|DROP|ALTER|TRUNCATE|GRANT|CREATE|EXEC|CALL|WITH|FROM|WHERE|ORDER\s+BY|GROUP\s+BY|HAVING|LIMIT|OFFSET|VALUES|SET|JOIN|ILIKE|LIKE|SIMILAR\s+TO|to_tsquery|tsquery)\b/i;
const SQL_FRAGMENT_NAME_RE =
  /\b(?:sql|query|where|whereRaw|whereClause|filter|filterSql|orderBy|orderClause|groupBy|limitClause|offsetClause|table|tableName|column|columnName|schema|schemaName|operator|joinClause|customWhere|rawWhere|rawFilter|procedure|procedureName|reportSql|generatedSql|llmSql)\b/i;
const DYNAMIC_SQL_RE =
  /\$\{[^}]+\}|(?:^|[^+])\+\s*[\w$.]+|[\w$.)\]]\s*\+\s*["'`]|\.concat\s*\(|\.join\s*\(|\.replace\s*\(|\b(?:format|sprintf|util\.format)\s*\(/i;
const SAFE_PUBLIC_PATH_RE =
  /^(?:docs?|tests?|__tests__|fixtures?|examples?|mocks?)(?:\/|$)|(?:^|\/)(?:generated|migrations?|seeds?|__generated__)(?:\/|$)|\.(?:test|spec|stories)\.[jt]sx?$/i;
const SOURCE_OBJECT_RE =
  /\b(?:req|request|ctx|c|params|searchParams|url|body|formData|args|input|payload|event|headers|cookies|tenantConfig|savedReport|reportConfig|dashboardSettings|profile|modelOutput|llmSql|generatedSql|csvColumn|externalData|webhook)\b/;
const UNSAFE_ESCAPE_RE =
  /\b(?:mysql\.escape|escapeSql|sanitizeSql|escapeIdentifier|replaceAll\s*\(\s*["']'["']|encodeURIComponent|JSON\.stringify|btoa|Buffer\.from)\s*\(/i;
const VALIDATION_ONLY_RE =
  /\b(?:z\.|schema\.parse|safeParse|typeof\s+|isUUID|uuid|regex|denylist|startsWith|includes|replaceAll|parseInt|Number)\b/i;
const SAFE_IDENTIFIER_HELPER_RE =
  /\b(?:allowlistedIdentifier|allowlistedColumn|allowlistedTable|safeIdentifier|safeSqlIdentifier|assertAllowedColumn|assertAllowedTable|mapSortColumn|mapSortDirection|mapReportField|toAllowedColumn|toAllowedTable)\s*\(/i;
const SAFE_PARAMETER_HELPER_RE =
  /\b(?:buildParameterizedQuery|parameterizedQuery|toParameterizedSql|createBoundSql|safeQueryBuilder)\s*\(/i;
const UNRESOLVED_SQL_HELPER_RE =
  /\b(?:buildSql|buildQuery|buildWhere|buildWhereClause|buildOrderBy|makeSql|makeQuery|compileSql|renderSql|reportBuilder|sqlFromFilter|formatSql|sanitizeSql|escapeSql|validateSql|executeReportQuery|rawQuery)\s*\(/i;

type SqlRisk = {
  line: number;
  surface: string;
  surfaceType: string;
  source: string;
  sink: string;
  queryPart: string;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  evidence: string[];
  manualReview?: boolean;
};

type VariableRisk = {
  source: string;
  queryPart: string;
  line: number;
  evidence: string[];
  manualReview?: boolean;
};

type Statement = {
  text: string;
  line: number;
};

type AnalysisState = {
  tainted: Map<string, string>;
  safe: Set<string>;
  unsafeSql: Map<string, VariableRisk>;
  manualSql: Map<string, VariableRisk>;
};

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/");
}

function isSafeFilePath(path: string): boolean {
  const normalized = normalizePath(path)
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");

  return SAFE_PUBLIC_PATH_RE.test(normalized);
}

function isRelevantFile(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE)
  );
}

function pathInsideAppDirectory(path: string): string | null {
  const normalized = normalizePath(path);
  const marker = "src/app/";
  const index = normalized.indexOf(marker);
  if (index >= 0) return normalized.slice(index + marker.length);
  if (normalized.startsWith("app/")) return normalized.slice("app/".length);

  const nested = "/app/";
  const nestedIndex = normalized.indexOf(nested);
  if (nestedIndex >= 0) return normalized.slice(nestedIndex + nested.length);

  return null;
}

function isUrlRouteSegment(segment: string): boolean {
  return Boolean(segment) && !/^\([^)]+\)$/.test(segment) && !segment.startsWith("@");
}

function routePathFromAppFile(path: string): string | null {
  const appPath = pathInsideAppDirectory(path);
  if (!appPath) return null;

  const parts = appPath.split("/");
  if (parts.length <= 1) return "/";

  return `/${parts.slice(0, -1).filter(isUrlRouteSegment).join("/")}`;
}

function inferSurface(file: ClassifiedFile): string {
  const appRoute = routePathFromAppFile(file.path);
  if (appRoute) return appRoute;

  const normalized = normalizePath(file.path);
  const routeMatch = file.content.match(
    /\b(?:router|app|fastify|koaRouter)\s*\.\s*(?:get|post|put|patch|delete|all|route)\s*\(\s*["'`]([^"'`]+)["'`]/i,
  );
  if (routeMatch?.[1]) return routeMatch[1];

  const controller = file.content.match(/@Controller\s*\(\s*["'`]([^"'`]*)["'`]\s*\)/);
  if (controller?.[1]) return `/${controller[1].replace(/^\/+/, "")}`;

  const apiIndex = normalized.indexOf("/api/");
  if (apiIndex >= 0) return normalized.slice(apiIndex);

  return normalized;
}

function inferSurfaceType(file: ClassifiedFile): string {
  const content = file.content;
  const path = normalizePath(file.path).toLowerCase();

  if (file.roles.includes(FileRole.SERVER_ACTION) || /["']use server["']/.test(content)) {
    return "server-action";
  }
  if (/\b(?:publicProcedure|protectedProcedure|router)\s*\.(?:query|mutation)\s*\(/.test(content)) {
    return "trpc-procedure";
  }
  if (/\b(?:GraphQL|ApolloServer|resolver|args)\b/i.test(content)) {
    return "graphql-resolver";
  }
  if (/@(?:Controller|Get|Post|Put|Patch|Delete)\s*\(/.test(content)) {
    return "nest-handler";
  }
  if (/\bfastify\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(/i.test(content)) {
    return "fastify-route";
  }
  if (/\bnew\s+Hono\s*\(|\bc\s*\.\s*(?:json|text|req)\b/.test(content)) {
    return "hono-route";
  }
  if (/\bctx\s*\.\s*body\s*=|\bkoaRouter\s*\./i.test(content)) {
    return "koa-route";
  }
  if (/\b(?:router|app)\s*\.\s*(?:get|post|put|patch|delete|all)\s*\(/i.test(content)) {
    return "express-route";
  }
  if (path.includes("/api/")) return "api-route";
  return file.roles.includes(FileRole.SERVICE) ? "service-handler" : "handler";
}

function collectStatements(content: string): Statement[] {
  const lines = content.split(/\r?\n/);
  const statements: Statement[] = [];
  let buffer: string[] = [];
  let startLine = 1;
  let parenDepth = 0;
  let templateDepth = 0;

  for (const [index, line] of lines.entries()) {
    if (buffer.length === 0) startLine = index + 1;
    buffer.push(line);

    for (const character of line) {
      if (character === "(") parenDepth += 1;
      if (character === ")") parenDepth -= 1;
      if (character === "`") templateDepth = templateDepth === 0 ? 1 : 0;
    }

    const trimmed = line.trim();
    const endsStatement =
      /;\s*$/.test(trimmed) ||
      trimmed.endsWith("});") ||
      trimmed.endsWith("})") ||
      trimmed.endsWith("}") && parenDepth <= 0 && templateDepth === 0;

    if (endsStatement && parenDepth <= 0 && templateDepth === 0) {
      statements.push({ text: buffer.join("\n"), line: startLine });
      buffer = [];
    }
  }

  if (buffer.length > 0) {
    statements.push({ text: buffer.join("\n"), line: startLine });
  }

  return statements.filter((statement) => statement.text.trim().length > 0);
}

function assignmentFor(statement: string): { name: string; expr: string } | null {
  const normalized = statement.trim();
  const declaration = normalized.match(
    /(?:^|[\n;{])\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+?);?$/,
  );
  if (declaration) return { name: declaration[1], expr: declaration[2] };

  const assignment = normalized.match(/(?:^|[\n;{])\s*([A-Za-z_$][\w$]*)\s*=\s*([\s\S]+?);?$/);
  if (assignment) return { name: assignment[1], expr: assignment[2] };

  return null;
}

function appendAssignmentFor(statement: string): { name: string; expr: string } | null {
  const append = statement.trim().match(/^([A-Za-z_$][\w$]*)\s*\+=\s*([\s\S]+?);?$/);
  if (!append) return null;

  return { name: append[1], expr: append[2] };
}

function variableNames(text: string): string[] {
  return [...text.matchAll(/\b[A-Za-z_$][\w$]*\b/g)].map((match) => match[0]);
}

function containsVariable(expr: string, variable: string): boolean {
  return new RegExp(`\\b${escapeRegExp(variable)}\\b`).test(expr);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function sourceFromExpression(expr: string, state: AnalysisState): string | null {
  const searchParam = expr.match(/\b(?:searchParams|url\.searchParams|request\.nextUrl\.searchParams|req\.nextUrl\.searchParams)\s*\.\s*get\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/);
  if (searchParam?.[1]) return `query parameter: ${searchParam[1]}`;

  const honoQuery = expr.match(/\bc\s*\.\s*req\s*\.\s*query\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/);
  if (honoQuery?.[1]) return `query parameter: ${honoQuery[1]}`;

  const formData = expr.match(/\bformData\s*\.\s*get\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/);
  if (formData?.[1]) return `form field: ${formData[1]}`;

  const header = expr.match(/\b(?:headers|request\.headers|req\.headers)\s*(?:\(\s*\))?\s*\.\s*get\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/);
  if (header?.[1]) return `header: ${header[1]}`;

  const memberSource = expr.match(
    /\b(?:req|request|ctx|c)\s*\.\s*(query|body|params|headers|cookies)\s*\.\s*([A-Za-z_$][\w$]*)\b/i,
  );
  if (memberSource?.[1] && memberSource?.[2]) {
    const kind = memberSource[1].toLowerCase();
    const field = memberSource[2];
    if (kind === "query") return `query parameter: ${field}`;
    if (kind === "body") return `request body field: ${field}`;
    if (kind === "params") return `route parameter: ${field}`;
    if (kind === "headers") return `header: ${field}`;
    return `cookie: ${field}`;
  }

  const params = expr.match(/\bparams\s*\.\s*([A-Za-z_$][\w$]*)\b/);
  if (params?.[1]) return `route parameter: ${params[1]}`;

  const bodyField = expr.match(/\bbody\s*\.\s*([A-Za-z_$][\w$]*)\b/);
  if (bodyField?.[1]) return `request body field: ${bodyField[1]}`;

  const args = expr.match(/\bargs\s*\.\s*([A-Za-z_$][\w$]*)\b/);
  if (args?.[1]) return `GraphQL argument: ${args[1]}`;

  const input = expr.match(/\binput\s*\.\s*([A-Za-z_$][\w$]*)\b/);
  if (input?.[1]) return `tRPC input: ${input[1]}`;

  const payload = expr.match(/\b(?:payload|event|webhook)\s*\.\s*([A-Za-z_$][\w$]*)\b/);
  if (payload?.[1]) return `webhook/external payload field: ${payload[1]}`;

  const tenant = expr.match(/\b(?:tenantConfig|savedReport|reportConfig|dashboardSettings|profile)\s*\.\s*([A-Za-z_$][\w$]*)\b/);
  if (tenant?.[1]) return `stored user or tenant-controlled field: ${tenant[1]}`;

  if (/\b(?:llmSql|generatedSql|modelOutput)\b/i.test(expr)) {
    return "LLM-generated SQL";
  }

  if (/\b(?:csvColumn|externalData)\b/i.test(expr)) {
    return "uploaded or external data field";
  }

  for (const [variable, source] of state.tainted.entries()) {
    if (!state.safe.has(variable) && containsVariable(expr, variable)) {
      return source;
    }
  }

  return null;
}

function expressionIsRequestObject(expr: string): boolean {
  return /\b(?:req|request)\s*\.\s*(?:json|formData|body|query|params|headers|cookies)\s*(?:\(|\b)|\bnew\s+URL\s*\(\s*(?:req|request)\.url\s*\)|\bheaders\s*\(\s*\)|\bcookies\s*\(\s*\)/i.test(
    expr,
  );
}

function isSafeIdentifierAssignment(name: string, expr: string): boolean {
  if (SAFE_IDENTIFIER_HELPER_RE.test(expr)) return true;

  if (
    /\b(?:ORDER_COLUMNS|orderColumns|allowedColumns|columnMap|tableMap|allowedTables|sortColumns|sortMap|directionMap|fieldMap|ALLOWED_[A-Z_]+)\s*\[/.test(
      expr,
    ) &&
    /(?:\?\?|:|\|\|)/.test(expr)
  ) {
    return true;
  }

  if (
    /\?/.test(expr) &&
    /["'`](?:ASC|DESC|created_at|updated_at|email|name|id|users|projects|reports|public\.[A-Za-z_]+)["'`]/i.test(
      expr,
    ) &&
    /\b(?:sort|direction|column|table|field|schema)/i.test(name)
  ) {
    return true;
  }

  return false;
}

function isSafeNumericAssignment(name: string, expr: string): boolean {
  return (
    /(?:limit|offset|take|skip|pageSize)/i.test(name) &&
    /\b(?:Math\.min|Math\.max|clamp|bounded|Number|parseInt)\b/.test(expr) &&
    /\b(?:Math\.min|Math\.max|clamp)\b/.test(expr)
  );
}

function isSafeSqlHelperAssignment(expr: string): boolean {
  return SAFE_PARAMETER_HELPER_RE.test(expr);
}

function hasDynamicSqlConstruction(expr: string): boolean {
  return DYNAMIC_SQL_RE.test(expr) || UNSAFE_ESCAPE_RE.test(expr);
}

function queryPartFromText(text: string): string {
  if (/\bORDER\s+BY\b/i.test(text) || /\border(?:By|Clause)\b/i.test(text)) return "ORDER BY clause";
  if (/\bGROUP\s+BY\b/i.test(text) || /\bgroup(?:By|Clause)\b/i.test(text)) return "GROUP BY clause";
  if (/\bLIMIT\b/i.test(text) || /\blimit(?:Clause)?\b/i.test(text)) return "LIMIT clause";
  if (/\bOFFSET\b/i.test(text) || /\boffset(?:Clause)?\b/i.test(text)) return "OFFSET clause";
  if (/\bWHERE\b/i.test(text) || /\bwhere(?:Clause)?\b/i.test(text)) return "WHERE clause";
  if (/\bLIKE\b|\bILIKE\b|\bSIMILAR\s+TO\b/i.test(text)) return "WHERE / LIKE clause";
  if (/\bIN\s*\(/i.test(text) || /\.join\s*\(/i.test(text)) return "IN list";
  if (/\b(?:UPDATE|INSERT|VALUES|SET)\b/i.test(text)) return "write values";
  if (/\b(?:DELETE|DROP|ALTER|TRUNCATE|GRANT|CREATE|EXEC|CALL)\b/i.test(text)) return "destructive or stored procedure SQL";
  if (/\b(?:table|tableName|schema|schemaName)\b/i.test(text)) return "table or schema identifier";
  if (/\b(?:column|columnName|field)\b/i.test(text)) return "column identifier";
  if (/\boperator\b/i.test(text)) return "SQL operator";
  if (/\b(?:rawWhere|rawFilter|customWhere|filterSql)\b/i.test(text)) return "raw SQL fragment";
  return "SQL text";
}

function markVariableState(
  state: AnalysisState,
  name: string,
  expr: string,
  line: number,
): void {
  const source = sourceFromExpression(expr, state);
  const directRequestSource =
    /\b(?:searchParams|nextUrl|req\.|request\.|ctx\.|c\.req|params\.|args\.|input\.|body\.|formData\.|tenantConfig\.|savedReport\.|reportConfig\.|dashboardSettings\.|profile\.|modelOutput|llmSql|generatedSql)\b/.test(
      expr,
    );

  if (
    isSafeIdentifierAssignment(name, expr) &&
    (!source || !directRequestSource || SAFE_IDENTIFIER_HELPER_RE.test(expr))
  ) {
    state.safe.add(name);
    state.tainted.delete(name);
    state.unsafeSql.delete(name);
    state.manualSql.delete(name);
    return;
  }

  if (isSafeNumericAssignment(name, expr)) {
    state.safe.add(name);
    state.tainted.delete(name);
    state.unsafeSql.delete(name);
    state.manualSql.delete(name);
    return;
  }

  if (isSafeSqlHelperAssignment(expr)) {
    state.safe.add(name);
    state.tainted.delete(name);
    state.unsafeSql.delete(name);
    state.manualSql.delete(name);
    return;
  }

  if (usesSafeBindings(expr) || isSafeTaggedTemplate(expr)) {
    state.safe.add(name);
    state.tainted.delete(name);
    state.unsafeSql.delete(name);
    state.manualSql.delete(name);
    return;
  }

  if (expressionIsRequestObject(expr) || source) {
    state.tainted.set(name, source ?? `${name}: request-derived object`);
  }

  if (!source) {
    if (UNRESOLVED_SQL_HELPER_RE.test(expr) && SQL_FRAGMENT_NAME_RE.test(name)) {
      state.manualSql.set(name, {
        source: "unresolved SQL builder/helper",
        queryPart: queryPartFromText(`${name} ${expr}`),
        line,
        evidence: [
          `${name} is built by an unresolved SQL helper`,
          "helper behavior could not be proven to parameterize values or allowlist identifiers",
        ],
        manualReview: true,
      });
    }
    return;
  }

  const looksLikeSql =
    SQL_KEYWORD_RE.test(expr) ||
    SQL_FRAGMENT_NAME_RE.test(name) ||
    /Prisma\.raw|sql\.raw|sql\.unsafe/i.test(expr);

  if (!looksLikeSql) return;

  const dynamic = hasDynamicSqlConstruction(expr) || SOURCE_OBJECT_RE.test(expr);
  if (!dynamic && !SQL_FRAGMENT_NAME_RE.test(name)) return;

  const manualReview =
    UNRESOLVED_SQL_HELPER_RE.test(expr) &&
    !/Prisma\.raw|sql\.raw|sql\.unsafe/i.test(expr);

  const risk: VariableRisk = {
    source,
    queryPart: queryPartFromText(`${name} ${expr}`),
    line,
    evidence: [
      `${source} influences ${name}`,
      manualReview
        ? "SQL helper behavior is unresolved"
        : "SQL text or raw fragment is built with untrusted input",
    ],
    manualReview,
  };

  if (manualReview) {
    state.manualSql.set(name, risk);
  } else {
    state.unsafeSql.set(name, risk);
  }
}

function updateStateForStatement(state: AnalysisState, statement: Statement): void {
  const assignment = assignmentFor(statement.text);
  if (assignment) {
    markVariableState(state, assignment.name, assignment.expr, statement.line);
    return;
  }

  const append = appendAssignmentFor(statement.text);
  if (!append) return;

  const source = sourceFromExpression(append.expr, state);
  if (!source) return;

  state.unsafeSql.set(append.name, {
    source,
    queryPart: queryPartFromText(`${append.name} ${append.expr}`),
    line: statement.line,
    evidence: [
      `${source} is appended to ${append.name}`,
      "query variable is conditionally built with untrusted SQL text",
    ],
  });
}

function sinkName(statement: string): string | null {
  const candidates: Array<[RegExp, string]> = [
    [/\bPrisma\.raw\s*\(/, "Prisma.raw()"],
    [/\bPrisma\.sql\s*`[\s\S]*?\bPrisma\.raw\s*\(/, "Prisma.sql with Prisma.raw()"],
    [/\bsql\s*\.\s*raw\s*\(/, "sql.raw()"],
    [/\bsql\s*\.\s*unsafe\s*\(/, "sql.unsafe()"],
    [/\bunsafe\s*\(/, "unsafe()"],
    [/\$\s*queryRawUnsafe\s*\(/, "prisma.$queryRawUnsafe()"],
    [/\$\s*executeRawUnsafe\s*\(/, "prisma.$executeRawUnsafe()"],
    [/\$\s*queryRaw\s*\(/, "prisma.$queryRaw() function call"],
    [/\$\s*executeRaw\s*\(/, "prisma.$executeRaw() function call"],
    [/\b(?:pool|client|db|database|connection|conn|mysql)\s*\.\s*(?:query|execute)\s*\(/, "database query()"],
    [/\b(?:db|sqlite|database)\s*\.\s*(?:all|get|run|exec|execute)\s*\(/, "SQLite/raw execute()"],
    [/\b(?:db|sqlite|database)\s*\.\s*prepare\s*\(/, "prepare()"],
    [/\bknex\s*\.\s*raw\s*\(/, "knex.raw()"],
    [/\bwhereRaw\s*\(/, "whereRaw()"],
    [/\bobjection\s*\.\s*raw\s*\(/, "objection.raw()"],
    [/\bsequelize\s*\.\s*query\s*\(/, "sequelize.query()"],
    [/\b(?:dataSource|manager|queryRunner|typeorm|repository)\s*\.\s*query\s*\(/, "TypeORM query()"],
    [/\bdb\s*\.\s*execute\s*\(/, "db.execute()"],
    [/\b(?:executeQuery|execSql|runSql|sqlQuery|rawQuery)\s*\(/, "raw SQL helper execution"],
  ];

  return candidates.find(([pattern]) => pattern.test(statement))?.[1] ?? null;
}

function sinkExpression(statement: string): string {
  const markers = [
    "Prisma.raw",
    "Prisma.sql",
    "sql.raw",
    "sql.unsafe",
    "queryRawUnsafe",
    "executeRawUnsafe",
    "$queryRaw(",
    "$executeRaw(",
    "pool.query",
    "client.query",
    "db.query",
    "database.query",
    "connection.query",
    "mysql.query",
    "mysql.execute",
    ".whereRaw",
    "whereRaw",
    "knex.raw",
    "sequelize.query",
    "dataSource.query",
    "queryRunner.query",
    "db.execute",
    "executeQuery",
    "execSql",
    "runSql",
    "rawQuery",
  ];
  const indexes = markers
    .map((marker) => statement.indexOf(marker))
    .filter((index) => index >= 0);
  const index = indexes.length > 0 ? Math.min(...indexes) : -1;

  return index >= 0 ? statement.slice(index) : statement;
}

function firstArgument(statement: string): string {
  const open = sinkExpression(statement).indexOf("(");
  if (open < 0) return statement;
  const text = sinkExpression(statement);

  let depth = 0;
  let quote: "'" | '"' | "`" | null = null;
  let escaped = false;

  for (let index = open + 1; index < text.length; index += 1) {
    const character = text[index];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (character === "\\") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      continue;
    }
    if (character === "(" || character === "[" || character === "{") depth += 1;
    if (character === ")" || character === "]" || character === "}") depth -= 1;
    if (character === "," && depth <= 0) {
      return text.slice(open + 1, index);
    }
  }

  return text.slice(open + 1);
}

function usesSafeBindings(statement: string): boolean {
  const first = firstArgument(statement);
  const hasObviousBoundCall =
    /\b(?:query|execute|raw|whereRaw)\s*\(\s*["'`][\s\S]*?(?:\$\d+|\?|:[A-Za-z_$][\w$]*)[\s\S]*?["'`]\s*,\s*(?:\[[\s\S]*?\]|\{[\s\S]*?\})/i.test(
      statement,
    ) ||
    /\b(?:query|execute)\s*\(\s*[^,\n]+\.text\s*,\s*[^,\n]+\.values\s*\)/i.test(
      statement,
    );
  if (hasObviousBoundCall) return true;

  const hasBindingArgument =
    /,\s*(?:\[[\s\S]*?\]|\{[\s\S]*?\})/m.test(statement) ||
    /\{\s*(?:replacements|bind)\s*:/.test(statement) ||
    /\.prepare\s*\([\s\S]*\)\s*\.\s*(?:get|all|run)\s*\(/.test(statement);
  const firstIsConstantSql =
    SQL_KEYWORD_RE.test(first) &&
    !/\$\{[^}]+\}|["'`]\s*\+|\+\s*["'`]|Prisma\.raw|sql\.raw|sql\.unsafe/i.test(first);

  return hasBindingArgument && firstIsConstantSql;
}

function isSafeTaggedTemplate(statement: string): boolean {
  return (
    /\$\s*(?:queryRaw|executeRaw)\s*`/.test(statement) && !/Prisma\.raw\s*\(/.test(statement) ||
    /\b(?:sql|db\.sql)\s*`/.test(statement) &&
      !/\b(?:sql\.raw|sql\.unsafe|Prisma\.raw)\s*\(/.test(statement)
  );
}

function isConstantUnsafeAllowed(statement: string): boolean {
  return (
    /\b(?:queryRawUnsafe|executeRawUnsafe|sql\.unsafe)\s*\(\s*["'`][\s\S]*?(?:SELECT|UPDATE|DELETE|INSERT|WITH)[\s\S]*?["'`]\s*\)/i.test(
      statement,
    ) &&
    !DYNAMIC_SQL_RE.test(statement) &&
    !SOURCE_OBJECT_RE.test(statement)
  );
}

function variableRiskFromStatement(
  statement: string,
  state: AnalysisState,
): VariableRisk | null {
  for (const name of variableNames(statement)) {
    const unsafe = state.unsafeSql.get(name);
    if (unsafe && containsVariable(statement, name)) return unsafe;
  }

  return null;
}

function manualRiskFromStatement(
  statement: string,
  state: AnalysisState,
): VariableRisk | null {
  for (const name of variableNames(statement)) {
    const manual = state.manualSql.get(name);
    if (manual && containsVariable(statement, name)) return manual;
  }

  const source = sourceFromExpression(statement, state);
  if (
    source &&
    UNRESOLVED_SQL_HELPER_RE.test(statement) &&
    /(?:query|execute|raw|sql|db)/i.test(statement)
  ) {
    return {
      source,
      queryPart: queryPartFromText(statement),
      line: 0,
      evidence: [
        `${source} reaches an unresolved SQL helper`,
        "helper behavior could not be proven safe before execution",
      ],
      manualReview: true,
    };
  }

  return null;
}

function directRiskFromStatement(
  statement: string,
  state: AnalysisState,
): VariableRisk | null {
  const sinkText = sinkExpression(statement);
  const source = sourceFromExpression(sinkText, state);
  if (!source) return null;

  if (isSafeTaggedTemplate(sinkText)) return null;
  if (usesSafeBindings(sinkText) && !/Prisma\.raw|sql\.raw|sql\.unsafe|unsafe\s*\(/i.test(sinkText)) {
    return null;
  }

  const unsafeRawFragment =
    /\b(?:Prisma\.raw|sql\.raw|sql\.unsafe|unsafe)\s*\(/.test(sinkText);
  const dynamicSql =
    SQL_KEYWORD_RE.test(sinkText) &&
    (hasDynamicSqlConstruction(sinkText) || SOURCE_OBJECT_RE.test(sinkText));
  const dynamicFragment =
    SQL_FRAGMENT_NAME_RE.test(sinkText) &&
    /\b(?:ORDER\s+BY|GROUP\s+BY|LIMIT|OFFSET|WHERE|FROM|JOIN|CALL|EXEC|Prisma\.raw|sql\.raw|whereRaw)\b/i.test(
      sinkText,
    );

  if (!unsafeRawFragment && !dynamicSql && !dynamicFragment) return null;

  return {
    source,
    queryPart: queryPartFromText(sinkText),
    line: 0,
    evidence: [
      `${source} is used inside a raw SQL expression or fragment`,
      hasInvalidProtection(statement)
        ? "escaping, validation, or denylist logic is not parameter binding or a strict allowlist"
        : "no placeholder binding, safe tagged template, or strict allowlisted fragment mapping was found",
    ],
  };
}

function hasInvalidProtection(text: string): boolean {
  return UNSAFE_ESCAPE_RE.test(text) || VALIDATION_ONLY_RE.test(text);
}

function inferSeverity(statement: string, queryPart: string, source: string): SqlRisk["severity"] {
  if (
    /\b(?:UPDATE|DELETE|INSERT|UPSERT|DROP|ALTER|TRUNCATE|GRANT|CREATE|EXEC|CALL)\b/i.test(
      statement,
    ) ||
    /\b(?:login|password|auth|session|api[_-]?key|billing|payment|invoice|tenant|org|admin)\b/i.test(
      statement,
    ) ||
    /LLM-generated SQL|tenant-controlled|stored user/.test(source)
  ) {
    return "critical";
  }

  if (/ORDER BY|WHERE|LIMIT|OFFSET|table|schema|column|operator|raw SQL fragment/i.test(queryPart)) {
    return "high";
  }

  return "high";
}

function buildRisk(
  file: ClassifiedFile,
  statement: Statement,
  sink: string,
  variableRisk: VariableRisk,
): SqlRisk {
  const manualReview = variableRisk.manualReview === true;
  const severity = manualReview
    ? "info"
    : inferSeverity(statement.text, variableRisk.queryPart, variableRisk.source);

  return {
    line: statement.line,
    surface: inferSurface(file),
    surfaceType: inferSurfaceType(file),
    source: variableRisk.source,
    sink,
    queryPart: variableRisk.queryPart,
    severity,
    confidence: manualReview ? "low" : "high",
    manualReview,
    evidence: [
      ...variableRisk.evidence,
      `constructed SQL reaches ${sink}`,
      manualReview
        ? "SQL construction or sink behavior requires manual review"
        : "no parameter binding, safe tagged template, or strict allowlisted SQL fragment mapping was proven before execution",
    ],
  };
}

function collectStaticRisks(file: ClassifiedFile): SqlRisk[] {
  const statements = collectStatements(file.content);
  const state: AnalysisState = {
    tainted: new Map(),
    safe: new Set(),
    unsafeSql: new Map(),
    manualSql: new Map(),
  };
  if (/\bformData\s*:\s*FormData\b/.test(file.content)) {
    state.tainted.set("formData", "server action form data");
  }
  for (const match of file.content.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*formData\s*\.\s*get\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g,
  )) {
    state.tainted.set(match[1], `form field: ${match[2]}`);
  }
  const risks: SqlRisk[] = [];

  for (const statement of statements) {
    updateStateForStatement(state, statement);

    const sink = sinkName(statement.text);
    if (!sink) continue;
    if (isSafeTaggedTemplate(statement.text)) continue;
    if (isConstantUnsafeAllowed(statement.text)) continue;

    const manual = manualRiskFromStatement(statement.text, state);
    const variable = variableRiskFromStatement(statement.text, state);
    const direct = directRiskFromStatement(statement.text, state);
    const risk = manual ?? variable ?? direct;

    if (!risk) continue;
    if (!risk.manualReview && usesSafeBindings(statement.text) && !variable) continue;

    risks.push(buildRisk(file, statement, sink, risk));
  }

  if (risks.length === 0) {
    const unresolvedExecution = statements.find(
      (statement) =>
        /\b(?:runQuery|executeSql|executeReport|runReport|executeDynamicSql)\s*\(/i.test(
          statement.text,
        ) && manualRiskFromStatement(statement.text, state),
    );
    if (unresolvedExecution) {
      const manual = manualRiskFromStatement(unresolvedExecution.text, state);
      if (manual) {
        risks.push(
          buildRisk(file, unresolvedExecution, "unresolved raw SQL execution helper", {
            ...manual,
            manualReview: true,
          }),
        );
      }
    }
  }

  return risks;
}

function buildEvidence(risk: SqlRisk): string {
  const problem =
    "The route builds a raw SQL query with user-controlled input and executes it without proven parameter binding or strict allowlisted SQL fragment mapping.";
  const recommendation =
    "Use parameterized queries or safe ORM/query-builder APIs for values, and use strict server-side allowlists for dynamic identifiers such as sort columns, directions, table names, schemas, operators, and report fields.";

  return [
    `ruleId: ${RULE_ID}`,
    `surface: ${risk.surface}`,
    `surfaceType: ${risk.surfaceType}`,
    `source: ${risk.source}`,
    `sink: ${risk.sink}`,
    `queryPart: ${risk.queryPart}`,
    "missingControl: parameterized query or strict allowlisted SQL fragment mapping",
    `problem: ${problem}`,
    "evidence:",
    `- Source line ${risk.line}: ${risk.source}`,
    `- Sink line ${risk.line}: ${risk.sink}`,
    ...risk.evidence.map((line) => `- ${line}`),
    `severity: ${risk.severity}`,
    `confidence: ${risk.confidence}`,
    `recommendation: ${recommendation}`,
  ].join("\n");
}

function sortRisk(a: SqlRisk, b: SqlRisk): number {
  const severityRank = { critical: 4, high: 3, warning: 2, info: 1 };
  const confidenceRank = { high: 3, medium: 2, low: 1 };

  return (
    severityRank[b.severity] - severityRank[a.severity] ||
    confidenceRank[b.confidence] - confidenceRank[a.confidence] ||
    a.line - b.line
  );
}

function taintFallbackRisks(file: ClassifiedFile): SqlRisk[] {
  const project = createAstProjectFromFiles([file]);
  const sourceFile = getSourceFile(project, file.path);
  if (!sourceFile) return [];

  // Keep P19 connected to the SourceFile/analyzeTaint raw_sql/sql_injection flow
  // model while Pack 013 adds richer SQL-construction contract evidence.
  const flows = analyzeTaint(sourceFile, {
    filePath: file.path,
  }).flows.filter(
    (flow) =>
      flow.riskKind === "sql_injection" || flow.sink.kind === "raw_sql",
  );

  return flows.map((flow) => ({
    line: flow.sink.line,
    surface: inferSurface(file),
    surfaceType: inferSurfaceType(file),
    source: `taint source: ${flow.source.text}`,
    sink: flow.sink.text,
    queryPart: queryPartFromText(flow.sink.text),
    severity: "high",
    confidence: flow.confidence,
    evidence: [
      flow.explanation,
      `Source line ${flow.source.line}: ${flow.source.text}`,
      `Sink line ${flow.sink.line}: ${flow.sink.text}`,
    ],
  }));
}

function detectRawSqlInterpolation(
  file: ClassifiedFile,
): AuditV2DetectionResult[] {
  if (file.content.trim().length === 0) return [];
  if (!isRelevantFile(file)) return [];
  if (isSafeFilePath(file.path)) return [];

  const risks = collectStaticRisks(file);
  if (risks.length === 0) {
    risks.push(
      ...taintFallbackRisks(file).filter((risk) =>
        /\b(?:queryRawUnsafe|executeRawUnsafe|Prisma\.raw|sql\.raw|sql\.unsafe|unsafe)\b/i.test(
          risk.sink,
        ),
      ),
    );
  }

  const seenLines = new Set<number>();
  return risks
    .sort(sortRisk)
    .filter((risk) => {
      if (seenLines.has(risk.line)) return false;
      seenLines.add(risk.line);
      return true;
    })
    .slice(0, 1)
    .map((risk) => ({
      status: risk.confidence === "low" ? "low_confidence" : "found",
      patternId: "P19-V2",
      severity: risk.severity,
      line: risk.line,
      confidence: risk.confidence,
      evidence: buildEvidence(risk),
    }));
}

export const rawSqlInterpolationV2Detector: AuditV2PatternDetector = {
  patternId: "P19-V2",
  detect: detectRawSqlInterpolation,
};
