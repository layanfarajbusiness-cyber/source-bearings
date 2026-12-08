import type { FileContext } from "../../context/file-context";
import type { Finding } from "../../findings/finding.types";
import type { QualityRule } from "../core/rule.types";
import {
  basename as sharedBasename,
  normalizePath as sharedNormalizePath,
} from "../shared/path-utils";
import { findLocation } from "../shared/location-utils";
import { pathOf as sharedPathOf, sourceOf as sharedSourceOf } from "../shared/source-utils";
import { dedupeRuleFindings as sharedDedupeFindings } from "../shared/finding-utils";
const CONFIGURATION = "configuration";

export type ConfigurationRuleContext = {
  rootPath?: string;
  files: FileContext[];
  enabledRuleIds?: string[];
  disabledRuleIds?: string[];
  includeGenerated?: boolean;
};

export type ConfigurationDetector = {
  id: string;
  name: string;
  detect: (context: ConfigurationRuleContext) => Finding[];
};

export type ConfigurationRule = QualityRule & {
  run: (context: Partial<ConfigurationRuleContext>) => Finding[];
};

export function createConfigurationRule(
  detector: ConfigurationDetector,
): ConfigurationRule {
  return {
    id: detector.id,
    name: detector.name,
    category: CONFIGURATION,
    defaultSeverity: "warning",
    defaultConfidence: "confirmed",
    maturity: "stable",
    appliesTo: { filePatterns: ["package.json", "tsconfig.json", "next.config.*"] },
    requiresAst: false,
    supportsSingleFile: true,
    supportsCrossFile: true,
    detect: ((context = {}) =>
      detector.detect(
        normalizeConfigurationRuleContext(context as Partial<ConfigurationRuleContext>),
      )) satisfies QualityRule["detect"],
    run: (context: Partial<ConfigurationRuleContext> = {}) =>
      detector.detect(normalizeConfigurationRuleContext(context)),
    docs: {
      whyItMatters:
        "Configuration quality controls how reliably the project can be built, tested, and maintained.",
      goodPattern:
        "Keep strict TypeScript settings, stable dependency versions, and useful validation scripts.",
      badPattern:
        "Loose compiler settings, missing scripts, invalid JSON, and wildcard dependencies.",
    },
  };
}

export function createConfigurationRuleContext(
  input: Partial<ConfigurationRuleContext> = {},
): ConfigurationRuleContext {
  return {
    rootPath: normalizeRootPath(input.rootPath),
    files: input.files ?? [],
    enabledRuleIds: normalizeIds(input.enabledRuleIds),
    disabledRuleIds: normalizeIds(input.disabledRuleIds),
    includeGenerated: input.includeGenerated === true,
  };
}

export function normalizeConfigurationRuleContext(
  input: Partial<ConfigurationRuleContext> = {},
): ConfigurationRuleContext {
  return createConfigurationRuleContext(input);
}

export function isConfigurationFilePath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  const base = basename(normalized);

  if (isNodeOrBuildPath(normalized)) return false;

  return (
    base === "package.json" ||
    base === "tsconfig.json" ||
    base === "jsconfig.json" ||
    base === "vite.config.ts" ||
    base === "vite.config.js" ||
    /^next\.config\.(js|mjs|cjs|ts)$/i.test(base) ||
    /^eslint\.config\.(js|mjs|cjs|ts)$/i.test(base) ||
    /^\.eslintrc(\.json|\.js|\.cjs)?$/i.test(base) ||
    /^tailwind\.config\.(js|ts|cjs|mjs)$/i.test(base)
  );
}

export function activeFiles(context: ConfigurationRuleContext): FileContext[] {
  return (context.files ?? []).filter((file) => {
    if (file.isIgnored) return false;
    if (file.isGenerated && !context.includeGenerated) return false;

    const filePath = pathOf(file);

    if (isNodeOrBuildPath(filePath)) return false;

    return true;
  });
}

