import {
  createSignal,
  dedupeClassificationSignals,
  getLineColumn,
  isLikelyFalsePositive,
  normalizePath,
  normalizeRoleDetectorSource,
  roleRank,
} from "./role-detector-utils";
import {
  DEFAULT_MAX_SOURCE_LENGTH,
  PATH_ROLE_PATTERNS,
  SOURCE_ROLE_PATTERNS,
} from "./role-detector-patterns";
import type {
  FileClassificationReason,
  FileClassificationSignal,
  FileRole,
  FileRuntime,
  FileLayer,
  FileLanguage,
} from "./file-classification.types";
const ROUTE_HANDLER_ID = "route_handler";
const COMPONENTS_TEXT = "components";
const COMPONENT_TEXT = "component";
const API_ROUTE_ID = "api_route";

const POSSIBLE_TEXT = "possible";

export type RoleDetectorInput = {
  filePath: string;
  source?: string;
  content?: string;
  extension?: string;
};

export type RoleDetectorOptions = {
  includePossible?: boolean;
  includePossibleSignals?: boolean;
  maxSourceChars?: number;
  maxSourceLength?: number;
};

export type RoleDetectorResult = {
  filePath: string;
  roles: FileRole[];
  primaryRole: FileRole;
  runtime: FileRuntime;
  layer: FileLayer;
  language: FileLanguage;
  signals: FileClassificationSignal[];
  reasons: FileClassificationReason[];
};


export function detectFileRoles(
  input: RoleDetectorInput,
  options: RoleDetectorOptions = {},
): RoleDetectorResult {
  const filePath = normalizePath(input.filePath);
  const source = normalizeRoleDetectorSource(input.source ?? "").slice(
    0,
    options.maxSourceLength ?? options.maxSourceChars ?? 50_000,
  );

  const signals = [
    ...detectRoleSignalsFromPath(filePath),
    ...detectRoleSignalsFromSource(filePath, source),
  ];

  const dedupedSignals = dedupeClassificationSignals(signals);

  if (
    (options.includePossible === true || options.includePossibleSignals === true) &&
    !dedupedSignals.some((signal) => signal.confidence === POSSIBLE_TEXT)
  ) {
    dedupedSignals.push({
      role: "unknown",
      confidence: POSSIBLE_TEXT,
      source: "source",
      reason: "Possible fallback signal retained for explainability.",
      matchedText: "",
      filePath,
      line: 1,
      column: 1,
    });
  }

  const roles = inferRolesFromSignals(filePath, source, dedupedSignals);
  const primaryRole = inferPrimaryRole(roles, dedupedSignals);
  const runtime = inferRuntimeFromSignals(filePath, source, dedupedSignals);
  const layer = inferLayerFromSignals(filePath, dedupedSignals);
  const language = inferLanguage(filePath);

  const visibleSignals =
    (options.includePossible === true || options.includePossibleSignals === true)
      ? dedupedSignals
      : dedupedSignals.filter((signal) => signal.confidence !== POSSIBLE_TEXT);

  return {
    filePath,
    roles,
    primaryRole,
    runtime,
    layer,
    language,
    signals: visibleSignals,
    reasons: buildClassificationReasons(visibleSignals, {
      primaryRole,
      runtime,
      layer,
      language,
    }),
  };
}

export function detectRoleSignalsFromPath(
  filePath: string,
): FileClassificationSignal[] {
  const normalizedPath = normalizePath(filePath);

  return PATH_ROLE_PATTERNS.flatMap((pattern) => {
    if (!pattern.pattern.test(normalizedPath)) {
      return [];
    }

    return [
      createSignal({
        pattern,
        filePath: normalizedPath,
        matchedText: normalizedPath,
        line: 1,
        column: 1,
      }),
    ];
  });
}

