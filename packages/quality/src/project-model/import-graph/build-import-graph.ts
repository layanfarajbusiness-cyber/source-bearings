import type {
  ExportSymbol,
  ImportGraph,
  ImportGraphBuildInput,
  ImportGraphBuildOptions,
  ImportGraphEdge,
  ImportGraphNode,
  ImportSpecifier,
  ImportSpecifierKind,
} from "./import-graph.types";
import {
  createImportGraphNodeFromFile,
  getImportGraphFileSource,
} from "./import-graph-node-factory";
import { extractExports } from "./import-graph-export-extraction";
import { normalizeImportGraphPath, resolveImport } from "./import-graph-resolution";
const NAMESPACE_TEXT = "namespace";


export function buildQualityImportGraph(input: ImportGraphBuildInput): ImportGraph {
  const nodes = new Map<string, ImportGraphNode>();
  const diagnostics = {
    unresolvedImports: [] as ImportGraphEdge[],
    duplicateFiles: [] as string[],
    skippedFiles: [] as string[],
    warnings: [] as string[],
  };

  for (const file of input.files) {
    const filePath = normalizeImportGraphPath(file.relativePath ?? file.filePath ?? "");

    if (!filePath) {
      diagnostics.skippedFiles.push("<missing-path>");
      continue;
    }

    if (file.isIgnored && input.options?.includeIgnored !== true) {
      diagnostics.skippedFiles.push(filePath);
      continue;
    }

    if (file.isGenerated && input.options?.includeGenerated !== true) {
      diagnostics.skippedFiles.push(filePath);
      continue;
    }

    if (nodes.has(filePath)) {
      diagnostics.duplicateFiles.push(filePath);
      continue;
    }

    nodes.set(filePath, createImportGraphNodeFromFile(filePath, file));
  }

  const edges: ImportGraphEdge[] = [];
  const exports: ExportSymbol[] = [];

  for (const node of nodes.values()) {
    const source = getImportGraphFileSource(node.file);

    edges.push(...extractImportEdges(node, source, nodes, input.options));
    exports.push(...extractExports(node, source));
  }

  const importedBy = new Map<string, ImportGraphEdge[]>();
  const importsByFile = new Map<string, ImportGraphEdge[]>();

  for (const edge of edges) {
    const existingImports = importsByFile.get(edge.fromPath) ?? [];
    existingImports.push(edge);
    importsByFile.set(edge.fromPath, existingImports);

    if (edge.toPath) {
      const existingImporters = importedBy.get(edge.toPath) ?? [];
      existingImporters.push(edge);
      importedBy.set(edge.toPath, existingImporters);
    }

    if (edge.kind === "unresolved") {
      diagnostics.unresolvedImports.push(edge);
    }
  }

  return {
    nodes,
    edges,
    exports,
    importedBy,
    importsByFile,
    cycles: [],
    orphans: [],
    diagnostics,
    summary: {
      fileCount: nodes.size,
      edgeCount: edges.length,
      packageImportCount: edges.filter((edge) => edge.kind === "package").length,
      unresolvedImportCount: diagnostics.unresolvedImports.length,
      cycleCount: 0,
      orphanCount: 0,
    },
  };
}


function splitImportExportStatements(statement: string): string[] {
  const trimmed = statement.trim();

  if (!trimmed) {
    return [];
  }

  return trimmed
    .split(/;\s*(?=(?:import|export)\s+)/g)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (part.endsWith(";") ? part : `${part};`));
}


