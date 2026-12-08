import type { CrossFileDetector } from "./cross-file-rule-types";
import * as h from "./cross-file-legacy-helpers";

const BLOCK_COMMENT_TEXT = "block-comment";
const LINE_COMMENT_TEXT = "line-comment";
const SINGLE_QUOTE_TEXT = "single-quote";
const DOUBLE_QUOTE_TEXT = "double-quote";
const TEMPLATE_TEXT = "template";

export const x009InconsistentEnvironmentVariableAccess: CrossFileDetector = {
  id: "X-009",
  name: "Inconsistent environment variable access",
  detect(context) {
    const filesWithEnv = h.activeFiles(context).filter((file) => {
      const filePath = h.pathOf(file);

      if (isRuleImplementationOrDetectorFile(filePath)) {
        return false;
      }

      return hasRealEnvironmentAccess(
        stripDocumentationStrings(h.sourceOf(file)),
      );
    });

    const nonCentralAccess = filesWithEnv.filter(
      (file) => !h.isCentralEnvFile(h.pathOf(file)),
    );

    if (nonCentralAccess.length === 0) return [];

    return [
      h.createFinding({
        ruleId: "X-009",
        filePath: h.pathOf(nonCentralAccess[0]),
        source: h.sourceOf(nonCentralAccess[0]),
        token: "process.env",
        title: "Inconsistent environment variable access",
        message:
          "Environment variables are accessed directly from multiple modules instead of through one central typed environment module.",
        recommendation:
          "Centralize environment access in a dedicated env module and import validated values from there.",
        relatedFiles: filesWithEnv.map(h.pathOf),
      }),
    ];
  },
};

function isRuleImplementationOrDetectorFile(filePath: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return /(^|\/)(rules|detectors)\//i.test(normalizedPath);
}

function stripDocumentationStrings(source: string): string {
  return source
    .replace(/docs:\s*\{[\s\S]*?\n\s*\}/g, "")
    .replace(/goodPattern:\s*["'`][\s\S]*?["'`],?/g, "")
    .replace(/badPattern:\s*["'`][\s\S]*?["'`],?/g, "")
    .replace(/whyItMatters:\s*["'`][\s\S]*?["'`],?/g, "");
}

function hasRealEnvironmentAccess(source: string): boolean {
  const executableSource = maskCommentsAndStrings(source);

  return (
    executableSource.includes("process.env.") ||
    executableSource.includes("process.env[")
  );
}

function maskCommentsAndStrings(source: string): string {
  let output = "";
  let index = 0;
  let state:
    | "code"
    | "line-comment"
    | "block-comment"
    | "single-quote"
    | "double-quote"
    | "template" = "code";
  let escaped = false;

  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";

    if (state === "code") {
      if (char === "/" && next === "/") {
        output += "  ";
        index += 2;
        state = LINE_COMMENT_TEXT;
        continue;
      }

      if (char === "/" && next === "*") {
        output += "  ";
        index += 2;
        state = BLOCK_COMMENT_TEXT;
        continue;
      }

      if (char === "'") {
        output += " ";
        index += 1;
        state = SINGLE_QUOTE_TEXT;
        escaped = false;
        continue;
      }

      if (char === '"') {
        output += " ";
        index += 1;
        state = DOUBLE_QUOTE_TEXT;
        escaped = false;
        continue;
      }

      if (char === "`") {
        output += " ";
        index += 1;
        state = TEMPLATE_TEXT;
        escaped = false;
        continue;
      }

      output += char;
      index += 1;
      continue;
    }

    if (state === LINE_COMMENT_TEXT) {
      if (char === "\n") {
        output += "\n";
        state = "code";
      } else {
        output += " ";
      }

      index += 1;
      continue;
    }

    if (state === BLOCK_COMMENT_TEXT) {
      if (char === "*" && next === "/") {
        output += "  ";
        index += 2;
        state = "code";
        continue;
      }

      output += char === "\n" ? "\n" : " ";
      index += 1;
      continue;
    }

    if (escaped) {
      output += char === "\n" ? "\n" : " ";
      escaped = false;
      index += 1;
      continue;
    }

    if (char === "\\") {
      output += " ";
      escaped = true;
      index += 1;
      continue;
    }

    const closesString =
      (state === SINGLE_QUOTE_TEXT && char === "'") ||
      (state === DOUBLE_QUOTE_TEXT && char === '"') ||
      (state === TEMPLATE_TEXT && char === "`");

    if (closesString) {
      output += " ";
      state = "code";
      index += 1;
      continue;
    }

    output += char === "\n" ? "\n" : " ";
    index += 1;
  }

  return output;
}
