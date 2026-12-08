import type {
  FileContextClassification,
  FileContextLanguage,
  FileContextLayer,
  FileContextRole,
  FileContextRuntime,
} from "./file-context.types";
const ROUTE_HANDLER = "route_handler";
const API_ROUTE_TEXT = "api_route";

export function createFileContextClassification(input: {
  filePath: string;
  source?: string;
  input?: Partial<FileContextClassification>;
}): FileContextClassification {
  const filePath = normalizeFileContextPath(input.filePath);
  const source = input.source ?? "";
  const language = input.input?.language ?? inferLanguage(filePath);
  const role = input.input?.role ?? inferPrimaryRole(filePath, source);
  const roles = uniqueSorted([
    role,
    ...(input.input?.roles ?? []),
    ...inferRoles(filePath, source),
  ] as FileContextRole[]);

  return {
    role,
    roles,
    layer: input.input?.layer ?? inferLayer(filePath),
    runtime: input.input?.runtime ?? inferRuntime(filePath, source),
    language,
    reasons: normalizeFileContextReasons([
      ...(input.input?.reasons ?? []),
      `language:${language}`,
      `role:${role}`,
    ]),
  };
}

export function inferIsTestFile(
  filePath: string,
  classification: FileContextClassification,
): boolean {
  return classification.roles.includes("test") || isTestPath(filePath);
}

