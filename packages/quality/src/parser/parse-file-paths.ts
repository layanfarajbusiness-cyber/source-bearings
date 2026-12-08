import { formatParserError } from "./parser-errors";
import type { ParsedFileLanguage } from "./parse-js-ts";
import type { ParsedFileRole } from "./parse-file.types";

export type ParseFileLanguage = ParsedFileLanguage | "json" | "css" | "markdown";

export function inferLanguage(filePath: string): ParseFileLanguage {
  const normalized = normalizePath(filePath);

  if (normalized.endsWith(".tsx")) return "typescript-react";
  if (normalized.endsWith(".ts") || normalized.endsWith(".d.ts")) return "typescript";
  if (normalized.endsWith(".jsx")) return "javascript-react";
  if (normalized.endsWith(".js")) return "javascript";
  if (normalized.endsWith(".json")) return "json";
  if (normalized.endsWith(".css")) return "css";
  if (normalized.endsWith(".md") || normalized.endsWith(".mdx")) return "markdown";

  return "unknown";
}

export function inferRoles(filePath: string): ParsedFileRole[] {
  const normalized = normalizePath(filePath);

  if (
    /(^|\/)(test|tests|__tests__|__mocks__|e2e|__e2e__|cypress|playwright)\//.test(
      normalized,
    ) ||
    // Test/spec files by convention use a `.`, `-`, or `_` separator before the
    // test/spec keyword (foo.test.ts, client-data-test.ts, foo_spec.tsx).
    /[.\-_](test|spec)\.[cm]?[jt]sx?$/.test(normalized)
  ) {
    return ["test"];
  }

  if (normalized.endsWith(".json")) return ["json", "config"];
  if (normalized.endsWith(".css")) return ["css"];
  if (normalized.endsWith(".md") || normalized.endsWith(".mdx")) return ["markdown"];
  if (/config\.[cm]?[jt]s$/.test(normalized)) return ["config"];

  const roles: ParsedFileRole[] = ["source"];
  const fileName = normalized.split("/").pop() ?? "";

  if (/\/app\/.*page\.[cm]?[jt]sx?$/.test(normalized) || /(^|\/)pages\//.test(normalized)) {
    roles.push("page");
  }

  if (/\/components?\//.test(normalized) || /^[A-Z][A-Za-z0-9_$]*\.[jt]sx$/.test(fileName)) {
    roles.push("ui_component");
  }

  if (/\/api\//.test(normalized)) {
    roles.push("api_route");
  }

  if (/route\.[cm]?[jt]s$/.test(normalized)) {
    roles.push("route_handler");
  }

  if (/\/services?\//.test(normalized) || /service\.[cm]?[jt]s$/.test(normalized)) {
    roles.push("service");
  }

  if (/\/state\//.test(normalized) || /store\.[cm]?[jt]s$/.test(normalized)) {
    roles.push("state");
  }

  if (/\/hooks?\//.test(normalized) || /^use[A-Z][A-Za-z0-9_$]*\.[jt]sx?$/.test(fileName)) {
    roles.push("hook");
  }

  return [...new Set(roles)];
}

export function normalizeSource(source: string): string {
  return String(source ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

export function normalizePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\/+/g, "/")
    .trim();
}

export function countLines(source: string): number {
  if (source.length === 0) return 0;
  return source.replace(/\n+$/g, "").split("\n").length;
}

export function countNonEmptyLines(source: string): number {
  if (source.length === 0) return 0;
  return source
    .replace(/\n+$/g, "")
    .split("\n")
    .filter((line) => line.trim().length > 0).length;
}

export const formatError = formatParserError;
