import type { ParsedFileResult } from "./parser/parser-result.types";
import type { ProjectProfile } from "./profiler/project-profile.types";

const CONFIG_FILE_PATTERN =
  /(^|\/)(package|tsconfig|vite\.config|next\.config|eslint\.config|tailwind\.config|postcss\.config|prettier\.config)/i;
const TEST_FILE_PATTERN = /(\.test|\.spec|\/tests?\/|\/__tests__\/)/i;
const PACKAGE_JSON_PATTERN = /(^|\/)package\.json$/i;
const TSCONFIG_PATTERN = /(^|\/)tsconfig.*\.json$/i;
const README_PATTERN = /(^|\/)readme\./i;
const GITIGNORE_PATTERN = /(^|\/)\.gitignore$/i;
const ENV_EXAMPLE_PATTERN = /(^|\/)\.env\.example$/i;
const LOCKFILE_PATTERN =
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb)$/i;
const NEXT_CONFIG_PATTERN = /(^|\/)next\.config\./i;

export function buildProjectProfileFromParsedFiles(
  parsedFiles: ParsedFileResult[],
  rootPath: string,
): ProjectProfile {
  const configFiles = pathsMatching(parsedFiles, CONFIG_FILE_PATTERN);
  const testFiles = pathsMatching(parsedFiles, TEST_FILE_PATTERN);
  const languageFlags = detectLanguageFlags(parsedFiles);
  const hasNext = hasNextSignals(parsedFiles);
  const detectedFramework = hasNext
    ? "next"
    : languageFlags.hasReact
      ? "react"
      : "unknown";

  return {
    rootPath,
    framework: detectedFramework,
    frameworks: detectedFramework === "unknown" ? [] : [detectedFramework],
    packageManager: "unknown",
    packageManagers: [],
    architectureStyle: "unknown",
    runtime: "unknown",
    bundler: "unknown",
    testRunners: [],
    styling: [],
    languages: getLanguages(parsedFiles),
    roles: [],
    sourceRoots: getSourceRoots(parsedFiles),
    routeRoots: [],
    componentRoots: [],
    serviceRoots: [],
    stateRoots: [],
    hookRoots: [],
    configRoots: [],
    testRoots: [],
    configFiles,
    testFiles,
    packageJsonFiles: pathsMatching(parsedFiles, PACKAGE_JSON_PATTERN),
    tsconfigFiles: pathsMatching(parsedFiles, TSCONFIG_PATTERN),
    readmeFiles: pathsMatching(parsedFiles, README_PATTERN),
    gitignoreFiles: pathsMatching(parsedFiles, GITIGNORE_PATTERN),
    envExampleFiles: pathsMatching(parsedFiles, ENV_EXAMPLE_PATTERN),
    lockfiles: pathsMatching(parsedFiles, LOCKFILE_PATTERN),
    hasTypeScript: languageFlags.hasTypeScript,
    hasJavaScript: languageFlags.hasJavaScript,
    hasReact: languageFlags.hasReact,
    hasNext,
    hasNextAppRouter: parsedFiles.some((file) => file.filePath.startsWith("app/")),
    hasNextPagesRouter: parsedFiles.some((file) => file.filePath.startsWith("pages/")),
    hasTests: testFiles.length > 0,
    hasPackageJson: hasPathMatching(parsedFiles, PACKAGE_JSON_PATTERN),
    hasTsconfig: hasPathMatching(parsedFiles, TSCONFIG_PATTERN),
    hasPathAliases: false,
    hasEnvExample: hasPathMatching(parsedFiles, ENV_EXAMPLE_PATTERN),
    hasReadme: hasPathMatching(parsedFiles, README_PATTERN),
    hasGitignore: hasPathMatching(parsedFiles, GITIGNORE_PATTERN),
    hasMonorepoSignals: false,
    hasEslintConfig: parsedFiles.some((file) => /eslint/i.test(file.filePath)),
    hasPrettierConfig: parsedFiles.some((file) => /prettier/i.test(file.filePath)),
    hasTailwindConfig: parsedFiles.some((file) => /tailwind/i.test(file.filePath)),
    status: "unknown",
    riskLevel: "medium",
    metrics: buildProfileMetrics(parsedFiles, configFiles, testFiles),
    warnings: [],
    summary: "Project profile generated from parsed files.",
  };
}

