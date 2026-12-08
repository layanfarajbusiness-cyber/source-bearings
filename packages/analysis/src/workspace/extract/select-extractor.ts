/**
 * Extractor dispatcher (§3). Detects the stack from the file set and routes to
 * the matching extractor, falling back to the universal files/imports extractor
 * for unknown stacks. Also computes a coverage fraction (§13) — mapped source
 * files / total source files — which the roll-up uses to mark journeys
 * provisional when low.
 */
import type { ScanMeta } from "../substrate/graph.types";
import { normalizePath } from "../substrate/ids";
import type { WorkspaceInput } from "../pipeline.types";
import { extractNextApp, looksLikeNextApp } from "./nextjs-extractor";
import { extractNodeBackend, looksLikeNodeBackend } from "./node-backend-extractor";
import { extractUniversal } from "./universal-extractor";
import { parseEnvExample, type SourceFile } from "./shared";

export type DetectedStack = "next-app-router" | "node-backend" | "universal";

const SOURCE_EXT = /\.(tsx?|jsx?|mjs|cjs|vue|svelte|py|go|rb|java|php|rs)$/;

export function detectStack(files: SourceFile[]): DetectedStack {
  if (looksLikeNextApp(files)) {
    return "next-app-router";
  }
  if (looksLikeNodeBackend(files)) {
    return "node-backend";
  }
  return "universal";
}

function coverageOf(files: SourceFile[], mappedFiles: Set<string>): number {
  const sourceFiles = files.filter((file) => SOURCE_EXT.test(file.path));
  if (sourceFiles.length === 0) {
    return 0;
  }
  const mapped = sourceFiles.filter((file) => mappedFiles.has(normalizePath(file.path))).length;
  return Math.min(1, mapped / sourceFiles.length);
}

/**
 * Extracts a `WorkspaceInput`, choosing the extractor by detected stack and
 * stamping `scan.stack` + `scan.coverage`. The returned input is ready for
 * `runWorkspacePipeline`.
 */
export function extractWorkspaceInput(input: {
  scan: ScanMeta;
  files: SourceFile[];
  /** Force a stack instead of auto-detecting (mainly for tests). */
  stack?: DetectedStack;
}): { input: WorkspaceInput; stack: DetectedStack } {
  const stack = input.stack ?? detectStack(input.files);

  const extracted =
    stack === "next-app-router"
      ? extractNextApp({ scan: input.scan, files: input.files })
      : stack === "node-backend"
        ? extractNodeBackend({ scan: input.scan, files: input.files })
        : extractUniversal({ scan: input.scan, files: input.files });

  const mappedFiles = new Set(extracted.nodes.map((node) => normalizePath(node.provenance.file)));
  const coverage = coverageOf(input.files, mappedFiles);

  // Documented env vars from any `.env.example`/`.env.sample` in the snapshot.
  const documentedEnv = input.files
    .filter((file) => /(^|\/)\.env\.(example|sample|template)$/.test(normalizePath(file.path)))
    .flatMap((file) => parseEnvExample(file.content));

  const scan: ScanMeta = { ...input.scan, stack, coverage };
  return {
    input: { ...extracted, scan, documentedEnv: documentedEnv.length ? documentedEnv : undefined },
    stack,
  };
}
