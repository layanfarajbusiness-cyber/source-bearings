const MODERATE_TEXT = "moderate";
const CRITICAL_TEXT = "critical";

export type NpmAuditSeverity =
  | "info"
  | "low"
  | "moderate"
  | "high"
  | "critical";

export type ParsedNpmAuditAdvisory = {
  packageName: string;
  severity: NpmAuditSeverity;
  title: string;
  url?: string;
  range?: string;
  vulnerableVersions?: string;
  patchedVersions?: string;
  via: string[];
  effects: string[];
  nodes: string[];
  isDirect: boolean;
  fixAvailable: boolean;
  fixName?: string;
  fixVersion?: string;
  isBreakingFix?: boolean;
};

export type ParsedNpmAuditResult = {
  auditReportVersion?: number;
  advisories: ParsedNpmAuditAdvisory[];
  summary: ParsedNpmAuditSummary;
};

export type ParsedNpmAuditSummary = {
  total: number;
  info: number;
  low: number;
  moderate: number;
  high: number;
  critical: number;
  direct: number;
  transitive: number;
  fixable: number;
  breakingFixes: number;
};

type UnknownRecord = Record<string, unknown>;

export function parseNpmAuditJson(
  input: string | unknown,
): ParsedNpmAuditResult {
  const json = typeof input === "string" ? safeJsonParse(input) : input;

  if (!isRecord(json)) {
    return createEmptyResult();
  }

  const auditReportVersion = numberOrUndefined(json.auditReportVersion);

  if (isRecord(json.vulnerabilities)) {
    return parseNpmAuditV2(json, auditReportVersion);
  }

  if (isRecord(json.advisories)) {
    return parseNpmAuditV1(json, auditReportVersion);
  }

  return createEmptyResult(auditReportVersion);
}

export function parseNpmAuditV2(
  json: UnknownRecord,
  auditReportVersion?: number,
): ParsedNpmAuditResult {
  const vulnerabilities = isRecord(json.vulnerabilities)
    ? json.vulnerabilities
    : {};

  const advisories = Object.entries(vulnerabilities)
    .map(([packageName, value]) =>
      parseNpmAuditV2Vulnerability(packageName, value),
    )
    .filter((item): item is ParsedNpmAuditAdvisory => Boolean(item))
    .sort(sortAdvisories);

  return {
    auditReportVersion,
    advisories,
    summary: buildNpmAuditSummary(advisories),
  };
}

export function parseNpmAuditV1(
  json: UnknownRecord,
  auditReportVersion?: number,
): ParsedNpmAuditResult {
  const advisoriesRecord = isRecord(json.advisories) ? json.advisories : {};

  const advisories = Object.entries(advisoriesRecord)
    .map(([packageName, value]) => parseNpmAuditV1Advisory(packageName, value))
    .filter((item): item is ParsedNpmAuditAdvisory => Boolean(item))
    .sort(sortAdvisories);

  return {
    auditReportVersion,
    advisories,
    summary: buildNpmAuditSummary(advisories),
  };
}

export function parseNpmAuditV2Vulnerability(
  packageName: string,
  value: unknown,
): ParsedNpmAuditAdvisory | null {
  if (!isRecord(value)) {
    return null;
  }

  const viaItems = arrayOfUnknown(value.via);
  const viaObjects = viaItems.filter(isRecord);
  const viaStrings = viaItems.filter(
    (item): item is string => typeof item === "string",
  );

  const strongestVia = viaObjects
    .map(parseViaObject)
    .sort((a, b) => severityScore(b.severity) - severityScore(a.severity))[0];

  const severity = normalizeSeverity(
    stringOrUndefined(value.severity) ?? strongestVia?.severity ?? "info",
  );

  const fix = parseFixAvailable(value.fixAvailable);

  return {
    packageName,
    severity,
    title: strongestVia?.title ?? `Vulnerability in ${packageName}`,
    url: strongestVia?.url,
    range: stringOrUndefined(value.range),
    vulnerableVersions: strongestVia?.range,
    patchedVersions: strongestVia?.patchedVersions,
    via: [
      ...viaObjects.map((item) => parseViaObject(item).title),
      ...viaStrings,
    ].filter(Boolean),
    effects: arrayOfStrings(value.effects),
    nodes: arrayOfStrings(value.nodes),
    isDirect: Boolean(value.isDirect),
    fixAvailable: fix.fixAvailable,
    fixName: fix.name,
    fixVersion: fix.version,
    isBreakingFix: fix.isBreaking,
  };
}

