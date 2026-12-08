import type {
  ParsedFileLanguage,
  ParsedFileRole,
} from "./parse-file";

const INCOMPLETE_TEXT = "incomplete";

export type ProjectFramework =
  | "next"
  | "react"
  | "vite"
  | "node"
  | "express"
  | "fastify"
  | "hono"
  | "astro"
  | "nuxt"
  | "sveltekit"
  | "remix"
  | "nestjs"
  | "unknown";

export type ProjectPackageManager =
  | "npm"
  | "pnpm"
  | "yarn"
  | "bun"
  | "deno"
  | "unknown";

export type ProjectArchitectureStyle =
  | "app-router"
  | "pages-router"
  | "feature-based"
  | "layer-based"
  | "flat"
  | "mixed"
  | "unknown";

export type ProjectRuntime =
  | "node"
  | "bun"
  | "deno"
  | "browser"
  | "edge"
  | "unknown";

export type ProjectBundler =
  | "vite"
  | "webpack"
  | "turbopack"
  | "rollup"
  | "esbuild"
  | "parcel"
  | "tsup"
  | "unknown";

export type ProjectTestRunner =
  | "vitest"
  | "jest"
  | "playwright"
  | "cypress"
  | "mocha"
  | "node-test"
  | "unknown";

export type ProjectStylingSystem =
  | "tailwind"
  | "css-modules"
  | "sass"
  | "styled-components"
  | "emotion"
  | "plain-css"
  | "unknown";

export type ProjectProfileStatus =
  | "healthy"
  | "incomplete"
  | "risky"
  | "weak-baseline"
  | "unknown";

export type ProjectProfileRiskLevel =
  | "low"
  | "medium"
  | "high";

export type ProjectProfileWarningSeverity =
  | "info"
  | "warning"
  | "error";

export type ProjectProfileWarningKind =
  | "missing-readme"
  | "missing-gitignore"
  | "missing-env-example"
  | "missing-tsconfig"
  | "missing-package-json"
  | "flat-structure"
  | "mixed-router-style"
  | "no-tests"
  | "many-config-files"
  | "unknown-framework"
  | "parse-errors"
  | "weak-typescript"
  | "weak-gitignore"
  | "env-risk"
  | "monorepo-risk"
  | "package-manager-conflict"
  | "unknown";

export type ProjectProfileWarning = {
  kind: ProjectProfileWarningKind;
  severity: ProjectProfileWarningSeverity;
  message: string;
  evidence: string[];
};

export type ProjectProfileMetrics = {
  totalFiles: number;
  parsedFiles: number;
  skippedFiles: number;
  errorFiles: number;
  totalLines: number;
  totalNonEmptyLines: number;
  sourceFileCount: number;
  componentFileCount: number;
  pageFileCount: number;
  apiRouteFileCount: number;
  serviceFileCount: number;
  stateFileCount: number;
  hookFileCount: number;
  configFileCount: number;
  testFileCount: number;
  importCount: number;
  exportCount: number;
  symbolCount: number;
  functionCount: number;
  componentCount: number;
  hookCount: number;
  typeShapeCount: number;
};

export type ProjectProfileRoots = {
  sourceRoots: string[];
  routeRoots: string[];
  componentRoots: string[];
  serviceRoots: string[];
  stateRoots: string[];
  hookRoots: string[];
  configRoots: string[];
  testRoots: string[];
};

export type ProjectProfileFiles = {
  configFiles: string[];
  testFiles: string[];
  packageJsonFiles: string[];
  tsconfigFiles: string[];
  readmeFiles: string[];
  gitignoreFiles: string[];
  envExampleFiles: string[];
  lockfiles: string[];
};

export type ProjectProfileFlags = {
  hasTypeScript: boolean;
  hasJavaScript: boolean;
  hasReact: boolean;
  hasNext: boolean;
  hasNextAppRouter: boolean;
  hasNextPagesRouter: boolean;
  hasTests: boolean;
  hasPackageJson: boolean;
  hasTsconfig: boolean;
  hasPathAliases: boolean;
  hasEnvExample: boolean;
  hasReadme: boolean;
  hasGitignore: boolean;
  hasEslintConfig: boolean;
  hasPrettierConfig: boolean;
  hasTailwindConfig: boolean;
  hasMonorepoSignals: boolean;
};