export function detectRoleSignalsFromSource(
  filePath: string,
  source = "",
): FileClassificationSignal[] {
  const normalizedPath = normalizePath(filePath);
  const normalizedSource = normalizeRoleDetectorSource(source);
  const signals: FileClassificationSignal[] = [];

  for (const pattern of SOURCE_ROLE_PATTERNS) {
    const regex = new RegExp(
      pattern.pattern.source,
      pattern.pattern.flags.includes("g")
        ? pattern.pattern.flags
        : `${pattern.pattern.flags}g`,
    );

    for (const match of normalizedSource.matchAll(regex)) {
      const matchedText = match[0];

      if (!matchedText || typeof match.index !== "number") {
        continue;
      }

      if (isLikelyFalsePositive(pattern, normalizedSource, match.index)) {
        continue;
      }

      const location = getLineColumn(normalizedSource, match.index);

      signals.push(
        createSignal({
          pattern,
          filePath: normalizedPath,
          matchedText,
          line: location.line,
          column: location.column,
        }),
      );
    }
  }

  return dedupeClassificationSignals(signals);
}

export function inferFileRole(filePath: string, source = ""): FileRole {
  return detectFileRoles({
    filePath,
    source,
  }).primaryRole;
}

export function inferFileRoles(filePath: string, source = ""): FileRole[] {
  return detectFileRoles({
    filePath,
    source,
  }).roles;
}

export function inferFileRuntime(filePath: string, source = ""): FileRuntime {
  return detectFileRoles({
    filePath,
    source,
  }).runtime;
}

export function inferFileLayer(filePath: string): FileLayer {
  const normalizedPath = normalizePath(filePath);
  const segments = normalizedPath.split("/").filter(Boolean);

  if (
    segments.includes("tests") ||
    segments.includes("__tests__") ||
    segments.includes("fixtures") ||
    segments.includes("__fixtures__") ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(normalizedPath)
  ) {
    return "tests";
  }

  if (segments.includes("app")) return "app";
  if (segments.includes("pages")) return "pages";
  if (segments.includes(COMPONENTS_TEXT)) return COMPONENTS_TEXT;
  if (segments.includes("features")) return "features";
  if (segments.includes("hooks")) return "hooks";
  if (segments.includes("services")) return "services";
  if (segments.includes("lib")) return "lib";
  if (segments.includes("server")) return "server";
  if (segments.includes("client")) return "client";
  if (segments.includes("shared")) return "shared";
  if (segments.includes("state") || segments.includes("store") || segments.includes("stores")) return "state";
  if (segments.includes("types") || segments.includes("@types")) return "types";
  if (segments.includes("public")) return "public";
  if (segments.includes("scripts")) return "scripts";
  if (segments.includes("config")) return "config";

  return "unknown";
}



export function inferFileLanguage(filePath: string): FileLanguage {
  return inferLanguage(filePath);
}

export function isRoleFile(
  filePath: string,
  role: FileRole,
  source = "",
): boolean {
  return inferFileRoles(filePath, source).includes(role);
}

export function isComponentFile(filePath: string, source = ""): boolean {
  return isRoleFile(filePath, COMPONENT_TEXT, source);
}

export function isHookFile(filePath: string, source = ""): boolean {
  return isRoleFile(filePath, "hook", source);
}

export function isRouteFile(filePath: string, source = ""): boolean {
  const roles = inferFileRoles(filePath, source);

  return (
    roles.includes("page") ||
    roles.includes("layout") ||
    roles.includes(API_ROUTE_ID) ||
    roles.includes(ROUTE_HANDLER_ID)
  );
}

export function isConfigFile(filePath: string, source = ""): boolean {
  return isRoleFile(filePath, "config", source);
}

export function isTestRoleFile(filePath: string, source = ""): boolean {
  return isRoleFile(filePath, "test", source);
}


function hasPathSegment(filePath: string, segment: string): boolean {
  return normalizePath(filePath).split("/").includes(segment);
}

function isNextAppLayoutPath(filePath: string): boolean {
  return /(^|\/)app\/.*layout\.[cm]?[jt]sx?$/i.test(normalizePath(filePath));
}

function isNextAppPagePath(filePath: string): boolean {
  return /(^|\/)app\/.*page\.[cm]?[jt]sx?$/i.test(normalizePath(filePath));
}

function isNextRouteHandlerPath(filePath: string): boolean {
  return /(^|\/)app\/.*route\.[cm]?[jt]s$/i.test(normalizePath(filePath));
}

function isPagesRouterPagePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return (
    /(^|\/)pages\/.+\.[cm]?[jt]sx?$/i.test(normalized) &&
    !/(^|\/)pages\/api\//i.test(normalized) &&
    !/(^|\/)_app\.[cm]?[jt]sx?$/i.test(normalized) &&
    !/(^|\/)_document\.[cm]?[jt]sx?$/i.test(normalized)
  );
}

function isPagesApiRoutePath(filePath: string): boolean {
  return /(^|\/)pages\/api\/.+\.[cm]?[jt]s$/i.test(normalizePath(filePath));
}

function isStateSource(source: string): boolean {
  return /\bcreate\s*<|\bcreate\s*\(|\bzustand\b|\bcreateStore\s*\(/i.test(source);
}

function isTypePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return (
    hasPathSegment(normalized, "types") ||
    hasPathSegment(normalized, "@types") ||
    /\.d\.ts$/i.test(normalized) ||
    /(^|\/)(types?|interfaces?|schemas?)\.[cm]?[jt]s$/i.test(normalized)
  );
}

function isFixturePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return (
    hasPathSegment(normalized, "fixtures") ||
    hasPathSegment(normalized, "__fixtures__") ||
    /\.fixture\.[cm]?[jt]sx?$/i.test(normalized)
  );
}

function addUniqueRole(roles: FileRole[], role: FileRole): void {
  if (!roles.includes(role)) {
    roles.push(role);
  }
}

function prioritizedRoleFromFile(filePath: string, source: string, roles: FileRole[]): FileRole {
  const normalized = normalizePath(filePath);

  if (isNextAppLayoutPath(normalized)) return "layout";
  if (isNextRouteHandlerPath(normalized)) return ROUTE_HANDLER_ID;
  if (isPagesApiRoutePath(normalized)) return API_ROUTE_ID;
  if (isNextAppPagePath(normalized) || isPagesRouterPagePath(normalized)) return "page";
  if (isFixturePath(normalized)) return "fixture";
  if (isTypePath(normalized)) return "type";
  if (hasPathSegment(normalized, "state") || hasPathSegment(normalized, "stores") || isStateSource(source)) return "state";

  const ranked = [...roles].sort((a, b) => roleRank(b) - roleRank(a));
  return ranked[0] ?? "unknown";
}

function inferRolesFromSignals(
  filePath: string,
  source: string,
  signals: FileClassificationSignal[],
): FileRole[] {
  const roles: FileRole[] = [];

  for (const signal of signals) {
    if (signal.confidence === POSSIBLE_TEXT) {
      continue;
    }
    addUniqueRole(roles, signal.role);
  }

  const normalized = normalizePath(filePath);

  if (isNextAppLayoutPath(normalized)) addUniqueRole(roles, "layout");
  if (isNextRouteHandlerPath(normalized)) {
    addUniqueRole(roles, ROUTE_HANDLER_ID);
    addUniqueRole(roles, API_ROUTE_ID);
  }
  if (isPagesApiRoutePath(normalized)) addUniqueRole(roles, API_ROUTE_ID);
  if (isNextAppPagePath(normalized) || isPagesRouterPagePath(normalized)) addUniqueRole(roles, "page");
  if (isFixturePath(normalized)) addUniqueRole(roles, "fixture");
  if (isTypePath(normalized)) addUniqueRole(roles, "type");
  if (hasPathSegment(normalized, "state") || hasPathSegment(normalized, "stores") || isStateSource(source)) {
    addUniqueRole(roles, "state");
  }

  if (roles.length === 0) {
    roles.push("unknown");
  }

  return roles;
}



function inferPrimaryRole(
  roles: FileRole[],
  signals: FileClassificationSignal[],
): FileRole {
  const priority: FileRole[] = [
    ROUTE_HANDLER_ID,
    API_ROUTE_ID,
    "page",
    "layout",
    "test",
    "fixture",
    "state",
    "type",
    "hook",
    COMPONENT_TEXT,
    "service",
    "config",
    "style",
    "asset",
    "script",
    "unknown",
  ];

  for (const role of priority) {
    if (roles.includes(role)) return role;
  }

  const confirmedSignal = signals.find((signal) => signal.confidence === "confirmed");
  return confirmedSignal?.role ?? roles[0] ?? "unknown";
}



