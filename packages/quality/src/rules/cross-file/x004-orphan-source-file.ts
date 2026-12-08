import fs from "node:fs";
import path from "node:path";
import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileDetector, CrossFileRuleContext } from "./cross-file-rule-types";
import { createCrossFileFinding } from "./cross-file-rule-helpers";
import { buildCrossFileProjectModel } from "./project-model/cross-file-project-model";
import { getOrphanCandidates } from "../../project-model/import-graph";


const API_ROUTE_ID = "api_route";

function normalizeProjectPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\/+/, "");
}

function isKnownEntrypoint(filePath: string): boolean {
  const normalized = normalizeProjectPath(filePath);

  return (
    normalized === "cli.ts" ||
    normalized === "public-cli.ts" ||
    normalized === "src/cli.ts" ||
    normalized === "src/public-cli.ts" ||
    normalized === "index.ts" ||
    normalized === "src/index.ts" ||
    normalized.endsWith("/index.ts") ||
    normalized.endsWith("/cli.ts") ||
    normalized.endsWith("/public-cli.ts") ||
    normalized.endsWith(".config.ts") ||
    normalized.endsWith(".config.js") ||
    normalized.endsWith("next.config.ts") ||
    normalized.endsWith("next.config.js") ||
    normalized.endsWith("middleware.ts") ||
    normalized.endsWith("middleware.js")
  );
}

function isInternalLibrarySurface(filePath: string): boolean {
  const normalized = normalizeProjectPath(filePath);

  return (
    normalized.startsWith("quality/rules/") ||
    normalized.startsWith("quality/parser/ast/") ||
    normalized.startsWith("quality/profiler/") ||
    normalized.startsWith("quality/findings/") ||
    normalized.startsWith("quality/project-model/") ||
    normalized.startsWith("quality/utils/") ||
    normalized.startsWith("shared/") ||
    normalized.startsWith("audit/")
  );
}

function isPartialScanPath(projectRoot: string | undefined): boolean {
  if (!projectRoot) return false;

  const normalized = normalizeProjectPath(projectRoot);
  const lastSegment = normalized.split("/").filter(Boolean).at(-1);

  return lastSegment === "src";
}


function isLikelyFrameworkOrLibraryEntry(
  filePath: string,
  _files: Array<{ filePath?: string; relativePath?: string }>,
): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  return (
    // Any `*.config.{js,cjs,mjs,ts,cts,mts}` is a tooling entry point consumed by
    // a build tool (tsup, rollup, webpack, svelte, babel, esbuild, ...), not
    // imported by source, so it is never an orphan.
    /(?:^|\/)[^/]*\.config\.(?:js|cjs|mjs|ts|cts|mts)$/.test(normalized) ||
    /(?:^|\/)(?:\.eslintrc|eslint\.config|prettier\.config|postcss\.config|tailwind\.config|next\.config|vite\.config|vitest\.config|jest\.config|playwright\.config)\.(?:js|cjs|mjs|ts)$/.test(normalized) ||
    // Test/tooling setup files are loaded by the runner via config, not imported.
    /(?:^|\/)(?:test-setup|setup-tests?|vitest\.setup|jest\.setup|test\.setup|setup)\.(?:js|cjs|mjs|ts|tsx)$/.test(normalized) ||
    /(?:^|\/)(?:next-env|vite-env|astro-env|remix\.env|global)\.d\.ts$/.test(normalized) ||
    /(?:^|\/)middleware\.ts$/.test(normalized) ||
    /(?:^|\/)instrumentation\.ts$/.test(normalized) ||
    /(?:^|\/)(?:instrumentation-client|proxy)\.(?:ts|js)$/.test(normalized) ||
    /(?:^|\/)app\/(?:robots|sitemap|manifest|opengraph-image|twitter-image|icon|apple-icon)\.tsx?$/.test(normalized) ||
    /(?:^|\/)app\/.+\/(?:template|default|global-error)\.(?:ts|tsx|js|jsx)$/.test(normalized) ||
    /(?:^|\/)pages\/_(?:app|document|error)\.(?:ts|tsx|js|jsx)$/.test(normalized) ||
    /(?:^|\/)(?:examples|example|snippets|demo|demos)\//.test(normalized)
  );
}


