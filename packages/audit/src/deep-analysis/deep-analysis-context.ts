import type { ClassifiedFile } from "../types/file-role";
import {
  createAstProjectFromFiles,
  getSourceFile,
  type AstProject,
} from "../ast/ast-project";
import { buildImportGraph, type ImportGraph } from "../graph/import-graph";
import {
  analyzeClientBoundary,
  type ClientBoundaryAnalysisResult,
} from "../graph/client-boundary";
import {
  analyzeAllCrossFileTaint,
  type CrossFileTaintAnalysisResult,
} from "../flow/cross-file/cross-file-taint";
import {
  buildAuditFrameworkModel,
  type AuditFrameworkModel,
} from "../framework/framework-model";
import {
  createSemanticResolver,
  type SemanticResolver,
} from "../semantic/semantic-resolver";
import type { SourceFile } from "ts-morph";

export type AuditV2DeepAnalysisContextOptions = {
  rootDir?: string;
  includeCrossFileTaint?: boolean;
};

export type AuditV2DeepAnalysisContext = {
  rootDir: string;
  files: ClassifiedFile[];
  fileMap: Map<string, ClassifiedFile>;
  astProject: AstProject;
  importGraph: ImportGraph;
  clientBoundary: ClientBoundaryAnalysisResult;
  crossFileTaint: CrossFileTaintAnalysisResult[];
  frameworkModel: AuditFrameworkModel;
  semanticResolver: SemanticResolver;
  getSourceFileForPath: (filePath: string) => SourceFile | null;
};

export function createAuditV2DeepAnalysisContext(
  files: ClassifiedFile[],
  options: AuditV2DeepAnalysisContextOptions = {},
): AuditV2DeepAnalysisContext {
  const rootDir = options.rootDir ?? process.cwd();

  const astProject = createAstProjectFromFiles(files, {
    rootDir,
  });

  const importGraph = buildImportGraph(astProject);
  const semanticResolver = createSemanticResolver(astProject, importGraph);
  const frameworkModel = buildAuditFrameworkModel(files);
  const clientBoundary = analyzeClientBoundary(astProject, importGraph);

  const crossFileTaint = options.includeCrossFileTaint
    ? analyzeAllCrossFileTaint(astProject)
    : [];

  return {
    rootDir,
    files,
    fileMap: new Map(files.map((file) => [file.path, file])),
    astProject,
    importGraph,
    clientBoundary,
    crossFileTaint,
    frameworkModel,
    semanticResolver,
    getSourceFileForPath: (filePath: string) =>
      getSourceFile(astProject, filePath),
  };
}
