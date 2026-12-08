const TYPESCRIPT_REACT_TEXT = "typescript-react";
const JAVASCRIPT_REACT_TEXT = "javascript-react";
const ROUTE_HANDLER_ID = "route_handler";
const COMPONENTS_TEXT = "components";
const TYPESCRIPT_TEXT = "typescript";
const JAVASCRIPT_TEXT = "javascript";
const COMPONENT_TEXT = "component";
const API_ROUTE_ID = "api_route";
const CONFIRMED_TEXT = "confirmed";
const INFERENCE_TEXT = "inference";
const FEATURES_TEXT = "features";
const SERVICES_TEXT = "services";
const MARKDOWN_TEXT = "markdown";
const FALLBACK_TEXT = "fallback";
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
const THRESHOLD_240 = 240;

const POSSIBLE_TEXT = "possible";
export type FileRole =
  | "page"
  | "layout"
  | "component"
  | "hook"
  | "service"
  | "api_route"
  | "route_handler"
  | "state"
  | "type"
  | "config"
  | "test"
  | "fixture"
  | "style"
  | "asset"
  | "script"
  | "unknown";

export type FileLayer =
  | "app"
  | "pages"
  | "components"
  | "features"
  | "hooks"
  | "services"
  | "lib"
  | "server"
  | "client"
  | "shared"
  | "state"
  | "types"
  | "config"
  | "tests"
  | "public"
  | "scripts"
  | "unknown";

export type FileRuntime =
  | "client"
  | "server"
  | "edge"
  | "shared"
  | "unknown";

export type FileLanguage =
  | "typescript"
  | "typescript-react"
  | "javascript"
  | "javascript-react"
  | "json"
  | "markdown"
  | "css"
  | "html"
  | "yaml"
  | "text"
  | "unknown";

export type FileClassificationConfidence =
  | "confirmed"
  | "likely"
  | "possible";

export type FileClassificationSignalSource =
  | "path"
  | "source"
  | "parser"
  | "detector"
  | "manual"
  | "unknown";

export type FileClassificationReasonKind =
  | "signal"
  | "inference"
  | "fallback"
  | "override"
  | "unknown";

export type FileClassificationSignal = {
  role: FileRole;
  layer?: FileLayer;
  runtime?: FileRuntime;
  language?: FileLanguage;
  source: FileClassificationSignalSource;
  confidence: FileClassificationConfidence;
  filePath: string;
  line: number;
  column: number;
  reason: string;
  matchedText: string;
};

export type FileClassificationReason = {
  kind: FileClassificationReasonKind;
  message: string;
  confidence: FileClassificationConfidence;
  evidence?: string;
};

export type FileClassification = {
  filePath: string;
  roles: FileRole[];
  primaryRole: FileRole;
  layer: FileLayer;
  runtime: FileRuntime;
  language: FileLanguage;
  confidence: FileClassificationConfidence;
  signals: FileClassificationSignal[];
  reasons: FileClassificationReason[];
};

export type FileClassificationInput = {
  filePath: string;
  source?: string;
  content?: string;
  extension?: string;
  roles?: FileRole[];
  primaryRole?: FileRole;
  layer?: FileLayer;
  runtime?: FileRuntime;
  language?: FileLanguage;
  confidence?: FileClassificationConfidence;
  signals?: FileClassificationSignal[];
  reasons?: FileClassificationReason[];
};

export type FileClassificationSummary = {
  totalFiles: number;
  byRole: Record<FileRole, number>;
  byLayer: Record<FileLayer, number>;
  byRuntime: Record<FileRuntime, number>;
  byLanguage: Record<FileLanguage, number>;
  clientFiles: number;
  serverFiles: number;
  sharedFiles: number;
  testFiles: number;
  configFiles: number;
  unknownFiles: number;
};

export type FileClassificationFilter = {
  roles?: FileRole[];
  layers?: FileLayer[];
  runtimes?: FileRuntime[];
  languages?: FileLanguage[];
  includeUnknown?: boolean;
};

