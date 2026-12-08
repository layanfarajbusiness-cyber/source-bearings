import type { FileManifestEntry } from "../discovery/file-manifest.types";
import type { ParsedFileResult } from "../parser/parser-result.types";
import type {
  CreateFileContextInput,
  FileContextMetrics,
  FileContextStatus,
} from "./file-context.types";

export function createFileContextMetrics(input: {
  source?: string;
  parsed?: ParsedFileResult;
  manifest?: FileManifestEntry;
  input?: Partial<FileContextMetrics>;
}): FileContextMetrics {
  const source = input.source ?? "";
  const lineStats = countFileContextSourceLines(source);

  return {
    sizeBytes:
      input.input?.sizeBytes ??
      input.manifest?.sizeBytes ??
      Buffer.byteLength(source, "utf8"),
    lineCount:
      input.input?.lineCount ??
      input.manifest?.lineCount ??
      lineStats.lineCount,
    nonEmptyLineCount:
      input.input?.nonEmptyLineCount ??
      input.manifest?.nonEmptyLineCount ??
      lineStats.nonEmptyLineCount,
    importCount:
      input.input?.importCount ??
      getFileContextArrayLength(input.parsed?.imports),
    exportCount:
      input.input?.exportCount ??
      getFileContextArrayLength(input.parsed?.exports),
    functionCount:
      input.input?.functionCount ??
      getFileContextArrayLength(input.parsed?.functions),
    componentCount:
      input.input?.componentCount ??
      getFileContextArrayLength(input.parsed?.components),
    hookCount:
      input.input?.hookCount ??
      getFileContextArrayLength(input.parsed?.hooks),
    typeShapeCount:
      input.input?.typeShapeCount ??
      getFileContextArrayLength(input.parsed?.typeShapes),
  };
}

export function inferFileContextStatus(input: CreateFileContextInput): FileContextStatus {
  if (input.status) {
    return input.status;
  }

  if (input.parsed && !input.parsed.ok) {
    return "parse-error";
  }

  if (input.manifest?.status === "read-error") {
    return "read-error";
  }

  if (input.manifest?.status === "skipped") {
    return "skipped";
  }

  if (input.isIgnored || input.isGenerated) {
    return "skipped";
  }

  return "ready";
}

function countFileContextSourceLines(source: string): {
  lineCount: number;
  nonEmptyLineCount: number;
} {
  if (!source) {
    return {
      lineCount: 0,
      nonEmptyLineCount: 0,
    };
  }

  const lines = source.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  return {
    lineCount: source.endsWith("\n") ? Math.max(0, lines.length - 1) : lines.length,
    nonEmptyLineCount: lines.filter((line) => line.trim().length > 0).length,
  };
}

function getFileContextArrayLength(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}
