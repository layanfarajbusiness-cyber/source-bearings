import type {
  FileLayer,
  FileLanguage,
  FileRole,
  FileRuntime,
} from "./file-classification.types";
const TYPESCRIPT_TEXT = "typescript";
const JAVASCRIPT_TEXT = "javascript";
const MARKDOWN_TEXT = "markdown";
const THRESHOLD_11 = 11;
const THRESHOLD_12 = 12;
const THRESHOLD_13 = 13;
const THRESHOLD_14 = 14;
const THRESHOLD_15 = 15;
const THRESHOLD_16 = 16;
const THRESHOLD_17 = 17;
const THRESHOLD_18 = 18;
const THRESHOLD_19 = 19;
const THRESHOLD_20 = 20;

const API_ROUTE_TEXT = "api_route";
const ROUTE_HANDLER = "route_handler";
const COMPONENT_TEXT = "component";
const TYPESCRIPT_REACT = "typescript-react";
const JAVASCRIPT_REACT = "javascript-react";

export const FILE_ROLES: FileRole[] = [
  "page",
  "layout",
  COMPONENT_TEXT,
  "hook",
  "service",
  API_ROUTE_TEXT,
  ROUTE_HANDLER,
  "state",
  "type",
  "config",
  "test",
  "fixture",
  "style",
  "asset",
  "script",
  "unknown",
];

export const FILE_LAYERS: FileLayer[] = [
  "app",
  "pages",
  "components",
  "features",
  "hooks",
  "services",
  "lib",
  "server",
  "client",
  "shared",
  "state",
  "types",
  "config",
  "tests",
  "public",
  "scripts",
  "unknown",
];

export const FILE_RUNTIMES: FileRuntime[] = [
  "client",
  "server",
  "edge",
  "shared",
  "unknown",
];

export const FILE_LANGUAGES: FileLanguage[] = [
  TYPESCRIPT_TEXT,
  TYPESCRIPT_REACT,
  JAVASCRIPT_TEXT,
  JAVASCRIPT_REACT,
  "json",
  MARKDOWN_TEXT,
  "css",
  "html",
  "yaml",
  "text",
  "unknown",
];

export const FILE_ROLE_LABELS: Record<FileRole, string> = {
  page: "Page",
  layout: "Layout",
  component: "Component",
  hook: "Hook",
  service: "Service",
  api_route: "API Route",
  route_handler: "Route Handler",
  state: "State",
  type: "Type",
  config: "Config",
  test: "Test",
  fixture: "Fixture",
  style: "Style",
  asset: "Asset",
  script: "Script",
  unknown: "Unknown",
};

export const FILE_LAYER_LABELS: Record<FileLayer, string> = {
  app: "App",
  pages: "Pages",
  components: "Components",
  features: "Features",
  hooks: "Hooks",
  services: "Services",
  lib: "Library",
  server: "Server",
  client: "Client",
  shared: "Shared",
  state: "State",
  types: "Types",
  config: "Config",
  tests: "Tests",
  public: "Public",
  scripts: "Scripts",
  unknown: "Unknown",
};

export const FILE_RUNTIME_LABELS: Record<FileRuntime, string> = {
  client: "Client",
  server: "Server",
  edge: "Edge",
  shared: "Shared",
  unknown: "Unknown",
};

export const FILE_LANGUAGE_LABELS: Record<FileLanguage, string> = {
  typescript: "TypeScript",
  "typescript-react": "TypeScript React",
  javascript: "JavaScript",
  "javascript-react": "JavaScript React",
  json: "JSON",
  markdown: "Markdown",
  css: "CSS",
  html: "HTML",
  yaml: "YAML",
  text: "Text",
  unknown: "Unknown",
};

export function isFileRole(value: unknown): value is FileRole {
  return typeof value === "string" && FILE_ROLES.includes(value as FileRole);
}

