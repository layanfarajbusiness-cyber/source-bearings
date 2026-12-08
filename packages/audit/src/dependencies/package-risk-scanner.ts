import {
  hasLaunchBlockingDependencyRisk,
  parseNpmAuditJson,
  severityScore,
  type NpmAuditSeverity,
  type ParsedNpmAuditAdvisory,
  type ParsedNpmAuditResult,
} from "./npm-audit-parser";
const HIGH_DIRECT_VULNERABILITY_ID = "high_direct_vulnerability";
const BREAKING_SECURITY_FIX_ID = "breaking_security_fix";
const OPTIONALDEPENDENCY_TEXT = "optionalDependency";
const PEERDEPENDENCY_TEXT = "peerDependency";
const DEVDEPENDENCY_TEXT = "devDependency";
const DEPENDENCY_TEXT = "dependency";

const CRITICAL_TEXT = "critical";

export type PackageManifest = {
  path: string;
  content: string;
};

export type PackageDependencyKind =
  | "dependency"
  | "devDependency"
  | "peerDependency"
  | "optionalDependency"
  | "unknown";

export type PackageDependency = {
  packageName: string;
  versionRange: string;
  kind: PackageDependencyKind;
};

export type PackageRiskKind =
  | "known_vulnerability"
  | "critical_vulnerability"
  | "high_direct_vulnerability"
  | "breaking_security_fix"
  | "unfixable_vulnerability"
  | "risky_security_package";

export type PackageRisk = {
  kind: PackageRiskKind;
  launchBlocking?: undefined;
  packageName: string;
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
  direct: boolean;
  fixAvailable: boolean;
  breakingFix: boolean;
  title: string;
  line: number;
  text: string;
  reason: string;
  advisory?: ParsedNpmAuditAdvisory;
};

export type PackageRiskScanResult = {
  manifestPath: string;
  dependencies: PackageDependency[];
  audit: ParsedNpmAuditResult;
  risks: PackageRisk[];
  summary: PackageRiskSummary;
};

export type PackageRiskSummary = {
  dependencyCount: number;
  riskCount: number;
  criticalCount: number;
  highCount: number;
  warningCount: number;
  infoCount: number;
  launchBlockingCount: number;
  fixableCount: number;
  breakingFixCount: number;
};

const RISKY_SECURITY_PACKAGES = new Set([
  "jsonwebtoken",
  "express-jwt",
  "passport-jwt",
  "node-fetch",
  "axios",
  "lodash",
  "serialize-javascript",
  "yaml",
  "js-yaml",
  "minimist",
  "yargs-parser",
  "tar",
  "formidable",
  "multer",
  "busboy",
]);

export function scanPackageRisks(input: {
  manifest: PackageManifest;
  npmAuditJson?: string | unknown;
}): PackageRiskScanResult {
  const dependencies = parsePackageDependencies(input.manifest.content);
  const audit = parseNpmAuditJson(input.npmAuditJson ?? {});

  const auditRisks = audit.advisories.flatMap((advisory) =>
    buildRisksForAdvisory(advisory, input.manifest),
  );

  const packageSignalRisks = dependencies
    .filter((dependency) => RISKY_SECURITY_PACKAGES.has(dependency.packageName))
    .filter(
      (dependency) =>
        !auditRisks.some((risk) => risk.packageName === dependency.packageName),
    )
    .map((dependency) => createPackageSignalRisk(dependency, input.manifest));

  const risks = sortPackageRisks(
    dedupePackageRisks([...auditRisks, ...packageSignalRisks]),
  );

  return {
    manifestPath: input.manifest.path,
    dependencies,
    audit,
    risks,
    summary: buildPackageRiskSummary({
      dependencies,
      risks,
    }),
  };
}

export function parsePackageDependencies(
  packageJsonContent: string,
): PackageDependency[] {
  const parsed = safeJsonParse(packageJsonContent);

  if (!isRecord(parsed)) {
    return [];
  }

  const dependencies: PackageDependency[] = [
    ...dependenciesFromRecord(parsed.dependencies, DEPENDENCY_TEXT),
    ...dependenciesFromRecord(parsed.devDependencies, DEVDEPENDENCY_TEXT),
    ...dependenciesFromRecord(parsed.peerDependencies, PEERDEPENDENCY_TEXT),
    ...dependenciesFromRecord(
      parsed.optionalDependencies,
      OPTIONALDEPENDENCY_TEXT,
    ),
  ];

  return dedupeDependencies(dependencies).sort(
    (a, b) =>
      kindOrder(a.kind) - kindOrder(b.kind) ||
      a.packageName.localeCompare(b.packageName),
  );
}

