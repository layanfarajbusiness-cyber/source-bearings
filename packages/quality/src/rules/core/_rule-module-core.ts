import type { QualityRule, RuleCategory, RuleAppliesTo, RuleContextLike } from "./rule.types";
import { sourceOf as sharedSourceOf } from "../shared/source-utils";
import { countMatches as sharedCountMatches } from "../shared/text-match-utils";

export type RuleSeverity = "critical" | "warning" | "info";
export type FindingConfidence = "confirmed" | "likely" | "possible";

export type FileLike = {
  filePath?: string;
  relativePath?: string;
  absolutePath?: string;
  extension?: string;
  source?: string;
  content?: string;
  isIgnored?: boolean;
  isGenerated?: boolean;
  isTestFile?: boolean;
  isClientFile?: boolean;
  isServerFile?: boolean;
  isRouteFile?: boolean;
  isApiFile?: boolean;
  isConfigFile?: boolean;
  isEmpty?: boolean;
  metrics?: {
    sizeBytes?: number;
    lineCount?: number;
    nonEmptyLineCount?: number;
    importCount?: number;
    exportCount?: number;
    functionCount?: number;
    componentCount?: number;
    hookCount?: number;
    typeShapeCount?: number;
  };
  classification?: {
    role?: string;
    roles?: string[];
    layer?: string;
    runtime?: string;
    language?: string;
    reasons?: string[];
  };
  errors?: string[];
  warnings?: string[];
  metadata?: Record<string, unknown>;
};

export type QualityFindingLike = {
  ruleId: string;
  ruleName: string;
  category: string;
  severity: RuleSeverity;
  confidence: FindingConfidence;
  title: string;
  message: string;
  maturity?: "stable" | "heuristic" | "experimental";
  /**
   * The report contract's name for `message`. Carried explicitly because
   * `normalizeFinding` requires it and discards findings that lack it.
   */
  problem?: string;
  recommendation: string;
  filePath: string;
  line: number;
  column: number;
  /** The report contract's names for `line`; `line` alone is not read. */
  startLine?: number;
  endLine?: number;
  startColumn?: number;
  endColumn?: number;
  fingerprint: string;
};

export type RuleModuleContext = {
  files: FileLike[];
  rootPath: string;
  enabledRuleIds: string[];
  disabledRuleIds: string[];
  includeGenerated: boolean;
};

export type RuleDetector = {
  id: string;
  name: string;
  category: string;
  defaultSeverity?: RuleSeverity;
  description?: string;
  recommendation?: string;
  tags?: string[];
  detect: (context: RuleModuleContext) => QualityFindingLike[];
};

export type RuleModuleApi = {
  rules: QualityRule[];
  createContext: (input?: Partial<RuleModuleContext>) => RuleModuleContext;
  normalizeContext: (input?: Partial<RuleModuleContext>) => RuleModuleContext;
  run: (input?: Partial<RuleModuleContext>) => QualityFindingLike[];
  detect: (input?: Partial<RuleModuleContext>) => QualityFindingLike[];
  hasRule: (id: string) => boolean;
  getRuleById: (id: string) => QualityRule | undefined;
  getSummary: (input?: {
    rules?: QualityRule[];
    findings?: QualityFindingLike[];
  }) => {
    totalRules: number;
    enabledRules: number;
    disabledRules: number;
    findingsProduced: number;
    criticalFindings: number;
    warningFindings: number;
    infoFindings: number;
  };
};