export function createFinding(input: {
  ruleId: string;
  title: string;
  message: string;
  recommendation: string;
  filePath: string;
  source?: string;
  token?: string;
}): Finding {
  const filePath = normalizePath(input.filePath);
  const location = findLocation(input.source ?? "", input.token ?? "");

  return {
    id: `${input.ruleId}:${filePath}:${location.line}:${input.title}`,
    ruleId: input.ruleId,
    ruleName: input.title,
    category: CONFIGURATION,
    severity: "warning",
    confidence: "confirmed",
    maturity: "stable",
    filePath,
    line: location.line,
    column: location.column,
    startLine: location.line,
    startColumn: location.column,
    title: input.title,
    message: input.message,
    problem: input.message,
    evidence: [input.message],
    whyItMatters:
      "Weak configuration makes project quality less predictable and can hide defects until late delivery.",
    recommendation: input.recommendation,
    impactAreas: ["maintainability", "reliability"],
    relatedFiles: [],
    tags: [CONFIGURATION],
    fingerprint: `${input.ruleId}:${filePath}:${location.line}:${input.title}`,
    dedupeKey: `${input.ruleId}:${filePath}:${location.line}:${input.title}`,
    createdAt: "2026-01-01T00:00:00.000Z",
  } as Finding;
}

export function dedupeFindings(findings: Finding[]): Finding[] {
  return sharedDedupeFindings(findings);
}

export function parseJsonSafe(source: string): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const strict = tryParseObject(source);
  if (strict.ok) return strict;

  // tsconfig.json, jsconfig.json, .vscode configs, babel configs, and many
  // other configuration files are JSONC: TypeScript and these tools officially
  // accept `//` / `/* */` comments and trailing commas. Only fall back to a
  // JSONC-tolerant parse when strict parsing fails, so genuinely broken files
  // (unquoted keys, unclosed braces) are still reported as invalid.
  return tryParseObject(stripJsonc(source));
}

function tryParseObject(
  source: string,
): { ok: true; value: Record<string, unknown> } | { ok: false } {
  try {
    const value = JSON.parse(source);
    if (value && typeof value === "object") {
      return { ok: true, value: value as Record<string, unknown> };
    }

    return { ok: true, value: {} };
  } catch {
    return { ok: false };
  }
}

// Remove JSONC comments and trailing commas in a string-aware pass, so a `//`
// or `/* */` inside a JSON string value (e.g. a URL) is preserved.
export function stripJsonc(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  let state: "code" | "string" | "line" | "block" = "code";

  while (i < n) {
    const ch = source[i];
    const next = i + 1 < n ? source[i + 1] : "";

    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line";
        i += 2;
        continue;
      }
      if (ch === "/" && next === "*") {
        state = "block";
        i += 2;
        continue;
      }
      if (ch === '"') {
        state = "string";
        out += ch;
        i += 1;
        continue;
      }
      if (ch === "}" || ch === "]") {
        // Drop a structural trailing comma preceding this closer.
        let j = out.length - 1;
        while (j >= 0 && /\s/.test(out[j] as string)) j -= 1;
        if (j >= 0 && out[j] === ",") {
          out = out.slice(0, j) + out.slice(j + 1);
        }
        out += ch;
        i += 1;
        continue;
      }
      out += ch;
      i += 1;
      continue;
    }

    if (state === "string") {
      if (ch === "\\") {
        out += ch + next;
        i += 2;
        continue;
      }
      out += ch;
      if (ch === '"') state = "code";
      i += 1;
      continue;
    }

    if (state === "line") {
      if (ch === "\n") {
        state = "code";
        out += "\n";
      }
      i += 1;
      continue;
    }

    // block comment
    if (ch === "*" && next === "/") {
      state = "code";
      i += 2;
      continue;
    }
    if (ch === "\n") out += "\n";
    i += 1;
  }

  return out;
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

export { findLocation };

export function normalizeIds(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const value of values ?? []) {
    const id = value.trim();
    if (id.length === 0 || seen.has(id)) continue;

    seen.add(id);
    normalized.push(id);
  }

  return normalized;
}

export function normalizeRootPath(value: string | undefined): string {
  return normalizePath(value ?? "repo").replace(/^\.\//, "");
}

export function pathOf(file: FileContext): string {
  return sharedPathOf(file);
}

export function sourceOf(file: FileContext): string {
  return sharedSourceOf(file);
}

export function basename(filePath: string): string {
  return sharedBasename(filePath);
}

export function normalizePath(filePath: string): string {
  return sharedNormalizePath(filePath);
}

export function isNodeOrBuildPath(filePath: string): boolean {
  const normalized = normalizePath(filePath);
  return /(^|\/)(node_modules|dist|build|coverage|\.next|out)\//i.test(normalized);
}
