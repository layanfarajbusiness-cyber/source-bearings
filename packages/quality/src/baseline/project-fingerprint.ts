import type { FileContext } from "../context/file-context";
import type { FileManifest, FileManifestEntry } from "../discovery/file-manifest.types";
import type { Finding } from "../findings/finding.types";
import type { ProjectProfile } from "../profiler/project-profile.types";

const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_5381 = 5381;

export type ProjectFingerprintInput = {
  rootPath?: string;
  manifest?: FileManifest;
  files?: FileContext[];
  findings?: Finding[];
  profile?: ProjectProfile;
  packageManager?: string;
  lockfileHash?: string;
  configHash?: string;
  includeFindings?: boolean;
};

export type ProjectFingerprint = {
  fingerprint: string;
  rootPath: string;
  fileCount: number;
  findingCount: number;
  packageManager?: string;
  lockfileHash?: string;
  configHash?: string;
  generatedAt: string;
  parts: ProjectFingerprintPart[];
};

export type ProjectFingerprintPart = {
  key: string;
  value: string;
  hash: string;
};

export type ProjectFingerprintOptions = {
  includeTimestamps?: boolean;
  includeFindings?: boolean;
  includeGeneratedFiles?: boolean;
  includeTestFiles?: boolean;
};

const DEFAULT_OPTIONS: Required<ProjectFingerprintOptions> = {
  includeTimestamps: false,
  includeFindings: true,
  includeGeneratedFiles: false,
  includeTestFiles: true,
};

export function createProjectFingerprint(
  input: ProjectFingerprintInput,
  options: ProjectFingerprintOptions = {},
): ProjectFingerprint {
  const resolvedOptions = {
    ...DEFAULT_OPTIONS,
    ...options,
    includeFindings: input.includeFindings ?? options.includeFindings ?? DEFAULT_OPTIONS.includeFindings,
  };

  const rootPath = normalizePath(input.rootPath ?? ".");
  const fileParts = buildFileFingerprintParts(input, resolvedOptions);
  const profileParts = buildProfileFingerprintParts(input.profile);
  const findingParts = resolvedOptions.includeFindings
    ? buildFindingFingerprintParts(input.findings ?? []).sort(compareProjectFingerprintParts)
    : [];

  const metadataParts = buildMetadataFingerprintParts({
    rootPath,
    packageManager: input.packageManager,
    lockfileHash: input.lockfileHash,
    configHash: input.configHash,
  });

  const parts = [
    ...metadataParts,
    ...profileParts,
    ...fileParts,
    ...findingParts,
  ].sort(compareFingerprintParts);

  const fingerprint = stableHash(
    parts.map((part) => `${part.key}=${part.hash}`).join("\n"),
  );

  return {
    fingerprint,
    rootPath,
    fileCount: countFingerprintFiles(input, resolvedOptions),
    findingCount: resolvedOptions.includeFindings ? (input.findings ?? []).length : 0,
    packageManager: normalizeOptionalText(input.packageManager),
    lockfileHash: normalizeOptionalText(input.lockfileHash),
    configHash: normalizeOptionalText(input.configHash),
    generatedAt: new Date().toISOString(),
    parts,
  };
}

export function createProjectFingerprintValue(
  input: ProjectFingerprintInput,
  options: ProjectFingerprintOptions = {},
): string {
  return createProjectFingerprint(input, options).fingerprint;
}

export function createManifestFingerprint(
  manifest: FileManifest,
  options: ProjectFingerprintOptions = {},
): string {
  return createProjectFingerprint(
    {
      rootPath: manifest.rootPath,
      manifest,
    },
    options,
  ).fingerprint;
}

export function createFilesFingerprint(
  files: FileContext[],
  options: ProjectFingerprintOptions = {},
): string {
  return createProjectFingerprint(
    {
      files,
    },
    options,
  ).fingerprint;
}

export function createFindingsFingerprint(findings: Finding[]): string {
  return stableHash(
    buildFindingFingerprintParts(findings)
      .sort(compareFingerprintParts)
      .map((part) => `${part.key}=${part.hash}`)
      .join("\n"),
  );
}