export function inferIsClientFile(
  filePath: string,
  source: string | undefined,
  classification: FileContextClassification,
): boolean {
  return (
    classification.runtime === "client" ||
    /\.client\.(ts|tsx|js|jsx)$/i.test(filePath) ||
    /^\s*["'`]use client["'`]/m.test(source ?? "")
  );
}

export function inferIsServerFile(
  filePath: string,
  source: string | undefined,
  classification: FileContextClassification,
): boolean {
  return (
    classification.runtime === "server" ||
    classification.runtime === "edge" ||
    /\.server\.(ts|tsx|js|jsx)$/i.test(filePath) ||
    /^\s*["'`]use server["'`]/m.test(source ?? "")
  );
}

export function inferIsRouteFile(
  filePath: string,
  classification: FileContextClassification,
): boolean {
  return (
    classification.roles.includes("page") ||
    classification.roles.includes("layout") ||
    classification.roles.includes(ROUTE_HANDLER) ||
    classification.roles.includes(API_ROUTE_TEXT) ||
    /(^|\/)(src\/)?app\/.*\/(page|layout|route)\.(ts|tsx|js|jsx|mdx)$/i.test(filePath) ||
    /(^|\/)(src\/)?pages\//i.test(filePath)
  );
}

export function inferIsApiFile(
  filePath: string,
  classification: FileContextClassification,
): boolean {
  return (
    classification.roles.includes(API_ROUTE_TEXT) ||
    classification.roles.includes(ROUTE_HANDLER) ||
    /(^|\/)(src\/)?pages\/api\//i.test(filePath) ||
    /(^|\/)(src\/)?app\/.*\/route\.(ts|js)$/i.test(filePath)
  );
}

export function inferIsConfigFile(
  filePath: string,
  classification: FileContextClassification,
): boolean {
  return classification.roles.includes("config") || isConfigPath(filePath);
}

function inferLanguage(filePath: string): FileContextLanguage {
  if (/\.tsx$/i.test(filePath)) return "typescript-react";
  if (/\.ts$/i.test(filePath)) return "typescript";
  if (/\.jsx$/i.test(filePath)) return "javascript-react";
  if (/\.(js|mjs|cjs)$/i.test(filePath)) return "javascript";
  if (/\.jsonc?$/i.test(filePath)) return "json";
  if (/\.mdx?$/i.test(filePath)) return "markdown";
  if (/\.(css|scss|sass|less)$/i.test(filePath)) return "css";
  if (/\.html$/i.test(filePath)) return "html";
  if (/\.(yml|yaml)$/i.test(filePath)) return "yaml";
  if (/\.txt$/i.test(filePath)) return "text";

  return "unknown";
}

function inferPrimaryRole(filePath: string, source: string): FileContextRole {
  const roles = inferRoles(filePath, source);

  return roles[0] ?? "unknown";
}

function inferRoles(filePath: string, source: string): FileContextRole[] {
  const normalizedPath = normalizeFileContextPath(filePath);
  const roles: FileContextRole[] = [];

  if (/(^|\/)(src\/)?app\/.*\/page\.(ts|tsx|js|jsx|mdx)$/i.test(normalizedPath)) roles.push("page");
  if (/(^|\/)(src\/)?app\/.*\/layout\.(ts|tsx|js|jsx)$/i.test(normalizedPath)) roles.push("layout");
  if (/(^|\/)(src\/)?app\/.*\/route\.(ts|js)$/i.test(normalizedPath)) roles.push(ROUTE_HANDLER, API_ROUTE_TEXT);
  if (/(^|\/)(src\/)?pages\/api\/.*\.(ts|tsx|js|jsx)$/i.test(normalizedPath)) roles.push(API_ROUTE_TEXT);
  if (/(^|\/)(src\/)?pages\/.*\.(ts|tsx|js|jsx|mdx)$/i.test(normalizedPath) && !/\/pages\/api\//i.test(normalizedPath)) roles.push("page");
  if (/(^|\/)(components?|ui)\//i.test(normalizedPath) || /\.(tsx|jsx)$/i.test(normalizedPath)) roles.push("component");
  if (/(^|\/)hooks?\//i.test(normalizedPath) || /(?:^|\/)use[A-Z][A-Za-z0-9_]*\.(ts|tsx|js|jsx)$/i.test(normalizedPath)) roles.push("hook");
  if (/(^|\/)(services?|api-client|clients?)\//i.test(normalizedPath)) roles.push("service");
  if (/(^|\/)(stores?|state|redux|zustand)\//i.test(normalizedPath)) roles.push("state");
  if (/(^|\/)(types?|interfaces?)\//i.test(normalizedPath) || /\.d\.ts$/i.test(normalizedPath)) roles.push("type");
  if (isConfigPath(normalizedPath)) roles.push("config");
  if (isTestPath(normalizedPath)) roles.push("test");
  if (/(^|\/)(fixtures?|__fixtures__)\//i.test(normalizedPath)) roles.push("fixture");
  if (/\.(css|scss|sass|less)$/i.test(normalizedPath)) roles.push("style");
  if (/(^|\/)(public|assets?)\//i.test(normalizedPath)) roles.push("asset");
  if (/(^|\/)(scripts?|bin)\//i.test(normalizedPath)) roles.push("script");

  if (/\bexport\s+default\s+function\s+[A-Z]/.test(source)) {
    roles.push("component");
  }

  return uniqueSorted(roles.length > 0 ? roles : ["unknown"]);
}

function inferLayer(filePath: string): FileContextLayer {
  const normalizedPath = normalizeFileContextPath(filePath);

  if (/(^|\/)app\//i.test(normalizedPath)) return "app";
  if (/(^|\/)pages\//i.test(normalizedPath)) return "pages";
  if (/(^|\/)(components?|ui)\//i.test(normalizedPath)) return "components";
  if (/(^|\/)features?\//i.test(normalizedPath)) return "features";
  if (/(^|\/)hooks?\//i.test(normalizedPath)) return "hooks";
  if (/(^|\/)services?\//i.test(normalizedPath)) return "services";
  if (/(^|\/)lib\//i.test(normalizedPath)) return "lib";
  if (/(^|\/)server\//i.test(normalizedPath)) return "server";
  if (/(^|\/)client\//i.test(normalizedPath)) return "client";
  if (/(^|\/)shared\//i.test(normalizedPath)) return "shared";
  if (/(^|\/)(state|stores?)\//i.test(normalizedPath)) return "state";
  if (/(^|\/)types?\//i.test(normalizedPath)) return "types";
  if (isConfigPath(normalizedPath)) return "config";
  if (isTestPath(normalizedPath)) return "tests";
  if (/(^|\/)public\//i.test(normalizedPath)) return "public";

  return "unknown";
}

function inferRuntime(filePath: string, source: string): FileContextRuntime {
  if (/\.client\.(ts|tsx|js|jsx)$/i.test(filePath) || /^\s*["'`]use client["'`]/m.test(source)) {
    return "client";
  }

  if (/\.server\.(ts|tsx|js|jsx)$/i.test(filePath) || /^\s*["'`]use server["'`]/m.test(source)) {
    return "server";
  }

  if (/(^|\/)(src\/)?app\/.*\/route\.(ts|js)$/i.test(filePath)) {
    return "server";
  }

  if (/(^|\/)middleware\.(ts|js)$/i.test(filePath)) {
    return "edge";
  }

  if (/(^|\/)(src\/)?app\//i.test(filePath)) {
    return "server";
  }

  return "shared";
}

function isTestPath(filePath: string): boolean {
  return (
    /(^|\/)(__tests__|tests|test|spec|e2e|cypress|playwright)(\/|$)/i.test(filePath) ||
    /\.(test|spec|e2e|stories|story)\.(ts|tsx|js|jsx|mjs|cjs|mdx)$/i.test(filePath)
  );
}

function isConfigPath(filePath: string): boolean {
  return (
    /(^|\/)(package\.json|tsconfig.*\.json|next\.config\.(js|ts|mjs)|vite\.config\.(js|ts|mjs)|tailwind\.config\.(js|ts)|eslint\.config\.(js|mjs)|\.eslintrc|\.prettierrc|prettier\.config\.(js|cjs|mjs)|vitest\.config\.(js|ts|mjs)|jest\.config\.(js|ts|mjs))$/i.test(filePath) ||
    /(^|\/)\.[A-Za-z0-9_-]+rc(\.json|\.js|\.cjs|\.mjs)?$/i.test(filePath)
  );
}

function normalizeFileContextPath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

function normalizeFileContextReasons(values: string[]): string[] {
  return [...new Set(values.map((value) => value.replace(/\s+/g, " ").trim()).filter(Boolean))].sort(
    (left, right) => left.localeCompare(right),
  );
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}
