export function toPosixPath(filePath: string | undefined): string {
  return String(filePath ?? "").replace(/\\/g, "/");
}

export function normalizePath(filePath: string | undefined): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "");
}

export function basename(filePath: string | undefined): string {
  const normalized = normalizePath(filePath);
  return normalized.split("/").filter(Boolean).pop() ?? "";
}

export function extensionOf(filePath: string | undefined): string {
  const name = basename(filePath);
  const index = name.lastIndexOf(".");

  if (index < 0 || index === name.length - 1) {
    return "";
  }

  return name.slice(index + 1).toLowerCase();
}

export function isGeneratedOrVendorPath(filePath: string | undefined): boolean {
  const normalized = `/${normalizePath(filePath)}`;

  return /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i.test(
    normalized,
  );
}

export function isBinaryOrAssetPath(filePath: string | undefined): boolean {
  return /\.(png|jpg|jpeg|gif|svg|webp|ico|lock|pdf|zip|woff2?|ttf|eot)$/i.test(
    normalizePath(filePath),
  );
}


export function basenameWithoutExtension(filePath: string | undefined): string {
  const name = basename(filePath);
  const index = name.lastIndexOf(".");
  if (index <= 0) return name;
  return name.slice(0, index);
}


export function isPackageJsonPath(filePath: string | undefined): boolean {
  return /(^|\/)package\.json$/i.test(normalizePath(filePath));
}


export function dirname(filePath: string | undefined): string {
  const normalizedPath = normalizePath(filePath);
  const index = normalizedPath.lastIndexOf("/");

  if (index === -1) {
    return "";
  }

  return normalizedPath.slice(0, index);
}
