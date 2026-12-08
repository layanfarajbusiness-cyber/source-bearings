import { minimatch } from "minimatch";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import type { AuditV2Severity } from "./pattern-registry";

type GitignoreRule = {
  pattern: string;
  negated: boolean;
  gitignoreDirectory: string;
  line: number;
};

type IgnoreStatus = {
  ignored: boolean;
  matchedRules: GitignoreRule[];
};

type EnvReference = {
  envFile: string;
  index: number;
};

type EnvFindingInput = {
  envFile: string;
  line: number;
  severity: AuditV2Severity;
  confidence: "high" | "medium" | "low";
  status?: "found" | "low_confidence";
  problem: string;
  evidence: string[];
  recommendation?: string;
};

const RULE_ID = "SEC-SECRETS-ENV-IGNORE-001";

const DEFAULT_RECOMMENDATION =
  "Ignore real environment files with .env* or **/.env*, and only unignore safe templates such as .env.example or .env.template.";

const SAFE_ENV_TEMPLATE_NAMES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.defaults",
  ".env.default",
  ".env.schema",
  ".env.dist",
  ".env.example.local",
  "example.env",
  "sample.env",
  "template.env",
]);

const COMMON_SENSITIVE_ENV_NAMES = new Set([
  ".env",
  ".env.local",
  ".env.development",
  ".env.development.local",
  ".env.test",
  ".env.test.local",
  ".env.production",
  ".env.production.local",
  ".env.staging",
  ".env.staging.local",
  ".env.prod",
  ".env.qa",
  ".env.secret",
  ".env.secrets",
]);

const HIGH_RISK_ENV_NAME_RE =
  /^\.env(?:\.production|\.production\.local|\.prod|\.staging|\.staging\.local|\.secret|\.secrets)$/i;

const SAFE_FILE_PATH_RE =
  /^(?:docs?|documentation|examples?|tests?|__tests__|fixtures?|mocks?|generated|storybook)(?:\/|$)|(?:\/)(?:tests?|__tests__|fixtures?|mocks?|generated|storybook)(?:\/|$)|\.(?:test|spec|e2e|integration)\.[cm]?[jt]sx?$/i;

const GENERATED_EXAMPLE_PATH_RE =
  /^(?:generated|examples?\/generated|examples?\/template|examples?\/templates)(?:\/|$)/i;

const POTENTIAL_TEMPLATE_APP_PATH_RE =
  /^(?:samples?|starters?|templates?)\/[^/]+\/\.env/i;

const TOOLING_REFERENCE_FILE_RE =
  /(?:^|\/)(?:package\.json|docker-compose(?:\.[\w-]+)?\.ya?ml|compose\.ya?ml|next\.config\.[cm]?[jt]s|vite\.config\.[cm]?[jt]s|\.envrc|\.gitignore|\.dockerignore|\.npmignore|\.vercelignore)$/i;

const ENV_REFERENCE_RE =
  /(?<![A-Za-z0-9_-])(?:\.{0,2}\/)?(?:[\w.-]+\/)*\.env(?:rc|(?:\.[A-Za-z0-9_-]+)*)\b/g;

