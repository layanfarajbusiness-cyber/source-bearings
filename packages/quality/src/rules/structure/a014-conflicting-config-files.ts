import { createFinding } from "../../findings/create-finding";
import type { ClassifiedFile } from "../../classifier/file-classification.types";
import type { ParsedFileResult } from "../../parser/parser-result.types";
import type { QualityRule } from "../core/rule.types";
const TYPESCRIPT_TEXT_3 = "typescript";

const PACKAGE_JSON_PLUS_FILE_CONFIG_TEXT = "package-json-plus-file-config";
const PACKAGE_MANAGER_CONFLICT_TEXT = "package-manager-conflict";
const TEST_RUNNER_CONFLICT_TEXT = "test-runner-conflict";
const FORMATTER_CONFLICT_TEXT = "formatter-conflict";
const CONFIGURATION_TEXT = "configuration";
const EDITORCONFIG_TEXT = "editorconfig";
const PACKAGE_JSON_TEXT = "package.json";
const TYPESCRIPT_TEXT_2 = TYPESCRIPT_TEXT_3;
const PLAYWRIGHT_TEXT = "playwright";
const PRETTIER_TEXT = "prettier";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_24 = 24;
const RULE_SCORE_33 = 33;
const RULE_SCORE_5381 = 5381;

const FORMATTER_TEXT = "formatter";
const TYPESCRIPT_TEXT = TYPESCRIPT_TEXT_2;
const PACKAGE_MANAGER = "package-manager";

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
  options?: {
    filePath?: string;
  };
};

type PackageJsonLike = {
  scripts?: Record<string, string>;
  eslintConfig?: Record<string, unknown>;
  prettier?: Record<string, unknown>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  [key: string]: unknown;
};

type ConfigFileSignal = {
  filePath: string;
  family:
    | "eslint"
    | "formatter"
    | "typescript"
    | "test"
    | "package-manager"
    | "bundler"
    | "env"
    | "unknown";
  tool:
    | "eslint"
    | "biome"
    | "prettier"
    | "dprint"
    | "editorconfig"
    | "typescript"
    | "vitest"
    | "jest"
    | "playwright"
    | "cypress"
    | "npm"
    | "pnpm"
    | "yarn"
    | "bun"
    | "vite"
    | "webpack"
    | "rollup"
    | "tsup"
    | "next"
    | "env"
    | "unknown";
};

type ConfigConflict = {
  family: ConfigFileSignal["family"];
  kind:
    | "multiple-tools-same-purpose"
    | "duplicate-config-same-tool"
    | "package-manager-conflict"
    | "package-json-plus-file-config"
    | "test-runner-conflict"
    | "formatter-conflict"
    | "unknown";
  files: ConfigFileSignal[];
  evidence: string;
  weight: number;
};

const CONFIG_PATTERNS: Array<{
  family: ConfigFileSignal["family"];
  tool: ConfigFileSignal["tool"];
  pattern: RegExp;
}> = [
  {
    family: "eslint",
    tool: "eslint",
    pattern: /(^|\/)(eslint\.config\.(js|mjs|cjs|ts)|\.eslintrc(\.json|\.js|\.cjs|\.yaml|\.yml)?)$/i,
  },
  {
    family: "eslint",
    tool: "biome",
    pattern: /(^|\/)biome\.jsonc?$/i,
  },
  {
    family: FORMATTER_TEXT,
    tool: PRETTIER_TEXT,
    pattern: /(^|\/)(\.prettierrc(\.json|\.js|\.cjs|\.mjs|\.yaml|\.yml)?|prettier\.config\.(js|cjs|mjs|ts))$/i,
  },
  {
    family: FORMATTER_TEXT,
    tool: "biome",
    pattern: /(^|\/)biome\.jsonc?$/i,
  },
  {
    family: FORMATTER_TEXT,
    tool: "dprint",
    pattern: /(^|\/)dprint\.json$/i,
  },
  {
    family: FORMATTER_TEXT,
    tool: EDITORCONFIG_TEXT,
    pattern: /(^|\/)\.editorconfig$/i,
  },
  {
    family: TYPESCRIPT_TEXT,
    tool: TYPESCRIPT_TEXT,
    pattern: /(^|\/)tsconfig(\.[a-z0-9_-]+)?\.json$/i,
  },
  {
    family: "test",
    tool: "vitest",
    pattern: /(^|\/)vitest\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: "test",
    tool: "jest",
    pattern: /(^|\/)jest\.config\.(ts|js|mjs|cjs|json)$/i,
  },
  {
    family: "test",
    tool: PLAYWRIGHT_TEXT,
    pattern: /(^|\/)playwright\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: "test",
    tool: "cypress",
    pattern: /(^|\/)cypress\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: PACKAGE_MANAGER,
    tool: "npm",
    pattern: /(^|\/)package-lock\.json$/i,
  },
  {
    family: PACKAGE_MANAGER,
    tool: "pnpm",
    pattern: /(^|\/)pnpm-lock\.yaml$/i,
  },
  {
    family: PACKAGE_MANAGER,
    tool: "yarn",
    pattern: /(^|\/)yarn\.lock$/i,
  },
  {
    family: PACKAGE_MANAGER,
    tool: "bun",
    pattern: /(^|\/)bun\.lockb?$/i,
  },
  {
    family: "bundler",
    tool: "vite",
    pattern: /(^|\/)vite\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: "bundler",
    tool: "webpack",
    pattern: /(^|\/)webpack\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: "bundler",
    tool: "rollup",
    pattern: /(^|\/)rollup\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: "bundler",
    tool: "tsup",
    pattern: /(^|\/)tsup\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: "bundler",
    tool: "next",
    pattern: /(^|\/)next\.config\.(ts|js|mjs|cjs)$/i,
  },
  {
    family: "env",
    tool: "env",
    pattern: /(^|\/)\.env\.(example|sample|template|local\.example)$/i,
  },
];

