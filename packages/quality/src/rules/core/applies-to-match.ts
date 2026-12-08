import type { RuleAppliesTo } from "./rule.types";

/**
 * Decides whether a single-file quality rule should run against a given file,
 * based on the rule's declared `appliesTo`. This is what stops rules from firing
 * on files they were never meant for (the biggest quality false-positive driver)
 * without touching each rule individually.
 *
 * Design principle: FAIL OPEN. The `appliesTo` vocabulary (`tsx`, `ui_component`,
 * `configuration`, ...) does not line up 1:1 with the vocabulary actually carried
 * by files at runtime (`typescript-react`, `component`/`ui_component`, `config`,
 * default `source`). Whenever a token cannot be confidently mapped, or a file
 * carries no classifying information, we DO NOT filter — a missed suppression
 * (a lingering false positive) is acceptable, a wrongly-dropped file (a false
 * negative) is not.
 */

type FileLike = {
  path?: unknown;
  filePath?: unknown;
  relativePath?: unknown;
  language?: unknown;
  roles?: unknown;
  role?: unknown;
};

// appliesTo language token -> runtime `language` values that satisfy it.
// `typescript`/`javascript` intentionally include their React (`*-react`)
// variants: rule authors routinely declare `languages: ["typescript"]` (or pair
// it with `filePatterns: ["**/*.tsx"]`) and mean "TS, including TSX". Not
// including the react variants here silently excludes every .tsx/.jsx file such
// a rule targets. The narrower `tsx`/`jsx` tokens still match only the react
// variants, so a genuinely TSX-only rule stays TSX-only.
const LANGUAGE_MATCHES: Record<string, string[]> = {
  typescript: ["typescript", "typescript-react"],
  javascript: ["javascript", "javascript-react"],
  tsx: ["typescript-react"],
  jsx: ["javascript-react"],
  json: ["json"],
  css: ["css"],
  html: ["html"],
  markdown: ["markdown"],
  unknown: ["unknown"],
};

// Extension fallback for languages whose runtime `language` is often coerced to
// "unknown" (json/css/markdown) or when a file carries no language field.
// `typescript`/`javascript` include their React extensions to mirror the value
// map (tsx is typescript).
const LANGUAGE_EXTENSIONS: Record<string, RegExp> = {
  typescript: /\.tsx?$/i,
  javascript: /\.(jsx?|mjs|cjs)$/i,
  tsx: /\.tsx$/i,
  jsx: /\.jsx$/i,
  json: /\.jsonc?$/i,
  css: /\.(css|scss|sass|less)$/i,
  html: /\.html?$/i,
  markdown: /\.mdx?$/i,
};

// appliesTo role token -> runtime `roles` values that satisfy it. Bidirectional
// so it works against both the parser vocab (default `source`, `ui_component`)
// and the classifier vocab (`component`, `config`).
const ROLE_MATCHES: Record<string, string[]> = {
  api_route: ["api_route"],
  route_handler: ["route_handler"],
  service: ["service"],
  repository: ["repository", "service", "source"],
  schema: ["schema", "source"],
  ui_component: ["ui_component", "component"],
  page: ["page"],
  layout: ["layout"],
  state: ["state"],
  hook: ["hook"],
  utility: ["utility", "source"],
  test: ["test"],
  configuration: ["configuration", "config"],
  documentation: ["documentation", "markdown"],
  asset: ["asset"],
};

function toStringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function filePathOf(file: FileLike): string {
  return toStringValue(file.path || file.filePath || file.relativePath).replace(
    /\\/g,
    "/",
  );
}

function classificationOf(file: FileLike): FileLike {
  const classification = (file as { classification?: unknown }).classification;
  return classification && typeof classification === "object"
    ? (classification as FileLike)
    : {};
}

function fileLanguageOf(file: FileLike): string {
  return toStringValue(file.language) || toStringValue(classificationOf(file).language);
}

function fileRolesOf(file: FileLike): string[] {
  const classification = classificationOf(file);
  const source =
    (Array.isArray(file.roles) && file.roles) ||
    (typeof file.role === "string" && [file.role]) ||
    (Array.isArray(classification.roles) && classification.roles) ||
    (typeof classification.role === "string" && [classification.role]) ||
    [];

  return (source as unknown[]).filter(
    (role): role is string => typeof role === "string",
  );
}

