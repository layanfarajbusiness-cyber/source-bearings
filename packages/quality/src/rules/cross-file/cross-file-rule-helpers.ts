import { createFinding } from "../../findings/create-finding";
import type { Finding } from "../../findings/finding.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
import { sourceOf as getSource, pathOf as getFilePath } from "../shared/source-utils";
import { toPosixPath as sharedToPosixPath } from "../shared/path-utils";
import { splitLines as sharedSplitLines } from "../../utils/text-utils";
import { stripLineComment as sharedStripLineComment } from "../shared/comment-utils";
import { stableHash as sharedStableHash } from "@procli/shared/stable-hash";
import { firstSignalLocation as sharedFirstSignalLocation, uniqueSorted as sharedUniqueSorted } from "../shared/signal-utils";

export type MinimalParsedFileForCrossFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
  imports?: string[];
  exports?: string[];
};

export type MinimalCrossFileRuleContext = {
  parsedFiles?: ParsedFileResult[] | MinimalParsedFileForCrossFile[];
  options?: {
    filePath?: string;
  };
};

export type CrossFileRuleHelperInput = {
  rule: QualityRule;
  filePath: string;
  source: string;
};

export type CrossFileFindingInput = CrossFileRuleHelperInput & {
  title: string;
  problem: string;
  evidence: string[];
  recommendation: string;
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
  severity?: Finding["severity"];
  confidence?: Finding["confidence"];
  impactAreas?: Finding["impactAreas"];
  relatedFiles?: string[];
  tags?: string[];
  dedupeParts?: string[];
};

export type ImportEdge = {
  fromPath: string;
  toPath: string;
  specifier: string;
  line: number;
  column: number;
  kind: "static-import" | "dynamic-import" | "require" | "export-from";
};

export type ExportSignal = {
  filePath: string;
  line: number;
  column: number;
  name: string;
  kind: "named" | "default" | "type" | "namespace" | "unknown";
};

export type FileDependencyNode = {
  filePath: string;
  imports: ImportEdge[];
  importedBy: ImportEdge[];
  exports: ExportSignal[];
  roles: string[];
  source: string;
};

export type DependencyGraph = {
  nodes: Map<string, FileDependencyNode>;
  edges: ImportEdge[];
};

export type CrossFileSignal = {
  filePath: string;
  line: number;
  column: number;
  kind: string;
  evidence: string;
  relatedFiles?: string[];
  weight?: number;
};

const TEST_PATH_RE =
  /(\.test|\.spec)\.(ts|tsx|js|jsx)$|\/(__tests__|tests)\//i;