export function buildRisksForAdvisory(
  advisory: ParsedNpmAuditAdvisory,
  manifest: PackageManifest,
): PackageRisk[] {
  const risks: PackageRisk[] = [];

  risks.push({
    kind: advisoryToRiskKind(advisory),
    launchBlocking: undefined,
    packageName: advisory.packageName,
    severity: mapAuditSeverity(advisory.severity, advisory.isDirect),
    confidence: "high",
    direct: advisory.isDirect,
    fixAvailable: advisory.fixAvailable,
    breakingFix: Boolean(advisory.isBreakingFix),
    title: advisory.title,
    line: findPackageLine(manifest.content, advisory.packageName),
    text: buildAdvisoryText(advisory),
    reason: buildAdvisoryReason(advisory),
    advisory,
  });

  if (advisory.isBreakingFix) {
    risks.push({
      kind: BREAKING_SECURITY_FIX_ID,
      launchBlocking: undefined,
      packageName: advisory.packageName,
      severity: advisory.severity === CRITICAL_TEXT ? "high" : "warning",
      confidence: "high",
      direct: advisory.isDirect,
      fixAvailable: advisory.fixAvailable,
      breakingFix: true,
      title: `Security fix for ${advisory.packageName} may be breaking`,
      line: findPackageLine(manifest.content, advisory.packageName),
      text: buildAdvisoryText(advisory),
      reason:
        "npm audit reports that the available security fix is a SemVer-major change. This needs careful upgrade testing, but it should not be ignored.",
      advisory,
    });
  }

  if (!advisory.fixAvailable) {
    risks.push({
      kind: "unfixable_vulnerability",
      launchBlocking: undefined,
      packageName: advisory.packageName,
      severity: advisory.severity === CRITICAL_TEXT ? "high" : "warning",
      confidence: "high",
      direct: advisory.isDirect,
      fixAvailable: false,
      breakingFix: false,
      title: `No automatic security fix available for ${advisory.packageName}`,
      line: findPackageLine(manifest.content, advisory.packageName),
      text: buildAdvisoryText(advisory),
      reason:
        "npm audit did not report an automatic fix. The dependency may need manual upgrade, replacement, patching, or risk acceptance.",
      advisory,
    });
  }

  return risks;
}

export function buildPackageRiskSummary(input: {
  dependencies: PackageDependency[];
  risks: PackageRisk[];
}): PackageRiskSummary {
  return {
    dependencyCount: input.dependencies.length,
    riskCount: input.risks.length,
    criticalCount: input.risks.filter((risk) => risk.severity === CRITICAL_TEXT)
      .length,
    highCount: input.risks.filter((risk) => risk.severity === "high").length,
    warningCount: input.risks.filter((risk) => risk.severity === "warning")
      .length,
    infoCount: input.risks.filter((risk) => risk.severity === "info").length,
    launchBlockingCount: input.risks.filter(isLaunchBlockingPackageRisk).length,
    fixableCount: input.risks.filter((risk) => risk.fixAvailable).length,
    breakingFixCount: input.risks.filter(
      (risk) => risk.kind === BREAKING_SECURITY_FIX_ID,
    ).length,
  };
}

export function isLaunchBlockingPackageRisk(risk: PackageRisk): boolean {
  return (
    risk.severity === CRITICAL_TEXT ||
    (risk.severity === "high" && risk.direct) ||
    risk.kind === HIGH_DIRECT_VULNERABILITY_ID
  );
}

export function packageAuditHasLaunchBlockingRisk(
  result: PackageRiskScanResult,
): boolean {
  return (
    result.summary.launchBlockingCount > 0 ||
    hasLaunchBlockingDependencyRisk(result.audit)
  );
}

export function findPackageLine(
  packageJsonContent: string,
  packageName: string,
): number {
  const lines = packageJsonContent.split(/\r?\n/);
  const escaped = escapeRegExp(packageName);
  const pattern = new RegExp(`"${escaped}"\\s*:`);

  const index = lines.findIndex((line) => pattern.test(line));

  return index === -1 ? 1 : index + 1;
}