const PACKAGE_JSON_RE = /(^|\/)package\.json$/i;

const GENERATED_OR_VENDOR_RE =
  /\/(node_modules|dist|build|coverage|\.next|\.turbo|\.cache|vendor|__generated__|generated)\//i;

const TEST_SCRIPT_TOOL_PATTERNS: Array<{
  tool: ConfigFileSignal["tool"];
  pattern: RegExp;
}> = [
  {
    tool: "vitest",
    pattern: /\bvitest\b/,
  },
  {
    tool: "jest",
    pattern: /\bjest\b/,
  },
  {
    tool: PLAYWRIGHT_TEXT,
    pattern: /\bplaywright\s+test\b/,
  },
  {
    tool: "cypress",
    pattern: /\bcypress\s+(run|open)\b/,
  },
];

const FORMATTER_SCRIPT_TOOL_PATTERNS: Array<{
  tool: ConfigFileSignal["tool"];
  pattern: RegExp;
}> = [
  {
    tool: PRETTIER_TEXT,
    pattern: /\bprettier\b/,
  },
  {
    tool: "biome",
    pattern: /\bbiome\s+(format|check)\b/,
  },
  {
    tool: "dprint",
    pattern: /\bdprint\s+(fmt|check)\b/,
  },
];

export const a014ConflictingConfigFiles: QualityRule = {
  id: "A-014",
  name: "Conflicting config files",
  category: "structure",
  defaultSeverity: "warning",
  defaultConfidence: "likely",
  maturity: "heuristic",
  appliesTo: {
    languages: ["json", "javascript", TYPESCRIPT_TEXT, "unknown"],
    roles: [CONFIGURATION_TEXT],
  },
  requiresAst: false,
  supportsSingleFile: false,
  supportsCrossFile: true,
  detect(context): ReturnType<QualityRule["detect"]> {
    const parsedFiles = getParsedFiles(context);
    const classifiedFiles = getClassifiedFiles(context);
    const allPaths = getAllFilePaths(parsedFiles, classifiedFiles);
    const packageJson = findRootPackageJson(parsedFiles);
    const configSignals = findConfigSignals(allPaths, packageJson?.packageJson);
    const conflicts = findConfigConflicts(configSignals, packageJson?.packageJson);

    if (conflicts.length === 0) {
      return [];
    }

    const primaryConflict = conflicts[0];

    if (!primaryConflict) {
      return [];
    }

    return [
      createFinding({
        ruleId: a014ConflictingConfigFiles.id,
        ruleName: a014ConflictingConfigFiles.name,
        category: a014ConflictingConfigFiles.category,
        severity: a014ConflictingConfigFiles.defaultSeverity,
        confidence: inferConfidence(primaryConflict, conflicts),
        maturity: a014ConflictingConfigFiles.maturity,
        filePath: primaryConflict.files[0]?.filePath ?? packageJson?.filePath ?? "project-root",
        startLine: 1,
        startColumn: 1,
        title: "Project has conflicting configuration files",
        problem:
          "The project appears to contain overlapping configuration files or tools that may control the same concern in different ways.",
        evidence: buildEvidence(primaryConflict, conflicts),
        whyItMatters: a014ConflictingConfigFiles.docs.whyItMatters,
        recommendation:
          "Choose one source of truth for each concern. Keep one formatter, one active linter configuration, one intended package manager lockfile, and one primary test runner unless the split is intentional and documented.",
        impactAreas: ["developer-experience", "maintainability", CONFIGURATION_TEXT],
        dedupeKey: [
          a014ConflictingConfigFiles.id,
          primaryConflict.family,
          primaryConflict.kind,
          stableHash(primaryConflict.files.map((file) => file.filePath).sort().join("|")),
        ].join(":"),
        relatedFiles: uniqueSorted(conflicts.flatMap((conflict) =>
          conflict.files.map((file) => file.filePath),
        )).slice(0, RULE_SCORE_24),
        tags: ["structure", CONFIGURATION_TEXT, "conflict", "tooling"],
      }),
    ];
  },
  docs: {
    whyItMatters:
      "Conflicting configuration files make project behavior hard to predict. Different tools may format, lint, test, build, or install dependencies differently, causing inconsistent local and CI results.",
    goodPattern:
      "Each concern has a clear source of truth: one formatter, one intended package manager, one primary test runner, and documented exceptions where multiple tools are intentional.",
    badPattern:
      "The repository contains multiple overlapping configs such as ESLint and Biome without a clear split, several package lockfiles, or multiple test runner configs with ambiguous scripts.",
  },
};

