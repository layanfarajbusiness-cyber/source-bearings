// Deterministic `.gitignore` matcher.
//
// The existing skip-path/glob dialect (see skip-path-matching.ts) cannot express
// gitignore's "match this basename at any depth" semantics, so this module
// compiles gitignore lines to their own regexes with gitignore's own rules:
// leading `/` anchors to the ignore file's directory, a slash anywhere else also
// anchors, a trailing `/` matches directories only, `**` spans path segments,
// `*` stays within one segment, and a leading `!` re-includes. Last matching
// rule wins, matching git's ordering.
//
// Matching is done against file paths relative to the ignore file's root. Nested
// `.gitignore` files are out of scope here; the loader consumes the repository
// root ignore file, which covers the common case.

export type GitignoreRule = {
  /** The original, untrimmed line. */
  raw: string;
  /** The cleaned pattern with `!`, leading `/`, and trailing `/` removed. */
  pattern: string;
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
  source: string;
  lineNumber: number;
};

export type GitignoreMatch = {
  ignored: boolean;
  matchedRule?: GitignoreRule;
};

export type GitignoreMatcher = {
  rules: GitignoreRule[];
  match: (filePath: string) => GitignoreMatch;
  isIgnored: (filePath: string) => boolean;
};

export type ParseGitignoreOptions = {
  source?: string;
};

const BYTE_ORDER_MARK = /^﻿/;

const NOT_IGNORED: GitignoreMatch = { ignored: false };

export function parseGitignore(
  content: string,
  options: ParseGitignoreOptions = {},
): GitignoreRule[] {
  const source = options.source ?? "gitignore";

  const normalized = String(content ?? "")
    .replace(BYTE_ORDER_MARK, "")
    .replace(/\r\n?/g, "\n");

  const rules: GitignoreRule[] = [];
  const lines = normalized.split("\n");

  for (let index = 0; index < lines.length; index += 1) {
    const rule = parseGitignoreLine(lines[index] ?? "", source, index + 1);
    if (rule) {
      rules.push(rule);
    }
  }

  return rules;
}

export function createGitignoreMatcher(rules: GitignoreRule[]): GitignoreMatcher {
  function match(filePath: string): GitignoreMatch {
    const normalizedPath = normalizeGitignorePath(filePath);

    if (normalizedPath.length === 0) {
      return NOT_IGNORED;
    }

    let ignored = false;
    let matchedRule: GitignoreRule | undefined;

    // git applies the last matching pattern, so a later `!pattern` can
    // re-include a path an earlier rule excluded.
    for (const rule of rules) {
      if (rule.regex.test(normalizedPath)) {
        ignored = !rule.negated;
        matchedRule = rule;
      }
    }

    return matchedRule ? { ignored, matchedRule } : NOT_IGNORED;
  }

  return {
    rules,
    match,
    isIgnored: (filePath: string) => match(filePath).ignored,
  };
}

export function createGitignoreMatcherFromContent(
  content: string,
  options: ParseGitignoreOptions = {},
): GitignoreMatcher {
  return createGitignoreMatcher(parseGitignore(content, options));
}

function parseGitignoreLine(
  rawLine: string,
  source: string,
  lineNumber: number,
): GitignoreRule | undefined {
  // Trailing whitespace is not significant unless escaped; leading whitespace on
  // a pattern line is not meaningful in practice, so trim both ends.
  const trimmed = rawLine.replace(BYTE_ORDER_MARK, "").trim();

  if (trimmed.length === 0 || trimmed.startsWith("#")) {
    return undefined;
  }

  let content = trimmed;
  let negated = false;

  if (content.startsWith("!")) {
    negated = true;
    content = content.slice(1);
  } else if (content.startsWith("\\!") || content.startsWith("\\#")) {
    // An escaped leading `!` or `#` is a literal.
    content = content.slice(1);
  }

  let dirOnly = false;
  if (content.endsWith("/")) {
    dirOnly = true;
    content = content.slice(0, -1);
  }

  let anchored = false;
  if (content.startsWith("/")) {
    anchored = true;
    content = content.slice(1);
  } else if (content.includes("/")) {
    // A slash anywhere (other than a trailing one) anchors to the root.
    anchored = true;
  }

  if (content.length === 0) {
    return undefined;
  }

  return {
    raw: rawLine,
    pattern: content,
    negated,
    dirOnly,
    anchored,
    regex: compileGitignorePattern(content, { anchored, dirOnly }),
    source,
    lineNumber,
  };
}

function compileGitignorePattern(
  pattern: string,
  options: { anchored: boolean; dirOnly: boolean },
): RegExp {
  let body = "";

  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index];

    if (char === "*") {
      if (pattern[index + 1] === "*") {
        if (pattern[index + 2] === "/") {
          // `**/` matches zero or more leading path segments.
          body += "(?:.*/)?";
          index += 2;
        } else {
          // Trailing or embedded `**` spans across segments.
          body += ".*";
          index += 1;
        }
        continue;
      }

      // A single `*` stays within one path segment.
      body += "[^/]*";
      continue;
    }

    if (char === "?") {
      body += "[^/]";
      continue;
    }

    if (char === "/") {
      body += "/";
      continue;
    }

    body += escapeRegExpChar(char);
  }

  // Unanchored patterns match the basename at any depth.
  const prefix = options.anchored ? "^" : "^(?:.*/)?";
  // A directory-only rule matches paths strictly under the directory. A general
  // rule matches the path itself and anything under it (git ignores a directory
  // and all of its contents when the name matches).
  const suffix = options.dirOnly ? "/.*$" : "(?:/.*)?$";

  return new RegExp(prefix + body + suffix);
}

export function normalizeGitignorePath(filePath: string): string {
  return String(filePath ?? "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .trim();
}

function escapeRegExpChar(char: string): string {
  return char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
