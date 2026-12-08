/**
 * Universal fallback extractor (§3, §13 coverage). For unknown stacks Procli
 * still produces a map — files and their import relationships — but at a LOWER
 * evidence ceiling: every node/edge is `inferred` and `confidence: inferred`, so
 * nothing here is ever rendered as fact (invariant 4). This is the "files/
 * symbols only" degradation path, not a dead end.
 */
import type { ScanMeta } from "../substrate/graph.types";
import type { GNode } from "../substrate/node.types";
import type { GEdge } from "../substrate/edge.types";
import { buildEdgeId, normalizePath } from "../substrate/ids";
import type { ConnStatus } from "../substrate/edge.types";
import type { WorkspaceInput } from "../pipeline.types";
import { lineCount, lineOfIndex, provOf, makeNode, isUiFile, type SourceFile } from "./shared";

const SOURCE_EXT = /\.(tsx?|jsx?|mjs|cjs|vue|svelte|py|go|rb|java|php|rs)$/;

/** Collapses `.` and `..` segments in a POSIX-style path. */
function resolvePosix(path: string): string {
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") {
      continue;
    }
    if (segment === "..") {
      out.pop();
    } else {
      out.push(segment);
    }
  }
  return out.join("/");
}

function candidatePaths(fromFile: string, specifier: string): string[] {
  const fromDir = fromFile.split("/").slice(0, -1).join("/");
  const joined = resolvePosix(`${fromDir}/${specifier}`);
  const exts = ["", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"];
  const paths: string[] = [];
  for (const ext of exts) {
    paths.push(`${joined}${ext}`);
  }
  for (const ext of [".ts", ".tsx", ".js", ".jsx"]) {
    paths.push(normalizePath(`${joined}/index${ext}`));
  }
  return paths;
}

interface ImportRef {
  specifier: string;
  line: number;
}

function extractImports(content: string): ImportRef[] {
  const refs: ImportRef[] = [];
  const importRe = /\bimport\s+(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/g;
  const requireRe = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const re of [importRe, requireRe]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(content)) !== null) {
      refs.push({ specifier: match[1], line: lineOfIndex(content, match.index) });
    }
  }
  return refs;
}

export function extractUniversal(input: {
  scan: ScanMeta;
  files: SourceFile[];
}): WorkspaceInput {
  const { scan } = input;
  const files = [...input.files]
    .filter((file) => SOURCE_EXT.test(file.path))
    .sort((a, b) => (normalizePath(a.path) < normalizePath(b.path) ? -1 : 1));

  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  const nodeByFile = new Map<string, GNode>();
  const fileSet = new Set(files.map((f) => normalizePath(f.path)));

  for (const file of files) {
    const path = normalizePath(file.path);
    // UI files map to a frontend component; everything else to a backend
    // service. Both are `inferred` — a best-effort label, never asserted.
    const type = isUiFile(path) ? "component" : "service";
    const node = makeNode({
      type,
      label: path.split("/").pop() ?? path,
      provenance: provOf(scan, path, 1, lineCount(file.content), path, {
        source: file.content,
        reason: "Universal fallback file-level block.",
      }),
      evidence: "inferred",
      confidence: "inferred",
      meta: { path, fallback: true },
    });
    nodes.push(node);
    nodeByFile.set(path, node);
  }

  for (const file of files) {
    const fromPath = normalizePath(file.path);
    const fromNode = nodeByFile.get(fromPath);
    if (!fromNode) {
      continue;
    }
    for (const ref of extractImports(file.content)) {
      const provenance = provOf(scan, fromPath, ref.line, ref.line, ref.specifier, {
        source: file.content,
        reason: "Universal fallback import or require reference.",
      });
      const isRelative = ref.specifier.startsWith(".");

      let targetId: string | null = null;
      let status: ConnStatus;
      let reason: string | null = null;

      if (!isRelative) {
        status = "external";
        reason = "Imports a package outside the repository.";
      } else {
        const resolved = candidatePaths(fromPath, ref.specifier).find((p) => fileSet.has(p));
        if (resolved) {
          targetId = nodeByFile.get(resolved)?.id ?? null;
          status = targetId ? "structurally-verified" : "unknown";
          reason = targetId ? null : "Import resolved to a non-source file.";
        } else {
          status = "unknown";
          reason = "Relative import did not resolve to a file in the snapshot.";
        }
      }

      edges.push({
        id: buildEdgeId({ from: fromNode.id, to: targetId, type: "imports", provenance }),
        from: fromNode.id,
        to: targetId,
        type: "imports",
        status,
        evidence: "inferred",
        provenance,
        reason,
        findings: [],
        meta: { specifier: ref.specifier },
      });
    }
  }

  return { scan, nodes, edges, connections: [] };
}