const X004_RULE: QualityRule = {
  id: "X-004",
  name: "Orphan source file",
  category: "crossFile",
  defaultSeverity: "info",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx"],
    roles: ["utility", "service", "ui_component", "state", "page"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect: () => [],
  docs: {
    whyItMatters:
      "Orphan source files create dead code, stale assumptions, misleading ownership, and unnecessary maintenance cost.",
    goodPattern:
      "Every source file should either be imported by another source file, be a recognized route or entry point, or have a documented reason to exist.",
    badPattern:
      "Unused source files remain in the repository without imports, routing, tests, or ownership.",
  },
};

export const x004OrphanSourceFile: CrossFileDetector = {
  id: X004_RULE.id,
  name: X004_RULE.name,
  detect(context: CrossFileRuleContext): Finding[] {
    // Orphan detection requires a full project graph. In partial scans such as
    // `procli quality --path src`, entrypoints, package bin targets, tests, and
    // external importers may be outside the scanned folder, so X-004 becomes noisy.
    if (isSubfolderScanContext(context)) {
      return [];
    }

    const model = buildCrossFileProjectModel({
      files: context.files,
      includeGenerated: context.includeGenerated,
      includeIgnored: false,
    });

    if (model.files.length < 2) {
      return [];
    }

    return getOrphanCandidates(model.graph)
      .filter((candidate) => !isLikelyFrameworkOrLibraryEntry(candidate.filePath, model.files))
      .filter((candidate) => !isScriptOrMigrationEntrypoint(candidate.filePath))
      .filter((candidate) => !isPackageManifestReferencedEntrypoint(candidate.filePath, model.files, context.rootPath))
      .filter((candidate) => !isPackageScriptEntrypoint(candidate.filePath, model.files, context.rootPath))
      .filter((candidate) => !isRecognizedEntryCandidate(candidate.filePath, model.files))
      .filter((candidate) => !hasDynamicRuntimeReference(candidate.filePath, model.files))
      .filter((candidate) => !hasTestImporterOnDisk(candidate.filePath, context.rootPath))
      .filter((candidate) => !isStandaloneExampleCandidate(candidate.filePath))
      .filter((candidate) => !isLikelyLibraryEntrypoint(candidate.filePath))
      .filter((candidate) => !isDocumentedCompatibilityEntrypoint(candidate.filePath, model.files, context.rootPath))
      .filter((candidate) => !isLikelyApiBoundaryEntrypoint(candidate.filePath, model.files))
      .filter((candidate) =>
          !shouldSuppressLikelyLibraryOrphan({
            filePath: candidate.filePath,
            context,
          }),
        )
        .map((candidate) => {
      const file = model.files.find(
        (current) =>
          current.relativePath === candidate.filePath ||
          current.filePath === candidate.filePath,
      );

      const source = file?.source ?? file?.content ?? "";

      if (isTypeOnlyContractCandidate(candidate.filePath, source)) {
        return undefined;
      }

      return createCrossFileFinding({
        rule: X004_RULE,
        filePath: candidate.filePath,
        source,
        startLine: 1,
        startColumn: 1,
        title: "Source file appears to be orphaned",
        problem:
          "This source file is not imported by another source file and is not a recognized route, entry file, barrel file, config file, or test file.",
        evidence: [
          `File: ${candidate.filePath}.`,
          `Reason: ${candidate.reason}.`,
          `Layer: ${candidate.layer}.`,
        ],
        recommendation:
          "Remove it if unused, route it if it is an entry point, or import it from the intended feature boundary.",
        impactAreas: ["maintainability", "architecture", "repository-hygiene"],
        relatedFiles: [candidate.filePath],
        tags: ["cross-file", "orphan", "dead-code", "import-graph"],
        dedupeParts: [candidate.filePath, candidate.reason],
      });
    })
    .filter((finding): finding is Finding => Boolean(finding));
  },
};


function isLikelyInternalLibraryModule(filePath: string): boolean {
  const normalized = normalizeSourcePath(filePath);

  return (
    /(^|\/)(baseline|calibration|classifier|command|config|context|detectors|discovery|files|findings|graphs|ignore|output|parser|performance|profile|profiler|project-model|recommendations|renderers|rules|runtime|scoring|utils)\//i.test(normalized) ||
    /(^|\/)(quality|run-quality-scan)\.(ts|tsx|js|jsx|mts|cts)$/i.test(normalized) ||
    /(^|\/)[^/]+-(helpers?|utils?|types?|schema|schemas|registry|manifest|config|options)\.(ts|tsx|js|jsx|mts|cts)$/i.test(normalized)
  );
}

function isSubfolderScanContext(context: CrossFileRuleContext): boolean {
  const rootPath = String(context.rootPath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+$/, "");

  return (
    /(^|\/)src$/i.test(rootPath) ||
    /(^|\/)src\/quality$/i.test(rootPath) ||
    /(^|\/)src\/[^/]+$/i.test(rootPath)
  );
}

function shouldSuppressLikelyLibraryOrphan(input: {
  filePath: string;
  context: CrossFileRuleContext;
}): boolean {
  return (
    isSubfolderScanContext(input.context) &&
    isLikelyInternalLibraryModule(input.filePath)
  );
}


export default x004OrphanSourceFile;

function isRecognizedEntryCandidate(filePath: string, files: Array<{
  filePath?: string;
  relativePath?: string;
  isRouteFile?: boolean;
  isApiFile?: boolean;
  classification?: {
    role?: string;
    roles?: string[];
  };
}>): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  const file = files.find((current) => {
    const currentPath = (current.relativePath ?? current.filePath ?? "").replace(/\\/g, "/");
    return currentPath === normalized;
  });

  return (
    /(^|\/)(test-d|tests?|__tests__|__mocks__|integration|e2e|__e2e__|cypress|playwright|fixtures?|demos?|stories?)\//i.test(normalized) ||
    /\.(test|spec|stories|story)\.(ts|tsx|js|jsx|mts|cts|d\.ts)$/i.test(normalized) ||
    // Test files also use `-test.ts` / `_spec.tsx` separators; runners load them
    // directly, so nothing imports them and they are not orphans.
    /[.\-_](test|spec)\.(ts|tsx|js|jsx|mts|cts)$/i.test(normalized) ||
    /(^|\/)(next-env\.d\.ts|vite-env\.d\.ts|astro-env\.d\.ts|remix\.env\.d\.ts)$/i.test(normalized) ||
    file?.isRouteFile === true ||
    file?.isApiFile === true ||
    file?.classification?.role === "page" ||
    file?.classification?.role === API_ROUTE_ID ||
    file?.classification?.roles?.includes("page") === true ||
    file?.classification?.roles?.includes(API_ROUTE_ID) === true ||
    /(^|\/)app\/.+\/(page|layout|route|loading|error|not-found)\.(ts|tsx|js|jsx)$/i.test(normalized) ||
    /(^|\/)app\/api\/.+\/route\.(ts|tsx|js|jsx)$/i.test(normalized) ||
    /(^|\/)pages\/api\/.+\.(ts|tsx|js|jsx)$/i.test(normalized)
  );
}


