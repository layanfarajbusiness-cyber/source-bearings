import type {
  ImportGraph,
  ImportGraphEdge,
  ImportGraphNode,
} from "./import-graph.types";

type QueryImportCycle = {
  files: string[];
  edges: ImportGraphEdge[];
};

export type FanInResult = {
  filePath: string;
  count: number;
  importers: string[];
};

export type FanOutResult = {
  filePath: string;
  count: number;
  imports: string[];
};

export type OrphanCandidate = {
  filePath: string;
  reason: "no-importers";
  layer: string;
  isRoute: boolean;
  isApiRoute: boolean;
  isBarrel: boolean;
};

export function getGraphNode(
  graph: ImportGraph,
  filePath: string,
): ImportGraphNode | undefined {
  return graph.nodes.get(normalizePath(filePath));
}

export function getImportsForFile(
  graph: ImportGraph,
  filePath: string,
): ImportGraphEdge[] {
  const normalized = normalizePath(filePath);
  return graph.edges.filter((edge) => edge.fromPath === normalized);
}

export function getResolvedImportsForFile(
  graph: ImportGraph,
  filePath: string,
): ImportGraphEdge[] {
  return getImportsForFile(graph, filePath).filter((edge) => edge.toPath !== null);
}

export function getImportedByForFile(
  graph: ImportGraph,
  filePath: string,
): ImportGraphEdge[] {
  const normalized = normalizePath(filePath);
  return graph.edges.filter((edge) => edge.toPath === normalized);
}

export function getPackageImports(graph: ImportGraph): ImportGraphEdge[] {
  return graph.edges.filter((edge) => edge.kind === "package");
}

export function getUnresolvedImports(graph: ImportGraph): ImportGraphEdge[] {
  return graph.edges.filter((edge) => edge.kind === "unresolved" || edge.toPath === null && edge.kind !== "package");
}

export function importsFile(
  graph: ImportGraph,
  fromPath: string,
  toPath: string,
): boolean {
  const normalizedTo = normalizePath(toPath);
  return getResolvedImportsForFile(graph, fromPath).some(
    (edge) => edge.toPath === normalizedTo,
  );
}

export function getTransitiveImports(
  graph: ImportGraph,
  filePath: string,
): ImportGraphEdge[] {
  return walkForward(graph, normalizePath(filePath));
}

export function getTransitiveImporters(
  graph: ImportGraph,
  filePath: string,
): ImportGraphEdge[] {
  return walkBackward(graph, normalizePath(filePath));
}

export function transitivelyImportsFile(
  graph: ImportGraph,
  fromPath: string,
  toPath: string,
): boolean {
  const normalizedTo = normalizePath(toPath);
  return getTransitiveImports(graph, fromPath).some(
    (edge) => edge.toPath === normalizedTo,
  );
}

export function getFanIn(graph: ImportGraph): FanInResult[] {
  return [...graph.nodes.keys()]
    .map((filePath) => {
      const importers = uniqueSorted(
        getImportedByForFile(graph, filePath).map((edge) => edge.fromPath),
      );

      return {
        filePath,
        count: importers.length,
        importers,
      };
    })
    .sort((left, right) => right.count - left.count || left.filePath.localeCompare(right.filePath));
}

export function getFanOut(graph: ImportGraph): FanOutResult[] {
  return [...graph.nodes.keys()]
    .map((filePath) => {
      const normalizedFilePath = normalizePath(filePath);
      const outgoingEdges = graph.edges.filter(
        (edge) => normalizePath(edge.fromPath) === normalizedFilePath,
      );

      const imports = uniqueSorted(
        outgoingEdges.map((edge) => edge.toPath ?? edge.moduleSpecifier),
      );

      return {
        filePath,
        count: outgoingEdges.length,
        imports,
      };
    })
    .sort((left, right) => right.count - left.count || left.filePath.localeCompare(right.filePath));
}

export function getOrphanCandidates(graph: ImportGraph): OrphanCandidate[] {
  const candidates: OrphanCandidate[] = [];

  for (const node of graph.nodes.values()) {
    if (isRouteLikeNode(node) || isConfigLikeNode(node) || isTestLikeNode(node)) {
      continue;
    }

    if (isBarrelLikeNode(node)) {
      continue;
    }

    const importers = getImportedByForFile(graph, node.filePath);

    if (importers.length > 0) {
      continue;
    }

    candidates.push({
      filePath: node.filePath,
      reason: "no-importers",
      layer: node.layer,
      isRoute: isRouteLikeNode(node),
      isApiRoute: isApiRouteLikeNode(node),
      isBarrel: isBarrelLikeNode(node),
    });
  }

  return candidates.sort((left, right) => left.filePath.localeCompare(right.filePath));
}

export function findImportCycles(graph: ImportGraph): QueryImportCycle[] {
  const cycles: QueryImportCycle[] = [];
  const visited = new Set<string>();
  const stack = new Set<string>();
  const path: string[] = [];

  const visit = (filePath: string): void => {
    if (stack.has(filePath)) {
      const startIndex = path.indexOf(filePath);
      if (startIndex === -1) return;

      const cycleFiles = [...path.slice(startIndex), filePath];
      const cycle = buildCycle(graph, cycleFiles);

      if (cycle && !hasEquivalentCycle(cycles, cycle)) {
        cycles.push(cycle);
      }

      return;
    }

    if (visited.has(filePath)) {
      return;
    }

    visited.add(filePath);
    stack.add(filePath);
    path.push(filePath);

    for (const edge of getResolvedImportsForFile(graph, filePath)) {
      if (edge.toPath) {
        visit(edge.toPath);
      }
    }

    path.pop();
    stack.delete(filePath);
  };

  for (const node of graph.nodes.values()) {
    visit(node.filePath);
  }

  return cycles;
}