const SUSPICIOUS_SECRET_VALUE_RE =
  /\b(?:sk_live_[A-Za-z0-9]{8,}|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|postgres:\/\/(?![^@\s]*(?:localhost|example|user|pass|password|replace|changeme))[^@\s]+:[^@\s]+@|mongodb(?:\+srv)?:\/\/(?![^@\s]*(?:localhost|example|user|pass|password|replace|changeme))|mysql:\/\/(?![^@\s]*(?:localhost|example|user|pass|password|replace|changeme))|redis:\/\/(?![^@\s]*(?:localhost|example|user|pass|password|replace|changeme))|api[_-]?key\s*=\s*["']?[A-Za-z0-9_-]{24,}|secret\s*=\s*["']?[A-Za-z0-9_-]{24,})/i;

const PLACEHOLDER_VALUE_RE =
  /^(?:|["']?["']?|<[^>]+>|\$\{[^}]+\}|your[-_\s]?[a-z0-9_-]+|replace[-_\s]?me|change[-_\s]?me|changeme|example|sample|template|placeholder|dummy|fake|test|testing|todo|xxx+|\.\.\.|localhost|127\.0\.0\.1|null|undefined|username|password|user:pass|user:password)$/i;

function normalizePath(value: string): string {
  return value
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/");
}

function filePath(file: ClassifiedFile): string {
  return normalizePath(file.path || file.fileName);
}

function directoryOf(relativePath: string): string {
  const normalized = normalizePath(relativePath);
  const separator = normalized.lastIndexOf("/");

  return separator === -1 ? "" : normalized.slice(0, separator);
}

function basenameOf(relativePath: string): string {
  const normalized = normalizePath(relativePath);
  const separator = normalized.lastIndexOf("/");

  return separator === -1 ? normalized : normalized.slice(separator + 1);
}

function isGitignore(file: ClassifiedFile): boolean {
  return basenameOf(filePath(file)) === ".gitignore";
}

function isAuxiliaryIgnore(file: ClassifiedFile): boolean {
  return [".dockerignore", ".npmignore", ".vercelignore"].includes(
    basenameOf(filePath(file)),
  );
}

function isSensitiveEnvFilePath(path: string): boolean {
  const name = basenameOf(path).toLowerCase();

  if (isSafeEnvironmentTemplatePath(path)) {
    return false;
  }

  return (
    COMMON_SENSITIVE_ENV_NAMES.has(name) ||
    name.startsWith(".env.") ||
    name === ".envrc"
  );
}

function isRuntimeEnvFile(file: ClassifiedFile): boolean {
  return isSensitiveEnvFilePath(filePath(file));
}

function isUnusualEnvLikeFile(file: ClassifiedFile): boolean {
  const name = basenameOf(filePath(file)).toLowerCase();

  return (
    name.endsWith(".env") &&
    !name.startsWith(".env") &&
    !isSafeEnvironmentTemplatePath(filePath(file))
  );
}

function isSafeEnvironmentTemplatePath(path: string): boolean {
  const name = basenameOf(path).toLowerCase();

  return (
    SAFE_ENV_TEMPLATE_NAMES.has(name) ||
    /^\.env(?:\.[a-z0-9_-]+)*\.(?:example|sample|template|defaults?|schema|dist)(?:\.local)?$/.test(
      name,
    )
  );
}

function shouldSkipFilePath(path: string): boolean {
  return SAFE_FILE_PATH_RE.test(path);
}

function isGeneratedExamplePath(path: string): boolean {
  return GENERATED_EXAMPLE_PATH_RE.test(path);
}

function unescapeLeadingMarker(line: string): string {
  if (line.startsWith("\\#")) {
    return `#${line.slice(2)}`;
  }

  if (line.startsWith("\\!")) {
    return `!${line.slice(2)}`;
  }

  return line;
}

function stripUnescapedTrailingSpaces(value: string): string {
  let end = value.length;

  while (end > 0 && value[end - 1] === " ") {
    let slashCount = 0;

    for (let index = end - 2; index >= 0 && value[index] === "\\"; index -= 1) {
      slashCount += 1;
    }

    if (slashCount % 2 === 1) {
      break;
    }

    end -= 1;
  }

  return value.slice(0, end);
}

function parseGitignoreRules(file: ClassifiedFile): GitignoreRule[] {
  const gitignorePath = filePath(file);
  const gitignoreDirectory = directoryOf(gitignorePath);
  const rules: GitignoreRule[] = [];
  const lines = file.content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    let line = stripUnescapedTrailingSpaces(lines[index]);

    if (!line || line.startsWith("#")) {
      continue;
    }

    line = unescapeLeadingMarker(line);

    const negated = line.startsWith("!");

    if (negated) {
      line = line.slice(1);
    }

    if (!line) {
      continue;
    }

    rules.push({
      pattern: line,
      negated,
      gitignoreDirectory,
      line: index + 1,
    });
  }

  return rules;
}

function isSameOrDescendantPath(
  candidatePath: string,
  ancestorDirectory: string,
): boolean {
  if (!ancestorDirectory) {
    return true;
  }

  return (
    candidatePath === ancestorDirectory ||
    candidatePath.startsWith(`${ancestorDirectory}/`)
  );
}

function ancestorGitignores(
  envPath: string,
  projectFiles: ClassifiedFile[],
): ClassifiedFile[] {
  return projectFiles
    .filter(isGitignore)
    .filter((gitignore) =>
      isSameOrDescendantPath(envPath, directoryOf(filePath(gitignore))),
    )
    .sort((left, right) => {
      const leftDirectory = directoryOf(filePath(left));
      const rightDirectory = directoryOf(filePath(right));

      const leftDepth = leftDirectory ? leftDirectory.split("/").length : 0;
      const rightDepth = rightDirectory ? rightDirectory.split("/").length : 0;

      if (leftDepth !== rightDepth) {
        return leftDepth - rightDepth;
      }

      return filePath(left).localeCompare(filePath(right));
    });
}

function relativeToGitignoreDirectory(
  envPath: string,
  gitignoreDirectory: string,
): string {
  if (!gitignoreDirectory) {
    return envPath;
  }

  if (envPath === gitignoreDirectory) {
    return "";
  }

  return envPath.slice(gitignoreDirectory.length + 1);
}

function normalizeRulePattern(pattern: string): string {
  let normalized = pattern.replace(/\\/g, "/");

  if (normalized.startsWith("/")) {
    normalized = normalized.slice(1);
  }

  return normalized;
}

function ruleMatchesPath(rule: GitignoreRule, envPath: string): boolean {
  const pathFromGitignore = relativeToGitignoreDirectory(
    envPath,
    rule.gitignoreDirectory,
  );

  if (!pathFromGitignore) {
    return false;
  }

  let pattern = normalizeRulePattern(rule.pattern);
  const directoryOnly = pattern.endsWith("/");

  if (directoryOnly) {
    pattern = pattern.replace(/\/+$/, "");
  }

  if (!pattern) {
    return false;
  }

  const hasSlash = pattern.includes("/");
  const anchored = rule.pattern.startsWith("/");

  const options = {
    dot: true,
    nocase: false,
    nonegate: true,
    nocomment: true,
    matchBase: false,
  };

  if (anchored || hasSlash) {
    if (
      minimatch(pathFromGitignore, pattern, options) ||
      (directoryOnly &&
        (pathFromGitignore === pattern ||
          pathFromGitignore.startsWith(`${pattern}/`)))
    ) {
      return true;
    }

    return false;
  }

  const segments = pathFromGitignore.split("/");

  return segments.some((segment, index) => {
    if (!minimatch(segment, pattern, options)) {
      return false;
    }

    if (!directoryOnly) {
      return true;
    }

    return index < segments.length - 1;
  });
}

function gitignoreStatusForPath(
  envPath: string,
  projectFiles: ClassifiedFile[],
): IgnoreStatus {
  let ignored = false;
  const matchedRules: GitignoreRule[] = [];

  for (const gitignore of ancestorGitignores(envPath, projectFiles)) {
    const rules = parseGitignoreRules(gitignore);

    for (const rule of rules) {
      if (!ruleMatchesPath(rule, envPath)) {
        continue;
      }

      matchedRules.push(rule);
      ignored = !rule.negated;
    }
  }

  return { ignored, matchedRules };
}

function gitignoreProtectsPath(
  envPath: string,
  projectFiles: ClassifiedFile[],
): boolean {
  return gitignoreStatusForPath(envPath, projectFiles).ignored;
}

function lineNumberAtIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function firstMeaningfulLine(content: string): number {
  const lines = content.split(/\r?\n/);
  const index = lines.findIndex((line) => {
    const trimmed = line.trim();

    return trimmed.length > 0 && !trimmed.startsWith("#");
  });

  return index >= 0 ? index + 1 : 1;
}

function buildFinding({
  envFile,
  line,
  severity,
  confidence,
  status = "found",
  problem,
  evidence,
  recommendation = DEFAULT_RECOMMENDATION,
}: EnvFindingInput): AuditV2DetectionResult {
  return {
    status,
    patternId: "P03-V2",
    severity,
    line,
    confidence,
    evidence: [
      RULE_ID,
      `envFile=${envFile}`,
      `problem=${problem}`,
      `evidence=${evidence.join(" | ")}`,
      `recommendation=${recommendation}`,
    ].join("; "),
  };
}

function parseEnvAssignments(content: string): Array<{
  key: string;
  value: string;
}> {
  const assignments: Array<{ key: string; value: string }> = [];

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) {
      continue;
    }

    const match = line.match(/^(?:export\s+)?([A-Z0-9_][A-Z0-9_-]*)\s*=\s*(.*)$/i);

    if (!match) {
      continue;
    }

    assignments.push({
      key: match[1],
      value: match[2].trim().replace(/^['"]|['"]$/g, ""),
    });
  }

  return assignments;
}

function hasLikelyRealSecret(content: string): boolean {
  return SUSPICIOUS_SECRET_VALUE_RE.test(content);
}

function hasNonPlaceholderEnvValue(content: string): boolean {
  return parseEnvAssignments(content).some(
    ({ value }) => !PLACEHOLDER_VALUE_RE.test(value.trim()),
  );
}

function hasLikelyRealDatabaseUrl(content: string): boolean {
  return parseEnvAssignments(content).some(({ key, value }) => {
    if (!/^DATABASE_URL$/i.test(key)) {
      return false;
    }

    if (!/^(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis):\/\//i.test(value)) {
      return false;
    }

    return !/(?:localhost|127\.0\.0\.1|example|user:pass|user:password|password|replace|changeme)/i.test(
      value,
    );
  });
}

function isPlaceholderOnlyEnvContent(content: string): boolean {
  const assignments = parseEnvAssignments(content);

  if (assignments.length === 0) {
    return true;
  }

  return assignments.every(({ value }) => PLACEHOLDER_VALUE_RE.test(value.trim()));
}

function severityForEnvFile(path: string, content: string): AuditV2Severity {
  const name = basenameOf(path).toLowerCase();

  if (
    hasLikelyRealSecret(content) ||
    hasLikelyRealDatabaseUrl(content) ||
    (HIGH_RISK_ENV_NAME_RE.test(name) && hasNonPlaceholderEnvValue(content))
  ) {
    return "critical";
  }

  return "high";
}

function detectEnvFileExposure(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[],
): AuditV2DetectionResult[] {
  const path = filePath(file);

  if (shouldSkipFilePath(path)) {
    return [];
  }

  if (isGeneratedExamplePath(path)) {
    return [];
  }

  if (isSafeEnvironmentTemplatePath(path)) {
    if (!hasLikelyRealSecret(file.content)) {
      return [];
    }

    return [
      buildFinding({
        envFile: path,
        line: firstMeaningfulLine(file.content),
        severity: "info",
        confidence: "low",
        status: "low_confidence",
        problem:
          "An example environment file contains values that do not look like placeholders; the secret detector usually owns confirmed secret-value findings.",
        evidence: [
          `${path} is a safe template name but contains non-placeholder values`,
          "Confirmed secret-value detection remains owned by the generic secret detector",
        ],
      }),
    ];
  }

  if (isUnusualEnvLikeFile(file)) {
    return [
      buildFinding({
        envFile: path,
        line: firstMeaningfulLine(file.content),
        severity: "info",
        confidence: "low",
        status: "low_confidence",
        problem:
          "An unusual env-like file exists; manual review is needed to decide whether it is a real runtime environment file.",
        evidence: [`${path} is not a standard .env* runtime file name`],
      }),
    ];
  }

  if (!isRuntimeEnvFile(file)) {
    return [];
  }

  if (POTENTIAL_TEMPLATE_APP_PATH_RE.test(path)) {
    return [
      buildFinding({
        envFile: path,
        line: firstMeaningfulLine(file.content),
        severity: "info",
        confidence: "low",
        status: "low_confidence",
        problem:
          "An environment file appears under a sample or template app; manual review is needed before treating it as a runtime repo exposure.",
        evidence: [
          `${path} is under a sample/template-style app path`,
          "template apps may intentionally include placeholder env files",
        ],
      }),
    ];
  }

  const ignoreStatus = gitignoreStatusForPath(path, projectFiles);

  if (ignoreStatus.ignored) {
    return [];
  }

  const severity = severityForEnvFile(path, file.content);
  const matched = ignoreStatus.matchedRules.at(-1);
  const evidence = [
    `${path} is visible to the repository scanner`,
    matched
      ? `last matching .gitignore rule was ${matched.negated ? "unignore" : "ignore"} ${matched.pattern}`
      : "no applicable .gitignore rule protects this environment file",
  ];

  if (hasLikelyRealSecret(file.content)) {
    evidence.push("file content contains likely non-placeholder secret values");
  }

  return [
    buildFinding({
      envFile: path,
      line: firstMeaningfulLine(file.content),
      severity,
      confidence: "high",
      problem:
        severity === "critical"
          ? "A repository-visible environment file appears to contain non-placeholder secret or production credential values."
          : "A repository-visible sensitive environment file is not effectively ignored by git.",
      evidence,
    }),
  ];
}

function isUnsafeUnignorePattern(pattern: string): boolean {
  const normalized = normalizeRulePattern(pattern).replace(/\/+$/, "");
  const name = basenameOf(normalized).toLowerCase();

  if (!normalized.includes(".env")) {
    return false;
  }

  if (isSafeEnvironmentTemplatePath(name)) {
    return false;
  }

  return (
    name === ".env" ||
    name === ".envrc" ||
    name.startsWith(".env.") ||
    normalized.includes(".env*")
  );
}

function ineffectiveEnvRuleReason(pattern: string): string | undefined {
  const normalized = normalizeRulePattern(pattern).trim();
  const lower = normalized.toLowerCase();

  if (lower === "env" || lower === "env/") {
    return "env without a leading dot does not protect .env.local or .env.production";
  }

  if (lower === ".env/") {
    return ".env/ is a directory-only pattern and does not protect .env files";
  }

  if (lower === "*.env") {
    return "*.env is not equivalent to .env* for .env.local or .env.production dotfile variants";
  }

  return undefined;
}

function hasProtectiveEnvRule(rules: GitignoreRule[]): boolean {
  return rules.some((rule) => {
    if (rule.negated) {
      return false;
    }

    const normalized = normalizeRulePattern(rule.pattern).toLowerCase();

    return (
      normalized === ".env*" ||
      normalized === "**/.env*" ||
      normalized === ".env.*" ||
      normalized === "**/.env.*" ||
      normalized === ".env" ||
      normalized === ".env.local" ||
      normalized === ".env.production"
    );
  });
}

function detectGitignoreRuleRisk(
  file: ClassifiedFile,
): AuditV2DetectionResult[] {
  if (!isGitignore(file)) {
    return [];
  }

  const rules = parseGitignoreRules(file);
  const unsafeUnignore = rules.find(
    (rule) => rule.negated && isUnsafeUnignorePattern(rule.pattern),
  );

  if (unsafeUnignore) {
    return [
      buildFinding({
        envFile: normalizeRulePattern(unsafeUnignore.pattern),
        line: unsafeUnignore.line,
        severity: "high",
        confidence: "high",
        problem:
          "The .gitignore file explicitly re-includes a sensitive environment file, making it trackable.",
        evidence: [
          `${filePath(file)} line ${unsafeUnignore.line} contains !${unsafeUnignore.pattern}`,
          "unignore exceptions are only safe for templates such as .env.example or .env.template",
        ],
      }),
    ];
  }

  const ineffective = rules.find((rule) => {
    if (rule.negated) {
      return false;
    }

    return ineffectiveEnvRuleReason(rule.pattern);
  });

  if (ineffective) {
    return [
      buildFinding({
        envFile: ".env.local",
        line: ineffective.line,
        severity: "warning",
        confidence: "medium",
        problem:
          "The .gitignore file appears to intend env-file protection, but the pattern does not effectively cover common sensitive env variants.",
        evidence: [
          `${filePath(file)} line ${ineffective.line} contains ${ineffective.pattern}`,
          ineffectiveEnvRuleReason(ineffective.pattern) ?? "ineffective env ignore pattern",
        ],
      }),
    ];
  }

  const mentionsOnlySafeTemplates =
    rules.length > 0 &&
    rules.some((rule) => /\.env/i.test(rule.pattern)) &&
    rules.every((rule) => rule.negated || isSafeEnvironmentTemplatePath(rule.pattern));

  if (mentionsOnlySafeTemplates && !hasProtectiveEnvRule(rules)) {
    return [
      buildFinding({
        envFile: ".env",
        line: rules[0]?.line ?? 1,
        severity: "warning",
        confidence: "medium",
        problem:
          "The .gitignore file only mentions safe env templates and does not ignore real environment files.",
        evidence: [
          `${filePath(file)} references env templates but has no .env* or equivalent real-env ignore rule`,
        ],
      }),
    ];
  }

  return [];
}

function collectEnvReferences(file: ClassifiedFile): EnvReference[] {
  const path = filePath(file);

  if (!TOOLING_REFERENCE_FILE_RE.test(path)) {
    return [];
  }

  if (shouldSkipFilePath(path)) {
    return [];
  }

  const references: EnvReference[] = [];

  for (const match of file.content.matchAll(ENV_REFERENCE_RE)) {
    const raw = match[0] ?? "";
    const envFile = resolveEnvReference(file, raw);

    if (!envFile || isSafeEnvironmentTemplatePath(envFile)) {
      continue;
    }

    references.push({
      envFile,
      index: match.index ?? 0,
    });
  }

  return references;
}

function resolveEnvReference(
  file: ClassifiedFile,
  reference: string,
): string | undefined {
  const normalizedRef = normalizePath(reference);

  if (!normalizedRef.includes(".env")) {
    return undefined;
  }

  if (normalizedRef.startsWith("../")) {
    return normalizePath(`${directoryOf(filePath(file))}/${normalizedRef}`);
  }

  if (normalizedRef.includes("/")) {
    return normalizePath(`${directoryOf(filePath(file))}/${normalizedRef}`);
  }

  return normalizePath(`${directoryOf(filePath(file))}/${normalizedRef}`);
}

function isEnvCopyFromSafeTemplate(file: ClassifiedFile, envFile: string): boolean {
  const templateReference = /(?:\.env\.example|\.env\.sample|\.env\.template|\.env\.schema)/i;
  const escaped = escapeRegExp(basenameOf(envFile));

  return (
    templateReference.test(file.content) &&
    new RegExp(`\\b(?:cp|copy|copy-env)\\b[\\s\\S]{0,160}${escaped}`, "i").test(
      file.content,
    )
  );
}

function detectToolingReferenceRisk(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[],
): AuditV2DetectionResult[] {
  const references = collectEnvReferences(file);

  for (const reference of references) {
    if (reference.envFile.includes("../")) {
      return [
        buildFinding({
          envFile: reference.envFile,
          line: lineNumberAtIndex(file.content, reference.index),
          severity: "info",
          confidence: "low",
          status: "low_confidence",
          problem:
            "A nested tooling file references an environment file through a parent-directory path, and local ignore applicability is ambiguous.",
          evidence: [
            `${filePath(file)} references ${reference.envFile}`,
            "manual review is needed to confirm which .gitignore scope applies",
          ],
        }),
      ];
    }

    if (gitignoreProtectsPath(reference.envFile, projectFiles)) {
      continue;
    }

    if (isEnvCopyFromSafeTemplate(file, reference.envFile)) {
      continue;
    }

    return [
      buildFinding({
        envFile: reference.envFile,
        line: lineNumberAtIndex(file.content, reference.index),
        severity: HIGH_RISK_ENV_NAME_RE.test(basenameOf(reference.envFile))
          ? "high"
          : "warning",
        confidence: "high",
        problem:
          "The repository references a real environment file but the gitignore rules do not effectively ignore it.",
        evidence: [
          `${filePath(file)} references ${reference.envFile}`,
          "no safe .gitignore rule covers the referenced environment file",
        ],
      }),
    ];
  }

  return [];
}

function detectAuxiliaryIgnoreOnlyRisk(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[],
): AuditV2DetectionResult[] {
  if (!isAuxiliaryIgnore(file)) {
    return [];
  }

  const rules = parseGitignoreRules(file);
  const envRule = rules.find(
    (rule) => !rule.negated && /\.env/i.test(rule.pattern),
  );

  if (!envRule) {
    return [];
  }

  if (gitignoreProtectsPath(".env", projectFiles)) {
    return [];
  }

  return [
    buildFinding({
      envFile: ".env",
      line: envRule.line,
      severity: "high",
      confidence: "high",
      problem:
        "A deployment/package ignore file protects env files, but .gitignore does not protect them from source control.",
      evidence: [
        `${filePath(file)} ignores ${envRule.pattern}`,
        ".dockerignore, .npmignore, and .vercelignore do not prevent git tracking",
        "no .gitignore rule protects .env",
      ],
    }),
  ];
}

function detectEnvrcRisk(
  file: ClassifiedFile,
  projectFiles: ClassifiedFile[],
): AuditV2DetectionResult[] {
  const path = filePath(file);

  if (basenameOf(path) !== ".envrc") {
    return [];
  }

  if (shouldSkipFilePath(path) || gitignoreProtectsPath(path, projectFiles)) {
    return [];
  }

  if (hasLikelyRealSecret(file.content) || /(?:^|\n)\s*export\s+[A-Z0-9_]*(?:SECRET|TOKEN|KEY|PASSWORD|DATABASE_URL)[A-Z0-9_]*\s*=/i.test(file.content)) {
    return [
      buildFinding({
        envFile: path,
        line: firstMeaningfulLine(file.content),
        severity: "high",
        confidence: "high",
        problem:
          ".envrc exports secret-like values and is not protected by .gitignore.",
        evidence: [
          `${path} contains export statements for secret-like environment values`,
          "no applicable .gitignore rule protects .envrc",
        ],
      }),
    ];
  }

  if (/\b(?:use\s+dotenv|dotenv|source_env|op\s+run|vault|aws-vault|chamber|doppler|sops)\b/i.test(file.content)) {
    return [
      buildFinding({
        envFile: path,
        line: firstMeaningfulLine(file.content),
        severity: "info",
        confidence: "low",
        status: "low_confidence",
        problem:
          ".envrc loads environment material or a secret manager, but direct secret exposure is not proven locally.",
        evidence: [
          `${path} contains env-loading or secret-manager commands`,
          "manual review is needed to decide whether the file should be tracked",
        ],
      }),
    ];
  }

  return [];
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export const envGitignoreV2Detector: AuditV2PatternDetector = {
  patternId: "P03-V2",

  detect(
    file: ClassifiedFile,
    projectFiles: ClassifiedFile[] = [],
  ): AuditV2DetectionResult[] {
    const files = projectFiles.length > 0 ? projectFiles : [file];

    const envrcRisk = detectEnvrcRisk(file, files);
    if (envrcRisk.length > 0) return envrcRisk;

    const envFileRisk = detectEnvFileExposure(file, files);
    if (envFileRisk.length > 0) return envFileRisk;

    const gitignoreRisk = detectGitignoreRuleRisk(file);
    if (gitignoreRisk.length > 0) return gitignoreRisk;

    const auxiliaryIgnoreRisk = detectAuxiliaryIgnoreOnlyRisk(file, files);
    if (auxiliaryIgnoreRisk.length > 0) return auxiliaryIgnoreRisk;

    return detectToolingReferenceRisk(file, files);
  },
};
