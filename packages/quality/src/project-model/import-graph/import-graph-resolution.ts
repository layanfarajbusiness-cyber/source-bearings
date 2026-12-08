import type {
  ImportGraphBuildOptions,
  ImportGraphNode,
  ImportKind,
} from "./import-graph.types";

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];

type ResolvedImport = {
  toPath: string | null;
  kind: ImportKind;
};

export function normalizeImportGraphPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function dirname(filePath: string): string {
  const normalized = normalizeImportGraphPath(filePath);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? "." : normalized.slice(0, index);
}

function joinPath(base: string, relative: string): string {
  const parts = `${base}/${relative}`.split("/");

  const output: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      output.pop();
      continue;
    }
    output.push(part);
  }

  return output.join("/");
}

function isPackageImport(moduleSpecifier: string): boolean {
  return !moduleSpecifier.startsWith(".") && !moduleSpecifier.startsWith("@/");
}

function buildRelativeCandidates(fromPath: string, moduleSpecifier: string): string[] {
  const fromDir = dirname(fromPath);
  const base = normalizeImportGraphPath(joinPath(fromDir, moduleSpecifier));
  return expandSourceCandidates(base);
}

function expandSourceCandidates(base: string): string[] {
  const normalizedBase = normalizeImportGraphPath(base);
  const candidates: string[] = [];

  const hasExplicitExtension = hasSourceExtension(normalizedBase);

  if (hasExplicitExtension) {
    candidates.push(normalizedBase);
  }

  const nodeNextSourceBase = getNodeNextSourceBase(normalizedBase);

  if (nodeNextSourceBase) {
    for (const extension of [".ts", ".tsx", ".mts", ".cts"]) {
      candidates.push(`${nodeNextSourceBase}${extension}`);
    }
  }

  if (!hasExplicitExtension) {
    for (const extension of SOURCE_EXTENSIONS) {
      candidates.push(`${normalizedBase}${extension}`);
    }

    for (const extension of SOURCE_EXTENSIONS) {
      candidates.push(`${normalizedBase}/index${extension}`);
    }
  }

  return [...new Set(candidates.map(normalizeImportGraphPath))];
}

function getNodeNextSourceBase(filePath: string): string | undefined {
  if (filePath.endsWith(".js")) return filePath.slice(0, -3);
  if (filePath.endsWith(".jsx")) return filePath.slice(0, -4);
  if (filePath.endsWith(".mjs")) return filePath.slice(0, -4);
  if (filePath.endsWith(".cjs")) return filePath.slice(0, -4);
  return undefined;
}

function hasSourceExtension(filePath: string): boolean {
  return SOURCE_EXTENSIONS.some((extension) => filePath.endsWith(extension));
}

function buildAliasCandidates(
  moduleSpecifier: string,
  options: ImportGraphBuildOptions | undefined,
): string[] {
  const candidates: string[] = [];

  if (moduleSpecifier.startsWith("@/")) {
    candidates.push(normalizeImportGraphPath(`src/${moduleSpecifier.slice(2)}`));
  }

  for (const [alias, targets] of Object.entries(options?.aliases ?? {})) {
    const normalizedAlias = alias.replace(/\*$/, "");
    if (!moduleSpecifier.startsWith(normalizedAlias)) continue;

    const rest = moduleSpecifier.slice(normalizedAlias.length);
    for (const target of targets) {
      candidates.push(normalizeImportGraphPath(target.replace(/\*$/, "") + rest));
    }
  }

  if (candidates.length === 0) {
    candidates.push(normalizeImportGraphPath(moduleSpecifier));
  }

  return candidates;
}

function resolveCandidate(candidate: string, nodes: Map<string, ImportGraphNode>): string | null {
  const normalized = normalizeImportGraphPath(candidate);

  if (nodes.has(normalized)) return normalized;

  for (const extension of SOURCE_EXTENSIONS) {
    const withExtension = `${normalized}${extension}`;
    if (nodes.has(withExtension)) return withExtension;
  }

  for (const extension of SOURCE_EXTENSIONS) {
    const indexPath = `${normalized}/index${extension}`;
    if (nodes.has(indexPath)) return indexPath;
  }

  return null;
}

export function resolveImport(
  moduleSpecifier: string,
  fromPath: string,
  nodes: Map<string, ImportGraphNode>,
  options: ImportGraphBuildOptions | undefined,
): ResolvedImport {
  if (isPackageImport(moduleSpecifier)) {
    return {
      toPath: null,
      kind: "package",
    };
  }

  const candidatePaths = moduleSpecifier.startsWith(".")
    ? buildRelativeCandidates(fromPath, moduleSpecifier)
    : buildAliasCandidates(moduleSpecifier, options);

  for (const candidate of candidatePaths) {
    const resolved = resolveCandidate(candidate, nodes);
    if (resolved) {
      return {
        toPath: resolved,
        kind: moduleSpecifier.startsWith(".") ? "relative" : "alias",
      };
    }
  }

  return {
    toPath: null,
    kind: "unresolved",
  };
}
