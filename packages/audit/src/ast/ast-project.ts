import { Project, ScriptKind, ScriptTarget, type SourceFile } from "ts-morph";
import type { ClassifiedFile } from "../types/file-role";

import { normalizeProjectPath } from "../shared/normalization";

export { normalizeProjectPath };
export type AstProjectFile = {
  path: string;
  absolutePath: string;
  content: string;
  sourceFile: SourceFile;
};

export type AstProject = {
  project: Project;
  files: AstProjectFile[];
  fileMap: Map<string, AstProjectFile>;
};

export type CreateAstProjectOptions = {
  rootDir?: string;
  skipNonCodeFiles?: boolean;
};

const TS_LIKE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mts",
  ".cts",
  ".mjs",
  ".cjs",
]);

const TSX_LIKE_EXTENSIONS = new Set([".tsx", ".jsx"]);

export function createAstProjectFromFiles(
  files: ClassifiedFile[],
  options: CreateAstProjectOptions = {},
): AstProject {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
      jsx: 4,
      target: ScriptTarget.ES2020,
      strict: true,
      skipLibCheck: true,
      esModuleInterop: true,
      moduleResolution: 2,
    },
  });

  const astFiles: AstProjectFile[] = [];
  const fileMap = new Map<string, AstProjectFile>();

  for (const file of files) {
    if (options.skipNonCodeFiles !== false && !isAstSupportedFile(file)) {
      continue;
    }

    const normalizedPath = normalizeProjectPath(file.path);
    const sourcePath = toVirtualSourcePath(normalizedPath, options.rootDir);
    const sourceFile = project.createSourceFile(sourcePath, file.content, {
      overwrite: true,
      scriptKind: inferScriptKind(file),
    });

    const astFile: AstProjectFile = {
      path: normalizedPath,
      absolutePath: file.absolutePath,
      content: file.content,
      sourceFile,
    };

    astFiles.push(astFile);
    fileMap.set(normalizedPath, astFile);
  }

  return {
    project,
    files: astFiles.sort((a, b) => a.path.localeCompare(b.path)),
    fileMap,
  };
}

export function getAstFile(
  astProject: AstProject,
  filePath: string,
): AstProjectFile | null {
  return astProject.fileMap.get(normalizeProjectPath(filePath)) ?? null;
}

export function getSourceFile(
  astProject: AstProject,
  filePath: string,
): SourceFile | null {
  return getAstFile(astProject, filePath)?.sourceFile ?? null;
}

export function getSourceFiles(astProject: AstProject): SourceFile[] {
  return astProject.files.map((file) => file.sourceFile);
}

export function isAstSupportedFile(file: ClassifiedFile): boolean {
  if (typeof file.content !== "string" || file.content.trim().length === 0) {
    return false;
  }

  if (TS_LIKE_EXTENSIONS.has(file.extension)) {
    return true;
  }

  const normalizedName = file.fileName.toLowerCase();

  return (
    normalizedName.endsWith(".ts") ||
    normalizedName.endsWith(".tsx") ||
    normalizedName.endsWith(".js") ||
    normalizedName.endsWith(".jsx") ||
    normalizedName === "middleware.ts" ||
    normalizedName === "next.config.ts" ||
    normalizedName === "next.config.js"
  );
}

export function toVirtualSourcePath(
  projectPath: string,
  rootDir = "/virtual/project",
): string {
  const normalizedRoot = rootDir.replace(/\\/g, "/").replace(/\/+$/, "");
  const normalizedPath = normalizeProjectPath(projectPath);

  return `${normalizedRoot}/${normalizedPath}`;
}

function inferScriptKind(file: ClassifiedFile): ScriptKind {
  if (TSX_LIKE_EXTENSIONS.has(file.extension)) {
    return ScriptKind.TSX;
  }

  if (file.extension === ".jsx") {
    return ScriptKind.JSX;
  }

  if (
    file.extension === ".js" ||
    file.extension === ".mjs" ||
    file.extension === ".cjs"
  ) {
    return ScriptKind.JS;
  }

  return ScriptKind.TS;
}
