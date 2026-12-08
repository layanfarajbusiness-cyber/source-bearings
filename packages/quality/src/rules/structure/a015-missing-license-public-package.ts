import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";

const CONFIRMED_TEXT = "confirmed";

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
  files?: ClassifiedFile[];
  classifiedFiles?: ClassifiedFile[];
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  options?: {
    filePath?: string;
  };
};

type PackageJsonLike = {
  name?: string;
  private?: boolean;
  license?: string;
  licenses?: unknown;
  publishConfig?: {
    access?: string;
    registry?: string;
    [key: string]: unknown;
  };
  scripts?: Record<string, string>;
  files?: string[];
  bin?: string | Record<string, string>;
  main?: string;
  module?: string;
  exports?: unknown;
  [key: string]: unknown;
};

type PackageJsonFile = {
  filePath: string;
  packageJson: PackageJsonLike;
  source: string;
};

type LicenseFileSignal = {
  filePath: string;
  kind: "license" | "copying" | "notice" | "unknown";
};

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const LICENSE_FILE_RE =
  /(^|\/)(LICENSE|LICENCE|LICENSE\.md|LICENCE\.md|LICENSE\.txt|LICENCE\.txt|COPYING|COPYING\.md|NOTICE|NOTICE\.md)$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const PUBLIC_PUBLISH_SCRIPT_RE =
  /\b(npm\s+publish|pnpm\s+publish|yarn\s+npm\s+publish|bun\s+publish)\b/;

const PRIVATE_REGISTRY_HINT_RE =
  /(verdaccio|github\.com\/[^/]+\/packages|npm\.pkg\.github\.com|gitlab|artifactory|nexus|private)/i;

const VALID_LICENSE_RE =
  /^(MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|MPL-2\.0|LGPL-2\.1|LGPL-3\.0|GPL-2\.0|GPL-3\.0|AGPL-3\.0|UNLICENSED|SEE LICENSE IN .+)$/i;

export const a015MissingLicensePublicPackage: QualityRule = {
  id: "A-015",
  name: "Missing license for public package",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["json", "markdown", "unknown"],
    roles: ["configuration", "documentation"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const packageJsonFiles = findPackageJsonFiles(parsedFiles);
    const rootPackageJson = findRootPackageJson(packageJsonFiles);

    if (!rootPackageJson) {
      return [];
    }

    if (!isLikelyPublicPackage(rootPackageJson.packageJson)) {
      return [];
    }

    const licenseFiles = findLicenseFiles(parsedFiles, classifiedFiles);
    const packageLicense = normalizeLicense(rootPackageJson.packageJson.license);
    const hasPackageLicense = Boolean(packageLicense);
    const hasLicenseFile = licenseFiles.some((file) => file.kind === "license" || file.kind === "copying");

    if (hasPackageLicense && hasLicenseFile && isValidLicenseValue(packageLicense)) {
      return [];
    }

    return [
      createFinding({
        ruleId: a015MissingLicensePublicPackage.id,
        ruleName: a015MissingLicensePublicPackage.name,
        category: a015MissingLicensePublicPackage.category,
        severity: a015MissingLicensePublicPackage.defaultSeverity,
        confidence: inferConfidence(rootPackageJson.packageJson, {
          hasPackageLicense,
          hasLicenseFile,
          packageLicense,
        }),
        maturity: a015MissingLicensePublicPackage.maturity,
        filePath: rootPackageJson.filePath,
        startLine: findPackageLicenseLine(rootPackageJson.source),
        startColumn: 1,
        title: "Public package is missing clear license information",
        problem:
          "This package appears publishable/public, but license information is missing, incomplete, or not backed by a license file.",
        evidence: buildEvidence({
          packageJson: rootPackageJson.packageJson,
          packageJsonPath: rootPackageJson.filePath,
          packageLicense,
          hasPackageLicense,
          hasLicenseFile,
          licenseFiles,
        }),
        whyItMatters: a015MissingLicensePublicPackage.docs.whyItMatters,
        recommendation:
          "Add a valid license field to package.json and include a root LICENSE file. If the package must not be reused publicly, set private: true or license: UNLICENSED and avoid public publish scripts.",
        impactAreas: ["maintainability", "developer-experience", "release-readiness"],
        dedupeKey: [
          a015MissingLicensePublicPackage.id,
          rootPackageJson.filePath,
          packageLicense ?? "missing-license",
          hasLicenseFile ? "has-license-file" : "missing-license-file",
        ].join(":"),
        relatedFiles: licenseFiles.map((file) => file.filePath),
        tags: ["structure", "license", "package-json", "release-readiness"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "A public package needs clear license terms. Without them, users and maintainers do not know whether the code can be copied, modified, published, or used in commercial projects.",
    goodPattern:
      "A publishable package has a valid package.json license field and a root LICENSE file that matches the intended distribution terms.",
    badPattern:
      "A package can be published or exposes package entry points, but package.json has no license field and the repository has no LICENSE file.",
  },
};

export default a015MissingLicensePublicPackage;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    return typeof file === "object" && file !== null && (file as MinimalParsedFile).ok === true;
  });
}

function getClassifiedFiles(context: unknown): ClassifiedFile[] {
  const value = context as MinimalRuleContext;

  if (Array.isArray(value.classifiedFiles)) {
    return value.classifiedFiles;
  }

  if (Array.isArray(value.files)) {
    return value.files;
  }

  return [];
}

function findPackageJsonFiles(parsedFiles: MinimalParsedFile[]): PackageJsonFile[] {
  const files: PackageJsonFile[] = [];

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source) {
      continue;
    }

    if (!isPackageJsonFile(filePath)) {
      continue;
    }

    const packageJson = parsePackageJson(source);

    if (!packageJson) {
      continue;
    }

    files.push({
      filePath,
      packageJson,
      source,
    });
  }

  return files.sort((left, right) => left.filePath.localeCompare(right.filePath));
}