export function isFileLayer(value: unknown): value is FileLayer {
  return typeof value === "string" && FILE_LAYERS.includes(value as FileLayer);
}

export function isFileRuntime(value: unknown): value is FileRuntime {
  return typeof value === "string" && FILE_RUNTIMES.includes(value as FileRuntime);
}

export function isFileLanguage(value: unknown): value is FileLanguage {
  return typeof value === "string" && FILE_LANGUAGES.includes(value as FileLanguage);
}

export function normalizeFileRole(
  value: unknown,
  fallback: FileRole = "unknown",
): FileRole {
  if (isFileRole(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return isFileRole(normalized) ? normalized : fallback;
}

export function normalizeFileLayer(
  value: unknown,
  fallback: FileLayer = "unknown",
): FileLayer {
  if (isFileLayer(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return isFileLayer(normalized) ? normalized : fallback;
}

export function normalizeFileRuntime(
  value: unknown,
  fallback: FileRuntime = "unknown",
): FileRuntime {
  if (isFileRuntime(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return isFileRuntime(normalized) ? normalized : fallback;
}

export function normalizeFileLanguage(
  value: unknown,
  fallback: FileLanguage = "unknown",
): FileLanguage {
  if (isFileLanguage(value)) {
    return value;
  }

  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return isFileLanguage(normalized) ? normalized : fallback;
}

export function getFileRoleLabel(role: FileRole): string {
  return FILE_ROLE_LABELS[role] ?? FILE_ROLE_LABELS.unknown;
}

export function getFileLayerLabel(layer: FileLayer): string {
  return FILE_LAYER_LABELS[layer] ?? FILE_LAYER_LABELS.unknown;
}

export function getFileRuntimeLabel(runtime: FileRuntime): string {
  return FILE_RUNTIME_LABELS[runtime] ?? FILE_RUNTIME_LABELS.unknown;
}

export function getFileLanguageLabel(language: FileLanguage): string {
  return FILE_LANGUAGE_LABELS[language] ?? FILE_LANGUAGE_LABELS.unknown;
}

export function isRouteRole(role: FileRole): boolean {
  return role === "page" || role === "layout" || role === API_ROUTE_TEXT || role === ROUTE_HANDLER;
}

export function isUiRole(role: FileRole): boolean {
  return role === "page" || role === "layout" || role === COMPONENT_TEXT || role === "style";
}

export function isServerRole(role: FileRole): boolean {
  return role === API_ROUTE_TEXT || role === ROUTE_HANDLER || role === "service" || role === "script";
}

export function isSupportRole(role: FileRole): boolean {
  return role === "type" || role === "config" || role === "fixture" || role === "asset";
}

export function isScannableRole(role: FileRole): boolean {
  return role !== "asset" && role !== "unknown";
}

export function getDefaultRuntimeForRole(role: FileRole): FileRuntime {
  switch (role) {
    case "page":
    case "layout":
    case COMPONENT_TEXT:
    case "hook":
    case "state":
    case "type":
    case "config":
    case "test":
    case "fixture":
    case "style":
      return "shared";

    case API_ROUTE_TEXT:
    case ROUTE_HANDLER:
    case "service":
    case "script":
      return "server";

    case "asset":
      return "client";

    case "unknown":
      return "unknown";

    default:
      return assertNeverFileRole(role);
  }
}

export function getDefaultLayerForRole(role: FileRole): FileLayer {
  switch (role) {
    case "page":
    case "layout":
    case ROUTE_HANDLER:
      return "app";

    case API_ROUTE_TEXT:
      return "pages";

    case COMPONENT_TEXT:
      return "components";

    case "hook":
      return "hooks";

    case "service":
      return "services";

    case "state":
      return "state";

    case "type":
      return "types";

    case "config":
      return "config";

    case "test":
    case "fixture":
      return "tests";

    case "style":
      return "shared";

    case "asset":
      return "public";

    case "script":
      return "scripts";

    case "unknown":
      return "unknown";

    default:
      return assertNeverFileRole(role);
  }
}

export function getPrimaryFileRole(roles: FileRole[]): FileRole {
  if (roles.length === 0) {
    return "unknown";
  }

  const sortedRoles = [...new Set(roles)].sort(
    (left, right) => fileRoleRank(right) - fileRoleRank(left),
  );

  return sortedRoles[0] ?? "unknown";
}

export function sortFileRoles(roles: FileRole[]): FileRole[] {
  return [...new Set(roles)].sort(
    (left, right) => fileRoleRank(right) - fileRoleRank(left) || left.localeCompare(right),
  );
}

export function fileRoleRank(role: FileRole): number {
  const rank: Record<FileRole, number> = {
    route_handler: THRESHOLD_20,
    api_route: THRESHOLD_19,
    page: THRESHOLD_18,
    layout: THRESHOLD_17,
    component: THRESHOLD_16,
    hook: THRESHOLD_15,
    service: THRESHOLD_14,
    state: THRESHOLD_13,
    type: THRESHOLD_12,
    config: THRESHOLD_11,
    test: 10,
    fixture: 9,
    style: 8,
    script: 7,
    asset: 6,
    unknown: 0,
  };

  return rank[role];
}

export function fileLayerRank(layer: FileLayer): number {
  const rank: Record<FileLayer, number> = {
    app: THRESHOLD_20,
    pages: THRESHOLD_19,
    components: THRESHOLD_18,
    features: THRESHOLD_17,
    hooks: THRESHOLD_16,
    services: THRESHOLD_15,
    lib: THRESHOLD_14,
    server: THRESHOLD_13,
    client: THRESHOLD_12,
    shared: THRESHOLD_11,
    state: 10,
    types: 9,
    config: 8,
    tests: 7,
    public: 6,
    scripts: 5,
    unknown: 0,
  };

  return rank[layer];
}

export function fileRuntimeRank(runtime: FileRuntime): number {
  const rank: Record<FileRuntime, number> = {
    server: 4,
    edge: 3,
    client: 2,
    shared: 1,
    unknown: 0,
  };

  return rank[runtime];
}

export function inferLanguageFromExtension(filePath: string): FileLanguage {
  const normalizedPath = normalizePath(filePath);

  if (/\.tsx$/i.test(normalizedPath)) return TYPESCRIPT_REACT;
  if (/\.ts$/i.test(normalizedPath)) return TYPESCRIPT_TEXT;
  if (/\.jsx$/i.test(normalizedPath)) return JAVASCRIPT_REACT;
  if (/\.(js|mjs|cjs)$/i.test(normalizedPath)) return JAVASCRIPT_TEXT;
  if (/\.jsonc?$/i.test(normalizedPath)) return "json";
  if (/\.mdx?$/i.test(normalizedPath)) return MARKDOWN_TEXT;
  if (/\.(css|scss|sass|less)$/i.test(normalizedPath)) return "css";
  if (/\.html$/i.test(normalizedPath)) return "html";
  if (/\.(yml|yaml)$/i.test(normalizedPath)) return "yaml";
  if (/\.txt$/i.test(normalizedPath)) return "text";

  return "unknown";
}

export function isSourceCodeLanguage(language: FileLanguage): boolean {
  return [
    TYPESCRIPT_TEXT,
    TYPESCRIPT_REACT,
    JAVASCRIPT_TEXT,
    JAVASCRIPT_REACT,
  ].includes(language);
}

export function isMarkupLanguage(language: FileLanguage): boolean {
  return [MARKDOWN_TEXT, "html"].includes(language);
}

export function isConfigLanguage(language: FileLanguage): boolean {
  return ["json", "yaml"].includes(language);
}

export function isStyleLanguage(language: FileLanguage): boolean {
  return language === "css";
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "").trim();
}

function assertNeverFileRole(value: never): never {
  throw new Error(`Unsupported file role: ${String(value)}`);
}