export default a014ConflictingConfigFiles;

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

function getAllFilePaths(
  parsedFiles: MinimalParsedFile[],
  classifiedFiles: ClassifiedFile[],
): string[] {
  return uniqueSorted(
    [
      ...parsedFiles.map(getFilePath).filter(isString),
      ...classifiedFiles.map(getClassifiedFilePath).filter(isString),
    ]
      .map(normalizePath)
      .filter((filePath) => !GENERATED_OR_VENDOR_RE.test(filePath)),
  );
}

function findConfigSignals(
  allPaths: string[],
  packageJson: PackageJsonLike | undefined,
): ConfigFileSignal[] {
  const signals: ConfigFileSignal[] = [];

  for (const filePath of allPaths) {
    for (const configPattern of CONFIG_PATTERNS) {
      if (!configPattern.pattern.test(filePath)) {
        continue;
      }

      signals.push({
        filePath,
        family: configPattern.family,
        tool: configPattern.tool,
      });
    }
  }

  if (packageJson?.eslintConfig && isPlainObject(packageJson.eslintConfig)) {
    signals.push({
      filePath: PACKAGE_JSON_TEXT,
      family: "eslint",
      tool: "eslint",
    });
  }

  if (packageJson?.prettier && isPlainObject(packageJson.prettier)) {
    signals.push({
      filePath: PACKAGE_JSON_TEXT,
      family: FORMATTER_TEXT,
      tool: PRETTIER_TEXT,
    });
  }

  return reduceConfigSignals(signals);
}

function findConfigConflicts(
  signals: ConfigFileSignal[],
  packageJson: PackageJsonLike | undefined,
): ConfigConflict[] {
  const conflicts: ConfigConflict[] = [];

  conflicts.push(...findPackageManagerConflicts(signals));
  conflicts.push(...findDuplicateToolConfigConflicts(signals));
  conflicts.push(...findMultipleToolsSamePurposeConflicts(signals));
  conflicts.push(...findPackageJsonPlusFileConfigConflicts(signals));
  conflicts.push(...findScriptConfigConflicts(signals, packageJson));

  return reduceConflicts(conflicts).sort((left, right) => {
    const weightCompare = right.weight - left.weight;

    if (weightCompare !== 0) {
      return weightCompare;
    }

    return left.family.localeCompare(right.family);
  });
}

function findPackageManagerConflicts(signals: ConfigFileSignal[]): ConfigConflict[] {
  const packageManagerSignals = signals.filter(
    (signal) => signal.family === PACKAGE_MANAGER,
  );
  const tools = new Set(packageManagerSignals.map((signal) => signal.tool));

  if (tools.size <= 1) {
    return [];
  }

  return [
    {
      family: PACKAGE_MANAGER,
      kind: PACKAGE_MANAGER_CONFLICT_TEXT,
      files: packageManagerSignals,
      evidence: `Multiple package manager lockfiles found: ${[...tools].join(", ")}.`,
      weight: 5,
    },
  ];
}