const GENERATED_PATH_RE =
  /\/(__generated__|generated|dist|build|coverage|node_modules)\//i;

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const STATIC_IMPORT_RE =
  /^\s*import\s+(?:type\s+)?(?:[^"']+\s+from\s+)?["']([^"']+)["']/;

const EXPORT_FROM_RE =
  /^\s*export\s+(?:type\s+)?(?:[^"']+\s+from\s+)?["']([^"']+)["']/;

const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/;

const REQUIRE_RE = /\brequire\s*\(\s*["']([^"']+)["']\s*\)/;

const NAMED_EXPORT_RE =
  /^\s*export\s+(?:const|let|var|function|class|interface|type|enum)\s+([a-zA-Z_$][\w$]*)/;

const DEFAULT_EXPORT_RE = /^\s*export\s+default\b/;

const EXPORT_LIST_RE = /^\s*export\s+(?:type\s+)?\{([^}]+)\}/;

export function createCrossFileFinding(
  input: CrossFileFindingInput,
): Finding {
  return createFinding({
    ruleId: input.rule.id,
    ruleName: input.rule.name,
    category: input.rule.category,
    severity: input.severity ?? input.rule.defaultSeverity,
    confidence: input.confidence ?? input.rule.defaultConfidence,
    maturity: input.rule.maturity,
    filePath: input.filePath,
    startLine: input.startLine,
    endLine: input.endLine,
    startColumn: input.startColumn,
    endColumn: input.endColumn,
    title: input.title,
    problem: input.problem,
    evidence: input.evidence,
    whyItMatters: input.rule.docs.whyItMatters,
    recommendation: input.recommendation,
    impactAreas: input.impactAreas ?? ["architecture", "maintainability", "testability"],
    relatedFiles: input.relatedFiles ?? [],
    tags: uniqueSorted(["cross-file", ...(input.tags ?? [])]),
    dedupeKey: buildCrossFileDedupeKey({
      ruleId: input.rule.id,
      filePath: input.filePath,
      startLine: input.startLine,
      dedupeParts: input.dedupeParts ?? input.evidence,
    }),
  });
}

export function getParsedCrossFileSourceFiles(
  context: unknown,
): MinimalParsedFileForCrossFile[] {
  const value = context as MinimalCrossFileRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter(
    (file): file is MinimalParsedFileForCrossFile => {
      if (typeof file !== "object" || file === null) {
        return false;
      }

      const candidate = file as MinimalParsedFileForCrossFile;
      const filePath = getFilePath(candidate);

      return candidate.ok === true && Boolean(filePath);
    },
  );
}

export { getSource, getFilePath };

export function shouldSkipCrossFile(
  filePath: string,
  context?: unknown,
): boolean {
  const requestedFile = (context as MinimalCrossFileRuleContext | undefined)
    ?.options?.filePath;

  if (requestedFile && requestedFile !== filePath) {
    return true;
  }

  const normalizedPath = toPosixPath(filePath);

  return (
    !SOURCE_FILE_RE.test(normalizedPath) ||
    TEST_PATH_RE.test(normalizedPath) ||
    GENERATED_PATH_RE.test(normalizedPath) ||
    normalizedPath.endsWith(".d.ts")
  );
}

export function buildDependencyGraph(
  files: MinimalParsedFileForCrossFile[],
): DependencyGraph {
  const nodes = new Map<string, FileDependencyNode>();
  const edges: ImportEdge[] = [];

  for (const file of files) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source || shouldSkipCrossFile(filePath)) {
      continue;
    }

    const imports = findImportEdges(filePath, source);
    const exports = findExportSignals(filePath, source);

    nodes.set(filePath, {
      filePath,
      imports,
      importedBy: [],
      exports,
      roles: file.roles ?? [],
      source,
    });

    edges.push(...imports);
  }

  for (const edge of edges) {
    const resolvedPath = resolveImportPath(edge.fromPath, edge.specifier, nodes);

    if (!resolvedPath) {
      continue;
    }

    const normalizedEdge: ImportEdge = {
      ...edge,
      toPath: resolvedPath,
    };

    const fromNode = nodes.get(edge.fromPath);
    const toNode = nodes.get(resolvedPath);

    if (fromNode) {
      fromNode.imports = fromNode.imports.map((currentEdge) =>
        currentEdge === edge ? normalizedEdge : currentEdge,
      );
    }

    if (toNode) {
      toNode.importedBy.push(normalizedEdge);
    }
  }

  const normalizedEdges = [...nodes.values()].flatMap((node) => node.imports);

  return {
    nodes,
    edges: normalizedEdges,
  };
}

export function findImportEdges(filePath: string, source: string): ImportEdge[] {
  const lines = splitLines(source);
  const edges: ImportEdge[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    const staticMatch = STATIC_IMPORT_RE.exec(line);
    const exportFromMatch = EXPORT_FROM_RE.exec(line);
    const dynamicMatch = DYNAMIC_IMPORT_RE.exec(line);
    const requireMatch = REQUIRE_RE.exec(line);

    if (staticMatch?.[1]) {
      edges.push({
        fromPath: filePath,
        toPath: staticMatch[1],
        specifier: staticMatch[1],
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(staticMatch[1]) + 1),
        kind: "static-import",
      });
    }

    if (exportFromMatch?.[1]) {
      edges.push({
        fromPath: filePath,
        toPath: exportFromMatch[1],
        specifier: exportFromMatch[1],
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(exportFromMatch[1]) + 1),
        kind: "export-from",
      });
    }

    if (dynamicMatch?.[1]) {
      edges.push({
        fromPath: filePath,
        toPath: dynamicMatch[1],
        specifier: dynamicMatch[1],
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(dynamicMatch[1]) + 1),
        kind: "dynamic-import",
      });
    }

    if (requireMatch?.[1]) {
      edges.push({
        fromPath: filePath,
        toPath: requireMatch[1],
        specifier: requireMatch[1],
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(requireMatch[1]) + 1),
        kind: "require",
      });
    }
  }

  return reduceImportEdges(edges);
}

export function findExportSignals(
  filePath: string,
  source: string,
): ExportSignal[] {
  const lines = splitLines(source);
  const signals: ExportSignal[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? "";
    const line = stripLineComment(rawLine);

    const namedExportMatch = NAMED_EXPORT_RE.exec(line);

    if (namedExportMatch?.[1]) {
      signals.push({
        filePath,
        line: index + 1,
        column: Math.max(1, rawLine.indexOf(namedExportMatch[1]) + 1),
        name: namedExportMatch[1],
        kind: line.includes(" type ") || line.includes(" interface ") ? "type" : "named",
      });
    }

    if (DEFAULT_EXPORT_RE.test(line)) {
      signals.push({
        filePath,
        line: index + 1,
        column: Math.max(1, rawLine.search(DEFAULT_EXPORT_RE) + 1),
        name: "default",
        kind: "default",
      });
    }

    const exportListMatch = EXPORT_LIST_RE.exec(line);

    if (exportListMatch?.[1]) {
      for (const exportName of parseExportList(exportListMatch[1])) {
        signals.push({
          filePath,
          line: index + 1,
          column: Math.max(1, rawLine.indexOf(exportName) + 1),
          name: exportName,
          kind: line.includes("export type") ? "type" : "named",
        });
      }
    }
  }

  return reduceExportSignals(signals);
}