export function compareProjectFingerprints(
  left: ProjectFingerprint | string | undefined,
  right: ProjectFingerprint | string | undefined,
): boolean {
  return getFingerprintValue(left) === getFingerprintValue(right);
}

export function getFingerprintValue(
  fingerprint: ProjectFingerprint | string | undefined,
): string | undefined {
  if (typeof fingerprint === "string") {
    return fingerprint.trim() || undefined;
  }

  return fingerprint?.fingerprint;
}

export function buildProjectFingerprintSummary(
  fingerprint: ProjectFingerprint,
): string {
  return [
    `Fingerprint: ${fingerprint.fingerprint}.`,
    `Files: ${fingerprint.fileCount}.`,
    `Findings: ${fingerprint.findingCount}.`,
    fingerprint.packageManager ? `Package manager: ${fingerprint.packageManager}.` : "",
    fingerprint.lockfileHash ? `Lockfile: ${fingerprint.lockfileHash}.` : "",
    fingerprint.configHash ? `Config: ${fingerprint.configHash}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

function buildMetadataFingerprintParts(input: {
  rootPath: string;
  packageManager?: string;
  lockfileHash?: string;
  configHash?: string;
}): ProjectFingerprintPart[] {
  return [
    createFingerprintPart("rootPath", input.rootPath),
    createFingerprintPart("packageManager", normalizeOptionalText(input.packageManager) ?? "unknown"),
    createFingerprintPart("lockfileHash", normalizeOptionalText(input.lockfileHash) ?? "none"),
    createFingerprintPart("configHash", normalizeOptionalText(input.configHash) ?? "none"),
  ];
}

function buildFileFingerprintParts(
  input: ProjectFingerprintInput,
  options: Required<ProjectFingerprintOptions>,
): ProjectFingerprintPart[] {
  const manifestEntries = input.manifest?.entries ?? [];
  const files = input.files ?? [];

  if (files.length > 0) {
    return files
      .filter((file) => shouldIncludeFileInFingerprint(file, options))
      .map((file) =>
        createFingerprintPart(
          `file:${normalizePath(file.filePath)}`,
          serializeStable({
            filePath: normalizePath(file.filePath),
            extension: file.extension,
            role: file.classification?.role,
            layer: file.classification?.layer,
            runtime: file.classification?.runtime,
            language: file.classification?.language,
            sizeBytes: file.metrics?.sizeBytes ?? 0,
            lineCount: file.metrics?.lineCount ?? 0,
            nonEmptyLineCount: file.metrics?.nonEmptyLineCount ?? 0,
            sourceHash: stableHash(file.source ?? file.content ?? ""),
            isGenerated: file.isGenerated,
            isTestFile: file.isTestFile,
            status: file.status,
          }),
        ),
      );
  }

  return manifestEntries
    .filter((entry) => shouldIncludeManifestEntryInFingerprint(entry, options))
    .map((entry) =>
      createFingerprintPart(
        `file:${normalizePath(entry.filePath)}`,
        serializeStable({
          filePath: normalizePath(entry.filePath),
          extension: entry.extension,
          sizeBytes: entry.sizeBytes,
          lineCount: entry.lineCount,
          nonEmptyLineCount: entry.nonEmptyLineCount,
          isGenerated: entry.isGenerated,
          isBinary: entry.isBinary,
          isTooLarge: entry.isTooLarge,
          status: entry.status,
          contentHash: getManifestEntryContentHash(entry),
          modifiedAt: options.includeTimestamps ? getManifestEntryModifiedAt(entry) : undefined,
        }),
      ),
    );
}

function buildProfileFingerprintParts(
  profile: ProjectProfile | undefined,
): ProjectFingerprintPart[] {
  if (!profile) {
    return [];
  }

  const record = profile as unknown as Record<string, unknown>;

  return [
    createFingerprintPart(
      "profile",
      serializeStable({
        ecosystem: record.ecosystem,
        framework: record.framework,
        frameworks: record.frameworks,
        architectureStyle: record.architectureStyle,
        packageManager: record.packageManager,
        typescript: record.typescript,
        monorepo: record.monorepo,
        env: record.env,
      }),
    ),
  ];
}


function compareProjectFingerprintParts(
  left: ProjectFingerprintPart,
  right: ProjectFingerprintPart,
): number {
  return JSON.stringify(left).localeCompare(JSON.stringify(right));
}

function buildFindingFingerprintParts(findings: Finding[]): ProjectFingerprintPart[] {
  return findings.map((finding) => {
    const record = finding as unknown as Record<string, unknown>;

    return createFingerprintPart(
      `finding:${getString(record, "ruleId")}:${getString(record, "filePath")}:${getNumber(record, "line")}:${getString(record, "message")}`,
      serializeStable({
        ruleId: getString(record, "ruleId"),
        severity: getString(record, "severity"),
        confidence: getString(record, "confidence"),
        filePath: normalizePath(getString(record, "filePath")),
        line: getNumber(record, "line"),
        column: getNumber(record, "column"),
        fingerprint: getString(record, "fingerprint"),
        message: getString(record, "message"),
      }),
    );
  });
}

function countFingerprintFiles(
  input: ProjectFingerprintInput,
  options: Required<ProjectFingerprintOptions>,
): number {
  if (input.files?.length) {
    return input.files.filter((file) => shouldIncludeFileInFingerprint(file, options)).length;
  }

  return (input.manifest?.entries ?? []).filter((entry) =>
    shouldIncludeManifestEntryInFingerprint(entry, options),
  ).length;
}

function shouldIncludeFileInFingerprint(
  file: FileContext,
  options: Required<ProjectFingerprintOptions>,
): boolean {
  if (!options.includeGeneratedFiles && file.isGenerated) {
    return false;
  }

  if (!options.includeTestFiles && file.isTestFile) {
    return false;
  }

  if (file.isIgnored) {
    return false;
  }

  return file.status !== "read-error";
}

function shouldIncludeManifestEntryInFingerprint(
  entry: FileManifestEntry,
  options: Required<ProjectFingerprintOptions>,
): boolean {
  if (!options.includeGeneratedFiles && entry.isGenerated) {
    return false;
  }

  if (!options.includeTestFiles && isTestPath(entry.filePath)) {
    return false;
  }

  if (entry.isIgnored) {
    return false;
  }

  return entry.status !== "read-error";
}

function createFingerprintPart(key: string, value: string): ProjectFingerprintPart {
  return {
    key,
    value,
    hash: stableHash(`${key}:${value}`),
  };
}

function compareFingerprintParts(
  left: ProjectFingerprintPart,
  right: ProjectFingerprintPart,
): number {
  return left.key.localeCompare(right.key) || left.hash.localeCompare(right.hash);
}

function getManifestEntryContentHash(entry: FileManifestEntry): string {
  const record = entry as unknown as Record<string, unknown>;
  const hash = record.contentHash ?? record.hash ?? record.fingerprint;

  return typeof hash === "string" ? hash : "";
}

function getManifestEntryModifiedAt(entry: FileManifestEntry): string | undefined {
  const record = entry as unknown as Record<string, unknown>;
  const value = record.modifiedAt ?? record.mtime ?? record.updatedAt;

  return typeof value === "string" ? value : undefined;
}

function isTestPath(filePath: string): boolean {
  return (
    /(^|\/)(__tests__|tests|test|spec|e2e|cypress|playwright)(\/|$)/i.test(filePath) ||
    /\.(test|spec|e2e|stories|story)\.(ts|tsx|js|jsx|mjs|cjs|mdx)$/i.test(filePath)
  );
}

function serializeStable(value: unknown): string {
  if (value === null || value === undefined) {
    return "null";
  }

  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map(serializeStable).join(",")}]`;
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;

    return `{${Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort((left, right) => left.localeCompare(right))
      .map((key) => `${JSON.stringify(key)}:${serializeStable(record[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(String(value));
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}

function getString(record: Record<string, unknown>, key: string): string {
  const value = record[key];

  return typeof value === "string" ? value : "";
}

function getNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];

  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizeOptionalText(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }

  const normalized = value.replace(/\s+/g, " ").trim();

  return normalized || undefined;
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}
