import type { ClassifiedFile } from "./file-role";

export type AuditContext = {
  /**
   * Absolute path to the project being audited.
   */
  rootDir: string;

  /**
   * All classified files included in the scan.
   */
  files: ClassifiedFile[];

  /**
   * Fast lookup by relative file path.
   * Example key: src/app/api/users/route.ts
   */
  fileMap: Map<string, ClassifiedFile>;
};

export function findFileByPath(
  context: AuditContext,
  path: string,
): ClassifiedFile | undefined {
  return context.fileMap.get(path);
}

export function findFilesByName(
  context: AuditContext,
  fileName: string,
): ClassifiedFile[] {
  return context.files.filter((file) => file.fileName === fileName);
}

export function findFilesByExtension(
  context: AuditContext,
  extension: string,
): ClassifiedFile[] {
  return context.files.filter((file) => file.extension === extension);
}

export function hasFile(
  context: AuditContext,
  pathOrFileName: string,
): boolean {
  return context.files.some(
    (file) => file.path === pathOrFileName || file.fileName === pathOrFileName,
  );
}

export function getGitignoreFile(
  context: AuditContext,
): ClassifiedFile | undefined {
  return context.files.find((file) => file.fileName === ".gitignore");
}

export function getEnvFiles(context: AuditContext): ClassifiedFile[] {
  return context.files.filter(
    (file) => file.fileName === ".env" || file.fileName.startsWith(".env."),
  );
}

export function getNextConfigFiles(context: AuditContext): ClassifiedFile[] {
  return context.files.filter(
    (file) =>
      file.fileName === "next.config.js" || file.fileName === "next.config.ts",
  );
}
