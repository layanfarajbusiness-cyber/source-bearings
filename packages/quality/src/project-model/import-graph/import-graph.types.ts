import type { FileContext } from "../../context/file-context";

export type ImportKind =
  | "relative"
  | "alias"
  | "package"
  | "barrel"
  | "unresolved";

export type ImportSpecifierKind =
  | "default"
  | "named"
  | "namespace"
  | "side-effect"
  | "type-only"
  | "unknown";

export type ProjectRuntimeKind =
  | "client"
  | "server"
  | "shared"
  | "unknown";

export type ProjectLayerKind =
  | "app"
  | "pages"
  | "features"
  | "components"
  | "hooks"
  | "lib"
  | "services"
  | "server"
  | "api"
  | "config"
  | "tests"
  | "generated"
  | "unknown";

export type ImportSpecifier = {
  kind: ImportSpecifierKind;
  importedName: string | null;
  localName: string | null;
  exportedName: string | null;
  isTypeOnly: boolean;
};

export type ImportGraphNode = {
  filePath: string;
  isRoute?: boolean;
  isApiRoute?: boolean;
  isConfig?: boolean;
  isTestFile?: boolean;
  isBarrel?: boolean;
  sourcePath: string;
  file: FileContext;
  layer: ProjectLayerKind;
  runtime: ProjectRuntimeKind;
  isEntryPoint: boolean;
  isRouteFile: boolean;
  isApiFile: boolean;
  isBarrelFile: boolean;
  isGenerated: boolean;
  isIgnored: boolean;
};

export type ImportGraphEdge = {
  fromPath: string;
  toPath: string | null;
  moduleSpecifier: string;
  kind: ImportKind;
  specifiers: ImportSpecifier[];
  isTypeOnly: boolean;
  isReExport: boolean;
  isSideEffectOnly: boolean;
  line: number;
  column: number;
};

export type ExportSymbol = {
  filePath: string;
  exportedName: string;
  localName: string | null;
  sourceModule: string | null;
  isDefault: boolean;
  isTypeOnly: boolean;
  isReExport: boolean;
  line: number;
};

export type ImportCycle = {
  filePaths: string[];
  edges: ImportGraphEdge[];
};

export type ImportGraphDiagnostics = {
  unresolvedImports: ImportGraphEdge[];
  duplicateFiles: string[];
  skippedFiles: string[];
  warnings: string[];
};

export type ImportGraphSummary = {
  fileCount: number;
  edgeCount: number;
  packageImportCount: number;
  unresolvedImportCount: number;
  cycleCount: number;
  orphanCount: number;
};

export type ImportGraph = {
  nodes: Map<string, ImportGraphNode>;
  edges: ImportGraphEdge[];
  exports: ExportSymbol[];
  importedBy: Map<string, ImportGraphEdge[]>;
  importsByFile: Map<string, ImportGraphEdge[]>;
  cycles: ImportCycle[];
  orphans: string[];
  diagnostics: ImportGraphDiagnostics;
  summary: ImportGraphSummary;
};

export type ImportGraphBuildOptions = {
  rootPath?: string;
  aliases?: Record<string, string[]>;
  includeGenerated?: boolean;
  includeIgnored?: boolean;
};

export type ImportGraphBuildInput = {
  files: FileContext[];
  options?: ImportGraphBuildOptions;
};
