import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const REAL_ENV_TEXT = "real-env";
const CONFIGURATION = "configuration";

type MinimalParsedFile = {
  ok: boolean;
  filePath?: string;
  path?: string;
  source?: string;
  content?: string;
  language?: string;
  roles?: string[];
};

type MinimalRuleContext = {
  files?: ClassifiedFile[];
  classifiedFiles?: ClassifiedFile[];
  parsedFiles?: ParsedFileResult[] | MinimalParsedFile[];
  rootPath?: string;
  options?: {
    filePath?: string;
  };
};

type EnvUsage = {
  filePath: string;
  line: number;
  column: number;
  name: string;
  statement: string;
};

type EnvFileCandidate = {
  filePath: string;
  source?: string;
  kind: "example" | "sample" | "template" | "local-example" | "real-env" | "unknown";
};

const ENV_USAGE_RE =
  /\b(?:process\.env|import\.meta\.env)\.([A-Z][A-Z0-9_]*)\b/g;

const PROCESS_ENV_DESTRUCTURE_RE =
  /\bconst\s*\{\s*([^}]+)\s*\}\s*=\s*process\.env\b/g;

const ENV_EXAMPLE_RE =
  /(^|\/)(\.env\.example|\.env\.sample|\.env\.template|\.env\.local\.example)$/i;

const REAL_ENV_RE =
  /(^|\/)\.env(?:\.[a-z0-9_-]+)?$/i;

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const SOURCE_FILE_RE = /\.(ts|tsx|js|jsx|mjs|cjs)$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const LOW_SIGNAL_ENV_NAMES = new Set([
  "NODE_ENV",
  "NEXT_RUNTIME",
  "VERCEL",
  "VERCEL_ENV",
  "CI",
  "PWD",
  "HOME",
  "PATH",
  "TZ",
]);

const PUBLIC_ENV_PREFIX_RE = /^(NEXT_PUBLIC_|VITE_|PUBLIC_)/;

