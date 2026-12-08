import type { QualityCommandOptions } from "./command/quality-command-options";
import type { ParsedFileResult } from "./parser/parser-result.types";
import { discoverFiles } from "./discovery/discover-files";
import { classifyFiles } from "./classifier/classify-files";
import { parseFile } from "./parser/parse-file";
import { normalizeParsedFileResult } from "./parser/parser-result.types";
import { buildQualityScanContext } from "./context/build-quality-scan-context";
import { buildProjectProfileFromParsedFiles } from "./project-profile-from-parsed-files";
import {
  classifyQualityPipelineFileRole,
  isEligibleQualityPipelineRole,
  isParsedFileRuleEligible,
} from "./quality-pipeline-file-role";

type DiscoverFilesOptions = NonNullable<Parameters<typeof discoverFiles>[1]>;
type DiscoveredFilesResult = Awaited<ReturnType<typeof discoverFiles>>;
type DiscoveredFileEntry = DiscoveredFilesResult["files"][number];
type ClassifyFilesResult = ReturnType<typeof classifyFiles>;

type QualityConfigForDiscovery = {
  include?: string[];
  exclude?: string[];
  ignorePath?: string;
  failOnSeverity?: "critical" | "warning" | "info" | "none";
  includeGenerated?: boolean;
  includeTests?: boolean;
  maxFileSizeBytes?: number;
  enabledRules?: string[];
  disabledRules?: string[];
  recommendations?: {
    maxItems?: number;
  };
  output?: {
    formats?: string[];
  };
  files?: {
    include?: string[];
    exclude?: string[];
    maxFileSizeBytes?: number;
    ignorePatterns?: string[];
  };
};

export type QualityScanDiscoveryStageResult = {
  discovered: DiscoveredFilesResult;
  eligibleDiscoveredEntries: DiscoveredFileEntry[];
  roleExcludedDiscoveredEntries: Array<{
    entry: DiscoveredFileEntry;
    role: string;
  }>;
  parsedFiles: ParsedFileResult[];
  project: ReturnType<typeof buildProjectProfileFromParsedFiles>;
  classifiedResult: ClassifyFilesResult;
  sourceBackedRuleFiles: ParsedFileResult[] | ClassifyFilesResult["classifications"];
};

export async function runQualityScanDiscoveryStage(input: {
  rootPath: string;
  options: QualityCommandOptions;
  config: QualityConfigForDiscovery;
  resolvedConfig: {
    configPath?: string;
    source?: string;
    warnings: Array<{ message: string }>;
  };
}): Promise<QualityScanDiscoveryStageResult> {
  const discoverOptions = buildDiscoverOptions(input.config, input.options);
  const discovered = await discoverFiles(input.rootPath, discoverOptions);

  const discoveredEntries = Array.isArray(discovered.files) ? discovered.files : [];
  const includedDiscoveredEntries = discoveredEntries.filter(
    (entry) => entry.status === "included",
  );

  const roleClassifiedDiscoveredEntries = includedDiscoveredEntries.map((entry) => ({
    entry,
    role: classifyQualityPipelineFileRole(String(entry.filePath ?? "")),
  }));

  const eligibleRoleClassifiedEntries = roleClassifiedDiscoveredEntries.filter(({ role }) =>
    isEligibleQualityPipelineRole(role, input.options),
  );

  const roleExcludedDiscoveredEntries = roleClassifiedDiscoveredEntries.filter(({ role }) =>
    !isEligibleQualityPipelineRole(role, input.options),
  );

  const eligibleDiscoveredEntries = eligibleRoleClassifiedEntries.map(({ entry }) => entry);
  const parsedFiles = parseDiscoveredFiles(eligibleDiscoveredEntries);
  const project = buildProjectProfileFromParsedFiles(parsedFiles, input.rootPath);

  const classifiedResult = classifyFiles(
    eligibleDiscoveredEntries.map((file) => ({
      filePath: file.filePath,
      source: getFileSource(file),
      content: getFileSource(file),
      extension: file.extension,
    })),
    {
      includeUnknown: false,
      sort: true,
    },
  );

  const contextResult = buildQualityScanContext({
    rootPath: input.rootPath,
    cwd: input.rootPath,
    config: {
      configPath: input.resolvedConfig.configPath,
      ignorePath: input.config.ignorePath,
      failOnSeverity: input.config.failOnSeverity,
      includeGenerated: input.config.includeGenerated,
      includeTests: input.config.includeTests,
      maxFileSizeBytes: input.config.files?.maxFileSizeBytes ?? input.config.maxFileSizeBytes,
      enabledRules: input.config.enabledRules ?? [],
      disabledRules: input.config.disabledRules ?? [],
      outputFormats: input.config.output?.formats ?? [],
      recommendations: input.config.recommendations,
    },
    parsedFiles,
    profile: project,
    warnings: input.resolvedConfig.warnings.map((issue) => issue.message),
    errors: [],
    metadata: {
      configPath: input.resolvedConfig.configPath,
      configSource: input.resolvedConfig.source,
    },
  });

  void contextResult.context;

  const sourceBackedRuleFiles = parsedFiles.length > 0
    ? parsedFiles.filter((file) => isParsedFileRuleEligible(file))
    : classifiedResult.classifications;

  return {
    discovered,
    eligibleDiscoveredEntries,
    roleExcludedDiscoveredEntries,
    parsedFiles,
    project,
    classifiedResult,
    sourceBackedRuleFiles,
  };
}



function buildDiscoverOptions(
  config: QualityConfigForDiscovery,
  options: QualityCommandOptions,
): DiscoverFilesOptions {
  const include = Reflect.get(options, "include");
  const exclude = Reflect.get(options, "exclude");
  const includeGenerated = Reflect.get(options, "includeGenerated");
  const includeTests = Reflect.get(options, "includeTests");

  return {
    include:
      config.files?.include ??
      config.include ??
      (Array.isArray(include) ? include : undefined),
    exclude:
      config.files?.exclude ??
      config.exclude ??
      (Array.isArray(exclude) ? exclude : undefined),
    maxFileSizeBytes: config.files?.maxFileSizeBytes ?? config.maxFileSizeBytes,
    ignorePatterns: config.files?.ignorePatterns ?? config.exclude,
    includeDefaultIgnores: true,
    includeGenerated:
      typeof includeGenerated === "boolean"
        ? includeGenerated
        : config.includeGenerated,
    includeTests:
      typeof includeTests === "boolean"
        ? includeTests
        : config.includeTests,
  };
}

function parseDiscoveredFiles(files: DiscoveredFileEntry[]): ParsedFileResult[] {
  return files.map((file) => {
    const parsed = parseFile({
      filePath: file.filePath,
      source: getFileSource(file),
      content: getFileSource(file),
    });

    return normalizeParsedFileResult({
      ...parsed,
      language: normalizeParsedLanguage(parsed.language),
    });
  });
}

function normalizeParsedLanguage(value: unknown): Partial<ParsedFileResult>["language"] {
  if (
    value === "typescript" ||
    value === "typescript-react" ||
    value === "javascript" ||
    value === "javascript-react" ||
    value === "unknown"
  ) {
    return value;
  }

  return undefined;
}

function getFileSource(file: object): string {
  const source = Reflect.get(file, "source");
  if (typeof source === "string") {
    return source;
  }

  const content = Reflect.get(file, "content");
  if (typeof content === "string") {
    return content;
  }

  return "";
}