function globToRegExp(pattern: string): RegExp {
  let regex = "^";
  let index = 0;

  while (index < pattern.length) {
    const char = pattern[index];
    const next = pattern[index + 1];

    if (char === "*" && next === "*") {
      if (pattern[index + 2] === "/") {
        regex += "(?:.*/)?";
        index += 3;
        continue;
      }
      regex += ".*";
      index += 2;
      continue;
    }

    if (char === "*") {
      regex += "[^/]*";
      index += 1;
      continue;
    }

    if (char === "{") {
      const close = pattern.indexOf("}", index);
      if (close !== -1) {
        regex += `(?:${pattern
          .slice(index + 1, close)
          .split(",")
          .map((part) => escapeRegExp(part.trim()))
          .join("|")})`;
        index = close + 1;
        continue;
      }
    }

    regex += escapeRegExp(char);
    index += 1;
  }

  return new RegExp(`${regex}$`);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function globMatches(pattern: string, path: string): boolean {
  if (!pattern || !path) return false;
  const regex = globToRegExp(pattern);
  if (regex.test(path)) return true;
  // Basename fallback keeps simple patterns like "*.tsx" lenient.
  const basename = path.split("/").pop() ?? path;
  return regex.test(basename);
}

// Author-declared `filePatterns` very often list only `.ts`/`.js` and forget the
// `.tsx`/`.jsx` variants (e.g. "**\/*.test.ts" while the file is a .test.tsx).
// For INCLUDE matching we therefore also try the path with its React extension
// normalized away, so an incomplete declaration does not become a false
// negative. Exclude matching stays strict (never over-excludes).
function globMatchesInclude(pattern: string, path: string): boolean {
  if (globMatches(pattern, path)) return true;
  const normalized = path.replace(/\.tsx$/i, ".ts").replace(/\.jsx$/i, ".js");
  return normalized !== path && globMatches(pattern, normalized);
}

/**
 * True when `appliesTo` actually narrows anything. Empty objects and the default
 * catch-all (`{ filePatterns: ["**\/*"] }`) mean "runs everywhere" and must not
 * trigger filtering.
 */
export function isConstrainingAppliesTo(
  appliesTo: RuleAppliesTo | undefined,
): boolean {
  if (!appliesTo) return false;

  const patterns = (appliesTo.filePatterns ?? []).filter(
    (pattern) => pattern && pattern !== "**/*",
  );

  return (
    (appliesTo.languages?.length ?? 0) > 0 ||
    (appliesTo.roles?.length ?? 0) > 0 ||
    patterns.length > 0 ||
    (appliesTo.excludePatterns?.length ?? 0) > 0
  );
}

export function ruleAppliesToFile(
  appliesTo: RuleAppliesTo | undefined,
  file: FileLike,
): boolean {
  if (!appliesTo) return true;

  const path = filePathOf(file);
  const language = fileLanguageOf(file);
  const roles = fileRolesOf(file);

  // No classifying information at all -> cannot decide, fail open.
  if (!path && !language && roles.length === 0) return true;

  // excludePatterns: any match excludes.
  if (path && (appliesTo.excludePatterns ?? []).some((p) => globMatches(p, path))) {
    return false;
  }

  // filePatterns: when specified (and not the catch-all) require a match.
  const filePatterns = (appliesTo.filePatterns ?? []).filter(
    (pattern) => pattern && pattern !== "**/*",
  );
  if (filePatterns.length > 0 && path) {
    if (!filePatterns.some((pattern) => globMatchesInclude(pattern, path))) {
      return false;
    }
  }

  // languages: at least one declared language must match by value or extension.
  const languages = appliesTo.languages ?? [];
  if (languages.length > 0) {
    const matched = languages.some((token) => {
      const values = LANGUAGE_MATCHES[token];
      const extension = LANGUAGE_EXTENSIONS[token];
      if (!values && !extension) return true; // unmappable -> fail open
      if (values && language && values.includes(language)) return true;
      if (extension && path && extension.test(path)) return true;
      // Cannot determine language for this file -> fail open.
      if (!language && !path) return true;
      return false;
    });
    if (!matched) return false;
  }

  // roles: only enforce when the file actually carries role info.
  const declaredRoles = appliesTo.roles ?? [];
  if (declaredRoles.length > 0 && roles.length > 0) {
    const matched = declaredRoles.some((token) => {
      const values = ROLE_MATCHES[token];
      if (!values) return true; // unmappable -> fail open
      return values.some((value) => roles.includes(value));
    });
    if (!matched) return false;
  }

  return true;
}
