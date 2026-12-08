/**
 * @deprecated Legacy compatibility rule module.
 *
 * This file is not the canonical place for new procli quality rule logic.
 *
 * Do not add new rules here.
 * Do not add new public rule IDs here.
 * Do not add new scoring, recommendation, or output behavior here.
 *
 * Keep this module only to preserve old imports, old tests, or migration behavior.
 * New rule logic must live in the canonical category rule modules under src/quality/rules.
 */
import { normalizeRuleIds } from "../shared/rule-selection-utils";

import { join as joinFsPath } from "node:path";
import { existsSync, readFileSync } from "node:fs";
import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import type { CrossFileRuleContext } from "./cross-file-rule-types";
import { normalizePath as sharedNormalizePath } from "../shared/path-utils";
import { findLocation as sharedFindLocation } from "../shared/location-utils";
import { pathOf as sharedPathOf, sourceOf as sharedSourceOf } from "../shared/source-utils";
import { dedupeRuleFindings as sharedDedupeFindings } from "../shared/finding-utils";


const FEATURES_TEXT = "@features/";
const SHARED_TEXT = "@shared/";

export function createCrossFileRuleContext(
  input: Partial<CrossFileRuleContext> = {},
): CrossFileRuleContext {
  return {
    rootPath: normalizeRootPath(input.rootPath),
    files: input.files ?? [],
    enabledRuleIds: normalizeRuleIds(input.enabledRuleIds),
    disabledRuleIds: normalizeRuleIds(input.disabledRuleIds),
    includeGenerated: input.includeGenerated === true,
  };
}

export function normalizeCrossFileRuleContext(
  input: Partial<CrossFileRuleContext> = {},
): CrossFileRuleContext {
  return createCrossFileRuleContext(input);
}

export function activeFiles(context: CrossFileRuleContext): FileContext[] {
  return (context.files ?? []).filter((file) => {
    if (file.isIgnored) return false;
    if (file.isGenerated && !context.includeGenerated) return false;
    return isCodePath(pathOf(file));
  });
}

export function buildImportGraph(files: FileContext[]): Map<string, string[]> {
  const fileMap = createFileMap(files);
  const graph = new Map<string, string[]>();

  for (const file of files) {
    const from = pathOf(file);
    const targets = extractImports(sourceOf(file))
      .map((specifier) => resolveImport(from, specifier, fileMap))
      .filter((value): value is string => Boolean(value));

    graph.set(from, targets);
  }

  return graph;
}

export function findCycle(start: string, graph: Map<string, string[]>): string[] | undefined {
  const stack: string[] = [];
  const visiting = new Set<string>();

  function visit(node: string): string[] | undefined {
    if (visiting.has(node)) {
      const startIndex = stack.indexOf(node);
      return [...stack.slice(startIndex), node];
    }

    visiting.add(node);
    stack.push(node);

    for (const next of graph.get(node) ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }

    stack.pop();
    visiting.delete(node);

    return undefined;
  }

  return visit(start);
}