export function mapAuditSeverity(
  severity: NpmAuditSeverity,
  direct: boolean,
): PackageRisk["severity"] {
  switch (severity) {
    case CRITICAL_TEXT:
      return CRITICAL_TEXT;

    case "high":
      return direct ? "high" : "warning";

    case "moderate":
      return "warning";

    case "low":
    case "info":
      return "info";
  }
}

function advisoryToRiskKind(advisory: ParsedNpmAuditAdvisory): PackageRiskKind {
  if (advisory.severity === CRITICAL_TEXT) {
    return "critical_vulnerability";
  }

  if (advisory.severity === "high" && advisory.isDirect) {
    return HIGH_DIRECT_VULNERABILITY_ID;
  }

  return "known_vulnerability";
}

function createPackageSignalRisk(
  dependency: PackageDependency,
  manifest: PackageManifest,
): PackageRisk {
  return {
    kind: "risky_security_package",
    launchBlocking: undefined,
    packageName: dependency.packageName,
    severity: "info",
    confidence: "low",
    direct: dependency.kind === DEPENDENCY_TEXT,
    fixAvailable: false,
    breakingFix: false,
    title: `Security-sensitive package present: ${dependency.packageName}`,
    line: findPackageLine(manifest.content, dependency.packageName),
    text: `"${dependency.packageName}": "${dependency.versionRange}"`,
    reason:
      "This package commonly appears in security-sensitive code paths. This is not a vulnerability by itself, but audit output should be reviewed when present.",
  };
}

function buildAdvisoryText(advisory: ParsedNpmAuditAdvisory): string {
  return [
    `${advisory.packageName}: ${advisory.title}`,
    advisory.range ? `Range: ${advisory.range}` : "",
    advisory.patchedVersions ? `Patched: ${advisory.patchedVersions}` : "",
    advisory.url ? `URL: ${advisory.url}` : "",
  ]
    .filter(Boolean)
    .join(" | ");
}

function buildAdvisoryReason(advisory: ParsedNpmAuditAdvisory): string {
  const directness = advisory.isDirect
    ? "This is a direct dependency."
    : "This is a transitive dependency.";

  const fix = advisory.fixAvailable
    ? advisory.isBreakingFix
      ? "A fix is available, but it may require a SemVer-major upgrade."
      : "A fix is available."
    : "No automatic fix is available.";

  return `${directness} npm audit reports ${advisory.severity} severity. ${fix}`;
}

function dependenciesFromRecord(
  value: unknown,
  kind: PackageDependencyKind,
): PackageDependency[] {
  if (!isRecord(value)) {
    return [];
  }

  return Object.entries(value)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .map(([packageName, versionRange]) => ({
      packageName,
      versionRange,
      kind,
    }));
}

function sortPackageRisks(risks: PackageRisk[]): PackageRisk[] {
  return [...risks].sort(
    (a, b) =>
      packageRiskSeverityScore(b.severity) -
        packageRiskSeverityScore(a.severity) ||
      Number(b.direct) - Number(a.direct) ||
      a.packageName.localeCompare(b.packageName) ||
      a.kind.localeCompare(b.kind),
  );
}

function dedupePackageRisks(risks: PackageRisk[]): PackageRisk[] {
  const seen = new Set<string>();
  const result: PackageRisk[] = [];

  for (const risk of risks) {
    const key = [
      risk.kind,
      risk.packageName,
      risk.severity,
      risk.line,
      risk.title,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(risk);
  }

  return result;
}

function packageRiskSeverityScore(severity: PackageRisk["severity"]): number {
  switch (severity) {
    case CRITICAL_TEXT:
      return 4;
    case "high":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
  }
}

function kindOrder(kind: PackageDependencyKind): number {
  switch (kind) {
    case DEPENDENCY_TEXT:
      return 1;
    case PEERDEPENDENCY_TEXT:
      return 2;
    case OPTIONALDEPENDENCY_TEXT:
      return 3;
    case DEVDEPENDENCY_TEXT:
      return 4;
    case "unknown":
      return 5;
  }
}

function dedupeDependencies(
  dependencies: PackageDependency[],
): PackageDependency[] {
  const seen = new Set<string>();
  const result: PackageDependency[] = [];

  for (const dependency of dependencies) {
    const key = `${dependency.kind}:${dependency.packageName}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(dependency);
  }

  return result;
}

function safeJsonParse(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