export function getIncomingEdges(
  graph: DependencyGraph,
  filePath: string,
): ImportEdge[] {
  return graph.nodes.get(filePath)?.importedBy ?? [];
}

export function getOutgoingEdges(
  graph: DependencyGraph,
  filePath: string,
): ImportEdge[] {
  return graph.nodes.get(filePath)?.imports ?? [];
}

export function getFanIn(graph: DependencyGraph, filePath: string): number {
  return getIncomingEdges(graph, filePath).length;
}

export function getFanOut(graph: DependencyGraph, filePath: string): number {
  return getOutgoingEdges(graph, filePath).length;
}

export function getHighFanInFiles(
  graph: DependencyGraph,
  minFanIn = 8,
): Array<{
  filePath: string;
  fanIn: number;
  importedBy: string[];
}> {
  return [...graph.nodes.values()]
    .map((node) => ({
      filePath: node.filePath,
      fanIn: node.importedBy.length,
      importedBy: uniqueSorted(node.importedBy.map((edge) => edge.fromPath)),
    }))
    .filter((item) => item.fanIn >= minFanIn)
    .sort((left, right) => right.fanIn - left.fanIn);
}

export function getHighFanOutFiles(
  graph: DependencyGraph,
  minFanOut = 12,
): Array<{
  filePath: string;
  fanOut: number;
  imports: string[];
}> {
  return [...graph.nodes.values()]
    .map((node) => ({
      filePath: node.filePath,
      fanOut: node.imports.length,
      imports: uniqueSorted(node.imports.map((edge) => edge.toPath)),
    }))
    .filter((item) => item.fanOut >= minFanOut)
    .sort((left, right) => right.fanOut - left.fanOut);
}

export function findCircularDependencies(
  graph: DependencyGraph,
  maxCycles = 20,
): string[][] {
  const cycles: string[][] = [];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [];

  function visit(filePath: string): void {
    if (cycles.length >= maxCycles) {
      return;
    }

    if (visiting.has(filePath)) {
      const cycleStartIndex = stack.indexOf(filePath);

      if (cycleStartIndex !== -1) {
        cycles.push([...stack.slice(cycleStartIndex), filePath]);
      }

      return;
    }

    if (visited.has(filePath)) {
      return;
    }

    visiting.add(filePath);
    stack.push(filePath);

    const node = graph.nodes.get(filePath);

    if (node) {
      for (const edge of node.imports) {
        if (graph.nodes.has(edge.toPath)) {
          visit(edge.toPath);
        }
      }
    }

    stack.pop();
    visiting.delete(filePath);
    visited.add(filePath);
  }

  for (const filePath of graph.nodes.keys()) {
    visit(filePath);

    if (cycles.length >= maxCycles) {
      break;
    }
  }

  return dedupeCycles(cycles);
}

export function findCrossLayerImports(input: {
  graph: DependencyGraph;
  isForbiddenImport: (edge: ImportEdge) => boolean;
}): ImportEdge[] {
  return input.graph.edges.filter((edge) => {
    if (!input.graph.nodes.has(edge.toPath)) {
      return false;
    }

    return input.isForbiddenImport(edge);
  });
}

export function classifyLayer(filePath: string):
  | "ui"
  | "api"
  | "service"
  | "repository"
  | "domain"
  | "utility"
  | "test"
  | "config"
  | "unknown" {
  const normalizedPath = toPosixPath(filePath).toLowerCase();

  if (TEST_PATH_RE.test(normalizedPath)) {
    return "test";
  }

  if (/\/(components|ui|pages|views|screens|layouts|widgets)\//.test(normalizedPath)) {
    return "ui";
  }

  if (/\/api\/|\/route\.(ts|tsx|js|jsx)$/.test(normalizedPath)) {
    return "api";
  }

  if (/\/(services|service|use-cases|usecases|actions)\//.test(normalizedPath)) {
    return "service";
  }

  if (/\/(repositories|repository|db|database|data)\//.test(normalizedPath)) {
    return "repository";
  }

  if (/\/(domain|entities|models|core)\//.test(normalizedPath)) {
    return "domain";
  }

  if (/\/(utils|utility|helpers|shared|lib)\//.test(normalizedPath)) {
    return "utility";
  }

  if (/config|package\.json|tsconfig|eslint|prettier/.test(normalizedPath)) {
    return "config";
  }

  return "unknown";
}

