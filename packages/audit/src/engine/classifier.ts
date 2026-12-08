import {
  FileRole,
  isCodeFile,
  isConfigFile,
  type ClassifiedFile,
  type ScannedFile,
} from "../types/file-role";

export function classifyFiles(files: ScannedFile[]): ClassifiedFile[] {
  return files.map((file) => ({
    ...file,
    roles: classifyFile(file),
  }));
}

export function classifyFile(file: ScannedFile): FileRole[] {
  const roles = new Set<FileRole>();
  const normalizedPath = normalizePath(file.path);
  const content = file.content;

  if (isApiRoute(file, normalizedPath, content)) {
    roles.add(FileRole.API_ROUTE);
  }

  if (isServerAction(content)) {
    roles.add(FileRole.SERVER_ACTION);
  }

  if (isPage(file, normalizedPath, content)) {
    roles.add(FileRole.PAGE);
  }

  if (isComponent(file, normalizedPath, content)) {
    roles.add(FileRole.COMPONENT);
  }

  if (isMiddleware(file)) {
    roles.add(FileRole.MIDDLEWARE);
  }

  if (isConfigFile(file)) {
    roles.add(FileRole.CONFIG);
  }

  if (isServiceFile(file, normalizedPath, content)) {
    roles.add(FileRole.SERVICE);
  }

  if (isAuthConfigFile(normalizedPath, content)) {
    roles.add(FileRole.AUTH_CONFIG);
  }

  if (roles.size === 0) {
    roles.add(FileRole.UNKNOWN);
  }

  return [...roles];
}

function isApiRoute(
  file: ScannedFile,
  normalizedPath: string,
  content: string,
): boolean {
  if (!isCodeFile(file)) {
    return false;
  }

  if (
    normalizedPath.includes("/api/") ||
    normalizedPath.includes("/app/api/")
  ) {
    return true;
  }

  return /\bexport\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\b/.test(
    content,
  );
}

function isServerAction(content: string): boolean {
  return hasUseServerDirective(content) || /['"]use server['"]/.test(content);
}

function isPage(
  file: ScannedFile,
  normalizedPath: string,
  content: string,
): boolean {
  if (!isCodeFile(file)) {
    return false;
  }

  if (normalizedPath.includes("/api/")) {
    return false;
  }

  if (
    !normalizedPath.includes("/app/") &&
    !normalizedPath.includes("/pages/")
  ) {
    return false;
  }

  if (isLikelyComponentFile(file, normalizedPath)) {
    return false;
  }

  if (hasComponentPropsSignature(content)) {
    return false;
  }

  return (
    file.fileName === "page.tsx" ||
    file.fileName === "page.ts" ||
    file.fileName === "layout.tsx" ||
    file.fileName === "layout.ts" ||
    normalizedPath.includes("/pages/")
  );
}

function isComponent(
  file: ScannedFile,
  normalizedPath: string,
  content: string,
): boolean {
  if (!isCodeFile(file)) {
    return false;
  }

  if (normalizedPath.includes("/components/")) {
    return true;
  }

  if (!containsJsx(content)) {
    return false;
  }

  return hasPascalCaseComponentSignal(content) || isPascalCase(file.fileName);
}

function isMiddleware(file: ScannedFile): boolean {
  return (
    file.fileName === "middleware.ts" ||
    file.fileName === "middleware.js" ||
    file.fileName === "proxy.ts" ||
    file.fileName === "proxy.js"
  );
}

function isServiceFile(
  file: ScannedFile,
  normalizedPath: string,
  content: string,
): boolean {
  if (!isCodeFile(file)) {
    return false;
  }

  const isServicePath =
    normalizedPath.includes("/lib/") ||
    normalizedPath.includes("/services/") ||
    normalizedPath.includes("/utils/") ||
    normalizedPath.includes("/helpers/");

  if (!isServicePath) {
    return false;
  }

  return (
    /\bexport\s+(async\s+)?function\b/.test(content) ||
    /\bexport\s+const\s+\w+\s*=\s*async\b/.test(content)
  );
}

function isAuthConfigFile(normalizedPath: string, content: string): boolean {
  const pathSuggestsAuth =
    normalizedPath.includes("/auth") ||
    normalizedPath.includes("clerk") ||
    normalizedPath.includes("nextauth") ||
    normalizedPath.includes("session");

  const contentSuggestsAuth =
    /from\s+['"](@clerk\/|next-auth|@auth\/)/.test(content) ||
    /import\s+.*\b(auth|clerk|nextAuth|getServerSession|getSession)\b/i.test(
      content,
    ) ||
    /\bgetServerSession\s*\(/.test(content) ||
    /\bauth\s*\(/.test(content) ||
    /\bcurrentUser\s*\(/.test(content);

  return pathSuggestsAuth || contentSuggestsAuth;
}

function hasUseServerDirective(content: string): boolean {
  const firstMeaningfulLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== "" && !line.startsWith("//"));

  return (
    firstMeaningfulLine === "'use server';" ||
    firstMeaningfulLine === '"use server";' ||
    firstMeaningfulLine === "'use server'" ||
    firstMeaningfulLine === '"use server"'
  );
}

function containsJsx(content: string): boolean {
  return (
    /return\s*(\(|<)/.test(content) &&
    /<[A-Za-z][\w.-]*(\s|>|\/>)/.test(content)
  );
}

function hasPascalCaseComponentSignal(content: string): boolean {
  return (
    /\bfunction\s+[A-Z][A-Za-z0-9]*\s*\(/.test(content) ||
    /\bconst\s+[A-Z][A-Za-z0-9]*\s*=/.test(content) ||
    /\bexport\s+default\s+function\s+[A-Z][A-Za-z0-9]*\s*\(/.test(content)
  );
}

function hasComponentPropsSignature(content: string): boolean {
  return (
    /\(\s*props\s*:/.test(content) ||
    /\(\s*\{\s*[^}]+\s*\}\s*:\s*[^)]*Props/.test(content) ||
    /type\s+\w*Props\s*=/.test(content) ||
    /interface\s+\w*Props\s+/.test(content)
  );
}

function isLikelyComponentFile(
  file: ScannedFile,
  normalizedPath: string,
): boolean {
  return normalizedPath.includes("/components/") || isPascalCase(file.fileName);
}

function isPascalCase(fileName: string): boolean {
  const baseName = fileName.replace(/\.(tsx|ts|jsx|js)$/, "");

  return /^[A-Z][A-Za-z0-9]*$/.test(baseName);
}

function normalizePath(input: string): string {
  const normalized = input.replace(/\\\\/g, "/");

  return normalized.startsWith("/") ? normalized : `/${normalized}`;
}