function findDuplicateToolConfigConflicts(signals: ConfigFileSignal[]): ConfigConflict[] {
  const conflicts: ConfigConflict[] = [];
  const byToolKey = new Map<string, ConfigFileSignal[]>();

  for (const signal of signals) {
    if (signal.family === PACKAGE_MANAGER) {
      continue;
    }

    const key = `${signal.family}:${signal.tool}`;
    const existing = byToolKey.get(key) ?? [];
    existing.push(signal);
    byToolKey.set(key, existing);
  }

  for (const [key, group] of byToolKey.entries()) {
    if (group.length <= 1) {
      continue;
    }

    const [family, tool] = key.split(":") as [
      ConfigFileSignal["family"],
      ConfigFileSignal["tool"],
    ];

    conflicts.push({
      family,
      kind: "duplicate-config-same-tool",
      files: group,
      evidence: `Multiple ${tool} config sources found for ${family}.`,
      weight: tool === "eslint" || tool === PRETTIER_TEXT ? 4 : 3,
    });
  }

  return conflicts;
}

function findMultipleToolsSamePurposeConflicts(signals: ConfigFileSignal[]): ConfigConflict[] {
  const conflicts: ConfigConflict[] = [];
  const families: ConfigFileSignal["family"][] = ["eslint", FORMATTER_TEXT, "test", "bundler"];

  for (const family of families) {
    const group = signals.filter((signal) => signal.family === family);
    const tools = uniqueSorted(group.map((signal) => signal.tool));

    if (tools.length <= 1) {
      continue;
    }

    if (family === FORMATTER_TEXT && tools.length === 2 && tools.includes(EDITORCONFIG_TEXT)) {
      continue;
    }

    conflicts.push({
      family,
      kind:
        family === "test"
          ? TEST_RUNNER_CONFLICT_TEXT
          : family === FORMATTER_TEXT
            ? FORMATTER_CONFLICT_TEXT
            : "multiple-tools-same-purpose",
      files: group,
      evidence: `Multiple ${family} tools/configs found: ${tools.join(", ")}.`,
      weight: family === "test" || family === FORMATTER_TEXT ? 4 : 3,
    });
  }

  return conflicts;
}

function findPackageJsonPlusFileConfigConflicts(signals: ConfigFileSignal[]): ConfigConflict[] {
  const conflicts: ConfigConflict[] = [];
  const packageSignals = signals.filter((signal) => signal.filePath === PACKAGE_JSON_TEXT);

  for (const packageSignal of packageSignals) {
    const fileSignals = signals.filter(
      (signal) =>
        signal.filePath !== PACKAGE_JSON_TEXT &&
        signal.family === packageSignal.family &&
        signal.tool === packageSignal.tool,
    );

    if (fileSignals.length === 0) {
      continue;
    }

    conflicts.push({
      family: packageSignal.family,
      kind: PACKAGE_JSON_PLUS_FILE_CONFIG_TEXT,
      files: [packageSignal, ...fileSignals],
      evidence: `${packageSignal.tool} config appears both in package.json and separate config file(s).`,
      weight: 4,
    });
  }

  return conflicts;
}

function findScriptConfigConflicts(
  signals: ConfigFileSignal[],
  packageJson: PackageJsonLike | undefined,
): ConfigConflict[] {
  if (!packageJson) {
    return [];
  }

  const conflicts: ConfigConflict[] = [];
  const scripts = Object.values(getScripts(packageJson)).join("\n");

  const configuredTestTools = new Set(
    signals.filter((signal) => signal.family === "test").map((signal) => signal.tool),
  );

  const scriptedTestTools = TEST_SCRIPT_TOOL_PATTERNS
    .filter((candidate) => candidate.pattern.test(scripts))
    .map((candidate) => candidate.tool);

  const testTools = uniqueSorted([...configuredTestTools, ...scriptedTestTools]);

  if (testTools.length > 1) {
    conflicts.push({
      family: "test",
      kind: TEST_RUNNER_CONFLICT_TEXT,
      files: [
        { filePath: PACKAGE_JSON_TEXT, family: "test", tool: scriptedTestTools[0] ?? "unknown" },
        ...signals.filter((signal) => signal.family === "test"),
      ],
      evidence: `Package scripts and config files reference multiple test tools: ${testTools.join(", ")}.`,
      weight: 4,
    });
  }

  const configuredFormatterTools = new Set(
    signals.filter((signal) => signal.family === FORMATTER_TEXT).map((signal) => signal.tool),
  );

  const scriptedFormatterTools = FORMATTER_SCRIPT_TOOL_PATTERNS
    .filter((candidate) => candidate.pattern.test(scripts))
    .map((candidate) => candidate.tool);

  const formatterTools = uniqueSorted([
    ...configuredFormatterTools,
    ...scriptedFormatterTools,
  ]).filter((tool) => tool !== EDITORCONFIG_TEXT);

  if (formatterTools.length > 1) {
    conflicts.push({
      family: FORMATTER_TEXT,
      kind: FORMATTER_CONFLICT_TEXT,
      files: [
        { filePath: PACKAGE_JSON_TEXT, family: FORMATTER_TEXT, tool: scriptedFormatterTools[0] ?? "unknown" },
        ...signals.filter((signal) => signal.family === FORMATTER_TEXT),
      ],
      evidence: `Package scripts and config files reference multiple formatter tools: ${formatterTools.join(", ")}.`,
      weight: 4,
    });
  }

  return conflicts;
}