export function resolveImportPath(
  fromPath: string,
  specifier: string,
  nodes: Map<string, FileDependencyNode>,
): string | undefined {
  if (!specifier.startsWith(".") && !specifier.startsWith("/")) {
    return undefined;
  }

  const fromDirectory = dirname(toPosixPath(fromPath));
  const candidateBase = normalizePath(`${fromDirectory}/${specifier}`);

  const candidates = [
    candidateBase,
    `${candidateBase}.ts`,
    `${candidateBase}.tsx`,
    `${candidateBase}.js`,
    `${candidateBase}.jsx`,
    `${candidateBase}/index.ts`,
    `${candidateBase}/index.tsx`,
    `${candidateBase}/index.js`,
    `${candidateBase}/index.jsx`,
  ];

  return candidates.find((candidate) => nodes.has(candidate));
}

export function splitLines(source: string): string[] {
  return sharedSplitLines(source);
}

export function stripLineComment(line: string): string {
  return sharedStripLineComment(line);
}

export function buildEvidenceFromSignals(
  signals: CrossFileSignal[],
  limit = 6,
): string[] {
  return signals
    .slice(0, Math.max(1, limit))
    .map((signal) => `${signal.evidence} ${signal.filePath}:${signal.line}.`);
}

export function firstSignalLocation(
  signals: CrossFileSignal[],
): Pick<Finding, "startLine" | "startColumn"> {
  return sharedFirstSignalLocation(signals);
}

export function reduceSignals<T extends { filePath?: string; line: number; kind: string }>(
  signals: T[],
): T[] {
  const seen = new Set<string>();
  const reduced: T[] = [];

  for (const signal of signals) {
    const key = `${signal.filePath ?? ""}:${signal.kind}:${signal.line}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

export function reduceImportEdges(edges: ImportEdge[]): ImportEdge[] {
  const seen = new Set<string>();
  const reduced: ImportEdge[] = [];

  for (const edge of edges) {
    const key = `${edge.fromPath}:${edge.specifier}:${edge.line}:${edge.kind}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(edge);
  }

  return reduced;
}

export function reduceExportSignals(signals: ExportSignal[]): ExportSignal[] {
  const seen = new Set<string>();
  const reduced: ExportSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.filePath}:${signal.name}:${signal.line}:${signal.kind}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

export function uniqueSorted(values: string[]): string[] {
  return sharedUniqueSorted(values);
}

export function buildCrossFileDedupeKey(input: {
  ruleId: string;
  filePath: string;
  startLine?: number;
  dedupeParts: string[];
}): string {
  return [
    input.ruleId,
    input.filePath,
    String(input.startLine ?? "file"),
    stableHash(input.dedupeParts.join("|")),
  ].join(":");
}

export function toPosixPath(filePath: string): string {
  return sharedToPosixPath(filePath);
}

export function normalizePath(filePath: string): string {
  const parts: string[] = [];

  for (const part of toPosixPath(filePath).split("/")) {
    if (!part || part === ".") {
      continue;
    }

    if (part === "..") {
      parts.pop();
      continue;
    }

    parts.push(part);
  }

  return parts.join("/");
}

export function dirname(filePath: string): string {
  const normalizedPath = toPosixPath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return "";
  }

  return normalizedPath.slice(0, index);
}

export function stableHash(value: string): string {
  return sharedStableHash(value);
}

function parseExportList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .map((item) => item.replace(/\s+as\s+.+$/i, "").trim())
    .filter(Boolean);
}

function dedupeCycles(cycles: string[][]): string[][] {
  const seen = new Set<string>();
  const result: string[][] = [];

  for (const cycle of cycles) {
    const normalized = normalizeCycle(cycle);
    const key = normalized.join("->");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(normalized);
  }

  return result;
}

function normalizeCycle(cycle: string[]): string[] {
  if (cycle.length <= 1) {
    return cycle;
  }

  const withoutDuplicateEnd =
    cycle[0] === cycle[cycle.length - 1] ? cycle.slice(0, -1) : [...cycle];

  let best = withoutDuplicateEnd;

  for (let index = 0; index < withoutDuplicateEnd.length; index += 1) {
    const rotated = [
      ...withoutDuplicateEnd.slice(index),
      ...withoutDuplicateEnd.slice(0, index),
    ];

    if (rotated.join("->") < best.join("->")) {
      best = rotated;
    }
  }

  return [...best, best[0] ?? ""].filter(Boolean);
}
