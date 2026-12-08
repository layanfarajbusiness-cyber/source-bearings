import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const RULE_SCORE_16 = 16;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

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

type EnvVarUsage = {
  filePath: string;
  line: number;
  column: number;
  name: string;
  kind:
    | "process-env"
    | "import-meta-env"
    | "next-public-env"
    | "vite-env"
    | "destructured-process-env"
    | "unknown";
  statement: string;
};

type EnvDocumentation = {
  documentedNames: Set<string>;
  documentationFiles: string[];
};

const ENV_USAGE_PATTERNS: Array<{
  kind: EnvVarUsage["kind"];
  pattern: RegExp;
}> = [
  {
    kind: "process-env",
    pattern: /\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g,
  },
  {
    kind: "import-meta-env",
    pattern: /\bimport\.meta\.env\.([A-Z][A-Z0-9_]*)\b/g,
  },
];

const PROCESS_ENV_DESTRUCTURE_RE =
  /\bconst\s*\{\s*([^}]+)\s*\}\s*=\s*process\.env\b/g;

const ENV_DOC_FILE_RE =
  /(^|\/)(\.env\.example|\.env\.sample|\.env\.template|\.env\.local\.example|README(?:\.[a-z0-9_-]+)?\.md|docs\/[^/]*(env|environment|setup|configuration)[^/]*\.md)$/i;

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

const SECRET_LIKE_RE =
  /(SECRET|TOKEN|KEY|PASSWORD|PRIVATE|CLIENT_SECRET|API_KEY|SERVICE_ROLE)/i;

export const a003EnvVarsNotDocumented: QualityRule = {
  id: "A-003",
  name: "Environment variables not documented",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "stable",
  appliesTo: {
    languages: ["typescript", "javascript", "tsx", "jsx", "markdown", "unknown"],
    roles: [CONFIGURATION, "documentation", "utility"],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const usages = findEnvVarUsages(parsedFiles);

    if (usages.length === 0) {
      return [];
    }

    const documentation = findEnvDocumentation(parsedFiles, classifiedFiles);
    const undocumentedNames = uniqueSorted(
      usages
        .map((usage) => usage.name)
        .filter((name) => !LOW_SIGNAL_ENV_NAMES.has(name))
        .filter((name) => !documentation.documentedNames.has(name)),
    );

    if (undocumentedNames.length === 0) {
      return [];
    }

    const firstUsage = usages.find((usage) => undocumentedNames.includes(usage.name));

    return [
      createFinding({
        ruleId: a003EnvVarsNotDocumented.id,
        ruleName: a003EnvVarsNotDocumented.name,
        category: a003EnvVarsNotDocumented.category,
        severity: a003EnvVarsNotDocumented.defaultSeverity,
        confidence: inferConfidence(undocumentedNames, documentation),
        maturity: a003EnvVarsNotDocumented.maturity,
        filePath: firstUsage?.filePath ?? "project-root",
        startLine: firstUsage?.line ?? 1,
        startColumn: firstUsage?.column ?? 1,
        title: "Environment variables are used but not documented",
        problem:
          "The project reads environment variables that do not appear in a README, .env.example, .env.sample, or environment setup documentation file.",
        evidence: buildEvidence({
          undocumentedNames,
          usages,
          documentation,
        }),
        whyItMatters: a003EnvVarsNotDocumented.docs.whyItMatters,
        recommendation:
          "Document every required environment variable in .env.example and README.md. Include a safe placeholder value, whether it is required or optional, and which feature depends on it. Never document real secret values.",
        impactAreas: ["maintainability", "developer-experience", CONFIGURATION],
        dedupeKey: [
          a003EnvVarsNotDocumented.id,
          stableHash(undocumentedNames.join("|")),
          "env-vars-not-documented",
        ].join(":"),
        relatedFiles: uniqueSorted([
          ...usages.map((usage) => usage.filePath),
          ...documentation.documentationFiles,
        ]),
        tags: ["structure", "environment", CONFIGURATION, "documentation"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Environment variables are part of the runtime contract. If they are not documented, setup becomes guesswork, deployments fail late, and future maintainers do not know which values are required.",
    goodPattern:
      "The project has .env.example and README setup notes that list every required environment variable with safe placeholders and short explanations.",
    badPattern:
      "Code reads process.env or import.meta.env values, but the variables are missing from .env.example, README, or environment setup documentation.",
  },
};

export default a003EnvVarsNotDocumented;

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

function findEnvVarUsages(parsedFiles: MinimalParsedFile[]): EnvVarUsage[] {
  const usages: EnvVarUsage[] = [];

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source) {
      continue;
    }

    if (!isSourceFile(filePath)) {
      continue;
    }

    const lines = source.split(/\r?\n/);

    for (let index = 0; index < lines.length; index += 1) {
      const rawLine = lines[index] ?? "";
      const line = stripLineComment(rawLine);

      for (const pattern of ENV_USAGE_PATTERNS) {
        for (const match of line.matchAll(pattern.pattern)) {
          const name = match[1];

          if (!isUsefulEnvName(name)) {
            continue;
          }

          usages.push({
            filePath,
            line: index + 1,
            column: Math.max(1, rawLine.indexOf(name) + 1),
            name,
            kind: classifyEnvKind(name, pattern.kind),
            statement: line.trim(),
          });
        }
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
            kind: "destructured-process-env",
            statement: line.trim(),
          });
        }
      }
    }
  }

  return reduceUsages(usages);
}