function buildEvidence(
  primaryConflict: ConfigConflict,
  conflicts: ConfigConflict[],
): string[] {
  const evidence = [
    primaryConflict.evidence,
    `Primary conflict type: ${primaryConflict.kind}.`,
    `Affected config family: ${primaryConflict.family}.`,
    `Files involved: ${primaryConflict.files
      .map((file) => file.filePath)
      .slice(0, RULE_SCORE_12)
      .join(", ")}.`,
  ];

  for (const conflict of conflicts.slice(1, 6)) {
    evidence.push(`${conflict.evidence} Files: ${conflict.files.map((file) => file.filePath).join(", ")}.`);
  }

  return evidence;
}

function inferConfidence(
  primaryConflict: ConfigConflict,
  conflicts: ConfigConflict[],
): "confirmed" | "likely" | "possible" {
  if (
    primaryConflict.kind === PACKAGE_MANAGER_CONFLICT_TEXT ||
    primaryConflict.kind === PACKAGE_JSON_PLUS_FILE_CONFIG_TEXT
  ) {
    return "confirmed";
  }

  if (conflicts.length >= 2 || primaryConflict.weight >= 4) {
    return "likely";
  }

  return "possible";
}

function findRootPackageJson(
  parsedFiles: MinimalParsedFile[],
): { filePath: string; packageJson: PackageJsonLike } | undefined {
  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source || normalizePath(filePath) !== PACKAGE_JSON_TEXT) {
      continue;
    }

    const parsed = parsePackageJson(source);

    if (parsed) {
      return {
        filePath,
        packageJson: parsed,
      };
    }
  }

  for (const file of parsedFiles) {
    const filePath = getFilePath(file);
    const source = getSource(file);

    if (!filePath || !source || !PACKAGE_JSON_RE.test(normalizePath(filePath))) {
      continue;
    }

    const parsed = parsePackageJson(source);

    if (parsed) {
      return {
        filePath,
        packageJson: parsed,
      };
    }
  }

  return undefined;
}

function parsePackageJson(source: string): PackageJsonLike | undefined {
  try {
    const parsed = JSON.parse(source) as unknown;

    if (!isPlainObject(parsed)) {
      return undefined;
    }

    return parsed as PackageJsonLike;
  } catch {
    return undefined;
  }
}

function getScripts(packageJson: PackageJsonLike): Record<string, string> {
  return isStringRecord(packageJson.scripts) ? packageJson.scripts : {};
}

function reduceConfigSignals(signals: ConfigFileSignal[]): ConfigFileSignal[] {
  const seen = new Set<string>();
  const reduced: ConfigFileSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.filePath}:${signal.family}:${signal.tool}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function reduceConflicts(conflicts: ConfigConflict[]): ConfigConflict[] {
  const seen = new Set<string>();
  const reduced: ConfigConflict[] = [];

  for (const conflict of conflicts) {
    const key = `${conflict.family}:${conflict.kind}:${conflict.files
      .map((file) => file.filePath)
      .sort()
      .join("|")}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    reduced.push(conflict);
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

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);

  return prototype === Object.prototype || prototype === null;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isPlainObject(value)) {
    return false;
  }

  return Object.values(value).every((entry) => typeof entry === "string");
}

function isString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stableHash(value: string): string {
  let hash = RULE_SCORE_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * RULE_SCORE_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(RULE_SCORE_16).padStart(8, "0");
}