export type ProjectProfile = ProjectProfileRoots &
  ProjectProfileFiles &
  ProjectProfileFlags & {
    rootPath: string;
    status: ProjectProfileStatus;
    riskLevel: ProjectProfileRiskLevel;
    framework: ProjectFramework;
    frameworks: ProjectFramework[];
    runtime: ProjectRuntime;
    packageManager: ProjectPackageManager;
    packageManagers: ProjectPackageManager[];
    architectureStyle: ProjectArchitectureStyle;
    bundler: ProjectBundler;
    testRunners: ProjectTestRunner[];
    styling: ProjectStylingSystem[];
    languages: ParsedFileLanguage[];
    roles: ParsedFileRole[];
    metrics: ProjectProfileMetrics;
    warnings: ProjectProfileWarning[];
    summary: string;
  };

export type ProjectProfileSignalKind =
  | "file-path"
  | "package-json"
  | "config-file"
  | "lockfile"
  | "source-import"
  | "metadata"
  | "parser-summary"
  | "unknown";

export type ProjectProfileSignal = {
  kind: ProjectProfileSignalKind;
  name: string;
  weight: number;
  filePath: string;
  evidence: string;
};

export type ProjectProfileDetection = {
  profile: ProjectProfile;
  signals: ProjectProfileSignal[];
  confidence: "low" | "medium" | "high";
};

export type ProjectProfileSummary = {
  rootPath: string;
  status: ProjectProfileStatus;
  riskLevel: ProjectProfileRiskLevel;
  framework: ProjectFramework;
  packageManager: ProjectPackageManager;
  architectureStyle: ProjectArchitectureStyle;
  totalFiles: number;
  parsedFiles: number;
  warningCount: number;
  errorWarningCount: number;
};

export type BuildProjectProfileOptions = {
  rootPath?: string;
  minimumFilesForFlatStructureWarning?: number;
  includeSkippedFiles?: boolean;
};

export function createEmptyProjectProfile(
  rootPath = "",
): ProjectProfile {
  return {
    rootPath: normalizeProjectProfilePath(rootPath),
    status: "unknown",
    riskLevel: "low",
    framework: "unknown",
    frameworks: ["unknown"],
    runtime: "unknown",
    packageManager: "unknown",
    packageManagers: ["unknown"],
    architectureStyle: "unknown",
    bundler: "unknown",
    testRunners: [],
    styling: [],
    languages: [],
    roles: [],
    sourceRoots: [],
    routeRoots: [],
    componentRoots: [],
    serviceRoots: [],
    stateRoots: [],
    hookRoots: [],
    configRoots: [],
    testRoots: [],
    configFiles: [],
    testFiles: [],
    packageJsonFiles: [],
    tsconfigFiles: [],
    readmeFiles: [],
    gitignoreFiles: [],
    envExampleFiles: [],
    lockfiles: [],
    hasTypeScript: false,
    hasJavaScript: false,
    hasReact: false,
    hasNext: false,
    hasNextAppRouter: false,
    hasNextPagesRouter: false,
    hasTests: false,
    hasPackageJson: false,
    hasTsconfig: false,
    hasPathAliases: false,
    hasEnvExample: false,
    hasReadme: false,
    hasGitignore: false,
    hasEslintConfig: false,
    hasPrettierConfig: false,
    hasTailwindConfig: false,
    hasMonorepoSignals: false,
    metrics: createEmptyProjectProfileMetrics(),
    warnings: [],
    summary: "No project profile data available.",
  };
}

export function createEmptyProjectProfileMetrics(): ProjectProfileMetrics {
  return {
    totalFiles: 0,
    parsedFiles: 0,
    skippedFiles: 0,
    errorFiles: 0,
    totalLines: 0,
    totalNonEmptyLines: 0,
    sourceFileCount: 0,
    componentFileCount: 0,
    pageFileCount: 0,
    apiRouteFileCount: 0,
    serviceFileCount: 0,
    stateFileCount: 0,
    hookFileCount: 0,
    configFileCount: 0,
    testFileCount: 0,
    importCount: 0,
    exportCount: 0,
    symbolCount: 0,
    functionCount: 0,
    componentCount: 0,
    hookCount: 0,
    typeShapeCount: 0,
  };
}

