import type { FileMetrics } from "../context/file-metrics.types";
import type { ParsedExport, ParsedFunction, ParsedImport } from "./parse-js-ts";
import type { ParsedJsxElement } from "./parse-file-text-extractors";
import {
  countLines,
  countNonEmptyLines,
} from "./parse-file-paths";

export type ParseFileMetrics = FileMetrics;

export function createMetrics(input: {
  source: string;
  imports: ParsedImport[];
  exports: ParsedExport[];
  functions: ParsedFunction[];
  jsxElements: ParsedJsxElement[];
}): ParseFileMetrics {
  const lineCount = countLines(input.source);
  const nonEmptyLineCount = countNonEmptyLines(input.source);
  const hookCount = (input.source.match(/\buse[A-Z][A-Za-z0-9_$]*\s*\(/g) ?? []).length;
  const typeShapeCount = (input.source.match(/\b(type|interface|class)\s+[A-Za-z_$][\w$]*/g) ?? []).length;

  return {
    sizeBytes: input.source.length,
    lineCount,
    nonEmptyLineCount,
    importCount: input.imports.length,
    exportCount: input.exports.length,
    functionCount: input.functions.length,
    componentCount: input.functions.filter((fn) => /^[A-Z]/.test(fn.name)).length || input.jsxElements.length,
    hookCount,
    typeShapeCount,
  };
}

export function normalizeMetrics(metrics: ParseFileMetrics, source: string): ParseFileMetrics {
  const computed = createMetrics({
    source,
    imports: [],
    exports: [],
    functions: [],
    jsxElements: [],
  });

  return {
    sizeBytes: Math.max(0, metrics.sizeBytes ?? computed.sizeBytes),
    lineCount: metrics.lineCount >= 0 ? metrics.lineCount : computed.lineCount,
    nonEmptyLineCount:
      metrics.nonEmptyLineCount >= 0
        ? metrics.nonEmptyLineCount
        : computed.nonEmptyLineCount,
    importCount: Math.max(0, metrics.importCount ?? 0),
    exportCount: Math.max(0, metrics.exportCount ?? 0),
    functionCount: Math.max(0, metrics.functionCount ?? 0),
    componentCount: Math.max(0, metrics.componentCount ?? 0),
    hookCount: Math.max(0, metrics.hookCount ?? 0),
    typeShapeCount: Math.max(0, metrics.typeShapeCount ?? 0),
  };
}
