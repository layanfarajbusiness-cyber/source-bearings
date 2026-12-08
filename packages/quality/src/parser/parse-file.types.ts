import type { ParsedFileLanguage } from "./parse-js-ts";
import type {
  ParsedCallExpression,
  ParsedComment,
  ParsedJsxElement,
} from "./parse-file-text-extractors";
import type { FileMetrics } from "../context/file-metrics.types";

export type ParserTextLanguage = "json" | "css" | "markdown";

export type ParsedQualityFileLanguage = ParsedFileLanguage | ParserTextLanguage;

export type ParsedFileRole =
  | "source"
  | "test"
  | "config"
  | "json"
  | "css"
  | "markdown"
  | "text"
  | "unknown"
  | "ui_component"
  | "page"
  | "api_route"
  | "route_handler"
  | "service"
  | "state"
  | "hook";

export type ParseFileStatus = "parsed" | "parse-error" | "unsupported" | "skipped";

export type ParseFileInput = {
  filePath: string;
  absolutePath?: string;
  relativePath?: string;
  rootPath?: string;
  source?: string;
  content?: string;
  language?: ParsedQualityFileLanguage;
  sizeBytes?: number;
};

export type ParseFileOptions = {
  rootPath?: string;
};

export type ParsedFileResult = {
  ok: boolean;
  status: ParseFileStatus;
  filePath: string;
  absolutePath?: string;
  relativePath: string;
  rootPath?: string;
  language: ParsedQualityFileLanguage;
  roles: ParsedFileRole[];
  source: string;
  ast?: unknown;
  parseError?: string;
  imports: import("./parse-js-ts").ParsedImport[];
  exports: import("./parse-js-ts").ParsedExport[];
  functions: import("./parse-js-ts").ParsedFunction[];
  identifiers: string[];
  comments: ParsedComment[];
  callExpressions: ParsedCallExpression[];
  jsxElements: ParsedJsxElement[];
  metrics: FileMetrics;
};

export type ParseFileSummary = {
  totalFiles: number;
  parsedFiles: number;
  erroredFiles: number;
  totalImports: number;
  totalExports: number;
  totalFunctions: number;
  hasParseErrors: boolean;
};

export type ParseFilesResult = {
  results: ParsedFileResult[];
  parsedFiles: ParsedFileResult[];
  erroredFiles: ParsedFileResult[];
  byPath: Map<string, ParsedFileResult>;
  summary: ParseFileSummary;
};
