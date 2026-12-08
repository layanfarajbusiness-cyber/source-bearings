import type { FileMetrics } from "./file-metrics.types";
import type { FileManifestEntry } from "../discovery/file-manifest.types";
import type { ParsedFileResult } from "../parser/parser-result.types";

export type FileContextRole =
  | "page"
  | "layout"
  | "component"
  | "hook"
  | "service"
  | "api_route"
  | "route_handler"
  | "state"
  | "type"
  | "config"
  | "test"
  | "fixture"
  | "style"
  | "asset"
  | "script"
  | "unknown";

export type FileContextLayer =
  | "app"
  | "pages"
  | "components"
  | "features"
  | "hooks"
  | "services"
  | "lib"
  | "server"
  | "client"
  | "shared"
  | "state"
  | "types"
  | "config"
  | "tests"
  | "public"
  | "unknown";

export type FileContextRuntime =
  | "client"
  | "server"
  | "edge"
  | "shared"
  | "unknown";

export type FileContextLanguage =
  | "typescript"
  | "typescript-react"
  | "javascript"
  | "javascript-react"
  | "json"
  | "markdown"
  | "css"
  | "html"
  | "yaml"
  | "text"
  | "unknown";

export type FileContextStatus =
  | "ready"
  | "skipped"
  | "parse-error"
  | "read-error"
  | "unknown";

export type FileContextClassification = {
  role: FileContextRole;
  roles: FileContextRole[];
  layer: FileContextLayer;
  runtime: FileContextRuntime;
  language: FileContextLanguage;
  reasons: string[];
};

export type FileContextMetrics = FileMetrics;

export type FileContext = {
  filePath: string;
  absolutePath: string;
  relativePath: string;
  extension: string;
  status: FileContextStatus;
  source?: string;
  content?: string;
  manifest?: FileManifestEntry;
  parsed?: ParsedFileResult;
  classification: FileContextClassification;
  metrics: FileContextMetrics;
  isIgnored: boolean;
  isGenerated: boolean;
  isTestFile: boolean;
  isClientFile: boolean;
  isServerFile: boolean;
  isRouteFile: boolean;
  isApiFile: boolean;
  isConfigFile: boolean;
  isEmpty: boolean;
  errors: string[];
  warnings: string[];
  metadata: Record<string, unknown>;
};

export type CreateFileContextInput = {
  filePath: string;
  absolutePath?: string;
  relativePath?: string;
  extension?: string;
  status?: FileContextStatus;
  source?: string;
  content?: string;
  manifest?: FileManifestEntry;
  parsed?: ParsedFileResult;
  classification?: Partial<FileContextClassification>;
  metrics?: Partial<FileContextMetrics>;
  isIgnored?: boolean;
  isGenerated?: boolean;
  isTestFile?: boolean;
  isClientFile?: boolean;
  isServerFile?: boolean;
  isRouteFile?: boolean;
  isApiFile?: boolean;
  isConfigFile?: boolean;
  isEmpty?: boolean;
  errors?: string[];
  warnings?: string[];
  metadata?: Record<string, unknown>;
};

export type FileContextSummary = {
  filePath: string;
  status: FileContextStatus;
  role: FileContextRole;
  layer: FileContextLayer;
  runtime: FileContextRuntime;
  language: FileContextLanguage;
  lineCount: number;
  isGenerated: boolean;
  isTestFile: boolean;
  isClientFile: boolean;
  isServerFile: boolean;
  errorCount: number;
  warningCount: number;
};