function extractSameLineReExportEdges(
  node: ImportGraphNode,
  source: string,
  nodes: Map<string, ImportGraphNode>,
  options: ImportGraphBuildOptions | undefined,
): ImportGraphEdge[] {
  const edges: ImportGraphEdge[] = [];
  const reExportRe =
    /\bexport\s+(?:type\s+)?(?:\*|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/g;

  for (const match of source.matchAll(reExportRe)) {
    const moduleSpecifier = match[1];

    if (!moduleSpecifier) {
      continue;
    }

    const resolved = resolveImport(moduleSpecifier, node.filePath, nodes, options);
    const startIndex = match.index ?? 0;
    const before = source.slice(0, startIndex);
    const line = before.split(/\r?\n/).length;
    const lastNewlineIndex = Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r"));
    const column = Math.max(1, startIndex - lastNewlineIndex);

    edges.push({
      fromPath: node.filePath,
      toPath: resolved.toPath,
      moduleSpecifier,
      kind: resolved.kind,
      specifiers: [
        {
          importedName: "*",
          localName: "*",
          exportedName: "*",
          kind: NAMESPACE_TEXT,
          isTypeOnly: /^\s*export\s+type\b/.test(match[0]),
        },
      ],
      isTypeOnly: /^\s*export\s+type\b/.test(match[0]),
      isReExport: true,
      isSideEffectOnly: false,
      line,
      column,
    });
  }

  return edges;
}

function extractImportEdges(
  node: ImportGraphNode,
  source: string,
  nodes: Map<string, ImportGraphNode>,
  options?: ImportGraphBuildOptions,
): ImportGraphEdge[] {
  const edges: ImportGraphEdge[] = [];
  const lines = source.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const trimmedLine = line.trim();

    if (!trimmedLine.startsWith("import ") && !trimmedLine.startsWith("export ")) {
      continue;
    }

    const statement = collectImportExportStatement(lines, index);

    for (const singleStatement of splitImportExportStatements(statement)) {
      const lineNumber = index + 1;

      const importMatch = /^\s*import\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/.exec(singleStatement);
      if (importMatch?.[2]) {
        const moduleSpecifier = importMatch[2];
        const resolved = resolveImport(moduleSpecifier, node.filePath, nodes, options);

        edges.push({
          fromPath: node.filePath,
          toPath: resolved.toPath,
          moduleSpecifier,
          kind: resolved.kind,
          specifiers: parseImportSpecifiers(importMatch[1] ?? "", false),
          isTypeOnly: /^\s*import\s+type\b/.test(singleStatement),
          isReExport: false,
          isSideEffectOnly: false,
          line: lineNumber,
          column: Math.max(1, line.indexOf("import") + 1),
        });

        continue;
      }

      const sideEffectMatch = /^\s*import\s+["']([^"']+)["']/.exec(singleStatement);
      if (sideEffectMatch?.[1]) {
        const moduleSpecifier = sideEffectMatch[1];
        const resolved = resolveImport(moduleSpecifier, node.filePath, nodes, options);

        edges.push({
          fromPath: node.filePath,
          toPath: resolved.toPath,
          moduleSpecifier,
          kind: resolved.kind,
          specifiers: [
            {
              importedName: null,
              localName: null,
              exportedName: null,
              kind: "side-effect",
              isTypeOnly: false,
            },
          ],
          isTypeOnly: false,
          isReExport: false,
          isSideEffectOnly: true,
          line: lineNumber,
          column: Math.max(1, line.indexOf("import") + 1),
        });

        continue;
      }

      const reExportMatch = /^\s*export\s+(?:\*|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/.exec(singleStatement);
      if (reExportMatch?.[1]) {
        const moduleSpecifier = reExportMatch[1];
        const resolved = resolveImport(moduleSpecifier, node.filePath, nodes, options);

        edges.push({
          fromPath: node.filePath,
          toPath: resolved.toPath,
          moduleSpecifier,
          kind: resolved.kind,
          specifiers: parseReExportSpecifiers(singleStatement),
          isTypeOnly: /^\s*export\s+type\b/.test(singleStatement),
          isReExport: true,
          isSideEffectOnly: false,
          line: lineNumber,
          column: Math.max(1, line.indexOf("export") + 1),
        });
      }
    }
  }

  edges.push(...extractSameLineReExportEdges(node, source, nodes, options));

  return dedupeEdges(edges);
}


function parseImportSpecifiers(raw: string, wholeImportTypeOnly: boolean): ImportSpecifier[] {
  const text = raw.trim();
  const specifiers: ImportSpecifier[] = [];

  if (!text) return specifiers;

  const cleaned = text.replace(/^type\s+/, "").trim();
  const isTypeOnly = wholeImportTypeOnly || /^type\s+/.test(text);

  const namespaceMatch = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(cleaned);
  if (namespaceMatch?.[1]) {
    specifiers.push({
      kind: NAMESPACE_TEXT,
      importedName: "*",
      localName: namespaceMatch[1],
      exportedName: null,
      isTypeOnly,
    });
  }

  const namedMatch = /\{([\s\S]*?)\}/.exec(cleaned);
  if (namedMatch?.[1]) {
    for (const part of splitCommaList(namedMatch[1])) {
      const parsed = parseImportPart(part);
      if (!parsed.localName && !parsed.importedName) continue;

      specifiers.push({
        kind: parsed.isTypeOnly ? "type-only" : "named",
        importedName: parsed.importedName,
        localName: parsed.localName,
        exportedName: parsed.importedName,
        isTypeOnly: isTypeOnly || parsed.isTypeOnly,
      });
    }
  }

  const beforeNamed = cleaned.split("{")[0]?.trim().replace(/,$/, "").trim() ?? "";
  if (beforeNamed && !beforeNamed.includes("*") && /^[A-Za-z_$][\w$]*$/.test(beforeNamed)) {
    specifiers.unshift({
      kind: "default",
      importedName: "default",
      localName: beforeNamed,
      exportedName: "default",
      isTypeOnly,
    });
  }

  if (specifiers.length === 0) {
    specifiers.push({
      kind: "unknown",
      importedName: null,
      localName: null,
      exportedName: null,
      isTypeOnly,
    });
  }

  return specifiers;
}

function parseReExportSpecifiers(statement: string): ImportSpecifier[] {
  if (/export\s+\*/.test(statement)) {
    return [
      {
        kind: NAMESPACE_TEXT,
        importedName: "*",
        localName: null,
        exportedName: "*",
        isTypeOnly: /^\s*export\s+type\b/.test(statement),
      },
    ];
  }

  const namedMatch = /\{([\s\S]*?)\}/.exec(statement);
  if (!namedMatch?.[1]) return [];

  return splitCommaList(namedMatch[1]).map((part) => {
    const parsed = parseExportPart(part);
    return {
      kind: /^\s*type\s+/.test(part) ? "type-only" : "named",
      importedName: parsed.localName,
      localName: parsed.localName,
      exportedName: parsed.exportedName,
      isTypeOnly: /^\s*export\s+type\b/.test(statement) || /^\s*type\s+/.test(part),
    };
  });
}

function parseExportPart(part: string): {
  localName: string | null;
  exportedName: string | null;
} {
  const cleaned = part.trim().replace(/^type\s+/, "").trim();

  if (!cleaned) {
    return { localName: null, exportedName: null };
  }

  const [local, exported] = cleaned.split(/\s+as\s+/).map((value) => value.trim());

  return {
    localName: local || null,
    exportedName: exported || local || null,
  };
}

function parseImportPart(part: string): {
  importedName: string | null;
  localName: string | null;
  isTypeOnly: boolean;
} {
  const cleaned = part.trim().replace(/^type\s+/, "").trim();
  const isTypeOnly = /^\s*type\s+/.test(part);

  if (!cleaned) {
    return { importedName: null, localName: null, isTypeOnly };
  }

  const [imported, local] = cleaned.split(/\s+as\s+/).map((value) => value.trim());

  return {
    importedName: imported || null,
    localName: local || imported || null,
    isTypeOnly,
  };
}


function collectImportExportStatement(lines: string[], startIndex: number): string {
  const collected: string[] = [];

  for (let index = startIndex; index < Math.min(lines.length, startIndex + 20); index += 1) {
    const line = lines[index] ?? "";
    collected.push(line);

    if (
      line.includes(";") ||
      /^\s*import\s+["'][^"']+["']\s*$/.test(line) ||
      /^\s*export\s+/.test(line) && !line.includes("{")
    ) {
      break;
    }

    if (collected.join("\n").includes(" from ")) {
      const text = collected.join("\n");
      if (/["'][^"']+["']\s*;?\s*$/.test(text.trim())) {
        break;
      }
    }
  }

  return collected.join("\n").trim();
}

function splitCommaList(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}


function dedupeEdges(edges: ImportGraphEdge[]): ImportGraphEdge[] {
  const seen = new Set<string>();
  const result: ImportGraphEdge[] = [];

  for (const edge of edges) {
    const key = [
      edge.fromPath,
      edge.toPath ?? "",
      edge.moduleSpecifier,
      edge.kind,
      edge.line,
      edge.isReExport ? "re-export" : "import",
    ].join(":");

    if (seen.has(key)) continue;
    seen.add(key);
    result.push(edge);
  }

  return result;
}


