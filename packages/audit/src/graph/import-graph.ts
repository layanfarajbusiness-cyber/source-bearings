import path from "node:path";
import type { SourceFile } from "ts-morph";
import type { AstProject, AstProjectFile } from "../ast/ast-project";
import { normalizeProjectPath } from "../ast/ast-project";
import { getAstImports } from "../ast/ast-file";
const UNRESOLVED_TEXT = "unresolved";

export type ImportEdgeKind = "relative" | "alias" | "package" | "unresolved";

export type ImportEdge = {
  fromPath: string;
  toPath: string | null;
  moduleSpecifier: string;
  kind: ImportEdgeKind;
  line: number;
  text: string;
};

export type ImportGraphNode = {
  path: string;
  imports: ImportEdge[];
  importedBy: ImportEdge[];
};

export type ImportGraph = {
  nodes: Map<string, ImportGraphNode>;
  edges: ImportEdge[];
};

const RESOLVABLE_EXTENSIONS = [
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".cts",
  ".mjs",
  ".cjs",
];

const INDEX_FILE_NAMES = RESOLVABLE_EXTENSIONS.map(
  (extension) => `index${extension}`,
);

function getAstReExports(sourceFile: SourceFile): Array<{
  moduleSpecifier: string;
  line: number;
  text: string;
}> {
  return sourceFile
    .getExportDeclarations()
    .map((declaration) => {
      const moduleSpecifier = declaration.getModuleSpecifierValue();

      if (!moduleSpecifier) {
        return null;
      }

      return {
        moduleSpecifier,
        line: declaration.getStartLineNumber(),
        text: declaration.getText(),
      };
    })
    .filter(
      (
        item,
      ): item is {
        moduleSpecifier: string;
        line: number;
        text: string;
      } => Boolean(item),
    );
}

export function buildImportGraph(astProject: AstProject): ImportGraph {
  const nodes = new Map<string, ImportGraphNode>();
  const edges: ImportEdge[] = [];

  for (const file of astProject.files) {
    nodes.set(file.path, {
      path: file.path,
      imports: [],
      importedBy: [],
    });
  }

  for (const file of astProject.files) {
    const sourceFile = file.sourceFile;
    const imports = [
      ...getAstImports(sourceFile).filter((item) => !item.isTypeOnly),
      ...getAstReExports(sourceFile),
    ];

    for (const item of imports) {
      const resolved = resolveImportPath(
        file.path,
        item.moduleSpecifier,
        astProject,
      );

      const edge: ImportEdge = {
        fromPath: file.path,
        toPath: resolved.path,
        moduleSpecifier: item.moduleSpecifier,
        kind: resolved.kind,
        line: item.line,
        text: item.text,
      };

      edges.push(edge);

      const fromNode = nodes.get(file.path);

      if (fromNode) {
        fromNode.imports.push(edge);
      }

      if (edge.toPath) {
        const toNode = nodes.get(edge.toPath);

        if (toNode) {
          toNode.importedBy.push(edge);
        }
      }
    }
  }

  return {
    nodes,
    edges: edges.sort(compareEdges),
  };
}

export function getImportsForFile(
  graph: ImportGraph,
  filePath: string,
): ImportEdge[] {
  return graph.nodes.get(normalizeProjectPath(filePath))?.imports ?? [];
}

export function getImportedByForFile(
  graph: ImportGraph,
  filePath: string,
): ImportEdge[] {
  return graph.nodes.get(normalizeProjectPath(filePath))?.importedBy ?? [];
}

export function getTransitiveImports(
  graph: ImportGraph,
  filePath: string,
  options: {
    maxDepth?: number;
    includePackages?: boolean;
  } = {},
): ImportEdge[] {
  const startPath = normalizeProjectPath(filePath);
  const maxDepth = options.maxDepth ?? 20;
  const includePackages = options.includePackages ?? false;

  const visitedFiles = new Set<string>();
  const collected: ImportEdge[] = [];

  function walk(currentPath: string, depth: number): void {
    if (depth > maxDepth) {
      return;
    }

    if (visitedFiles.has(currentPath)) {
      return;
    }

    visitedFiles.add(currentPath);

    const imports = getImportsForFile(graph, currentPath);

    for (const edge of imports) {
      if (edge.toPath || includePackages) {
        collected.push(edge);
      }

      if (edge.toPath) {
        walk(edge.toPath, depth + 1);
      }
    }
  }

  walk(startPath, 0);

  return collected;
}

export function getTransitiveImporters(
  graph: ImportGraph,
  filePath: string,
  options: {
    maxDepth?: number;
  } = {},
): ImportEdge[] {
  const startPath = normalizeProjectPath(filePath);
  const maxDepth = options.maxDepth ?? 20;

  const visitedFiles = new Set<string>();
  const collected: ImportEdge[] = [];

  function walk(currentPath: string, depth: number): void {
    if (depth > maxDepth) {
      return;
    }

    if (visitedFiles.has(currentPath)) {
      return;
    }

    visitedFiles.add(currentPath);

    const importers = getImportedByForFile(graph, currentPath);

    for (const edge of importers) {
      collected.push(edge);
      walk(edge.fromPath, depth + 1);
    }
  }

  walk(startPath, 0);

  return collected;
}

