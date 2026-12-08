import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { CrossFileDetector } from "./cross-file-rule-types";
import * as h from "./cross-file-legacy-helpers";

type UtilityFunctionMatch = {
  name: string;
  body: string;
};

export const x002DuplicateUtilityFunctions: CrossFileDetector = {
  id: "X-002",
  name: "Duplicate utility functions",
  detect(context): Finding[] {
    const groups = new Map<string, FileContext[]>();

    for (const file of h.activeFiles(context)) {
      const filePath = h.pathOf(file);

      if (isCanonicalSharedUtilityFile(filePath)) {
        continue;
      }

      const source = h.sourceOf(file);
      const functions = findExportedUtilityFunctions(source);

      for (const fn of functions) {
        if (shouldSkipUtilityFunction(fn.name, fn.body)) {
          continue;
        }

        const key = `${fn.name}:${h.normalizeSnippet(fn.body)}`;
        const list = groups.get(key) ?? [];
        list.push(file);
        groups.set(key, list);
      }
    }

    return [...groups.entries()].flatMap(([key, files]) => {
      const uniqueFiles = dedupeFiles(files);

      if (uniqueFiles.length < 2) {
        return [];
      }

      const name = key.split(":")[0] ?? "utility";

      return [
        h.createFinding({
          ruleId: "X-002",
          filePath: h.pathOf(uniqueFiles[0]),
          source: h.sourceOf(uniqueFiles[0]),
          token: `function ${name}`,
          title: `Duplicate utility function: ${name}`,
          message: `The utility function ${name} appears to be copied across files instead of shared.`,
          recommendation:
            "Extract the duplicated logic into a shared utility and import it from one stable module.",
          relatedFiles: uniqueFiles.map(h.pathOf),
        }),
      ];
    });
  },
};

function findExportedUtilityFunctions(source: string): UtilityFunctionMatch[] {
  const matches: UtilityFunctionMatch[] = [];
  const functionRe = /\bexport\s+function\s+([a-z]\w*)\s*\(/g;

  for (const match of source.matchAll(functionRe)) {
    const name = match[1];

    if (!name || match.index === undefined) {
      continue;
    }

    const openingBraceIndex = findFunctionBodyOpeningBrace(source, match.index);

    if (openingBraceIndex === -1) {
      continue;
    }

    const body = readFunctionBody(source, openingBraceIndex);

    if (!body) {
      continue;
    }

    matches.push({ name, body });
  }

  return matches;
}

function findFunctionBodyOpeningBrace(source: string, functionStartIndex: number): number {
  let parenDepth = 0;
  let hasSeenParameterClose = false;

  for (let index = functionStartIndex; index < source.length; index += 1) {
    const char = source[index];

    if (char === "(") {
      parenDepth += 1;
      continue;
    }

    if (char === ")") {
      parenDepth = Math.max(0, parenDepth - 1);

      if (parenDepth === 0) {
        hasSeenParameterClose = true;
      }

      continue;
    }

    if (char !== "{" || parenDepth !== 0 || !hasSeenParameterClose) {
      continue;
    }

    const sameLineRemainder = source.slice(
      index,
      findLineEndIndex(source, index),
    );

    if (/^\{\s*[A-Za-z_$][\w$]*\s*:/.test(sameLineRemainder)) {
      continue;
    }

    return index;
  }

  return -1;
}

function findLineEndIndex(source: string, startIndex: number): number {
  const lineEndIndex = source.indexOf("\n", startIndex);

  if (lineEndIndex === -1) {
    return source.length;
  }

  return lineEndIndex;
}

function readFunctionBody(source: string, openingBraceIndex: number): string {
  let depth = 0;
  let started = false;

  for (let index = openingBraceIndex; index < source.length; index += 1) {
    const char = source[index];

    if (char === "{") {
      depth += 1;
      started = true;
      continue;
    }

    if (char === "}") {
      depth -= 1;

      if (started && depth === 0) {
        return source.slice(openingBraceIndex + 1, index);
      }
    }
  }

  return "";
}

function isCanonicalSharedUtilityFile(filePath: string): boolean {
  const normalizedPath = filePath.replace(/\\/g, "/");

  return /(^|\/)rules\/shared\/[a-z0-9-]+-utils\.ts$/i.test(normalizedPath);
}

function shouldSkipUtilityFunction(name: string, body: string): boolean {
  const normalizedBody = h.normalizeSnippet(body);

  if (isCompatibilityWrapper(name, normalizedBody)) {
    return true;
  }

  if (isSharedHelperDelegationWrapper(normalizedBody)) {
    return true;
  }

  if (isTrivialAliasWrapper(normalizedBody)) {
    return true;
  }

  return false;
}

function isCompatibilityWrapper(name: string, normalizedBody: string): boolean {
  const sharedName = `shared${name[0]?.toUpperCase() ?? ""}${name.slice(1)}`;

  return (
    normalizedBody === `return ${sharedName}(...arguments);` ||
    new RegExp(`^return\\s+${sharedName}\\s*\\(`).test(normalizedBody)
  );
}

function isSharedHelperDelegationWrapper(normalizedBody: string): boolean {
  return /^return\s+shared[A-Z][A-Za-z0-9_$]*\([^;{}]*\);?$/.test(normalizedBody);
}

function isTrivialAliasWrapper(normalizedBody: string): boolean {
  return /^return\s+[a-zA-Z_$][\w$]*\([^;{}]*\);?$/.test(normalizedBody);
}

function dedupeFiles(files: FileContext[]): FileContext[] {
  const seen = new Set<string>();
  const result: FileContext[] = [];

  for (const file of files) {
    const filePath = h.pathOf(file);

    if (seen.has(filePath)) {
      continue;
    }

    seen.add(filePath);
    result.push(file);
  }

  return result;
}