export const FILE_CLASSIFICATION_ROLES: FileRole[] = [
  "page",
  "layout",
  COMPONENT_TEXT,
  "hook",
  "service",
  API_ROUTE_ID,
  ROUTE_HANDLER_ID,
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

export const FILE_CLASSIFICATION_LAYERS: FileLayer[] = [
  "app",
  "pages",
  COMPONENTS_TEXT,
  FEATURES_TEXT,
  "hooks",
  SERVICES_TEXT,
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

export const FILE_CLASSIFICATION_RUNTIMES: FileRuntime[] = [
  "client",
  "server",
  "edge",
  "shared",
  "unknown",
];

export const FILE_CLASSIFICATION_LANGUAGES: FileLanguage[] = [
  TYPESCRIPT_TEXT,
  TYPESCRIPT_REACT_TEXT,
  JAVASCRIPT_TEXT,
  JAVASCRIPT_REACT_TEXT,
  "json",
  MARKDOWN_TEXT,
  "css",
  "html",
  "yaml",
  "text",
  "unknown",
];

export const FILE_CLASSIFICATION_CONFIDENCES: FileClassificationConfidence[] = [
  CONFIRMED_TEXT,
  "likely",
  POSSIBLE_TEXT,
];

export function createFileClassification(
  input: FileClassificationInput,
): FileClassification {
  const filePath = normalizePath(input.filePath);
  const language = input.language ?? inferLanguageFromFilePath(filePath);
  const roles = normalizeRoles(input.roles ?? [input.primaryRole ?? "unknown"]);
  const primaryRole = input.primaryRole ?? getPrimaryRole(roles);
  const layer = input.layer ?? inferLayerFromFilePath(filePath);
  const runtime =
    input.runtime ??
    inferRuntimeFromFilePathAndSource(filePath, input.source ?? input.content ?? "");

  const signals = dedupeFileClassificationSignals(
    input.signals ?? [],
  ).sort(compareFileClassificationSignals);

  const confidence =
    input.confidence ?? inferClassificationConfidence(signals, primaryRole);

  return {
    filePath,
    roles,
    primaryRole,
    layer,
    runtime,
    language,
    confidence,
    signals,
    reasons: normalizeReasons([
      ...(input.reasons ?? []),
      ...buildDefaultReasons({
        primaryRole,
        layer,
        runtime,
        language,
        confidence,
        signals,
      }),
    ]),
  };
}

export function createUnknownFileClassification(
  filePath: string,
): FileClassification {
  return createFileClassification({
    filePath,
    primaryRole: "unknown",
    roles: ["unknown"],
    layer: "unknown",
    runtime: "unknown",
    language: inferLanguageFromFilePath(filePath),
    confidence: POSSIBLE_TEXT,
    reasons: [
      {
        kind: FALLBACK_TEXT,
        message: "No strong classification signal was found.",
        confidence: POSSIBLE_TEXT,
        evidence: "unknown-classification",
      },
    ],
  });
}

export function summarizeFileClassifications(
  classifications: FileClassification[],
): FileClassificationSummary {
  const byRole = createRoleCountRecord();
  const byLayer = createLayerCountRecord();
  const byRuntime = createRuntimeCountRecord();
  const byLanguage = createLanguageCountRecord();

  for (const classification of classifications) {
    byRole[classification.primaryRole] += 1;
    byLayer[classification.layer] += 1;
    byRuntime[classification.runtime] += 1;
    byLanguage[classification.language] += 1;
  }

  return {
    totalFiles: classifications.length,
    byRole,
    byLayer,
    byRuntime,
    byLanguage,
    clientFiles: classifications.filter((item) => item.runtime === "client").length,
    serverFiles: classifications.filter((item) =>
      ["server", "edge"].includes(item.runtime),
    ).length,
    sharedFiles: classifications.filter((item) => item.runtime === "shared").length,
    testFiles: classifications.filter((item) => item.roles.includes("test")).length,
    configFiles: classifications.filter((item) => item.roles.includes("config"))
      .length,
    unknownFiles: classifications.filter((item) => item.primaryRole === "unknown")
      .length,
  };
}

export function filterFileClassifications(
  classifications: FileClassification[],
  filter: FileClassificationFilter = {},
): FileClassification[] {
  return classifications.filter((classification) => {
    if (
      filter.roles?.length &&
      !filter.roles.some((role) => classification.roles.includes(role))
    ) {
      return false;
    }

    if (filter.layers?.length && !filter.layers.includes(classification.layer)) {
      return false;
    }

    if (
      filter.runtimes?.length &&
      !filter.runtimes.includes(classification.runtime)
    ) {
      return false;
    }

    if (
      filter.languages?.length &&
      !filter.languages.includes(classification.language)
    ) {
      return false;
    }

    if (
      filter.includeUnknown !== true &&
      classification.primaryRole === "unknown"
    ) {
      return false;
    }

    return true;
  });
}

export function hasFileRole(
  classification: FileClassification,
  role: FileRole,
): boolean {
  return classification.roles.includes(role);
}

export function isUiClassification(
  classification: FileClassification,
): boolean {
  return classification.roles.some((role) =>
    ["page", "layout", COMPONENT_TEXT, "style"].includes(role),
  );
}

export function isApiClassification(
  classification: FileClassification,
): boolean {
  return classification.roles.some((role) =>
    [API_ROUTE_ID, ROUTE_HANDLER_ID].includes(role),
  );
}

export function isTestClassification(
  classification: FileClassification,
): boolean {
  return classification.roles.includes("test");
}

export function isConfigClassification(
  classification: FileClassification,
): boolean {
  return classification.roles.includes("config");
}

export function isSourceClassification(
  classification: FileClassification,
): boolean {
  return [
    TYPESCRIPT_TEXT,
    TYPESCRIPT_REACT_TEXT,
    JAVASCRIPT_TEXT,
    JAVASCRIPT_REACT_TEXT,
  ].includes(classification.language);
}

export function normalizeFileClassificationSignal(
  signal: FileClassificationSignal,
): FileClassificationSignal {
  return {
    role: normalizeFileRole(signal.role),
    layer: signal.layer ? normalizeFileLayer(signal.layer) : undefined,
    runtime: signal.runtime ? normalizeFileRuntime(signal.runtime) : undefined,
    language: signal.language
      ? normalizeFileLanguage(signal.language)
      : undefined,
    source: normalizeSignalSource(signal.source),
    confidence: normalizeConfidence(signal.confidence),
    filePath: normalizePath(signal.filePath),
    line: normalizePositiveInteger(signal.line, 1),
    column: normalizePositiveInteger(signal.column, 1),
    reason: normalizeText(signal.reason),
    matchedText: normalizeText(signal.matchedText).slice(0, THRESHOLD_240),
  };
}

export function dedupeFileClassificationSignals(
  signals: FileClassificationSignal[],
): FileClassificationSignal[] {
  const seen = new Set<string>();
  const output: FileClassificationSignal[] = [];

  for (const rawSignal of signals) {
    const signal = normalizeFileClassificationSignal(rawSignal);
    const key = [
      signal.role,
      signal.layer ?? "",
      signal.runtime ?? "",
      signal.language ?? "",
      signal.source,
      signal.confidence,
      signal.filePath,
      signal.line,
      signal.column,
      signal.matchedText,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(signal);
  }

  return output;
}

export function compareFileClassificationSignals(
  left: FileClassificationSignal,
  right: FileClassificationSignal,
): number {
  return (
    confidenceRank(right.confidence) - confidenceRank(left.confidence) ||
    roleRank(right.role) - roleRank(left.role) ||
    left.filePath.localeCompare(right.filePath) ||
    left.line - right.line ||
    left.column - right.column ||
    left.role.localeCompare(right.role)
  );
}

export function inferLanguageFromFilePath(filePath: string): FileLanguage {
  const normalizedPath = normalizePath(filePath);

  if (/\.tsx$/i.test(normalizedPath)) return TYPESCRIPT_REACT_TEXT;
  if (/\.ts$/i.test(normalizedPath)) return TYPESCRIPT_TEXT;
  if (/\.jsx$/i.test(normalizedPath)) return JAVASCRIPT_REACT_TEXT;
  if (/\.(js|mjs|cjs)$/i.test(normalizedPath)) return JAVASCRIPT_TEXT;
  if (/\.jsonc?$/i.test(normalizedPath)) return "json";
  if (/\.mdx?$/i.test(normalizedPath)) return MARKDOWN_TEXT;
  if (/\.(css|scss|sass|less)$/i.test(normalizedPath)) return "css";
  if (/\.html$/i.test(normalizedPath)) return "html";
  if (/\.(yml|yaml)$/i.test(normalizedPath)) return "yaml";
  if (/\.txt$/i.test(normalizedPath)) return "text";

  return "unknown";
}

export function inferLayerFromFilePath(filePath: string): FileLayer {
  const normalizedPath = normalizePath(filePath);

  if (/(^|\/)app\//i.test(normalizedPath)) return "app";
  if (/(^|\/)pages\//i.test(normalizedPath)) return "pages";
  if (/(^|\/)(components?|ui)\//i.test(normalizedPath)) return COMPONENTS_TEXT;
  if (/(^|\/)features?\//i.test(normalizedPath)) return FEATURES_TEXT;
  if (/(^|\/)hooks?\//i.test(normalizedPath)) return "hooks";
  if (/(^|\/)services?\//i.test(normalizedPath)) return SERVICES_TEXT;
  if (/(^|\/)lib\//i.test(normalizedPath)) return "lib";
  if (/(^|\/)server\//i.test(normalizedPath)) return "server";
  if (/(^|\/)client\//i.test(normalizedPath)) return "client";
  if (/(^|\/)shared\//i.test(normalizedPath)) return "shared";
  if (/(^|\/)(state|stores?)\//i.test(normalizedPath)) return "state";
  if (/(^|\/)types?\//i.test(normalizedPath)) return "types";
  if (/(^|\/)(config|configs)\//i.test(normalizedPath)) return "config";
  if (/(^|\/)(tests?|__tests__|e2e|cypress|playwright)\//i.test(normalizedPath)) {
    return "tests";
  }
  if (/(^|\/)public\//i.test(normalizedPath)) return "public";
  if (/(^|\/)(scripts?|bin|tools?)\//i.test(normalizedPath)) return "scripts";

  return "unknown";
}

export function inferRuntimeFromFilePathAndSource(
  filePath: string,
  source = "",
): FileRuntime {
  const normalizedPath = normalizePath(filePath);

  if (
    /\.client\.(ts|tsx|js|jsx)$/i.test(normalizedPath) ||
    /^\s*["'`]use client["'`]/m.test(source)
  ) {
    return "client";
  }

  if (
    /\.server\.(ts|tsx|js|jsx)$/i.test(normalizedPath) ||
    /^\s*["'`]use server["'`]/m.test(source)
  ) {
    return "server";
  }

  if (/(^|\/)middleware\.(ts|js)$/i.test(normalizedPath)) {
    return "edge";
  }

  if (/(^|\/)(src\/)?app\/.*\/route\.(ts|js)$/i.test(normalizedPath)) {
    return "server";
  }

  if (/(^|\/)(src\/)?pages\/api\//i.test(normalizedPath)) {
    return "server";
  }

  if (/(^|\/)(src\/)?app\//i.test(normalizedPath)) {
    return "server";
  }

  if (/\.(css|scss|sass|less)$/i.test(normalizedPath)) {
    return "client";
  }

  return "shared";
}

export function normalizeFileRole(
  value: unknown,
  fallback: FileRole = "unknown",
): FileRole {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return FILE_CLASSIFICATION_ROLES.includes(normalized as FileRole)
    ? (normalized as FileRole)
    : fallback;
}

export function normalizeFileLayer(
  value: unknown,
  fallback: FileLayer = "unknown",
): FileLayer {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return FILE_CLASSIFICATION_LAYERS.includes(normalized as FileLayer)
    ? (normalized as FileLayer)
    : fallback;
}

export function normalizeFileRuntime(
  value: unknown,
  fallback: FileRuntime = "unknown",
): FileRuntime {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return FILE_CLASSIFICATION_RUNTIMES.includes(normalized as FileRuntime)
    ? (normalized as FileRuntime)
    : fallback;
}

export function normalizeFileLanguage(
  value: unknown,
  fallback: FileLanguage = "unknown",
): FileLanguage {
  if (typeof value !== "string") {
    return fallback;
  }

  const normalized = value.trim().toLowerCase().replace(/[-\s]+/g, "_");

  return FILE_CLASSIFICATION_LANGUAGES.includes(normalized as FileLanguage)
    ? (normalized as FileLanguage)
    : fallback;
}

export function normalizeConfidence(
  value: unknown,
  fallback: FileClassificationConfidence = POSSIBLE_TEXT,
): FileClassificationConfidence {
  if (
    typeof value === "string" &&
    FILE_CLASSIFICATION_CONFIDENCES.includes(
      value as FileClassificationConfidence,
    )
  ) {
    return value as FileClassificationConfidence;
  }

  return fallback;
}

function getPrimaryRole(roles: FileRole[]): FileRole {
  return normalizeRoles(roles).sort(
    (left, right) => roleRank(right) - roleRank(left),
  )[0] ?? "unknown";
}

function normalizeRoles(roles: FileRole[]): FileRole[] {
  const normalized = [...new Set(roles.map((role) => normalizeFileRole(role)))];

  return normalized.length > 0 ? normalized : ["unknown"];
}

function inferClassificationConfidence(
  signals: FileClassificationSignal[],
  primaryRole: FileRole,
): FileClassificationConfidence {
  if (primaryRole === "unknown") {
    return POSSIBLE_TEXT;
  }

  if (signals.some((signal) => signal.confidence === CONFIRMED_TEXT)) {
    return CONFIRMED_TEXT;
  }

  if (signals.some((signal) => signal.confidence === "likely")) {
    return "likely";
  }

  return POSSIBLE_TEXT;
}

function buildDefaultReasons(input: {
  primaryRole: FileRole;
  layer: FileLayer;
  runtime: FileRuntime;
  language: FileLanguage;
  confidence: FileClassificationConfidence;
  signals: FileClassificationSignal[];
}): FileClassificationReason[] {
  if (input.signals.length === 0) {
    return [
      {
        kind: FALLBACK_TEXT,
        message: `No strong signal found. Inferred role=${input.primaryRole}, layer=${input.layer}, runtime=${input.runtime}, language=${input.language}.`,
        confidence: input.confidence,
        evidence: "classification-fallback",
      },
    ];
  }

  return [
    {
      kind: INFERENCE_TEXT,
      message: `Classified as role=${input.primaryRole}, layer=${input.layer}, runtime=${input.runtime}, language=${input.language}.`,
      confidence: input.confidence,
      evidence: "classification-signals",
    },
  ];
}

function normalizeReasons(
  reasons: FileClassificationReason[],
): FileClassificationReason[] {
  const seen = new Set<string>();
  const output: FileClassificationReason[] = [];

  for (const reason of reasons) {
    const normalizedReason: FileClassificationReason = {
      kind: normalizeReasonKind(reason.kind),
      message: normalizeText(reason.message),
      confidence: normalizeConfidence(reason.confidence),
      evidence:
        reason.evidence === undefined
          ? undefined
          : normalizeText(reason.evidence).slice(0, THRESHOLD_240),
    };

    const key = [
      normalizedReason.kind,
      normalizedReason.message,
      normalizedReason.confidence,
      normalizedReason.evidence ?? "",
    ].join(":");

    if (seen.has(key) || !normalizedReason.message) {
      continue;
    }

    seen.add(key);
    output.push(normalizedReason);
  }

  return output;
}

function normalizeSignalSource(
  value: unknown,
): FileClassificationSignalSource {
  if (
    typeof value === "string" &&
    ["path", "source", "parser", "detector", "manual", "unknown"].includes(value)
  ) {
    return value as FileClassificationSignalSource;
  }

  return "unknown";
}

function normalizeReasonKind(value: unknown): FileClassificationReasonKind {
  if (
    typeof value === "string" &&
    ["signal", INFERENCE_TEXT, FALLBACK_TEXT, "override", "unknown"].includes(value)
  ) {
    return value as FileClassificationReasonKind;
  }

  return "unknown";
}

function createRoleCountRecord(): Record<FileRole, number> {
  return Object.fromEntries(
    FILE_CLASSIFICATION_ROLES.map((role) => [role, 0]),
  ) as Record<FileRole, number>;
}

function createLayerCountRecord(): Record<FileLayer, number> {
  return Object.fromEntries(
    FILE_CLASSIFICATION_LAYERS.map((layer) => [layer, 0]),
  ) as Record<FileLayer, number>;
}

function createRuntimeCountRecord(): Record<FileRuntime, number> {
  return Object.fromEntries(
    FILE_CLASSIFICATION_RUNTIMES.map((runtime) => [runtime, 0]),
  ) as Record<FileRuntime, number>;
}

function createLanguageCountRecord(): Record<FileLanguage, number> {
  return Object.fromEntries(
    FILE_CLASSIFICATION_LANGUAGES.map((language) => [language, 0]),
  ) as Record<FileLanguage, number>;
}

function roleRank(role: FileRole): number {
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

function confidenceRank(confidence: FileClassificationConfidence): number {
  const rank: Record<FileClassificationConfidence, number> = {
    confirmed: 3,
    likely: 2,
    possible: 1,
  };

  return rank[confidence];
}

function normalizePositiveInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.floor(value));
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}

export type ClassifiedFile = FileClassification & {
  filePath: string;
  relativePath?: string;
  source?: string;
};