export function followsBarrelReExport(
  graph: ImportGraph,
  fromPath: string,
): ImportGraphEdge[] {
  const start = normalizePath(fromPath);
  const visited = new Set<string>();
  const result: ImportGraphEdge[] = [];

  const visit = (filePath: string): void => {
    if (visited.has(filePath)) return;
    visited.add(filePath);

    for (const edge of getResolvedImportsForFile(graph, filePath)) {
      if (!edge.isReExport || !edge.toPath) continue;

      result.push(edge);
      visit(edge.toPath);
    }
  };

  visit(start);
  return dedupeEdges(result);
}

function walkForward(graph: ImportGraph, startPath: string): ImportGraphEdge[] {
  const visitedFiles = new Set<string>();
  const result: ImportGraphEdge[] = [];

  const visit = (filePath: string): void => {
    if (visitedFiles.has(filePath)) return;
    visitedFiles.add(filePath);

    for (const edge of getResolvedImportsForFile(graph, filePath)) {
      if (!edge.toPath) continue;

      result.push(edge);
      visit(edge.toPath);
    }
  };

  visit(startPath);
  return dedupeEdges(result);
}

function walkBackward(graph: ImportGraph, startPath: string): ImportGraphEdge[] {
  const visitedFiles = new Set<string>();
  const result: ImportGraphEdge[] = [];

  const visit = (filePath: string): void => {
    if (visitedFiles.has(filePath)) return;
    visitedFiles.add(filePath);

    for (const edge of getImportedByForFile(graph, filePath)) {
      result.push(edge);
      visit(edge.fromPath);
    }
  };

  visit(startPath);
  return dedupeEdges(result);
}

function buildCycle(
  graph: ImportGraph,
  cycleFiles: string[],
): QueryImportCycle | undefined {
  const edges: ImportGraphEdge[] = [];

  for (let index = 0; index < cycleFiles.length - 1; index += 1) {
    const fromPath = cycleFiles[index];
    const toPath = cycleFiles[index + 1];

    if (!fromPath || !toPath) continue;

    const edge = getResolvedImportsForFile(graph, fromPath).find(
      (candidate) => candidate.toPath === toPath,
    );

    if (edge) {
      edges.push(edge);
    }
  }

  if (edges.length === 0) {
    return undefined;
  }

  return {
    files: cycleFiles,
    edges,
  };
}

function hasEquivalentCycle(cycles: QueryImportCycle[], cycle: QueryImportCycle): boolean {
  const signature = canonicalCycleSignature(cycle.files);
  return cycles.some((existing) => canonicalCycleSignature(existing.files) === signature);
}

function canonicalCycleSignature(files: string[]): string {
  const unique = files.slice(0, -1);
  if (unique.length === 0) return files.join(">");

  const rotations = unique.map((_, index) => {
    const rotated = [...unique.slice(index), ...unique.slice(0, index)];
    return rotated.join(">");
  });

  return rotations.sort()[0] ?? files.join(">");
}

function dedupeEdges(edges: ImportGraphEdge[]): ImportGraphEdge[] {
  const seen = new Set<string>();
  const result: ImportGraphEdge[] = [];

  for (const edge of edges) {
    const key = `${edge.fromPath}:${edge.toPath ?? ""}:${edge.moduleSpecifier}:${edge.isReExport ? "reexport" : "import"}`;

    if (seen.has(key)) continue;

    seen.add(key);
    result.push(edge);
  }

  return result;
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isRouteLikeNode(node: ImportGraphNode): boolean {
  const path = normalizePath(node.filePath);

  return (
    node.isRoute === true ||
    isApiRouteLikeNode(node) ||
    /(^|\/)app\/(?:page|layout|route)\.(ts|tsx|js|jsx)$/.test(path) ||
    /(^|\/)pages\//.test(path)
  );
}


function isApiRouteLikeNode(node: ImportGraphNode): boolean {
  const path = normalizePath(node.filePath);

  return (
    node.isApiRoute === true ||
    /(^|\/)app\/api\/.+\/route\.(ts|tsx|js|jsx)$/.test(path) ||
    /(^|\/)pages\/api\//.test(path)
  );
}

function isBarrelLikeNode(node: ImportGraphNode): boolean {
  const path = normalizePath(node.filePath);

  return (
    node.isBarrel === true ||
    /(^|\/)index\.(ts|tsx|js|jsx)$/.test(path)
  );
}

function isConfigLikeNode(node: ImportGraphNode): boolean {
  const path = normalizePath(node.filePath);

  return (
    node.isConfig === true ||
    /(^|\/)(next|vite|vitest|jest|eslint|tailwind|postcss|tsconfig|package)\./.test(path)
  );
}

function isTestLikeNode(node: ImportGraphNode): boolean {
  const path = normalizePath(node.filePath);

  return (
    node.isTestFile === true ||
    /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx|js|jsx)$/.test(path) ||
    /(^|\/)(__tests__|tests|test|e2e|spec)\//.test(path)
  );
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