export const a004MissingEnvExample: QualityRule = {
  id: "A-004",
  name: "Missing env example",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx", "unknown", "json"],
    roles: [CONFIGURATION, "documentation", "utility"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const usages = findEnvUsages(parsedFiles);

    if (usages.length === 0) {
      return [];
    }

    const envFiles = findEnvFiles(parsedFiles, classifiedFiles);
    const hasEnvExample = envFiles.some((file) => file.kind !== REAL_ENV_TEXT);

    if (hasEnvExample) {
      return [];
    }

    const realEnvFiles = envFiles.filter((file) => file.kind === REAL_ENV_TEXT);
    const projectRootSignal =
      findRootPackageJsonPath(parsedFiles, classifiedFiles) ?? "project-root";

    return [
      createFinding({
        ruleId: a004MissingEnvExample.id,
        ruleName: a004MissingEnvExample.name,
        category: a004MissingEnvExample.category,
        severity: a004MissingEnvExample.defaultSeverity,
        confidence: inferConfidence(usages, realEnvFiles),
        maturity: a004MissingEnvExample.maturity,
        filePath: projectRootSignal,
        startLine: 1,
        startColumn: 1,
        title: "Project uses environment variables but has no .env.example",
        problem:
          "Environment variables are used in code, but no .env.example, .env.sample, or .env.template file was found.",
        evidence: buildEvidence({
          usages,
          realEnvFiles,
        }),
        whyItMatters: a004MissingEnvExample.docs.whyItMatters,
        recommendation:
          "Add a root .env.example file with every required variable, safe placeholder values, and short comments where helpful. Do not include real keys, tokens, passwords, or private runtime values.",
        impactAreas: ["maintainability", "developer-experience", CONFIGURATION],
        dedupeKey: [
          a004MissingEnvExample.id,
          projectRootSignal,
          stableHash(usages.map((usage) => usage.name).sort().join("|")),
        ].join(":"),
        relatedFiles: uniqueSorted([
          ...usages.map((usage) => usage.filePath),
          ...realEnvFiles.map((file) => file.filePath),
        ]),
        tags: ["structure", "environment", CONFIGURATION, "env-example"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "An .env.example file is the safe setup contract for local development and deployment. Without it, maintainers must search the codebase to discover required variables, and setup fails late.",
    goodPattern:
      "The repository root contains .env.example with all required environment variable names and safe placeholder values.",
    badPattern:
      "The code reads process.env or import.meta.env values, but the project has no .env.example, .env.sample, or .env.template file.",
  },
};

export default a004MissingEnvExample;

function getParsedFiles(context: unknown): MinimalParsedFile[] {
  const value = context as MinimalRuleContext;

  if (!Array.isArray(value.parsedFiles)) {
    return [];
  }

  return value.parsedFiles.filter((file): file is MinimalParsedFile => {
    return typeof file === "object" && file !== null && (file as MinimalParsedFile).ok === true;
  });
}

function getClassifiedFiles(context: unknown): ClassifiedFile[] {
  const value = context as MinimalRuleContext;

  if (Array.isArray(value.classifiedFiles)) {
    return value.classifiedFiles;
  }

  if (Array.isArray(value.files)) {
    return value.files;
  }

  return [];
}

function findEnvUsages(parsedFiles: MinimalParsedFile[]): EnvUsage[] {
  const usages: EnvUsage[] = [];

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source || !isSourceFile(filePath)) {
      continue;
    }

    const lines = source.split(/\r?\n/);

    for (let index = 0; index < lines.length; index += 1) {
      const rawLine = lines[index] ?? "";
      const line = stripLineComment(rawLine);

      for (const match of line.matchAll(ENV_USAGE_RE)) {
        const name = match[1];

        if (!isUsefulEnvName(name)) {
          continue;
        }

        usages.push({
          filePath,
          line: index + 1,
          column: Math.max(1, rawLine.indexOf(name) + 1),
          name,
          statement: line.trim(),
        });
      }

      for (const match of line.matchAll(PROCESS_ENV_DESTRUCTURE_RE)) {
        const destructured = match[1];

        if (!destructured) {
          continue;
        }

        for (const name of parseDestructuredEnvNames(destructured)) {
          if (!isUsefulEnvName(name)) {
            continue;
          }

          usages.push({
            filePath,
            line: index + 1,
            column: Math.max(1, rawLine.indexOf(name) + 1),
            name,
            statement: line.trim(),
          });
        }
      }
    }
  }

  return reduceEnvUsages(usages);
}

function findEnvFiles(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): EnvFileCandidate[] {
  const byPath = new Map<string, EnvFileCandidate>();

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);

    if (!filePath || !isEnvFile(filePath)) {
      continue;
    }

    byPath.set(normalizePath(filePath), {
      filePath,
      source: getSource(file),
      kind: classifyEnvFile(filePath),
    });
  }

  for (const file of classifiedFiles) {
    const filePath = getClassifiedFilePath(file);

    if (!filePath || !isEnvFile(filePath)) {
      continue;
    }

    const normalizedPath = normalizePath(filePath);

    if (byPath.has(normalizedPath)) {
      continue;
    }

    byPath.set(normalizedPath, {
      filePath,
      kind: classifyEnvFile(filePath),
    });
  }

  return [...byPath.values()].sort((left, right) =>
    left.filePath.localeCompare(right.filePath),
  );
}