function inferRuntimeFromSignals(
  filePath: string,
  source: string,
  signals: FileClassificationSignal[],
): FileRuntime {
  const normalizedPath = normalizePath(filePath);
  const normalizedSource = normalizeRoleDetectorSource(source).trimStart();
  const roles = inferRolesFromSignals(filePath, source, signals);

  if (/^src\/app\/layout\.[cm]?[jt]sx?$|^app\/layout\.[cm]?[jt]sx?$/.test(normalizedPath)) {
    return "server";
  }

  if (/^src\/app\/(?:.*\/)?page\.[cm]?[jt]sx?$|^app\/(?:.*\/)?page\.[cm]?[jt]sx?$/.test(normalizedPath)) {
    return "server";
  }

  if (/^src\/app\/.*\/route\.[cm]?[jt]s$|^app\/.*\/route\.[cm]?[jt]s$/.test(normalizedPath)) {
    return "server";
  }

  if (/middleware\.[cm]?[jt]s$/.test(normalizedPath)) {
    return "edge";
  }

  if (/^["']use server["'];?/.test(normalizedSource)) {
    return "server";
  }

  if (/^["']use client["'];?/.test(normalizedSource)) {
    return "client";
  }

  if (
    normalizedPath.startsWith("public/") ||
    normalizedPath.includes("/public/") ||
    /\.(css|scss|sass|less)$/i.test(normalizedPath)
  ) {
    return "client";
  }

  if (roles.includes(ROUTE_HANDLER_ID) || roles.includes(API_ROUTE_ID)) {
    return "server";
  }

  if (roles.includes("service")) {
    return "server";
  }

  // Important: plain reusable React components are not automatically client.
  // They become client only with "use client".
  if (roles.includes(COMPONENT_TEXT)) {
    return "shared";
  }

  const runtimes = signals
    .map((signal) => signal.runtime)
    .filter((runtime): runtime is FileRuntime => Boolean(runtime));

  if (runtimes.includes("edge")) return "edge";
  if (runtimes.includes("server")) return "server";
  if (runtimes.includes("client")) return "client";

  return "shared";
}



function inferLayerFromSignals(
  filePath: string,
  signals: FileClassificationSignal[],
): FileLayer {
  const pathLayer = inferFileLayer(filePath);
  if (pathLayer !== "unknown") return pathLayer;

  const roles = signals.map((signal) => signal.role);

  if (roles.includes("test") || roles.includes("fixture")) return "tests";
  if (roles.includes("page") || roles.includes("layout") || roles.includes(ROUTE_HANDLER_ID)) return "app";
  if (roles.includes(API_ROUTE_ID)) return "server";
  if (roles.includes(COMPONENT_TEXT)) return COMPONENTS_TEXT;
  if (roles.includes("hook")) return "hooks";
  if (roles.includes("service")) return "services";
  if (roles.includes("state")) return "state";
  if (roles.includes("type")) return "types";
  if (roles.includes("config")) return "config";
  if (roles.includes("asset")) return "public";
  if (roles.includes("script")) return "scripts";

  const signalLayer = signals.find((signal) => signal.layer)?.layer;
  return signalLayer ?? "unknown";
}



function inferLanguage(filePath: string): FileLanguage {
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

function buildClassificationReasons(
  signals: FileClassificationSignal[],
  inferred: {
    primaryRole: FileRole;
    runtime: FileRuntime;
    layer: FileLayer;
    language: FileLanguage;
  },
): FileClassificationReason[] {
  const reasons: FileClassificationReason[] = signals.map((signal) => ({
    kind: "signal",
    message: signal.reason,
    confidence: signal.confidence,
    evidence: signal.matchedText,
  }));

  reasons.push({
    kind: "inference",
    message: `Classified as role=${inferred.primaryRole}, runtime=${inferred.runtime}, layer=${inferred.layer}, language=${inferred.language}.`,
    confidence: signals.length > 0 ? "likely" : POSSIBLE_TEXT,
    evidence: "role-detectors",
  });

  return reasons;
}