export function summarizeProjectProfile(
  profile: ProjectProfile,
): ProjectProfileSummary {
  return {
    rootPath: profile.rootPath,
    status: profile.status,
    riskLevel: profile.riskLevel,
    framework: profile.framework,
    packageManager: profile.packageManager,
    architectureStyle: profile.architectureStyle,
    totalFiles: profile.metrics.totalFiles,
    parsedFiles: profile.metrics.parsedFiles,
    warningCount: profile.warnings.length,
    errorWarningCount: profile.warnings.filter(
      (warning) => warning.severity === "error",
    ).length,
  };
}

export function getProjectProfileWarningCount(
  profile: ProjectProfile,
  severity?: ProjectProfileWarningSeverity,
): number {
  if (!severity) {
    return profile.warnings.length;
  }

  return profile.warnings.filter((warning) => warning.severity === severity).length;
}

export function hasProjectProfileWarning(
  profile: ProjectProfile,
  kind: ProjectProfileWarningKind,
): boolean {
  return profile.warnings.some((warning) => warning.kind === kind);
}

export function getProjectProfileWarningsBySeverity(
  profile: ProjectProfile,
  severity: ProjectProfileWarningSeverity,
): ProjectProfileWarning[] {
  return profile.warnings.filter((warning) => warning.severity === severity);
}

export function getProjectProfileWarningsByKind(
  profile: ProjectProfile,
  kind: ProjectProfileWarningKind,
): ProjectProfileWarning[] {
  return profile.warnings.filter((warning) => warning.kind === kind);
}

export function inferProjectProfileStatus(
  profile: Pick<ProjectProfile, "warnings" | "hasPackageJson" | "metrics">,
): ProjectProfileStatus {
  if (profile.warnings.some((warning) => warning.severity === "error")) {
    return "risky";
  }

  if (!profile.hasPackageJson) {
    return INCOMPLETE_TEXT;
  }

  if (
    profile.warnings.some((warning) =>
      [
        "missing-gitignore",
        "missing-tsconfig",
        "no-tests",
        "weak-typescript",
        "package-manager-conflict",
      ].includes(warning.kind),
    )
  ) {
    return "weak-baseline";
  }

  if (profile.metrics.errorFiles > 0) {
    return "risky";
  }

  if (profile.warnings.length > 0) {
    return INCOMPLETE_TEXT;
  }

  return "healthy";
}

export function inferProjectProfileRiskLevel(
  profile: Pick<ProjectProfile, "warnings" | "metrics">,
): ProjectProfileRiskLevel {
  const errorWarnings = profile.warnings.filter(
    (warning) => warning.severity === "error",
  ).length;

  const warningWarnings = profile.warnings.filter(
    (warning) => warning.severity === "warning",
  ).length;

  if (errorWarnings > 0 || profile.metrics.errorFiles > 0 || warningWarnings >= 4) {
    return "high";
  }

  if (warningWarnings >= 2 || profile.warnings.length >= 5) {
    return "medium";
  }

  return "low";
}

export function isHealthyProjectProfile(profile: ProjectProfile): boolean {
  return profile.status === "healthy" && profile.riskLevel === "low";
}

export function hasHealthyProjectBaseline(profile: ProjectProfile): boolean {
  return (
    profile.hasPackageJson &&
    profile.hasReadme &&
    profile.hasGitignore &&
    profile.hasTests &&
    (profile.hasTsconfig || !profile.hasTypeScript)
  );
}

export function isProjectProfileTypeScript(profile: ProjectProfile): boolean {
  return profile.hasTypeScript;
}

export function isProjectProfileReact(profile: ProjectProfile): boolean {
  return profile.hasReact || profile.framework === "react" || profile.framework === "next";
}

export function isProjectProfileNext(profile: ProjectProfile): boolean {
  return profile.hasNext || profile.framework === "next";
}

export function normalizeProjectProfilePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

export function uniqueProjectProfileValues<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}