function findEnvDocumentation(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): EnvDocumentation {
  const documentedNames = new Set<string>();
  const documentationFiles: string[] = [];

  const parsedDocFiles = parsedFiles.filter((file) => {
    const filePath = getFilePath(file);

    return Boolean(filePath && ENV_DOC_FILE_RE.test(normalizePath(filePath)));
  });

  for (const file of parsedDocFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source) {
      continue;
    }

    documentationFiles.push(filePath);

    for (const envName of extractDocumentedEnvNames(source)) {
      documentedNames.add(envName);
    }
  }

  for (const file of classifiedFiles) {
    const filePath = getClassifiedFilePath(file);

    if (!filePath || !ENV_DOC_FILE_RE.test(normalizePath(filePath))) {
      continue;
    }

    documentationFiles.push(filePath);
  }

  return {
    documentedNames,
    documentationFiles: uniqueSorted(documentationFiles),
  };
}

function extractDocumentedEnvNames(source: string): string[] {
  const names = new Set<string>();

  for (const match of source.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/g)) {
    const name = match[1];

    if (isUsefulEnvName(name)) {
      names.add(name);
    }
  }

  for (const match of source.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=/gm)) {
    const name = match[1];

    if (isUsefulEnvName(name)) {
      names.add(name);
    }
  }

  return [...names].sort((left, right) => left.localeCompare(right));
}

function buildEvidence(input: {
  undocumentedNames: string[];
  usages: EnvVarUsage[];
  documentation: EnvDocumentation;
}): string[] {
  const evidence = [
    `Undocumented environment variable(s): ${input.undocumentedNames.join(", ")}.`,
  ];

  if (input.documentation.documentationFiles.length === 0) {
    evidence.push("No environment documentation file was found.");
  } else {
    evidence.push(
      `Checked documentation file(s): ${input.documentation.documentationFiles.join(", ")}.`,
    );
  }

  for (const name of input.undocumentedNames.slice(0, 8)) {
    const usage = input.usages.find((candidate) => candidate.name === name);

    if (!usage) {
      continue;
    }

    evidence.push(`${name} is used in ${usage.filePath}:${usage.line}.`);
  }

  const secretLike = input.undocumentedNames.filter((name) => SECRET_LIKE_RE.test(name));

  if (secretLike.length > 0) {
    evidence.push(
      `Secret-like variable name(s) must be documented with placeholders only: ${secretLike.join(", ")}.`,
    );
  }

  return evidence;
}

function inferConfidence(
  undocumentedNames: string[],
  documentation: EnvDocumentation,
): "confirmed" | "likely" | "possible" {
  if (documentation.documentationFiles.length === 0) {
    return "confirmed";
  }

  if (undocumentedNames.some((name) => SECRET_LIKE_RE.test(name))) {
    return "likely";
  }

  return "likely";
}

function classifyEnvKind(
  name: string,
  fallback: EnvVarUsage["kind"],
): EnvVarUsage["kind"] {
  if (name.startsWith("NEXT_PUBLIC_")) {
    return "next-public-env";
  }

  if (name.startsWith("VITE_")) {
    return "vite-env";
  }

  return fallback;
}

function parseDestructuredEnvNames(value: string): string[] {
  return value
    .split(",")
    .map((part) => part.trim())
    .map((part) => part.replace(/\s*[:=].*$/, "").trim())
    .filter(isUsefulEnvName);
}

function isSourceFile(filePath: string): boolean {
  const normalizedPath = normalizePath(filePath);

  return SOURCE_FILE_RE.test(normalizedPath) && !GENERATED_OR_VENDOR_RE.test(normalizedPath);
}

function isUsefulEnvName(value: string | undefined): value is string {
  return Boolean(value && /^[A-Z][A-Z0-9_]{2,}$/.test(value));
}

function reduceUsages(usages: EnvVarUsage[]): EnvVarUsage[] {
  const seen = new Set<string>();
  const reduced: EnvVarUsage[] = [];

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