export function parseNpmAuditV1Advisory(
  fallbackPackageName: string,
  value: unknown,
): ParsedNpmAuditAdvisory | null {
  if (!isRecord(value)) {
    return null;
  }

  const packageName =
    stringOrUndefined(value.module_name) ??
    stringOrUndefined(value.name) ??
    fallbackPackageName;

  return {
    packageName,
    severity: normalizeSeverity(stringOrUndefined(value.severity) ?? "info"),
    title:
      stringOrUndefined(value.title) ??
      stringOrUndefined(value.overview) ??
      `Vulnerability in ${packageName}`,
    url: stringOrUndefined(value.url),
    range: stringOrUndefined(value.range),
    vulnerableVersions: stringOrUndefined(value.vulnerable_versions),
    patchedVersions: stringOrUndefined(value.patched_versions),
    via: [
      stringOrUndefined(value.title) ??
        stringOrUndefined(value.overview) ??
        `Vulnerability in ${packageName}`,
    ],
    effects: [],
    nodes: arrayOfStrings(value.findings).flatMap((item) => item),
    isDirect: false,
    fixAvailable: Boolean(value.fix_available),
  };
}

export function buildNpmAuditSummary(
  advisories: ParsedNpmAuditAdvisory[],
): ParsedNpmAuditSummary {
  return {
    total: advisories.length,
    info: advisories.filter((item) => item.severity === "info").length,
    low: advisories.filter((item) => item.severity === "low").length,
    moderate: advisories.filter((item) => item.severity === MODERATE_TEXT).length,
    high: advisories.filter((item) => item.severity === "high").length,
    critical: advisories.filter((item) => item.severity === CRITICAL_TEXT).length,
    direct: advisories.filter((item) => item.isDirect).length,
    transitive: advisories.filter((item) => !item.isDirect).length,
    fixable: advisories.filter((item) => item.fixAvailable).length,
    breakingFixes: advisories.filter((item) => item.isBreakingFix).length,
  };
}

export function normalizeSeverity(input: string): NpmAuditSeverity {
  const value = input.toLowerCase();

  if (
    value === "info" ||
    value === "low" ||
    value === MODERATE_TEXT ||
    value === "high" ||
    value === CRITICAL_TEXT
  ) {
    return value;
  }

  return "info";
}

export function severityScore(severity: NpmAuditSeverity): number {
  switch (severity) {
    case CRITICAL_TEXT:
      return 5;
    case "high":
      return 4;
    case MODERATE_TEXT:
      return 3;
    case "low":
      return 2;
    case "info":
      return 1;
  }
}

export function hasLaunchBlockingDependencyRisk(
  result: ParsedNpmAuditResult,
): boolean {
  return result.advisories.some(
    (advisory) =>
      advisory.severity === CRITICAL_TEXT ||
      (advisory.severity === "high" && advisory.isDirect),
  );
}

function parseViaObject(value: UnknownRecord): {
  title: string;
  severity: NpmAuditSeverity;
  url?: string;
  range?: string;
  patchedVersions?: string;
} {
  return {
    title:
      stringOrUndefined(value.title) ??
      stringOrUndefined(value.name) ??
      "Vulnerability advisory",
    severity: normalizeSeverity(stringOrUndefined(value.severity) ?? "info"),
    url: stringOrUndefined(value.url),
    range: stringOrUndefined(value.range),
    patchedVersions: stringOrUndefined(value.patched_versions),
  };
}

function parseFixAvailable(value: unknown): {
  fixAvailable: boolean;
  name?: string;
  version?: string;
  isBreaking?: boolean;
} {
  if (typeof value === "boolean") {
    return {
      fixAvailable: value,
    };
  }

  if (!isRecord(value)) {
    return {
      fixAvailable: false,
    };
  }

  return {
    fixAvailable: true,
    name: stringOrUndefined(value.name),
    version: stringOrUndefined(value.version),
    isBreaking: Boolean(value.isSemVerMajor),
  };
}

function createEmptyResult(auditReportVersion?: number): ParsedNpmAuditResult {
  return {
    auditReportVersion,
    advisories: [],
    summary: buildNpmAuditSummary([]),
  };
}

function sortAdvisories(
  a: ParsedNpmAuditAdvisory,
  b: ParsedNpmAuditAdvisory,
): number {
  return (
    severityScore(b.severity) - severityScore(a.severity) ||
    Number(b.isDirect) - Number(a.isDirect) ||
    a.packageName.localeCompare(b.packageName) ||
    a.title.localeCompare(b.title)
  );
}

function safeJsonParse(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function arrayOfUnknown(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function arrayOfStrings(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter((item): item is string => typeof item === "string");
}