export function importsFile(
  graph: ImportGraph,
  fromPath: string,
  toPath: string,
): boolean {
  const normalizedToPath = normalizeProjectPath(toPath);

  return getImportsForFile(graph, fromPath).some(
    (edge) => edge.toPath === normalizedToPath,
  );
}

export function transitivelyImportsFile(
  graph: ImportGraph,
  fromPath: string,
  toPath: string,
): boolean {
  const normalizedToPath = normalizeProjectPath(toPath);

  return getTransitiveImports(graph, fromPath).some(
    (edge) => edge.toPath === normalizedToPath,
  );
}

export function getPackageImports(
  graph: ImportGraph,
  filePath?: string,
): ImportEdge[] {
  const edges = filePath ? getImportsForFile(graph, filePath) : graph.edges;

  return edges.filter((edge) => edge.kind === "package");
}

export function getUnresolvedImports(
  graph: ImportGraph,
  filePath?: string,
): ImportEdge[] {
  const edges = filePath ? getImportsForFile(graph, filePath) : graph.edges;

  return edges.filter((edge) => edge.kind === UNRESOLVED_TEXT);
}

export function resolveImportPath(
  fromPath: string,
  moduleSpecifier: string,
  astProject: AstProject,
): {
  path: string | null;
  kind: ImportEdgeKind;
} {
  if (isPackageImport(moduleSpecifier)) {
    return {
      path: null,
      kind: "package",
    };
  }

  const normalizedFromPath = normalizeProjectPath(fromPath);
  const fromDirectory = path.posix.dirname(normalizedFromPath);

  if (moduleSpecifier.startsWith(".")) {
    const candidateBase = normalizeProjectPath(
      path.posix.normalize(path.posix.join(fromDirectory, moduleSpecifier)),
    );

    const resolvedPath = resolveCandidatePath(candidateBase, astProject);

    return {
      path: resolvedPath,
      kind: resolvedPath ? "relative" : UNRESOLVED_TEXT,
    };
  }

  if (moduleSpecifier.startsWith("@/")) {
    const aliasPath = normalizeProjectPath(moduleSpecifier.slice(2));
    const candidates = [aliasPath, `src/${aliasPath}`];

    const resolvedPath =
      candidates
        .map((candidate) => resolveCandidatePath(candidate, astProject))
        .find((candidate): candidate is string => Boolean(candidate)) ?? null;

    return {
      path: resolvedPath,
      kind: resolvedPath ? "alias" : UNRESOLVED_TEXT,
    };
  }

  return {
    path: null,
    kind: "package",
  };
}

export function sourceFileImportsModule(
  sourceFile: SourceFile,
  moduleSpecifier: string,
): boolean {
  return getAstImports(sourceFile).some(
    (item) => item.moduleSpecifier === moduleSpecifier,
  );
}

export function sourceFileImportsPackage(
  sourceFile: SourceFile,
  packageName: string,
): boolean {
  return getAstImports(sourceFile).some(
    (item) =>
      item.moduleSpecifier === packageName ||
      item.moduleSpecifier.startsWith(`${packageName}/`),
  );
}

function resolveCandidatePath(
  candidateBase: string,
  astProject: AstProject,
): string | null {
  const directFile = astProject.fileMap.get(candidateBase);

  if (directFile) {
    return directFile.path;
  }

  for (const extension of RESOLVABLE_EXTENSIONS) {
    const withExtension = `${candidateBase}${extension}`;
    const file = astProject.fileMap.get(withExtension);

    if (file) {
      return file.path;
    }
  }

  for (const indexFileName of INDEX_FILE_NAMES) {
    const indexPath = `${candidateBase}/${indexFileName}`;
    const file = astProject.fileMap.get(indexPath);

    if (file) {
      return file.path;
    }
  }

  return null;
}

function isPackageImport(moduleSpecifier: string): boolean {
  if (moduleSpecifier.startsWith(".") || moduleSpecifier.startsWith("@/")) {
    return false;
  }

  return true;
}

function compareEdges(a: ImportEdge, b: ImportEdge): number {
  return (
    a.fromPath.localeCompare(b.fromPath) ||
    (a.toPath ?? "").localeCompare(b.toPath ?? "") ||
    a.moduleSpecifier.localeCompare(b.moduleSpecifier) ||
    a.line - b.line
  );
}

export function getGraphSummary(graph: ImportGraph): {
  fileCount: number;
  edgeCount: number;
  packageImportCount: number;
  unresolvedImportCount: number;
} {
  return {
    fileCount: graph.nodes.size,
    edgeCount: graph.edges.length,
    packageImportCount: graph.edges.filter((edge) => edge.kind === "package")
      .length,
    unresolvedImportCount: graph.edges.filter(
      (edge) => edge.kind === UNRESOLVED_TEXT,
    ).length,
  };
}

export function getAstProjectFileBySourceFile(
  astProject: AstProject,
  sourceFile: SourceFile,
): AstProjectFile | null {
  return (
    astProject.files.find((file) => file.sourceFile === sourceFile) ?? null
  );
}
