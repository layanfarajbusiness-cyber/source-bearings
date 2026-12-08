const EXECUTABLE_SOURCE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);

const NON_EXECUTABLE_RUNTIME_RULE_EXTENSIONS = new Set([
  ".json",
  ".jsonc",
  ".md",
  ".mdx",
  ".txt",
  ".snap",
  ".lock",
  ".yml",
  ".yaml",
  ".toml",
  ".xml",
  ".csv",
  ".html",
  ".css",
  ".scss",
  ".sass",
  ".less",
]);

export function getLowercaseFileExtension(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const fileName = normalized.split("/").pop() ?? "";
  const lastDotIndex = fileName.lastIndexOf(".");

  if (lastDotIndex <= 0) return "";

  return fileName.slice(lastDotIndex).toLowerCase();
}

export function isExecutableSourceFile(filePath: string): boolean {
  return EXECUTABLE_SOURCE_EXTENSIONS.has(getLowercaseFileExtension(filePath));
}

export function isNonExecutableForRuntimeCodeRules(filePath: string): boolean {
  return NON_EXECUTABLE_RUNTIME_RULE_EXTENSIONS.has(
    getLowercaseFileExtension(filePath),
  );
}