function hasTestImporterOnDisk(filePath: string, rootPath?: string): boolean {
  if (!rootPath) {
    return false;
  }

  const testsRoot = findNearestTestsRoot(rootPath);

  if (!testsRoot) {
    return false;
  }

  const repositoryRoot = path.dirname(testsRoot);
  const normalizedTargetCandidates = new Set([
    stripSourceExtension(normalizeSourcePath(filePath)),
    stripSourceExtension(
      normalizeSourcePath(path.relative(repositoryRoot, path.join(rootPath, filePath))),
    ),
  ]);

  for (const testFilePath of listTestSourceFiles(testsRoot)) {
    const testSource = readFileSafely(testFilePath);
    const importSpecifiers = extractImportSpecifiers(testSource);

    for (const importSpecifier of importSpecifiers) {
      const resolvedImport = resolveTestImportSpecifier({
        importSpecifier,
        testFilePath,
        repositoryRoot,
      });

      if (resolvedImport && normalizedTargetCandidates.has(resolvedImport)) {
        return true;
      }
    }
  }

  return false;
}

function findNearestTestsRoot(startPath: string): string | undefined {
  let current = path.resolve(startPath);

  while (true) {
    const candidate = path.join(current, "tests");

    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }

    const parent = path.dirname(current);

    if (parent === current) {
      return undefined;
    }

    current = parent;
  }
}

function listTestSourceFiles(directory: string): string[] {
  const result: string[] = [];

  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name === "coverage"
      ) {
        continue;
      }

      result.push(...listTestSourceFiles(absolutePath));
      continue;
    }

    if (/\.(test|spec)\.(ts|tsx|js|jsx|mts|cts)$/i.test(entry.name)) {
      result.push(absolutePath);
    }
  }

  return result;
}