function findRootPackageJsonPath(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string | undefined {
  return [
    ...parsedFiles.map(getFilePath).filter(isString),
    ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
  ].find((filePath) => PACKAGE_JSON_RE.test(normalizePath(filePath)));
}

function buildEvidence(input: {
  usages: EnvUsage[];
  realEnvFiles: EnvFileCandidate[];
}): string[] {
  const envNames = uniqueSorted(input.usages.map((usage) => usage.name));
  const evidence = [
    `Environment variable(s) are used in code: ${envNames.slice(0, RULE_SCORE_16).join(", ")}.`,
    "No .env.example, .env.sample, or .env.template file was found.",
  ];

  for (const usage of input.usages.slice(0, 8)) {
    evidence.push(`${usage.name} is used in ${usage.filePath}:${usage.line}.`);
  }

  if (input.realEnvFiles.length > 0) {
    evidence.push(
      `Real env file(s) were found, but example/template files were not: ${input.realEnvFiles
        .map((file) => file.filePath)
        .slice(0, 6)
        .join(", ")}.`,
    );
  }

  const publicEnvNames = envNames.filter((name) => PUBLIC_ENV_PREFIX_RE.test(name));

  if (publicEnvNames.length > 0) {
    evidence.push(
      `Public client-side env variable(s) also need placeholders: ${publicEnvNames.join(", ")}.`,
    );
  }

  return evidence;
}

function inferConfidence(
  usages: EnvUsage[],
  realEnvFiles: EnvFileCandidate[],
): "confirmed" | "likely" | "possible" {
  if (usages.length >= 3 || realEnvFiles.length > 0) {
    return "confirmed";
  }

  return "likely";
}

function isEnvFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return (
    (ENV_EXAMPLE_RE.test(normalizedPath) || REAL_ENV_RE.test(normalizedPath)) &&
    !GENERATED_OR_VENDOR_RE.test(normalizedPath)
  );
}

function classifyEnvFile(filePath: string): EnvFileCandidate["kind"] {
  const normalizedPath = normalizePath(filePath).toLowerCase();

  if (normalizedPath.endsWith(".env.example")) {
    return "example";
  }

  if (normalizedPath.endsWith(".env.sample")) {
    return "sample";
  }

  if (normalizedPath.endsWith(".env.template")) {
    return "template";
  }

  if (normalizedPath.endsWith(".env.local.example")) {
    return "local-example";
  }

  if (REAL_ENV_RE.test(normalizedPath)) {
    return REAL_ENV_TEXT;
  }

  return "unknown";
}

function isSourceFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return SOURCE_FILE_RE.test(normalizedPath) && !GENERATED_OR_VENDOR_RE.test(normalizedPath);
}

function parseDestructuredEnvNames(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*[:=].*$/, "").trim())
    .filter(isUsefulEnvName);
}

function isUsefulEnvName(value: string | undefined): value is string {
  return Boolean(
    value &&
      /^[A-Z][A-Z0-9_]{2,}$/.test(value) &&
      !LOW_SIGNAL_ENV_NAMES.has(value),
  );
}

function reduceEnvUsages(usages: EnvUsage[]): EnvUsage[] {
  const seen = new Set<string>();
  const reduced: EnvUsage[] = [];

  for (const usage of usages) {
    const key = `${usage.filePath}:${usage.line}:${usage.name}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(usage);
  }

  return reduced;
}

function getSource(file: MinimalParsedFile): string | undefined {
  if (typeof file.source === "string") {
    return file.source;
  }

  if (typeof file.content === "string") {
    return file.content;
  }

  return undefined;
}

function getFilePath(file: MinimalParsedFile): string | undefined {
  if (typeof file.filePath === "string") {
    return file.filePath;
  }

  if (typeof file.path === "string") {
    return file.path;
  }

  return undefined;
}

function getClassifiedFilePath(file: ClassifiedFile): string | undefined {
  const candidate = file as ClassifiedFile & {
    filePath?: string;
    path?: string;
  };

  if (typeof candidate.filePath === "string") {
    return candidate.filePath;
  }

  if (typeof candidate.path === "string") {
    return candidate.path;
  }

  return undefined;
}

function stripLineComment(line: string): string {
  const commentIndex = line.indexOf("//");

  if (commentIndex === -1) {
    return line;
  }

  return line.slice(0, commentIndex);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