function findRootPackageJson(files: PackageJsonFile[]): PackageJsonFile | undefined {
  return (
    files.find((file) => normalizePath(file.filePath) === "package.json") ??
    files.find((file) => normalizePath(file.filePath).split("/").length === 1) ??
    files[0]
  );
}

function findLicenseFiles(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): LicenseFileSignal[] {
  const paths = uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => LICENSE_FILE_RE.test(filePath))
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  );

  return paths.map((filePath) => ({
    filePath,
    kind: classifyLicenseFile(filePath),
  }));
}

function isLikelyPublicPackage(packageJson: PackageJsonLike): boolean {
  if (packageJson.private === true) {
    return false;
  }

  if (packageJson.publishConfig?.access === "public") {
    return true;
  }

  if (
    typeof packageJson.publishConfig?.registry === "string" &&
    PRIVATE_REGISTRY_HINT_RE.test(packageJson.publishConfig.registry)
  ) {
    return false;
  }

  if (typeof packageJson.name === "string" && packageJson.name.trim().length > 0) {
    return true;
  }

  if (
    typeof packageJson.main === "string" ||
    typeof packageJson.module === "string" ||
    typeof packageJson.exports !== "undefined" ||
    typeof packageJson.bin !== "undefined"
  ) {
    return true;
  }

  return Object.values(getScripts(packageJson)).some((script) =>
    PUBLIC_PUBLISH_SCRIPT_RE.test(script),
  );
}

function buildEvidence(input: {
  packageJson: PackageJsonLike;
  packageJsonPath: string;
  packageLicense?: string;
  hasPackageLicense: boolean;
  hasLicenseFile: boolean;
  licenseFiles: LicenseFileSignal[];
}): string[] {
  const evidence = [
    `Package appears publishable from ${input.packageJsonPath}.`,
    `package.json private flag: ${String(input.packageJson.private ?? false)}.`,
  ];

  if (!input.hasPackageLicense) {
    evidence.push("package.json has no license field.");
  } else if (!isValidLicenseValue(input.packageLicense)) {
    evidence.push(`package.json license value looks non-standard: ${input.packageLicense}.`);
  } else {
    evidence.push(`package.json license field: ${input.packageLicense}.`);
  }

  if (!input.hasLicenseFile) {
    evidence.push("No root LICENSE/LICENCE/COPYING file was found.");
  } else {
    evidence.push(
      `License-related file(s): ${input.licenseFiles
        .map((file) => file.filePath)
        .join(", ")}.`,
    );
  }

  if (Object.values(getScripts(input.packageJson)).some((script) => PUBLIC_PUBLISH_SCRIPT_RE.test(script))) {
    evidence.push("A publish script was detected in package.json.");
  }

  return evidence;
}

function inferConfidence(
  packageJson: PackageJsonLike,
  input: {
    hasPackageLicense: boolean;
    hasLicenseFile: boolean;
    packageLicense?: string;
  },
): "confirmed" | "likely" | "possible" {
  if (!input.hasPackageLicense && !input.hasLicenseFile) {
    return CONFIRMED_TEXT;
  }

  if (packageJson.publishConfig?.access === "public") {
    return CONFIRMED_TEXT;
  }

  if (input.packageLicense && !isValidLicenseValue(input.packageLicense)) {
    return "likely";
  }

  return "likely";
}

function normalizeLicense(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

function isValidLicenseValue(value: string | undefined): boolean {
  return Boolean(value && VALID_LICENSE_RE.test(value.trim()));
}

function classifyLicenseFile(filePath: string): LicenseFileSignal["kind"] {
  const basename = getBaseName(filePath).toLowerCase();

  if (basename.startsWith("license") || basename.startsWith("licence")) {
    return "license";
  }

  if (basename.startsWith("copying")) {
    return "copying";
  }

  if (basename.startsWith("notice")) {
    return "notice";
  }

  return "unknown";
}

function findPackageLicenseLine(source: string): number {
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    if (/"license"\s*:/.test(lines[index] ?? "")) {
      return index + 1;
    }
  }

  return 1;
}

function parsePackageJson(source: string): PackageJsonLike | undefined {
  try {
    const parsed = JSON.parse(source) as unknown;

    if (!isPlainObject(parsed)) {
      return undefined;
    }

    return parsed as PackageJsonLike;
  } catch {
    return undefined;
  }
}

function getScripts(packageJson: PackageJsonLike): Record<string, string> {
  return isStringRecord(packageJson.scripts) ? packageJson.scripts : {};
}

function isPackageJsonFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return PACKAGE_JSON_RE.test(normalizedPath) && !GENERATED_OR_VENDOR_RE.test(normalizedPath);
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

function getClassifiedFilePath(file: ClassifiedFile): string | undefined {
  const candidate = file as ClassifiedFile & {
    filePath?: string;
    path?: string;
  };

  if (typeof candidate.filePath === "string") {
    return candidate.filePath;
  }

  if (typeof candidate.path === "string") {
    return candidate.path;
  }

  return undefined;
}

function getBaseName(filePath: string): string {
  const normalizedPath = normalizePath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return normalizedPath;
  }

  return normalizedPath.slice(index + 1);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isPlainObject(value)) {
    return false;
  }

  return Object.values(value).every((entry) => typeof entry === "string");
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