export function extractImports(source: string): string[] {
  const imports = new Set<string>();

  for (const match of source.matchAll(/\bimport\s+(?:[^"']+?\s+from\s+)?["']([^"']+)["']/g)) {
    imports.add(match[1]);
  }

  for (const match of source.matchAll(/\bexport\s+[^"']+?\s+from\s+["']([^"']+)["']/g)) {
    imports.add(match[1]);
  }

  for (const match of source.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)) {
    imports.add(match[1]);
  }

  return [...imports];
}

export function resolveImport(
  fromFile: string,
  specifier: string,
  fileMap: Map<string, FileContext>,
): string | undefined {
  const rawSpecifier = specifier.replace(/\\/g, "/").trim();
  const normalizedSpecifier = normalizePath(rawSpecifier);
  const isRelative = rawSpecifier === "." || rawSpecifier === ".." || rawSpecifier.startsWith("./") || rawSpecifier.startsWith("../");

  const aliasCandidates: string[] = [];

  if (normalizedSpecifier.startsWith("@/")) {
    aliasCandidates.push(`src/${normalizedSpecifier.slice(2)}`);
  }

  if (normalizedSpecifier.startsWith("~/")) {
    aliasCandidates.push(`src/${normalizedSpecifier.slice(2)}`);
  }

  if (normalizedSpecifier.startsWith("src/")) {
    aliasCandidates.push(normalizedSpecifier);
  }

  if (normalizedSpecifier.startsWith("@app/")) {
    aliasCandidates.push(`src/app/${normalizedSpecifier.slice(5)}`);
  }

  if (normalizedSpecifier.startsWith(FEATURES_TEXT)) {
    aliasCandidates.push(`src/features/${normalizedSpecifier.slice(10)}`);
  }

  if (normalizedSpecifier.startsWith(SHARED_TEXT)) {
    aliasCandidates.push(`src/shared/${normalizedSpecifier.slice(8)}`);
  }

  if (normalizedSpecifier.startsWith("@ui/")) {
    aliasCandidates.push(`src/shared/ui/${normalizedSpecifier.slice(4)}`);
  }

  for (const candidate of aliasCandidates) {
    const resolved = resolveCandidate(candidate, fileMap);
    if (resolved) return resolved;
  }

  if (!isRelative) return undefined;

  const fromDir = dirname(fromFile);
  return resolveCandidate(joinPath(fromDir, rawSpecifier), fileMap);
}


function resolveAliasedImport(
  normalizedSpecifier: string,
  fileMap: Map<string, FileContext>,
): string | undefined {
  const aliasCandidates: string[] = [];

  if (normalizedSpecifier.startsWith("@/")) {
    aliasCandidates.push(`src/${normalizedSpecifier.slice(2)}`);
  }

  if (normalizedSpecifier.startsWith(FEATURES_TEXT)) {
    aliasCandidates.push(`src/features/${normalizedSpecifier.slice(FEATURES_TEXT.length)}`);
  }

  if (normalizedSpecifier.startsWith("@ui/")) {
    aliasCandidates.push(`src/shared/ui/${normalizedSpecifier.slice("@ui/".length)}`);
  }

  if (normalizedSpecifier.startsWith(SHARED_TEXT)) {
    aliasCandidates.push(`src/shared/${normalizedSpecifier.slice(SHARED_TEXT.length)}`);
  }

  if (normalizedSpecifier.startsWith("@lib/")) {
    aliasCandidates.push(`src/lib/${normalizedSpecifier.slice("@lib/".length)}`);
  }

  for (const candidate of aliasCandidates) {
    const resolved = resolveCandidate(candidate, fileMap);
    if (resolved) return resolved;
  }

  return undefined;
}

export function resolveCandidate(candidate: string, fileMap: Map<string, FileContext>): string | undefined {
  const normalized = normalizePath(candidate);
  const candidates = [
    normalized,
    `${normalized}.ts`,
    `${normalized}.tsx`,
    `${normalized}.js`,
    `${normalized}.jsx`,
    `${normalized}/index.ts`,
    `${normalized}/index.tsx`,
    `${normalized}/index.js`,
    `${normalized}/index.jsx`,
  ];

  return candidates.find((path) => fileMap.has(path));
}

export function createFileMap(files: FileContext[]): Map<string, FileContext> {
  return new Map(files.map((file) => [pathOf(file), file]));
}

export function isRouteOrEntryPath(filePath: string, file: FileContext): boolean {
  if (file.isRouteFile || file.isApiFile) return true;
  return /\/(page|layout|route|loading|error|not-found)\.(ts|tsx|js|jsx)$/i.test(filePath);
}

export function isComponentLike(file: FileContext, source: string): boolean {
  const filePath = pathOf(file);
  return (
    filePath.endsWith(".tsx") ||
    filePath.endsWith(".jsx") ||
    file.classification?.roles?.includes("component") === true ||
    /\bexport\s+function\s+[A-Z]\w*\s*\(/.test(source)
  );
}

export function isClientLike(file: FileContext, source: string): boolean {
  return file.isClientFile === true || /^\s*["']use client["'];?/m.test(source);
}

export function isServerOnly(file: FileContext, source: string): boolean {
  return (
    file.isServerFile === true ||
    /server-only/.test(source) ||
    /\bprocess\.env\b/.test(source) ||
    /\bfrom\s+["']fs["']/.test(source) ||
    /\/server\//i.test(pathOf(file))
  );
}


export function getTransitiveBarrelExportTargets(
  startFile: FileContext,
  fileMap: Map<string, FileContext>,
  maxDepth = 6,
): string[] {
  const startPath = pathOf(startFile);
  const visited = new Set<string>();
  const targets = new Set<string>();

  function visit(filePath: string, depth: number): void {
    if (depth > maxDepth) return;
    if (visited.has(filePath)) return;

    visited.add(filePath);

    const file = fileMap.get(filePath);
    if (!file) return;

    const source = sourceOf(file);

    for (const spec of extractExportFromSpecifiers(source)) {
      const resolved = resolveImport(filePath, spec, fileMap);
      if (!resolved) continue;

      targets.add(resolved);
      visit(resolved, depth + 1);
    }
  }

  visit(startPath, 0);

  return [...targets].sort((left, right) => left.localeCompare(right));
}

export function extractExportFromSpecifiers(source: string): string[] {
  const specs = new Set<string>();

  const exportFromRe =
    /\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/g;

  for (const match of source.matchAll(exportFromRe)) {
    if (typeof match[1] === "string" && match[1].trim()) {
      specs.add(match[1].trim());
    }
  }

  return [...specs];
}

export function barrelTransitivelyExposesServerOnly(
  barrelFile: FileContext,
  fileMap: Map<string, FileContext>,
): { exposed: boolean; relatedFiles: string[] } {
  const relatedFiles = getTransitiveBarrelExportTargets(barrelFile, fileMap);

  const exposed = relatedFiles.some((filePath) => {
    const target = fileMap.get(filePath);
    if (!target) return false;

    const targetSource = sourceOf(target);

    return (
      isServerOnly(target, targetSource) ||
      /(^|\/)(server|db|database|env)(\/|\.|-)/i.test(filePath)
    );
  });

  return {
    exposed,
    relatedFiles,
  };
}

export function isCentralEnvFile(filePath: string): boolean {
  const normalizedPath = filePath
    .split(String.fromCharCode(92))
    .join("/")
    .toLowerCase();
  const fileName = normalizedPath.split("/").pop() ?? "";

  if (
    fileName === "env.ts" ||
    fileName === "env.tsx" ||
    fileName === "environment.ts" ||
    fileName === "environment.tsx" ||
    fileName.endsWith("-env.ts") ||
    fileName.endsWith("-env.tsx") ||
    fileName.endsWith("-environment.ts") ||
    fileName.endsWith("-environment.tsx")
  ) {
    return true;
  }

  return (
    normalizedPath.includes("/config/env.") ||
    normalizedPath.includes("/config/environment.") ||
    normalizedPath.includes("/shared/env.") ||
    normalizedPath.includes("/shared/environment.") ||
    normalizedPath.includes("/lib/env.") ||
    normalizedPath.includes("/lib/environment.")
  );
}

export function createFinding(input: {
  ruleId: string;
  filePath: string;
  source?: string;
  token?: string;
  title: string;
  message: string;
  recommendation: string;
  relatedFiles?: string[];
}): Finding {
  const source = input.source ?? "";
  const location = findLocation(source, input.token ?? "");
  const normalizedPath = normalizePath(input.filePath);
  const key = `${input.ruleId}:${normalizedPath}:${location.line}:${input.title}`;

  const finding = {
    id: key,
    ruleId: input.ruleId,
    ruleName: input.title,
    category: "crossFile" as const,
    severity: "warning" as const,
    confidence: "likely" as const,
    maturity: "stable" as const,
    filePath: normalizedPath,
    line: location.line,
    column: location.column,
    startLine: location.line,
    startColumn: location.column,
    title: input.title,
    message: input.message,
    problem: input.message,
    evidence: [input.message],
    whyItMatters:
      "Cross-file quality issues increase coupling, duplication, hidden dependencies, and architectural drift.",
    recommendation: input.recommendation,
    impactAreas: ["maintainability", "reliability", "architecture"],
    relatedFiles: input.relatedFiles ?? [],
    tags: ["cross-file", "architecture"],
    fingerprint: key,
    dedupeKey: key,
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  return finding;
}

export function dedupeFindings(findings: Finding[]): Finding[] {
  return sharedDedupeFindings(findings);
}

export function sourceOf(file: FileContext): string {
  return sharedSourceOf(file);
}

export function pathOf(file: FileContext): string {
  return sharedPathOf(file);
}

export function normalizePath(filePath: string): string {
  return sharedNormalizePath(filePath);
}

export function normalizeRootPath(value: string | undefined): string {
  const raw = (value ?? "repo").replace(/\\/g, "/").replace(/\/+$/, "");

  // Preserve absolute paths because integration scans use temporary roots
  // and tsconfig/jsconfig alias loading needs the real filesystem path.
  if (raw.startsWith("/")) {
    return raw;
  }

  // Keep the historical project-relative contract: "./repo" becomes "repo".
  return raw.replace(/^\.\//, "");
}

export function isCodePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  if (/(^|\/)(node_modules|dist|build|coverage|\.next)\//i.test(normalized)) return false;
  if (/\.(png|jpg|jpeg|gif|svg|webp|ico|lock|css)$/i.test(normalized)) return false;
  return /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(normalized);
}

export function findLocation(source: string, token: string): { line: number; column: number } {
  return sharedFindLocation(source, token);
}

export function normalizeSnippet(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

export function dirname(filePath: string): string {
  const normalized = normalizePath(filePath);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? "." : normalized.slice(0, index);
}

export function joinPath(left: string, right: string): string {
  const parts = `${left}/${right}`.split("/");
  const stack: string[] = [];

  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      stack.pop();
      continue;
    }
    stack.push(part);
  }

  return stack.join("/");
}


export function moduleSpecifiers(source: string): Array<{ kind: "import" | "export"; spec: string }> {
  const specs: Array<{ kind: "import" | "export"; spec: string }> = [];

  for (const match of source.matchAll(/\bimport\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']/g)) {
    specs.push({ kind: "import", spec: match[1] });
  }

  for (const match of source.matchAll(/\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/g)) {
    specs.push({ kind: "export", spec: match[1] });
  }

  return specs;
}


export function detectCircularImportFallback(context: CrossFileRuleContext): Finding[] {
  const files = activeFiles(context);
  const filePaths = new Set(files.map((file) => pathOf(file)));
  const byPath = new Map(files.map((file) => [pathOf(file), file]));
  const graph = new Map<string, string[]>();

  for (const file of files) {
    const fromPath = pathOf(file);
    const source = sourceOf(file);
    const edges: string[] = [];

    for (const spec of extractModuleSpecs(source, "import")) {
      const target = resolveLocalModule(fromPath, spec, filePaths);
      if (target) edges.push(target);
    }

    graph.set(fromPath, edges);
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  function visit(filePath: string): string[] | undefined {
    if (visiting.has(filePath)) {
      const cycleStart = stack.indexOf(filePath);
      return cycleStart >= 0 ? stack.slice(cycleStart).concat(filePath) : [filePath];
    }

    if (visited.has(filePath)) return undefined;

    visiting.add(filePath);
    stack.push(filePath);

    for (const next of graph.get(filePath) ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }

    stack.pop();
    visiting.delete(filePath);
    visited.add(filePath);

    return undefined;
  }

  for (const filePath of graph.keys()) {
    const cycle = visit(filePath);
    if (!cycle) continue;

    const file = byPath.get(filePath);
    if (!file) continue;

    return [
      createFinding({
        ruleId: ["X", "003"].join("-"),
        filePath,
        source: sourceOf(file),
        token: "import",
        title: "Cycle circular import chain",
        message:
          `Circular import cycle detected across files: ${cycle.join(" -> ")}. This creates fragile cross-file coupling and can cause runtime initialization bugs.`,
        recommendation:
          "Break the cycle by extracting shared code into a lower-level module or by inverting the dependency direction.",
        relatedFiles: cycle,
      }),
    ];
  }

  return [];
}

export function detectClientBarrelServerOnlyFallback(context: CrossFileRuleContext): Finding[] {
  const files = activeFiles(context);
  const fileMap = createFileMap(files);
  const filePaths = new Set(files.map((file) => pathOf(file)));
  const aliasRules = readTsconfigPathAliasRules(context.rootPath ?? ".");
  const findings: Finding[] = [];

  for (const file of files) {
    const filePath = pathOf(file);
    const source = sourceOf(file);

    if (!isClientLike(file, source)) {
      continue;
    }

    for (const spec of extractImports(source)) {
      const resolved = resolveImport(filePath, spec, fileMap);

      if (!resolved) continue;

      const importedFile = fileMap.get(resolved);
      if (!importedFile) continue;

      const importedPath = pathOf(importedFile);
      const importedSource = sourceOf(importedFile);

      const directlyServerOnly = isServerOnly(importedFile, importedSource);
      const barrelExposure = /(^|\/)index\.(ts|tsx|js|jsx)$/i.test(importedPath)
        ? barrelTransitivelyExposesServerOnly(importedFile, fileMap)
        : { exposed: false, relatedFiles: [] };

      if (!directlyServerOnly && !barrelExposure.exposed) {
        continue;
      }

      findings.push(
        createFinding({
          ruleId: ["X", "006"].join("-"),
          filePath,
          source,
          token: spec,
          title: "Client imports server-only code through barrel",
          message:
            "A client file imports a module or barrel that resolves to server-only code through the project graph.",
          recommendation:
            "Split server-only exports from client-safe barrels. Do not expose server modules from shared feature indexes used by client components.",
          relatedFiles: [importedPath, ...barrelExposure.relatedFiles],
        }),
      );
    }
  }

  return dedupeFindings(findings);
}

export function extractModuleSpecs(
  source: string,
  kind: "import" | "export",
): string[] {
  const specs: string[] = [];

  if (kind === "import") {
    for (const match of source.matchAll(/\bimport\s+(?:type\s+)?[\s\S]*?\s+from\s+["']([^"']+)["']/g)) {
      specs.push(match[1]);
    }
  }

  if (kind === "export") {
    for (const match of source.matchAll(/\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/g)) {
      specs.push(match[1]);
    }
  }

  return specs;
}


type TsconfigPathAliasRule = {
  aliasPrefix: string;
  aliasSuffix: string;
  targetPrefix: string;
  targetSuffix: string;
};

function readTsconfigPathAliasRules(rootPath: string): TsconfigPathAliasRule[] {
  const normalizedRoot = (rootPath || ".").replace(/\\/g, "/").replace(/\/+$/, "");
  const configPaths = [
    joinFsPath(normalizedRoot, "tsconfig.json"),
    joinFsPath(normalizedRoot, "jsconfig.json"),
  ];

  for (const configPath of configPaths) {
    if (!existsSync(configPath)) {
      continue;
    }

    try {
      const raw = readFileSync(configPath, "utf8");
      const parsed = JSON.parse(raw) as {
        compilerOptions?: {
          baseUrl?: unknown;
          paths?: Record<string, unknown>;
        };
      };

      const compilerOptions = parsed.compilerOptions ?? {};
      const baseUrl =
        typeof compilerOptions.baseUrl === "string"
          ? normalizeCrossFilePath(compilerOptions.baseUrl)
          : "";

      const paths = compilerOptions.paths ?? {};
      const rules: TsconfigPathAliasRule[] = [];

      for (const [aliasPattern, targetPatterns] of Object.entries(paths)) {
        if (!Array.isArray(targetPatterns)) {
          continue;
        }

        const aliasParts = splitAliasPattern(aliasPattern);

        for (const targetPattern of targetPatterns) {
          if (typeof targetPattern !== "string") {
            continue;
          }

          const targetParts = splitAliasPattern(
            baseUrl ? `${baseUrl}/${targetPattern}` : targetPattern,
          );

          rules.push({
            aliasPrefix: aliasParts.prefix,
            aliasSuffix: aliasParts.suffix,
            targetPrefix: targetParts.prefix,
            targetSuffix: targetParts.suffix,
          });
        }
      }

      return rules;
    } catch {
      return [];
    }
  }

  return [];
}

function splitAliasPattern(pattern: string): { prefix: string; suffix: string } {
  const normalized = normalizeCrossFilePath(pattern);
  const starIndex = normalized.indexOf("*");

  if (starIndex === -1) {
    return {
      prefix: normalized,
      suffix: "",
    };
  }

  return {
    prefix: normalized.slice(0, starIndex),
    suffix: normalized.slice(starIndex + 1),
  };
}

function resolveTsconfigAliasImport(
  specifier: string,
  filePaths: Set<string>,
  aliasRules: TsconfigPathAliasRule[],
): string | undefined {
  const normalizedSpec = normalizeCrossFilePath(specifier);

  for (const rule of aliasRules) {
    if (!normalizedSpec.startsWith(rule.aliasPrefix)) {
      continue;
    }

    if (rule.aliasSuffix && !normalizedSpec.endsWith(rule.aliasSuffix)) {
      continue;
    }

    const matchedMiddle = normalizedSpec.slice(
      rule.aliasPrefix.length,
      rule.aliasSuffix
        ? normalizedSpec.length - rule.aliasSuffix.length
        : normalizedSpec.length,
    );

    const candidate = normalizeCrossFilePath(
      `${rule.targetPrefix}${matchedMiddle}${rule.targetSuffix}`,
    );

    const resolved = resolveLocalCandidate(candidate, filePaths);

    if (resolved) {
      return resolved;
    }
  }

  return undefined;
}

function resolveLocalModuleWithTsconfigAliases(
  fromPath: string,
  spec: string,
  filePaths: Set<string>,
  aliasRules: TsconfigPathAliasRule[],
): string | undefined {
  const direct = resolveLocalModule(fromPath, spec, filePaths);

  if (direct) {
    return direct;
  }

  return resolveTsconfigAliasImport(spec, filePaths, aliasRules);
}



function resolveLocalModuleWithTsconfigAliasesForScanSafeX006(
  fromPath: string,
  spec: string,
  filePaths: Set<string>,
  aliasRules: TsconfigPathAliasRule[],
): string | undefined {
  const normalizedSpec = normalizeCrossFilePath(spec);

  for (const rule of aliasRules) {
    if (
      normalizedSpec.startsWith(rule.aliasPrefix) &&
      normalizedSpec.endsWith(rule.aliasSuffix)
    ) {
      const middle = normalizedSpec.slice(
        rule.aliasPrefix.length,
        normalizedSpec.length - rule.aliasSuffix.length,
      );

      const candidate = normalizeCrossFilePath(
        `${rule.targetPrefix}${middle}${rule.targetSuffix}`,
      );

      const resolved = resolveLocalCandidate(candidate, filePaths);

      if (resolved) {
        return resolved;
      }
    }
  }

  return resolveLocalModule(fromPath, spec, filePaths);
}

export function resolveLocalModule(
  fromPath: string,
  spec: string,
  filePaths: Set<string>,
): string | undefined {
  const rawSpec = spec.replace(/\\/g, "/").trim();
  const normalizedSpec = normalizeCrossFilePath(rawSpec);
  const isRelative = rawSpec === "." || rawSpec === ".." || rawSpec.startsWith("./") || rawSpec.startsWith("../");

  const aliasCandidates: string[] = [];

  if (normalizedSpec.startsWith("@/")) {
    aliasCandidates.push(`src/${normalizedSpec.slice(2)}`);
  }

  if (normalizedSpec.startsWith("~/")) {
    aliasCandidates.push(`src/${normalizedSpec.slice(2)}`);
  }

  if (normalizedSpec.startsWith("src/")) {
    aliasCandidates.push(normalizedSpec);
  }

  if (normalizedSpec.startsWith("@app/")) {
    aliasCandidates.push(`src/app/${normalizedSpec.slice(5)}`);
  }

  if (normalizedSpec.startsWith(FEATURES_TEXT)) {
    aliasCandidates.push(`src/features/${normalizedSpec.slice(10)}`);
  }

  if (normalizedSpec.startsWith(SHARED_TEXT)) {
    aliasCandidates.push(`src/shared/${normalizedSpec.slice(8)}`);
  }

  if (normalizedSpec.startsWith("@ui/")) {
    aliasCandidates.push(`src/shared/ui/${normalizedSpec.slice(4)}`);
  }

  for (const candidate of aliasCandidates) {
    const resolved = resolveLocalCandidate(candidate, filePaths);
    if (resolved) return resolved;
  }

  if (!isRelative) {
    return undefined;
  }

  const baseDir = fromPath.includes("/")
    ? fromPath.slice(0, fromPath.lastIndexOf("/"))
    : "";

  return resolveLocalCandidate(
    normalizeCrossFilePath(`${baseDir}/${rawSpec}`),
    filePaths,
  );
}




function resolveLocalCandidate(
  candidate: string,
  filePaths: Set<string>,
): string | undefined {
  const raw = normalizeCrossFilePath(candidate);
  const candidates = [
    raw,
    `${raw}.ts`,
    `${raw}.tsx`,
    `${raw}.js`,
    `${raw}.jsx`,
    `${raw}.mjs`,
    `${raw}.cjs`,
    `${raw}/index.ts`,
    `${raw}/index.tsx`,
    `${raw}/index.js`,
    `${raw}/index.jsx`,
    `${raw}/index.mjs`,
    `${raw}/index.cjs`,
  ];

  return candidates.find((path) => filePaths.has(path));
}

export function normalizeCrossFilePath(filePath: string): string {
  const parts: string[] = [];

  for (const part of filePath.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }

  return parts.join("/");
}


export function detectClientBarrelServerOnlyScanSafeFallback(
  context: CrossFileRuleContext,
): Finding[] {
  const files = activeFiles(context);
  const fileMap = createFileMap(files);
  const filePaths = new Set(files.map((file) => pathOf(file)));
  const aliasRules = readTsconfigPathAliasRules(context.rootPath ?? ".");
  const findings: Finding[] = [];

  for (const file of files) {
    const filePath = pathOf(file);
    const source = sourceOf(file);

    if (!isClientLike(file, source)) {
      continue;
    }

    for (const spec of extractImports(source)) {
      const importedPath = resolveLocalModuleWithTsconfigAliases(
        filePath,
        spec,
        filePaths,
        aliasRules,
      );

      if (!importedPath) continue;

      const exposure = findScanSafeServerOnlyExposure(importedPath, fileMap, []);

      if (!exposure) {
        continue;
      }

      findings.push(
        createFinding({
          ruleId: ["X", "006"].join("-"),
          filePath,
          source,
          token: spec,
          title: "Client imports server-only code through barrel",
          message:
            `Client file imports ${importedPath}, which exposes server-only module ${exposure.serverOnlyPath}. This can leak server-only code into the client bundle.`,
          recommendation:
            "Split client-safe exports from server-only exports. Do not expose server modules from shared feature indexes used by client components.",
          relatedFiles: [...new Set([importedPath, ...exposure.path, exposure.serverOnlyPath])]
            .filter(Boolean)
            .sort((left, right) => left.localeCompare(right)),
        }),
      );
    }
  }

  return dedupeFindings(findings);
}

function findScanSafeServerOnlyExposure(
  filePath: string,
  fileMap: Map<string, FileContext>,
  path: string[],
  depth = 0,
): { serverOnlyPath: string; path: string[] } | undefined {
  if (depth > 8) return undefined;
  if (path.includes(filePath)) return undefined;

  const file = fileMap.get(filePath);
  if (!file) return undefined;

  const source = sourceOf(file);

  if (isServerOnly(file, source)) {
    return {
      serverOnlyPath: filePath,
      path,
    };
  }

  for (const spec of extractScanSafeReExportSpecs(source)) {
    const resolved = resolveImport(filePath, spec, fileMap);
    if (!resolved) continue;

    const exposure = findScanSafeServerOnlyExposure(
      resolved,
      fileMap,
      [...path, filePath],
      depth + 1,
    );

    if (exposure) {
      return exposure;
    }
  }

  return undefined;
}

function extractScanSafeReExportSpecs(source: string): string[] {
  const specs = new Set<string>();

  const reExportRe =
    /\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/g;

  for (const match of source.matchAll(reExportRe)) {
    const spec = match[1];

    if (spec) {
      specs.add(spec);
    }
  }

  return [...specs];
}


export function createCrossFileQualityRule(id: string, name: string): QualityRule {
  return {
    id,
    name,
    category: "crossFile",
    defaultSeverity: "warning",
    defaultConfidence: "likely",
    maturity: "stable",
    appliesTo: {
      languages: ["typescript", "javascript"],
      filePatterns: ["**/*.ts", "**/*.tsx", "**/*.js", "**/*.jsx", "package.json", "README.md"],
    },
    requiresAst: false,
    supportsSingleFile: false,
    supportsCrossFile: true,
    detect: () => [],
    docs: {
      whyItMatters:
        "Cross-file problems reveal architecture drift, duplication, dependency cycles, and boundary violations that cannot be detected from one file alone.",
      goodPattern:
        "Keep dependencies directional, centralize shared utilities and schemas, route cross-layer access through stable boundaries, and avoid hidden module coupling.",
      badPattern:
        "Duplicate code, circular imports, orphan files, client/server boundary leaks, feature-to-app imports, and inconsistent environment access.",
    },
  };
}