function extractImportSpecifiers(source: string): string[] {
  const specifiers = new Set<string>();

  for (const match of source.matchAll(/\bimport\s+(?:[^"'`]+?\s+from\s+)?["']([^"']+)["']/g)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
  }

  for (const match of source.matchAll(/\bexport\s+[^"'`]+?\s+from\s+["']([^"']+)["']/g)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
  }

  for (const match of source.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
  }

  return [...specifiers];
}

function resolveTestImportSpecifier(input: {
  importSpecifier: string;
  testFilePath: string;
  repositoryRoot: string;
}): string | undefined {
  if (!input.importSpecifier.startsWith(".")) {
    return undefined;
  }

  const absoluteImportPath = path.resolve(
    path.dirname(input.testFilePath),
    input.importSpecifier,
  );

  const repositoryRelativePath = normalizeSourcePath(
    path.relative(input.repositoryRoot, absoluteImportPath),
  );

  if (!repositoryRelativePath || repositoryRelativePath.startsWith("..")) {
    return undefined;
  }

  return stripSourceExtension(repositoryRelativePath);
}

function stripSourceExtension(filePath: string): string {
  return filePath.replace(/\.(ts|tsx|js|jsx|mts|cts)$/i, "");
}

function readFileSafely(filePath: string): string {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function isStandaloneExampleCandidate(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return normalized.startsWith("examples/") || normalized.includes("/examples/");
}

function isScriptOrMigrationEntrypoint(filePath: string): boolean {
  const normalized = normalizeSourcePath(filePath);

  return (
    /(^|\/)(scripts?|migrations?|seed)\//i.test(normalized) ||
    /(^|\/)(reports?|generators?|generated-evidence|quality-evaluation)\//i.test(normalized) ||
    /(^|\/)[^/]*(?:report|scorecard|generator|evidence)[^/]*\.(ts|js|mjs|cjs)$/i.test(normalized) ||
    /(^|\/)\d{8,}[-_].+\.(ts|js|mjs|cjs)$/i.test(normalized)
  );
}

type PackageJsonReference = {
  packagePath: string;
  value: string;
  kind: "entry" | "script" | "file";
};

function isPackageManifestReferencedEntrypoint(
  filePath: string,
  files: Array<{ filePath?: string; relativePath?: string; source?: string; content?: string }>,
  rootPath?: string,
): boolean {
  const normalized = normalizeSourcePath(filePath);

  for (const reference of getPackageJsonReferences(files, rootPath)) {
    if (matchesPackageJsonReference(normalized, reference)) {
      return true;
    }
  }

  return false;
}

function getPackageJsonReferences(
  files: Array<{ filePath?: string; relativePath?: string; source?: string; content?: string }>,
  rootPath?: string,
): PackageJsonReference[] {
  const references: PackageJsonReference[] = [];

  for (const file of files) {
    const currentPath = normalizeSourcePath(file.relativePath ?? file.filePath ?? "");

    if (!/(^|\/)package\.json$/i.test(currentPath)) {
      continue;
    }

    references.push(...extractPackageJsonReferences(file.source ?? file.content ?? "", currentPath));
  }

  if (rootPath) {
    for (const packageJsonPath of findPackageJsonFiles(rootPath)) {
      try {
        const packageRelativePath = normalizeSourcePath(path.relative(rootPath, packageJsonPath));
        references.push(...extractPackageJsonReferences(fs.readFileSync(packageJsonPath, "utf8"), packageRelativePath));
      } catch {
        // Ignore unreadable package manifests; X-004 should remain conservative.
      }
    }
  }

  return references;
}

function extractPackageJsonReferences(source: string, packagePath: string): PackageJsonReference[] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(source);
  } catch {
    return [];
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [];
  }

  const manifest = parsed as Record<string, unknown>;
  const references: PackageJsonReference[] = [];
  const packageDirectory = packagePath.split("/").slice(0, -1).join("/");

  for (const field of ["main", "module", "browser", "types", "typings", "unpkg"]) {
    collectManifestValues(manifest[field]).forEach((value) => {
      references.push({ packagePath: packageDirectory, value, kind: "entry" });
    });
  }

  collectManifestValues(manifest.bin).forEach((value) => {
    references.push({ packagePath: packageDirectory, value, kind: "entry" });
  });

  collectManifestValues(manifest.exports).forEach((value) => {
    references.push({ packagePath: packageDirectory, value, kind: "entry" });
  });

  collectManifestValues(manifest.scripts).forEach((value) => {
    references.push({ packagePath: packageDirectory, value, kind: "script" });
  });

  collectManifestValues(manifest.files).forEach((value) => {
    references.push({ packagePath: packageDirectory, value, kind: "file" });
  });

  return references;
}

function collectManifestValues(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectManifestValues(entry));
  }

  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap((entry) => collectManifestValues(entry));
  }

  return [];
}