export function cleanPath(value: unknown): string {
  return String(value ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
}

export function cleanText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function uniq(values: unknown[]): string[] {
  return [...new Set(values.map((value) => String(value).trim()).filter(Boolean))];
}

export function normalizeRootPath(value: unknown): string {
  return cleanPath(value || "").replace(/\/$/, "");
}

export function filePathOf(file: FileLike): string {
  return cleanPath(file.relativePath || file.filePath || file.absolutePath || "unknown");
}

export function sourceOf(file: FileLike): string {
  return sharedSourceOf(file);
}

export function extOf(file: FileLike): string {
  const path = filePathOf(file).toLowerCase();
  return cleanText(file.extension) || path.slice(path.lastIndexOf("."));
}

export function isAssetPath(path: string): boolean {
  return /\.(png|jpg|jpeg|gif|svg|ico|webp|avif|woff2?|ttf|eot|mp4|mov|pdf)$/i.test(path);
}

export function isNodeOrBuildPath(path: string): boolean {
  return /(^|\/)(node_modules|dist|build|coverage|\.next|out)\//i.test(path);
}

export function isTsJsPath(path: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(path);
}

export function isTsPath(path: string): boolean {
  return /\.(ts|tsx)$/i.test(path);
}

export function isJsxPath(path: string): boolean {
  return /\.(tsx|jsx)$/i.test(path);
}

export function isTestPath(path: string): boolean {
  return /(^|\/)(tests?|__tests__)\/|\.((test|spec))\.(ts|tsx|js|jsx)$/i.test(path);
}

export function isPackageJson(path: string): boolean {
  return /(^|\/)package\.json$/i.test(path);
}

export function isReadme(path: string): boolean {
  return /(^|\/)readme(\.[a-z]+)?$/i.test(path);
}

export function isConfigPath(path: string): boolean {
  return /(^|\/)(package\.json|tsconfig\.json|next\.config\.(js|mjs|ts)|vite\.config\.(js|ts)|eslint\.config\.(js|mjs|ts)|\.eslintrc|\.prettierrc|biome\.json)$/i.test(path);
}

export function lineOf(source: string, pattern: RegExp | string): number {
  const index =
    typeof pattern === "string" ? source.indexOf(pattern) : source.search(pattern);
  if (index < 0) return 1;
  return source.slice(0, index).split(/\r?\n/).length;
}

export function makeFinding(
  rule: Pick<RuleDetector, "id" | "name" | "category" | "defaultSeverity" | "recommendation">,
  file: FileLike,
  title: string,
  message: string,
  options: {
    severity?: RuleSeverity;
    confidence?: FindingConfidence;
    line?: number;
    column?: number;
    token?: string;
    recommendation?: string;
  } = {},
): QualityFindingLike {
  const filePath = filePathOf(file);
  const line = Math.max(1, options.line ?? 1);
  const column = Math.max(1, options.column ?? 1);
  const severity = options.severity ?? rule.defaultSeverity ?? "warning";
  const fingerprint = [
    rule.id,
    filePath,
    line,
    column,
    options.token ?? title,
  ].join(":");

  return {
    ruleId: rule.id,
    ruleName: rule.name,
    category: rule.category,
    severity,
    confidence: options.confidence ?? "likely",
    // `createRuleModule` declares these detectors stable; the finding has to
    // say so too, because the report reads maturity off the finding.
    maturity: "stable" as const,
    title,
    message,
    // `normalizeFinding` requires `problem` and drops the finding without it,
    // and it reads `startLine`/`endLine` rather than `line`. Emitting only the
    // legacy names meant every rule built on this helper either vanished from
    // the report entirely or arrived with no line number. Both are filled in
    // here so the fix reaches all eleven callers at once; rules that already
    // spread over this object and set their own `problem` are unaffected.
    problem: message,
    recommendation:
      options.recommendation ??
      rule.recommendation ??
      "Review this issue and refactor the affected implementation.",
    filePath,
    line,
    column,
    startLine: line,
    endLine: line,
    startColumn: column,
    endColumn: column,
    fingerprint,
  };
}

export function countMatches(source: string, regex: RegExp): number {
  return sharedCountMatches(source, regex);
}

export function repeatedStringLiteral(source: string, min = 3): string | undefined {
  const counts = new Map<string, number>();
  for (const match of source.matchAll(/["'`]([^"'`\n]{8,})["'`]/g)) {
    const value = String(match[1]).trim();
    if (!value) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
    if ((counts.get(value) ?? 0) >= min) return value;
  }
  return undefined;
}

export function normalizeContext(input: Partial<RuleModuleContext> = {}): RuleModuleContext {
  return {
    files: Array.isArray(input.files) ? input.files : [],
    rootPath: normalizeRootPath(input.rootPath),
    enabledRuleIds: uniq(input.enabledRuleIds ?? []),
    disabledRuleIds: uniq(input.disabledRuleIds ?? []),
    includeGenerated: input.includeGenerated === true,
  };
}


function normalizeRuleModuleContext(context: RuleContextLike): RuleModuleContext {
  const value = (context ?? {}) as RuleContextLike & {
    enabledRuleIds?: string[];
    disabledRuleIds?: string[];
    includeGenerated?: boolean;
  };

  const options = (value.options ?? {}) as {
    enabledRuleIds?: string[];
    disabledRuleIds?: string[];
    includeGenerated?: boolean;
  };

  const cleanList = (items: unknown): string[] =>
    Array.isArray(items)
      ? [...new Set(items.map((item) => String(item).trim()).filter(Boolean))]
      : [];

  const files = Array.isArray(value.files)
    ? (value.files as FileLike[])
    : Array.isArray(value.classifiedFiles)
      ? (value.classifiedFiles as FileLike[])
      : [];

  return {
    files,
    rootPath:
      typeof value.rootPath === "string" && value.rootPath.trim()
        ? value.rootPath.trim().replace(/^\.\//, "")
        : ".",
    enabledRuleIds: cleanList(value.enabledRuleIds ?? options.enabledRuleIds),
    disabledRuleIds: cleanList(value.disabledRuleIds ?? options.disabledRuleIds),
    includeGenerated: value.includeGenerated ?? options.includeGenerated ?? false,
  };
}

export function createRuleModule(
  detectors: RuleDetector[],
  isSourcePath: (path: string) => boolean,
): RuleModuleApi {
  const rules = detectors.map((detector) => ({
    id: detector.id,
    name: detector.name,
    category: detector.category as RuleCategory,
    defaultSeverity: detector.defaultSeverity ?? "warning",
    defaultConfidence: "likely",
    maturity: "stable",
    appliesTo: { filePatterns: ["**/*"] } as RuleAppliesTo,
    requiresAst: false,
    supportsSingleFile: true,
    supportsCrossFile: true,
    enabled: true,
    description: detector.description ?? detector.name,
    recommendation:
      detector.recommendation ??
      "Review this issue and improve the implementation.",
    docs: {
      whyItMatters: detector.description ?? detector.name,
      badPattern: "The code contains a quality issue detected by this rule.",
      goodPattern:
        detector.recommendation ??
        "Review this issue and improve the implementation.",
    },
    tags: detector.tags ?? [detector.category],
    detect: (context: RuleContextLike) => detector.detect(normalizeRuleModuleContext(context)) as unknown as ReturnType<QualityRule["detect"]>,
  })) as unknown as QualityRule[];

  function shouldRunRule(rule: QualityRule, context: RuleModuleContext): boolean {
    if ((rule as QualityRule & { enabled?: boolean }).enabled === false) return false;
    if (context.disabledRuleIds.includes(rule.id)) return false;
    if (context.enabledRuleIds.length > 0 && !context.enabledRuleIds.includes(rule.id)) {
      return false;
    }
    return true;
  }

  function run(input: Partial<RuleModuleContext> = {}): QualityFindingLike[] {
    const context = normalizeContext(input);
    const runnableContext: RuleModuleContext = {
      ...context,
      files: context.files.filter((file) => {
        const path = filePathOf(file);
        if (file.isIgnored) return false;
        if (file.isGenerated && !context.includeGenerated) return false;
        if (isAssetPath(path) || isNodeOrBuildPath(path)) return false;
        return isSourcePath(path);
      }),
    };

    const findings: QualityFindingLike[] = [];

    for (const rule of rules) {
      if (!shouldRunRule(rule, context)) continue;

      const produced = ((rule as QualityRule & {
        detect?: (context: RuleModuleContext) => QualityFindingLike[];
      }).detect?.(runnableContext) ?? []) as QualityFindingLike[];

      findings.push(...produced);
    }

    const byFingerprint = new Map<string, QualityFindingLike>();
    for (const finding of findings) {
      byFingerprint.set(finding.fingerprint, {
        ...finding,
        filePath: cleanPath(finding.filePath),
      });
    }

    return [...byFingerprint.values()].sort((left, right) =>
      left.fingerprint.localeCompare(right.fingerprint),
    );
  }

  function getSummary(input: {
    rules?: QualityRule[];
    findings?: QualityFindingLike[];
  } = {}) {
    const summaryRules = input.rules ?? rules;
    const findings = input.findings ?? [];

    return {
      totalRules: summaryRules.length,
      enabledRules: summaryRules.filter(
        (rule) => (rule as QualityRule & { enabled?: boolean }).enabled !== false,
      ).length,
      disabledRules: summaryRules.filter(
        (rule) => (rule as QualityRule & { enabled?: boolean }).enabled === false,
      ).length,
      findingsProduced: findings.length,
      criticalFindings: findings.filter((finding) => finding.severity === "critical")
        .length,
      warningFindings: findings.filter((finding) => finding.severity === "warning")
        .length,
      infoFindings: findings.filter((finding) => finding.severity === "info").length,
    };
  }

  return {
    rules,
    createContext: normalizeContext,
    normalizeContext,
    run,
    detect: run,
    hasRule: (id: string) => rules.some((rule) => rule.id === id),
    getRuleById: (id: string) => rules.find((rule) => rule.id === id),
    getSummary,
  };
}