function getLanguages(parsedFiles: ParsedFileResult[]): ProjectProfile["languages"] {
  return uniqueSorted(
    parsedFiles
      .map((file) => file.language)
      .filter((language): language is ProjectProfile["languages"][number] =>
        Boolean(language),
      ),
  );
}

function getSourceRoots(parsedFiles: ParsedFileResult[]): string[] {
  return uniqueSorted(
    parsedFiles
      .map((file) => file.filePath.split("/")[0])
      .filter(Boolean),
  );
}

function pathsMatching(
  parsedFiles: ParsedFileResult[],
  pattern: RegExp,
): string[] {
  return parsedFiles
    .filter((file) => pattern.test(file.filePath))
    .map((file) => file.filePath);
}

function hasPathMatching(
  parsedFiles: ParsedFileResult[],
  pattern: RegExp,
): boolean {
  return parsedFiles.some((file) => pattern.test(file.filePath));
}

function detectLanguageFlags(parsedFiles: ParsedFileResult[]): {
  hasTypeScript: boolean;
  hasJavaScript: boolean;
  hasReact: boolean;
} {
  return {
    hasTypeScript: parsedFiles.some((file) =>
      ["typescript", "typescript-react"].includes(file.language),
    ),
    hasJavaScript: parsedFiles.some((file) =>
      ["javascript", "javascript-react"].includes(file.language),
    ),
    hasReact: parsedFiles.some((file) =>
      ["typescript-react", "javascript-react"].includes(file.language),
    ),
  };
}

function hasNextSignals(parsedFiles: ParsedFileResult[]): boolean {
  return parsedFiles.some(
    (file) =>
      NEXT_CONFIG_PATTERN.test(file.filePath) || file.filePath.startsWith("app/"),
  );
}

function buildProfileMetrics(
  parsedFiles: ParsedFileResult[],
  configFiles: string[],
  testFiles: string[],
): ProjectProfile["metrics"] {
  return {
    totalFiles: parsedFiles.length,
    parsedFiles: parsedFiles.filter((file) => file.ok).length,
    skippedFiles: 0,
    errorFiles: parsedFiles.filter((file) => !file.ok).length,
    totalLines: sumBy(parsedFiles, (file) => file.lineCount),
    totalNonEmptyLines: sumBy(parsedFiles, (file) => file.nonEmptyLineCount),
    sourceFileCount: parsedFiles.length,
    componentFileCount: countPathsMatching(parsedFiles, /component|components/i),
    pageFileCount: countPathsMatching(parsedFiles, /(^|\/)(page|pages|app)\//i),
    apiRouteFileCount: countPathsMatching(parsedFiles, /api|route/i),
    serviceFileCount: countPathsMatching(parsedFiles, /service/i),
    stateFileCount: countPathsMatching(parsedFiles, /store|state/i),
    hookFileCount: countPathsMatching(parsedFiles, /use[A-Z]|hooks/i),
    configFileCount: configFiles.length,
    testFileCount: testFiles.length,
    importCount: sumBy(parsedFiles, (file) => file.imports.length),
    exportCount: sumBy(parsedFiles, (file) => file.exports.length),
    symbolCount: sumBy(parsedFiles, (file) => file.symbols.length),
    functionCount: sumBy(parsedFiles, (file) => file.functions.length),
    componentCount: sumBy(parsedFiles, (file) => file.components.length),
    hookCount: sumBy(parsedFiles, (file) => file.hooks.length),
    typeShapeCount: sumBy(parsedFiles, (file) => file.typeShapes.length),
  };
}

function countPathsMatching(
  parsedFiles: ParsedFileResult[],
  pattern: RegExp,
): number {
  return parsedFiles.filter((file) => pattern.test(file.filePath)).length;
}

function sumBy(
  parsedFiles: ParsedFileResult[],
  selector: (file: ParsedFileResult) => number,
): number {
  return parsedFiles.reduce((total, file) => total + selector(file), 0);
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}