function matchesPackageJsonReference(filePath: string, reference: PackageJsonReference): boolean {
  const normalizedValue = normalizeSourcePath(reference.value.replace(/^node\s+/, "").replace(/^tsx\s+/, "").replace(/^ts-node\s+/, ""));
  const packagePrefix = reference.packagePath ? `${reference.packagePath}/` : "";
  const packageRelativeFilePath = filePath.startsWith(packagePrefix)
    ? filePath.slice(packagePrefix.length)
    : filePath;

  if (reference.kind === "script") {
    return matchesCommandReference(packageRelativeFilePath, normalizedValue);
  }

  if (reference.kind === "file") {
    return matchesPackageFilesReference(packageRelativeFilePath, normalizedValue);
  }

  return referencePathVariants(packageRelativeFilePath).some((candidate) => normalizedValue === candidate);
}

function matchesCommandReference(filePath: string, command: string): boolean {
  const variants = referencePathVariants(filePath);
  const commandTokens = command
    .split(/\s+/)
    .map((token) => normalizeSourcePath(token.replace(/^["']|["']$/g, "")));

  return commandTokens.some((token) => variants.includes(token));
}

function matchesPackageFilesReference(filePath: string, manifestValue: string): boolean {
  const normalizedValue = normalizeSourcePath(manifestValue).replace(/\/+$/, "");

  if (!normalizedValue || normalizedValue === ".") {
    return false;
  }

  if (referencePathVariants(filePath).includes(normalizedValue)) {
    return true;
  }

  // A package `files` directory exposes implementation files as the published
  // package surface. Treat it as an entrypoint signal only when the file also
  // looks like a public contract, not as a blanket orphan suppression.
  return filePath.startsWith(`${normalizedValue}/`) && isLikelyPublishedContractPath(filePath);
}

function isLikelyPublishedContractPath(filePath: string): boolean {
  return /(^|\/)(index|main|public-api|api-response|types?|contracts?)\.(ts|tsx|js|jsx|mts|cts|d\.ts)$/i.test(filePath) ||
    /(^|\/)(types?|contracts?)\//i.test(filePath);
}

function referencePathVariants(filePath: string): string[] {
  const normalized = normalizeSourcePath(filePath);
  const withoutExtension = stripSourceExtension(normalized);
  const distPath = stripSourceExtension(normalized.replace(/^src\//, "dist/"));
  const libPath = stripSourceExtension(normalized.replace(/^src\//, "lib/"));
  const distServerPath = stripSourceExtension(normalized.replace(/^server\/src\//, "dist-server/server/src/"));

  return uniqueStrings([
    normalized,
    `./${normalized}`,
    withoutExtension,
    `./${withoutExtension}`,
    `${withoutExtension}.js`,
    `./${withoutExtension}.js`,
    `${withoutExtension}.mjs`,
    `./${withoutExtension}.mjs`,
    `${withoutExtension}.d.ts`,
    `./${withoutExtension}.d.ts`,
    `${distPath}.js`,
    `./${distPath}.js`,
    `${libPath}.js`,
    `./${libPath}.js`,
    `${distServerPath}.js`,
    `./${distServerPath}.js`,
  ]);
}

function hasDynamicRuntimeReference(
  filePath: string,
  files: Array<{ filePath?: string; relativePath?: string; source?: string; content?: string }>,
): boolean {
  const normalizedTarget = stripSourceExtension(normalizeSourcePath(filePath));

  return files.some((file) => {
    const currentPath = normalizeSourcePath(file.relativePath ?? file.filePath ?? "");

    if (!currentPath || currentPath === filePath) {
      return false;
    }

    const currentDirectory = currentPath.split("/").slice(0, -1).join("/");
    const source = file.source ?? file.content ?? "";

    return extractDynamicImportSpecifiers(source).some((specifier) => {
      if (!specifier.startsWith(".")) {
        return false;
      }

      const resolved = stripSourceExtension(normalizeSourcePath(path.posix.normalize(`${currentDirectory}/${specifier}`)));
      return resolved === normalizedTarget;
    });
  });
}

function extractDynamicImportSpecifiers(source: string): string[] {
  const specifiers = new Set<string>();

  for (const match of source.matchAll(/\bimport\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
  }

  for (const match of source.matchAll(/\brequire\s*\(\s*["'`]([^"'`]+)["'`]\s*\)/g)) {
    if (match[1]) {
      specifiers.add(match[1]);
    }
  }

  return [...specifiers];
}

function isPackageScriptEntrypoint(
  filePath: string,
  files: Array<{ filePath?: string; relativePath?: string; source?: string; content?: string }>,
  rootPath?: string,
): boolean {
  const normalized = normalizeSourcePath(filePath);
  const runtimePath = stripSourceExtension(normalized);
  const builtServerPath = stripSourceExtension(normalized.replace(/^server\/src\//, "dist-server/server/src/"));
  const builtCliPath = stripSourceExtension(normalized.replace(/^src\//, "dist/"));

  const packageSources = [
    ...files.flatMap((file) => {
    const currentPath = normalizeSourcePath(file.relativePath ?? file.filePath ?? "");

    if (!/(^|\/)package\.json$/i.test(currentPath)) {
        return [];
    }

      return [file.source ?? file.content ?? ""];
    }),
    ...readPackageJsonSources(rootPath),
  ];

  return packageSources.some((source) => {
    return [runtimePath, builtServerPath, builtCliPath].some((candidatePath) => {
      return source.includes(`${candidatePath}.ts`) ||
        source.includes(`${candidatePath}.js`) ||
        source.includes(`${candidatePath}.mjs`) ||
        source.includes(candidatePath);
    });
  });
}

function readPackageJsonSources(rootPath?: string): string[] {
  if (!rootPath) {
    return [];
  }

  const result: string[] = [];

  for (const packageJsonPath of findPackageJsonFiles(rootPath)) {
    try {
      result.push(fs.readFileSync(packageJsonPath, "utf8"));
    } catch {
      // Ignore unreadable package manifests; orphan detection should degrade
      // conservatively instead of failing the scan.
    }
  }

  return result;
}

function findPackageJsonFiles(rootPath: string): string[] {
  const result: string[] = [];
  const root = path.resolve(rootPath);

  function visit(directory: string, depth: number): void {
    if (depth > 4) return;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "dist" || entry.name === "build") {
        continue;
      }

      const absolutePath = path.join(directory, entry.name);

      if (entry.isFile() && entry.name === "package.json") {
        result.push(absolutePath);
        continue;
      }

      if (entry.isDirectory()) {
        visit(absolutePath, depth + 1);
      }
    }
  }

  visit(root, 0);
  return result;
}

function isTypeOnlyContractCandidate(filePath: string, source: string): boolean {
  const normalized = normalizeSourcePath(filePath);

  if (!/(^|\/)(types?|contracts?)\//i.test(normalized) && !/(^|\/)[^/]*contract[^/]*\.(ts|tsx)$/i.test(normalized)) {
    return false;
  }

  const withoutImports = source
    .replace(/^\s*import\s+type\s+[\s\S]*?;\s*$/gm, "")
    .replace(/^\s*import\s+\{[\s\S]*?\}\s+from\s+["'][^"']+["'];\s*$/gm, "")
    .replace(/^\s*export\s+\{\s*type\s+[\s\S]*?\}\s+from\s+["'][^"']+["'];\s*$/gm, "")
    .replace(/^\s*export\s+type\s+[\s\S]*?;\s*$/gm, "")
    .replace(/^\s*export\s+interface\s+[\s\S]*?^\}\s*$/gm, "")
    .replace(/^\s*$/gm, "");

  return !/\bexport\s+(?:const|let|var|function|class|async\s+function)\b/.test(withoutImports);
}

function isLikelyLibraryEntrypoint(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");

  return (
    /(^|\/)src\/(index|main|entry|public-api)\.(ts|tsx|js|jsx|mts|cts)$/i.test(normalized) ||
    /(^|\/)src\/api\/public-api\.(ts|tsx|js|jsx|mts|cts)$/i.test(normalized)
  );
}

function isDocumentedCompatibilityEntrypoint(
  filePath: string,
  files: Array<{
    filePath?: string;
    relativePath?: string;
    source?: string;
    content?: string;
  }>,
  rootPath?: string,
): boolean {
  const normalized = normalizeSourcePath(filePath);

  if (!isLikelyCompatibilityEntrypointPath(normalized)) {
    return false;
  }

  return hasNearbyEntrypointDocumentation(normalized, files, rootPath);
}

function isLikelyCompatibilityEntrypointPath(filePath: string): boolean {
  return (
    /(^|\/)(entrypoints?|facades?|compat|compatibility|legacy)\//i.test(filePath) ||
    /(^|\/)[^/]*(entrypoint|facade|compat|legacy|wrapper)[^/]*\.(ts|tsx|js|jsx|mts|cts)$/i.test(filePath)
  );
}

function hasNearbyEntrypointDocumentation(
  filePath: string,
  files: Array<{
    filePath?: string;
    relativePath?: string;
    source?: string;
    content?: string;
  }>,
  rootPath?: string,
): boolean {
  const directory = filePath.split("/").slice(0, -1).join("/");
  const parentDirectory = directory.split("/").slice(0, -1).join("/");

  const candidateReadmes = uniqueStrings([
    `${directory}/README.md`,
    `${directory}/readme.md`,
    parentDirectory ? `${parentDirectory}/README.md` : "README.md",
    parentDirectory ? `${parentDirectory}/readme.md` : "readme.md",
  ]);

  if (hasDocumentationInModel(candidateReadmes, files)) {
    return true;
  }

  return hasDocumentationOnDisk(candidateReadmes, rootPath);
}

function hasDocumentationInModel(
  candidateReadmes: string[],
  files: Array<{
    filePath?: string;
    relativePath?: string;
    source?: string;
    content?: string;
  }>,
): boolean {
  return files.some((file) => {
    const currentPath = normalizeSourcePath(file.relativePath ?? file.filePath ?? "");

    if (!candidateReadmes.includes(currentPath)) {
      return false;
    }

    return isEntrypointDocumentation(file.source ?? file.content ?? "");
  });
}

function hasDocumentationOnDisk(candidateReadmes: string[], rootPath?: string): boolean {
  if (!rootPath) {
    return false;
  }

  return candidateReadmes.some((readmePath) => {
    try {
      const absolutePath = path.join(rootPath, readmePath);

      if (!fs.existsSync(absolutePath)) {
        return false;
      }

      return isEntrypointDocumentation(fs.readFileSync(absolutePath, "utf8"));
    } catch {
      return false;
    }
  });
}

function isEntrypointDocumentation(source: string): boolean {
  return /compatibility|legacy|transitional|public api|public-api|entrypoint|facade|wrapper/i.test(source);
}

function isLikelyApiBoundaryEntrypoint(
  filePath: string,
  files: Array<{
    filePath?: string;
    relativePath?: string;
    source?: string;
    content?: string;
    isApiFile?: boolean;
    isRouteFile?: boolean;
    classification?: {
      role?: string;
      roles?: string[];
    };
  }>,
): boolean {
  const normalized = normalizeSourcePath(filePath);

  const file = files.find((current) => {
    const currentPath = normalizeSourcePath(current.relativePath ?? current.filePath ?? "");
    return currentPath === normalized;
  });

  const source = file?.source ?? file?.content ?? "";

  const isApiPath =
    /(^|\/)(src\/)?(api|routes|route|server|controllers|handlers)\//i.test(normalized) ||
    /(^|\/)[^/]*(handler|controller|route)\.(ts|tsx|js|jsx|mts|cts)$/i.test(normalized);

  const isApiClassified =
    file?.isApiFile === true ||
    file?.isRouteFile === true ||
    file?.classification?.role === API_ROUTE_ID ||
    file?.classification?.role === "route_handler" ||
    file?.classification?.roles?.includes(API_ROUTE_ID) === true ||
    file?.classification?.roles?.includes("route_handler") === true;

  const exportsHttpHandler =
    /\bexport\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(source) ||
    /\bexport\s+const\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/.test(source);

  const exportsNamedApiHandler =
    /\bexport\s+(async\s+)?function\s+[A-Za-z_$][\w$]*(Handler|Controller)\b/.test(source) ||
    /\bexport\s+const\s+[A-Za-z_$][\w$]*(Handler|Controller)\s*=/.test(source) ||
    /\bexport\s+default\s+(async\s+)?function\b/.test(source);

  return (isApiPath || isApiClassified) && (exportsHttpHandler || exportsNamedApiHandler);
}

function normalizeSourcePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))];
}

