export enum FileRole {
  API_ROUTE = "API_ROUTE",
  SERVER_ACTION = "SERVER_ACTION",
  PAGE = "PAGE",
  COMPONENT = "COMPONENT",
  MIDDLEWARE = "MIDDLEWARE",
  CONFIG = "CONFIG",
  SERVICE = "SERVICE",
  AUTH_CONFIG = "AUTH_CONFIG",
  UNKNOWN = "UNKNOWN",
}

export type ScannedFile = {
  /**
   * Absolute path on disk.
   */
  absolutePath: string;

  /**
   * Path relative to the audited project root.
   * Example: src/app/api/users/route.ts
   */
  path: string;

  /**
   * File name only.
   * Example: route.ts
   */
  fileName: string;

  /**
   * Raw file content.
   */
  content: string;

  /**
   * File extension or special file identifier.
   * Example: .ts, .tsx, .env.local, .gitignore
   */
  extension: string;
};

export type ClassifiedFile = ScannedFile & {
  /**
   * A file can have multiple roles.
   * Example: an API route can also be an auth-related file.
   */
  roles: FileRole[];
};

export function hasRole(file: ClassifiedFile, role: FileRole): boolean {
  return file.roles.includes(role);
}

export function hasAnyRole(file: ClassifiedFile, roles: FileRole[]): boolean {
  return roles.some((role) => file.roles.includes(role));
}

export function isCodeFile(file: ScannedFile | ClassifiedFile): boolean {
  return (
    file.path.endsWith(".ts") ||
    file.path.endsWith(".tsx") ||
    file.path.endsWith(".js") ||
    file.path.endsWith(".jsx")
  );
}

export function isEnvFile(file: ScannedFile | ClassifiedFile): boolean {
  return (
    file.fileName === ".env" ||
    file.fileName.startsWith(".env.") ||
    file.fileName === ".envrc" ||
    file.fileName.endsWith(".env")
  );
}

export function isConfigFile(file: ScannedFile | ClassifiedFile): boolean {
  return (
    isEnvFile(file) ||
    file.fileName === ".gitignore" ||
    file.fileName === ".dockerignore" ||
    file.fileName === ".npmignore" ||
    file.fileName === ".vercelignore" ||
    /^docker-compose(?:\.[\w-]+)?\.ya?ml$/i.test(file.fileName) ||
    file.fileName === "compose.yml" ||
    file.fileName === "compose.yaml" ||
    file.fileName === "package.json" ||
    file.fileName === "package-lock.json" ||
    file.fileName === "next.config.js" ||
    file.fileName === "next.config.ts" ||
    file.fileName === "middleware.ts" ||
    file.fileName === "middleware.js" ||
    file.fileName === "proxy.ts" ||
    file.fileName === "proxy.js"
  );
}
