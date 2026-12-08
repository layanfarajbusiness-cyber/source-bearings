import { Node, Project, type SourceFile } from "ts-morph";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import { redactKnownSecrets } from "@procli/shared/redaction";

type PublicExposureRisk = {
  status?: AuditV2DetectionResult["status"];
  confidence: AuditV2DetectionResult["confidence"];
  severity: NonNullable<AuditV2DetectionResult["severity"]>;
  line: number;
  surface: string;
  surfaceType: string;
  exposureType: string;
  sensitiveSignal: string;
  problem: string;
  evidence: string[];
  recommendation: string;
};

const P02_EXTERNAL_RULE_ID = "SEC-DATA-PUBLIC-EXPOSURE-001";
const THRESHOLD_120 = 120;
const THRESHOLD_240 = 240;
const THRESHOLD_800 = 800;

const PUBLIC_ENV_PREFIX_RE =
  /^(?:NEXT_PUBLIC_|VITE_|REACT_APP_|PUBLIC_|NUXT_PUBLIC_|ASTRO_PUBLIC_|GATSBY_|EXPO_PUBLIC_)[A-Z0-9_]*$/;

const HIGH_RISK_PUBLIC_ENV_NAME =
  /(?:SECRET|PRIVATE|TOKEN|DATABASE_URL|DB_URL|PASSWORD|SERVICE_ROLE|ADMIN|WEBHOOK_SECRET|SIGNING_SECRET|CLIENT_SECRET|API_SECRET|GITHUB_TOKEN|STRIPE_SECRET|SMTP_PASSWORD|OPENAI(?:_API)?_KEY|GROQ_API_KEY|ANTHROPIC_API_KEY|CLERK_SECRET|JWT_SECRET|SESSION_SECRET)/i;

const PRIVATE_VALUE_EVIDENCE = [
  /^sk_(?:live|test|proj)[_-]/i,
  /^sk-(?:live|test|proj|ant)-/i,
  /^gsk_/i,
  /^gh[pousr]_/i,
  /^xox[baprs]-/i,
  /^AKIA[0-9A-Z]{12,}/i,
  /^-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /"private_key"\s*:\s*"-----BEGIN PRIVATE KEY-----/i,
  /"type"\s*:\s*"service_account"/i,
  /^(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:/]+:[^\s@]+@/i,
  /^service[-_ ]?role[-_ ]?secret/i,
  /^private[-_ ]?(?:jwt|session|signing)[-_ ]?secret/i,
];

const ENV_ASSIGNMENT = new RegExp(
  String.raw`^\s*((?:NEXT_PUBLIC_|VITE_|REACT_APP_|PUBLIC_|NUXT_PUBLIC_|ASTRO_PUBLIC_|GATSBY_|EXPO_PUBLIC_)[A-Z0-9_]+)\s*=\s*(.*)$`,
);

const ROOT_NON_RUNTIME_PATH_RE = /^(?:docs?|documentation|examples?)(?:\/|$)/i;

const SAFE_NON_RUNTIME_PATH_RE =
  /(?:^|\/)(?:__generated__|generated|migrations?|seeds?)(?:\/|$)/i;

const TEST_OR_FIXTURE_PATH_RE =
  /(?:^|\/)(?:tests?|__tests__|fixtures?|mocks?)(?:\/|$)|\.(?:test|spec|e2e|integration)\.[cm]?[jt]sx?$/i;

const DECLARATION_FILE_RE = /\.d\.[cm]?[jt]s$/i;

const PUBLIC_STATIC_ROOT_RE =
  /^(?:public|static|assets|www|dist|build|out)(?:\/|$)|^(?:apps?|packages)\/[^/]+\/(?:public|static|assets|www|dist|build|out)(?:\/|$)|\/(?:public|static|assets|www|dist|build|out)\//i;

const SAFE_PUBLIC_ASSET_RE =
  /\.(?:png|jpe?g|gif|webp|avif|svg|ico|bmp|woff2?|ttf|otf|eot|css)$/i;

const SAFE_PUBLIC_FILE_RE =
  /(?:^|\/)(?:robots\.txt|sitemap\.xml|favicon\.ico|site\.webmanifest|manifest\.webmanifest|manifest\.json)$/i;

const SAFE_TEMPLATE_ENV_RE =
  /\.env\.(?:example|sample|template|schema)$/i;

const PLACEHOLDER_VALUE_RE =
  /^(?:|changeme|change-me|placeholder|example|sample|dummy|test|todo|your[-_a-z0-9]*|<[^>]+>|\$\{[A-Z0-9_]+\}|xxx+|__[^_]+__)$/i;

const SENSITIVE_FILE_NAME_RE =
  /(?:^|\/)(?:\.env(?:\.[^/]*)?|\.npmrc|\.pypirc|\.netrc|credentials|kubeconfig|service-account(?:\.json)?|serviceAccount(?:\.json)?|private(?:[-_]?key)?|id_rsa|id_ed25519|secrets?\.json|secret\.ya?ml|config\/secrets?\.json)(?:$|\/)|\.(?:pem|key|p12|pfx|crt|cer|sql|dump|db|sqlite|sqlite3|bak|backup|log|zip)$/i;

const INTERNAL_OR_PRIVATE_NAME_RE =
  /(?:debug|diagnostic|internal|private|admin|audit|scan|finding|report|invoice|billing|customer|tenant|organization|repository|installation|backup|dump|export|artifact|upload|config|settings|secret|token|key)/i;

const ROUTE_PUBLIC_EXPOSURE_RE =
  /(?:^|\/)(?:api\/(?:env|debug|config|settings|version|health|status|diagnostics|internal|download|share|reports?|exports?)|debug|internal)(?:\/|$)|(?:^|\/)api\/.*(?:debug|config|settings|status|diagnostics|download|share|report|export)(?:\/|route\.)/i;

const CLIENT_REACHABLE_ENV_ROOTS = ["process.env", "import.meta.env"];

const SAFE_PUBLIC_ENV_NAMES = new Set([
  "NEXT_PUBLIC_APP_NAME",
  "NEXT_PUBLIC_APP_URL",
  "NEXT_PUBLIC_API_URL",
  "NEXT_PUBLIC_ASSET_URL",
  "NEXT_PUBLIC_SITE_URL",
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  "NEXT_PUBLIC_POSTHOG_KEY",
  "NEXT_PUBLIC_MAPBOX_KEY",
  "NEXT_PUBLIC_GOOGLE_MAPS_KEY",
  "NEXT_PUBLIC_ANALYTICS_KEY",
  "NEXT_PUBLIC_GA_MEASUREMENT_ID",
  "NEXT_PUBLIC_GTM_ID",
  "NEXT_PUBLIC_PLAUSIBLE_DOMAIN",
  "NEXT_PUBLIC_MAP_KEY",
  "NEXT_PUBLIC_RECAPTCHA_SITE_KEY",
  "NEXT_PUBLIC_FIREBASE_API_KEY",
  "NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN",
  "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  "NEXT_PUBLIC_FIREBASE_APP_ID",
  "NEXT_PUBLIC_SENTRY_DSN",
  "NEXT_PUBLIC_AUTH0_CLIENT_ID",
  "NEXT_PUBLIC_COGNITO_CLIENT_ID",
  "NEXT_PUBLIC_OPENAI_ORGANIZATION_ID",
  "NEXT_PUBLIC_AUTH_ENABLED",
  "NEXT_PUBLIC_DISABLE_EMAIL_PASSWORD_SIGNUP",
  "NEXT_PUBLIC_DISABLE_GOOGLE_SIGNUP",
  "NEXT_PUBLIC_ENABLE_PERSONAL_ACCOUNT_DELETION",
  "NEXT_PUBLIC_PASSWORD_POLICY_ENABLED",
  "NEXT_PUBLIC_REQUIRE_PASSWORD_RESET",
  "NEXT_PUBLIC_DEFAULT_THEME_MODE",
  "VITE_PUBLIC_SITE_URL",
  "VITE_API_URL",
  "VITE_APP_URL",
  "PUBLIC_API_URL",
  "PUBLIC_SITE_URL",
]);

const APPLICABLE_ROLES = new Set<FileRole>([
  FileRole.CONFIG,
  FileRole.API_ROUTE,
  FileRole.SERVER_ACTION,
  FileRole.PAGE,
  FileRole.COMPONENT,
  FileRole.SERVICE,
  FileRole.AUTH_CONFIG,
  FileRole.UNKNOWN,
]);

function normalizeDetectorPath(pathValue: string): string {
  return pathValue
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/^\/+/, "");
}

function normalizedPath(file: ClassifiedFile): string {
  return normalizeDetectorPath(file.path || file.fileName);
}

function normalizedLowerPath(file: ClassifiedFile): string {
  return normalizedPath(file).toLowerCase();
}

function isPublicStaticPath(file: ClassifiedFile): boolean {
  const pathValue = normalizedLowerPath(file);

  if (/^src\/app\/api\/public/i.test(pathValue)) {
    return false;
  }

  return PUBLIC_STATIC_ROOT_RE.test(pathValue);
}

function isEnvironmentFile(file: ClassifiedFile): boolean {
  return file.fileName === ".env" || file.fileName.startsWith(".env.");
}

function isPlaceholderTemplateFile(file: ClassifiedFile): boolean {
  const pathValue = normalizedLowerPath(file);

  return SAFE_TEMPLATE_ENV_RE.test(pathValue) && hasOnlyPlaceholderEnvValues(file.content);
}

function shouldSkipNonRuntimeFile(file: ClassifiedFile): boolean {
  const pathValue = normalizeDetectorPath(file.path || file.fileName);

  if (TEST_OR_FIXTURE_PATH_RE.test(pathValue)) return true;
  if (DECLARATION_FILE_RE.test(pathValue)) return true;
  if (ROOT_NON_RUNTIME_PATH_RE.test(pathValue)) return true;
  if (SAFE_NON_RUNTIME_PATH_RE.test(pathValue)) return true;
  if (/(?:^|\/)README(?:\.[a-z0-9]+)?$/i.test(pathValue)) return true;

  return false;
}

function isSupportedCodeFile(file: ClassifiedFile): boolean {
  const pathValue = normalizeDetectorPath(file.path || file.fileName);

  return /\.(?:ts|tsx|js|jsx|mjs|cjs|html|vue|svelte|astro)$/i.test(pathValue);
}

function hasApplicableRole(file: ClassifiedFile): boolean {
  return file.roles.some((role) => APPLICABLE_ROLES.has(role));
}

function normalizeAssignedValue(value: string): string {
  const trimmed = value.trim();

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1).trim();
  }

  return trimmed;
}

function isPlaceholderLikeValue(value: string | undefined): boolean {
  if (value === undefined) return false;

  const normalized = normalizeAssignedValue(value);

  return PLACEHOLDER_VALUE_RE.test(normalized);
}

function hasPrivateValueEvidence(value: string | undefined): boolean {
  if (!value) {
    return false;
  }

  const normalized = normalizeAssignedValue(value);

  return PRIVATE_VALUE_EVIDENCE.some((pattern) => pattern.test(normalized));
}

function hasOnlyPlaceholderEnvValues(content: string): boolean {
  const lines = content.split(/\r?\n/).filter((line) => line.trim().length > 0);

  if (lines.length === 0) return true;

  return lines.every((line) => {
    const match = /^\s*[A-Z0-9_]+\s*=\s*(.*)$/.exec(line);

    if (!match) return true;

    return isPlaceholderLikeValue(match[1] ?? "");
  });
}

function envNameLooksPrivate(envName: string): boolean {
  if (!PUBLIC_ENV_PREFIX_RE.test(envName)) {
    return false;
  }

  if (SAFE_PUBLIC_ENV_NAMES.has(envName)) {
    return false;
  }

  if (/PUBLISHABLE|ANON|PUBLIC_(?:URL|SITE|APP|ASSET)|ANALYTICS|MEASUREMENT|CLIENT_ID|SITE_KEY/i.test(envName)) {
    return false;
  }

  return HIGH_RISK_PUBLIC_ENV_NAME.test(envName);
}

function normalizeQuotedName(value: string): string {
  const trimmed = value.trim();

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function isEnvironmentRootText(text: string): boolean {
  const normalized = text.replace(/\s+/g, "").replace(/\?\./g, ".");

  return CLIENT_REACHABLE_ENV_ROOTS.some(
    (root) => normalized === root.replace(/\s+/g, ""),
  );
}

function redactedAssignedValueFingerprint(assignedValue: string): string {
  const normalizedValue = normalizeAssignedValue(assignedValue);

  if (!normalizedValue) {
    return "[REDACTED]";
  }

  return normalizedValue.length <= 10
    ? "[REDACTED]"
    : `${normalizedValue.slice(0, 4)}\u2026${normalizedValue.slice(-4)}`;
}

function redactEvidence(value: string): string {
  return redactKnownSecrets(value)
    .replace(/-----BEGIN [^-]+PRIVATE KEY-----[\s\S]*?-----END [^-]+PRIVATE KEY-----/gi, "[REDACTED_PRIVATE_KEY]")
    .replace(/(password|secret|token|api[_-]?key|private[_-]?key)(["'\s:=]+)[^"',\s}]+/gi, "$1$2[REDACTED]");
}

function lineText(content: string, line: number): string {
  return content.split(/\r?\n/)[Math.max(0, line - 1)]?.trim() ?? "";
}

function lineForIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function surfaceFor(file: ClassifiedFile): string {
  const pathValue = normalizedPath(file);

  if (isPublicStaticPath(file)) {
    return `/${pathValue.replace(/^(?:public|static|assets|www|dist|build|out)\//i, "")}`;
  }

  return pathValue;
}

function createRisk(
  file: ClassifiedFile,
  fields: Omit<PublicExposureRisk, "surface" | "evidence"> & {
    evidence: string[];
    surface?: string;
  },
): PublicExposureRisk {
  return {
    ...fields,
    surface: fields.surface ?? surfaceFor(file),
    evidence: fields.evidence.map((entry) => redactEvidence(entry)),
  };
}

function createEnvExposureRisk(
  file: ClassifiedFile,
  envName: string,
  line: number,
  rawEvidence: string,
  assignedValue?: string,
): PublicExposureRisk | null {
  const privateValue = hasPrivateValueEvidence(assignedValue);
  const privateName = envNameLooksPrivate(envName);

  if (!privateValue && !privateName) {
    return null;
  }

  const placeholder = isPlaceholderLikeValue(assignedValue);
  const confidence: AuditV2DetectionResult["confidence"] =
    placeholder && !privateValue ? "low" : "high";
  const severity: NonNullable<AuditV2DetectionResult["severity"]> =
    confidence === "low" ? "info" : "critical";
  const signal = privateValue
    ? `${envName} contains a server-only credential-like value`
    : `${envName} uses a server-only/sensitive browser-exposed name`;

  return createRisk(file, {
    status: confidence === "low" ? "low_confidence" : "found",
    confidence,
    severity,
    line,
    surfaceType: "browser-exposed environment",
    exposureType: "client environment variable",
    sensitiveSignal: signal,
    problem:
      "A server-only or credential-like value is exposed through a browser-visible environment variable prefix.",
    evidence: [
      `public env variable: ${envName}`,
      assignedValue === undefined
        ? rawEvidence
        : `redacted assigned value fingerprint: ${redactedAssignedValueFingerprint(assignedValue)}`,
      "browser-prefixed environment variables are included in client-visible configuration",
    ],
    recommendation:
      "Move server-only values to non-public environment variables and expose only intentionally public allowlisted browser configuration.",
  });
}

function createSourceFile(file: ClassifiedFile): SourceFile {
  const project = new Project({
    useInMemoryFileSystem: true,
    skipAddingFilesFromTsConfig: true,
  });

  return project.createSourceFile(file.path || file.fileName, file.content, {
    overwrite: true,
  });
}

function getLineEvidence(sourceFile: SourceFile, lineNumber: number): string {
  const line = sourceFile.getFullText().split(/\r?\n/)[lineNumber - 1] ?? "";

  return redactEvidence(line.trim());
}

function addEnvAccessRisk(
  file: ClassifiedFile,
  risks: PublicExposureRisk[],
  sourceFile: SourceFile,
  envName: string,
  line: number,
): void {
  const risk = createEnvExposureRisk(
    file,
    envName,
    line,
    getLineEvidence(sourceFile, line),
  );

  if (risk) {
    risks.push(risk);
  }
}

function collectPropertyAccessRisks(
  file: ClassifiedFile,
  sourceFile: SourceFile,
  risks: PublicExposureRisk[],
): void {
  for (const node of sourceFile.getDescendants()) {
    if (!Node.isPropertyAccessExpression(node)) {
      continue;
    }

    const expressionText = node.getExpression().getText();

    if (!isEnvironmentRootText(expressionText)) {
      continue;
    }

    addEnvAccessRisk(file, risks, sourceFile, node.getName(), node.getStartLineNumber());
  }
}

function collectElementAccessRisks(
  file: ClassifiedFile,
  sourceFile: SourceFile,
  risks: PublicExposureRisk[],
): void {
  for (const node of sourceFile.getDescendants()) {
    if (!Node.isElementAccessExpression(node)) {
      continue;
    }

    const expressionText = node.getExpression().getText();

    if (!isEnvironmentRootText(expressionText)) {
      continue;
    }

    const argument = node.getArgumentExpression();

    if (
      !argument ||
      (!Node.isStringLiteral(argument) &&
        !Node.isNoSubstitutionTemplateLiteral(argument))
    ) {
      continue;
    }

    addEnvAccessRisk(
      file,
      risks,
      sourceFile,
      argument.getLiteralText(),
      node.getStartLineNumber(),
    );
  }
}

function collectDestructuringRisks(
  file: ClassifiedFile,
  sourceFile: SourceFile,
  risks: PublicExposureRisk[],
): void {
  for (const declaration of sourceFile.getVariableDeclarations()) {
    const initializer = declaration.getInitializer();

    if (!initializer || !isEnvironmentRootText(initializer.getText())) {
      continue;
    }

    const nameNode = declaration.getNameNode();

    if (!Node.isObjectBindingPattern(nameNode)) {
      continue;
    }

    for (const element of nameNode.getElements()) {
      const sourceName =
        element.getPropertyNameNode()?.getText() ??
        element.getNameNode().getText();

      addEnvAccessRisk(
        file,
        risks,
        sourceFile,
        normalizeQuotedName(sourceName),
        element.getStartLineNumber(),
      );
    }
  }
}

function detectCodeEnvironmentAccess(file: ClassifiedFile): PublicExposureRisk[] {
  const sourceFile = createSourceFile(file);
  const risks: PublicExposureRisk[] = [];

  collectPropertyAccessRisks(file, sourceFile, risks);
  collectElementAccessRisks(file, sourceFile, risks);
  collectDestructuringRisks(file, sourceFile, risks);

  return risks;
}

function detectEnvironmentAssignments(file: ClassifiedFile): PublicExposureRisk[] {
  const risks: PublicExposureRisk[] = [];
  const lines = file.content.split(/\r?\n/);

  lines.forEach((line, index) => {
    const match = line.match(ENV_ASSIGNMENT);

    if (!match) {
      return;
    }

    const envName = match[1] ?? "";
    const assignedValue = match[2] ?? "";
    const risk = createEnvExposureRisk(
      file,
      envName,
      index + 1,
      line.trim(),
      assignedValue,
    );

    if (risk) {
      risks.push(risk);
    }
  });

  return risks;
}

function classifySourceMap(file: ClassifiedFile): PublicExposureRisk | null {
  if (!/\.map$/i.test(file.fileName) && !/sourceMappingURL=.*\.map/i.test(file.content)) {
    return null;
  }

  const pathValue = normalizedLowerPath(file);
  const hasSourcesContent = /"sourcesContent"\s*:\s*\[/i.test(file.content);
  const hasSecretSource =
    /\.env\b|SECRET|PRIVATE_KEY|SERVICE_ROLE|DATABASE_URL|process\.env\.[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|KEY)/i.test(
      file.content,
    );
  const hasInternalRefs =
    /(?:^|["'\/\\])(?:src\/server|server\/|api\/internal|internal\/|\.env|secrets?|admin|database|prisma|auth|billing)/i.test(
      file.content,
    );

  if (hasSourcesContent || hasSecretSource) {
    return createRisk(file, {
      confidence: "high",
      severity: hasSecretSource ? "critical" : "high",
      line: 1,
      surfaceType: isPublicStaticPath(file)
        ? "public-source-map"
        : "client-source-map",
      exposureType: "source map",
      sensitiveSignal: hasSecretSource
        ? "source map includes secret or server-only source content"
        : "source map includes sourcesContent",
      problem:
        "A public or browser-reachable source map exposes source content or server/internal implementation details.",
      evidence: [
        `source map path: ${pathValue}`,
        hasSourcesContent ? "sourcesContent is present" : "secret-like source reference is present",
      ],
      recommendation:
        "Do not serve production source maps publicly; upload them privately to error reporting or remove sourcesContent from public artifacts.",
    });
  }

  if (isPublicStaticPath(file) && hasInternalRefs) {
    return createRisk(file, {
      status: "low_confidence",
      confidence: "low",
      severity: "info",
      line: 1,
      surfaceType: "public-source-map",
      exposureType: "source map",
      sensitiveSignal: "source map references internal/server paths",
      problem:
        "A public source map references internal paths, but no source content or secret value is visible locally.",
      evidence: [`source map path: ${pathValue}`, "internal path reference is visible"],
      recommendation:
        "Confirm whether this source map is publicly served in production and remove it from public output if it reveals internal structure.",
    });
  }

  return null;
}

function hasSensitiveContent(content: string): boolean {
  return (
    PRIVATE_VALUE_EVIDENCE.some((pattern) => pattern.test(content)) ||
    /\b(?:api[_-]?key|secret|token|password|private[_-]?key|service[_-]?role|database_url|db_url|authorization|cookie|session|bearer)\b/i.test(
      content,
    )
  );
}

function classifyPublicStaticFile(file: ClassifiedFile): PublicExposureRisk[] {
  if (!isPublicStaticPath(file)) return [];
  if (isPlaceholderTemplateFile(file)) return [];

  const pathValue = normalizedLowerPath(file);
  const sourceMapRisk = classifySourceMap(file);

  if (sourceMapRisk) return [sourceMapRisk];

  if (SAFE_PUBLIC_ASSET_RE.test(pathValue)) return [];
  if (SAFE_PUBLIC_FILE_RE.test(pathValue) && !hasSensitiveContent(file.content)) return [];

  const fileNameSensitive = SENSITIVE_FILE_NAME_RE.test(pathValue);
  const emptySuspiciousBackup =
    /\.(?:bak|backup|zip)$/i.test(pathValue) && file.content.trim().length === 0;
  const content = file.content;
  const serviceAccount = /"type"\s*:\s*"service_account"|"private_key"\s*:/i.test(content);
  const dbDump =
    /\.(?:sql|dump|db|sqlite|sqlite3)$/i.test(pathValue) ||
    /\b(?:CREATE TABLE|INSERT INTO|BEGIN TRANSACTION|sqlite_sequence)\b/i.test(content);
  const logLeak =
    /\.log$/i.test(pathValue) &&
    /\b(?:Error:|at\s+[A-Za-z0-9_$./-]+\(|authorization|cookie|session|token|\/(?:users|home|var|app|srv)\/)/i.test(
      content,
    );
  const privateData =
    /\b(?:users?|customers?|tenant|organization|repository|installation|scan|finding|report|invoice|billing|apiKeys?|privateSettings|uploadedBy|ownerId|userId)\b/i.test(
      content,
    ) && /[{[]/.test(content);
  const internalConfig =
    /\b(?:internalApi|internalUrl|adminEndpoint|provider|serviceEndpoint|authSecret|privateSettings|featureFlags|tenantId|projectId|repositoryId|installationId)\b/i.test(
      content,
    );
  const backupOrArtifact = /\.(?:bak|backup|zip)$/i.test(pathValue);
  const sensitive = hasSensitiveContent(content);

  if (emptySuspiciousBackup) {
    return [
      createRisk(file, {
        status: "low_confidence",
        confidence: "low",
        severity: "info",
        line: 1,
        surfaceType: "public-static-file",
        exposureType: "suspicious public artifact",
        sensitiveSignal: "backup-like public file name",
        problem:
          "A public static file has a backup/export-like name, but local content is unavailable or inconclusive.",
        evidence: [`file is under public/static output: ${pathValue}`],
        recommendation:
          "Confirm whether this public artifact contains private data and keep backups or exports outside public/static output.",
      }),
    ];
  }

  if (
    fileNameSensitive ||
    serviceAccount ||
    dbDump ||
    logLeak ||
    privateData ||
    internalConfig ||
    backupOrArtifact ||
    sensitive
  ) {
    const critical =
      fileNameSensitive || serviceAccount || dbDump || sensitive || privateData;
    const exposureType = serviceAccount
      ? "service account credential"
      : dbDump
        ? "database dump"
        : logLeak
          ? "log exposure"
          : privateData
            ? "private data export"
            : internalConfig
              ? "internal configuration"
              : backupOrArtifact
                ? "backup or export artifact"
                : "sensitive public file";

    return [
      createRisk(file, {
        confidence: "high",
        severity: critical ? "critical" : "high",
        line: 1,
        surfaceType: "public-static-file",
        exposureType,
        sensitiveSignal: summarizeSensitiveSignal(file, content),
        problem:
          "Sensitive, internal, private, or server-only material is stored under a public/static directory and can be served without authentication.",
        evidence: [
          `file is under public/static output: ${pathValue}`,
          `file name/content signal: ${summarizeSensitiveSignal(file, content)}`,
          "static public assets cannot be protected by page authentication",
        ],
        recommendation:
          "Remove sensitive files from public/static output and serve private data only through authenticated routes or strict public allowlists.",
      }),
    ];
  }

  if (INTERNAL_OR_PRIVATE_NAME_RE.test(pathValue) && !isClearlyPublicCatalog(content)) {
    return [
      createRisk(file, {
        status: "low_confidence",
        confidence: "low",
        severity: "info",
        line: 1,
        surfaceType: "public-static-file",
        exposureType: "uncertain public file",
        sensitiveSignal: "private/internal-looking public file name",
        problem:
          "A public static file has a private/internal-looking name, but local content does not prove sensitivity.",
        evidence: [`file is under public/static output: ${pathValue}`],
        recommendation:
          "Review whether this file is intended for unauthenticated public access and move private material behind authenticated routes.",
      }),
    ];
  }

  return [];
}

function summarizeSensitiveSignal(file: ClassifiedFile, content: string): string {
  const pathValue = normalizedLowerPath(file);

  if (/\.env(?:\.|$)/i.test(pathValue)) return "environment file in public output";
  if (/\.npmrc|\.pypirc|\.netrc/i.test(pathValue)) return "package or network credential file";
  if (/service[_-]?account|"type"\s*:\s*"service_account"/i.test(`${pathValue}\n${content}`)) return "service account JSON";
  if (/private[_-]?key|-----BEGIN/i.test(`${pathValue}\n${content}`)) return "private key or certificate";
  if (/\.(?:sql|dump|db|sqlite|sqlite3)$/i.test(pathValue)) return "database dump";
  if (/\.log$/i.test(pathValue)) return "log with stack trace or headers";
  if (/api[_-]?key|token|secret|password|authorization|cookie/i.test(content)) return "API key, token, cookie, or secret-like value";
  if (/scan|finding|report|invoice|billing|customer|tenant|repository|installation/i.test(content)) return "private report, tenant, repository, billing, or scan data";
  if (/internalApi|internalUrl|adminEndpoint|featureFlags|serviceEndpoint/i.test(content)) return "internal configuration";
  if (/\.(?:bak|backup|zip)$/i.test(pathValue)) return "backup or export artifact";

  return "sensitive public material";
}

function isClearlyPublicCatalog(content: string): boolean {
  return /\b(?:product|catalog|price|description|slug|public)\b/i.test(content) &&
    !/\b(?:customer|tenant|secret|token|password|private|internal|admin|ownerId|userId)\b/i.test(content);
}

function detectPublicSourceMapConfig(file: ClassifiedFile): PublicExposureRisk[] {
  const pathValue = normalizedLowerPath(file);

  if (!/(?:next|vite|nuxt|astro|svelte|remix).*config\.[cm]?[jt]s$|package\.json$/i.test(pathValue)) {
    return [];
  }

  if (
    /\bproductionBrowserSourceMaps\s*:\s*true\b/i.test(file.content) ||
    /\bsourcemap\s*:\s*true\b/i.test(file.content) && /build|production/i.test(file.content)
  ) {
    return [
      createRisk(file, {
        confidence: "high",
        severity: "high",
        line: lineForIndex(file.content, file.content.search(/productionBrowserSourceMaps|sourcemap/i)),
        surfaceType: "public-build-config",
        exposureType: "production source maps",
        sensitiveSignal: "production source maps enabled for public client build",
        problem:
          "Production source maps appear configured for public/browser output and may expose source code or internal paths.",
        evidence: [
          lineText(file.content, lineForIndex(file.content, file.content.search(/productionBrowserSourceMaps|sourcemap/i))),
        ],
        recommendation:
          "Disable publicly served production source maps or generate hidden/private upload-only source maps for error reporting.",
      }),
    ];
  }

  return [];
}

function detectBuildCopyExposure(file: ClassifiedFile): PublicExposureRisk[] {
  const pathValue = normalizedLowerPath(file);

  if (!/(?:package\.json|scripts?\/|build|copy|deploy|webpack|vite|next).*\.?(?:json|[cm]?[jt]s)?$/i.test(pathValue)) {
    return [];
  }

  const risks: PublicExposureRisk[] = [];
  const lines = file.content.split(/\r?\n/);

  lines.forEach((line, index) => {
    const normalized = line.replace(/\\"/g, '"');
    const copiesSensitive =
      /\b(?:cp|copy|copyfiles|cpx|rsync|copyFileSync|cpSync)\b/i.test(normalized) &&
      /(?:\.env(?!\.(?:example|sample|template|schema))|config\/secrets?\.json|secrets?\.json|\.npmrc|\.sql|\.db|\.sqlite|\.bak|\.backup)/i.test(normalized) &&
      /\b(?:public|static|assets|www|dist|build|out)\b/i.test(normalized);

    if (copiesSensitive) {
      risks.push(
        createRisk(file, {
          confidence: "high",
          severity: "critical",
          line: index + 1,
          surfaceType: "build-copy-script",
          exposureType: "sensitive file copied to public output",
          sensitiveSignal: "build script copies secret/config/env material into public/static output",
          problem:
            "A build or copy script moves sensitive files into public/static/client output.",
          evidence: [normalized.trim()],
          recommendation:
            "Exclude sensitive files from public build output and copy only safe placeholder/example files when needed.",
        }),
      );

      return;
    }

    const unresolvedConfigCopy =
      /\b(?:cp|copy|copyfiles|cpx|rsync|copyFileSync|cpSync)\b/i.test(normalized) &&
      /\bconfig\b/i.test(normalized) &&
      /\b(?:public|static|assets|www|dist|build|out)\b/i.test(normalized);

    if (unresolvedConfigCopy && !/\.env\.(?:example|sample|template|schema)/i.test(normalized)) {
      risks.push(
        createRisk(file, {
          status: "low_confidence",
          confidence: "low",
          severity: "info",
          line: index + 1,
          surfaceType: "build-copy-script",
          exposureType: "possible config copy",
          sensitiveSignal: "build script may copy a config directory into public output",
          problem:
            "A build/copy script may move configuration material into public output, but the exact files cannot be proven locally.",
          evidence: [normalized.trim()],
          recommendation:
            "Verify the copied config contents and exclude server-only or private files from public/static output.",
        }),
      );
    }
  });

  return risks;
}

function isPublicRoute(file: ClassifiedFile): boolean {
  if (!file.roles.includes(FileRole.API_ROUTE)) return false;

  return ROUTE_PUBLIC_EXPOSURE_RE.test(normalizedLowerPath(file));
}

function hasAuthOrAdminGuardBefore(content: string, index: number): boolean {
  const before = content.slice(0, index);

  return (
    /\b(?:requireAuth|requireAdmin|requireInternal|assertAdmin|assertInternal|withAdminAuth|verifyAdmin|verifyInternal)\s*\(/i.test(
      before,
    ) ||
    /\b(?:auth|getAuth|getServerSession|currentUser)\s*\([^)]*\)[\s\S]{0,400}\b(?:if\s*\(\s*!\s*(?:user|session|userId|session\??\.user)|return\s+Response\.json\([^)]*401|throw\s+new\s+Unauthorized)/i.test(
      before,
    )
  );
}

function hasUnresolvedGuardBefore(content: string, index: number): boolean {
  const before = content.slice(0, index);

  return /\b(?:check[A-Za-z0-9_$]*(?:Access|Auth|Permission)|verify[A-Za-z0-9_$]*(?:Access|Token|Auth)|canAccess[A-Za-z0-9_$]*|guard[A-Za-z0-9_$]*)\s*\(/i.test(
    before,
  );
}

function hasLocalDevOnlyGuard(content: string, index: number): boolean {
  const before = content.slice(0, index);

  return /process\.env\.NODE_ENV\s*!==?\s*["']development["'][\s\S]{0,260}\b(?:return|throw|notFound|Response\.json\([^)]*(?:404|403))/i.test(
    before,
  );
}

function hasShareTokenVerificationBefore(content: string, index: number): boolean {
  const before = content.slice(0, index);

  return /\b(?:verifyShareToken|validateShareToken|getSharedReport|assertShareToken|requireShareAccess)\s*\(/i.test(
    before,
  );
}

function routePathForPublicExposure(file: ClassifiedFile): string | null {
  const pathValue = normalizedPath(file);
  const appRoute = /(?:^|\/)app\/api\/(.+?)\/route\.[cm]?[jt]sx?$/i.exec(pathValue);

  if (appRoute?.[1]) {
    return `/api/${appRoute[1]}`;
  }

  const pagesRoute = /(?:^|\/)pages\/api\/(.+?)\.[cm]?[jt]sx?$/i.exec(pathValue);

  if (pagesRoute?.[1]) {
    return `/api/${pagesRoute[1]}`;
  }

  const apiRoute = /(?:^|\/)api\/(.+?)\.[cm]?[jt]sx?$/i.exec(pathValue);

  if (apiRoute?.[1]) {
    return `/api/${apiRoute[1].replace(/\/route$/, "")}`;
  }

  return null;
}

function isMiddlewareOrProxyFile(file: ClassifiedFile): boolean {
  const pathValue = normalizedLowerPath(file);

  return (
    file.roles.includes(FileRole.MIDDLEWARE) ||
    /(?:^|\/)(?:middleware|proxy)\.[cm]?[jt]s$/i.test(pathValue)
  );
}

function middlewareHasProtectionSignal(content: string): boolean {
  return /\b(?:requireAuth|requireAdmin|requireInternal|assertAdmin|assertInternal|authMiddleware|clerkMiddleware|withAuth|getToken|getServerSession|currentUser|verifySession|verifyJwt|verifyToken|NextResponse\.redirect|Response\.json\([^)]*(?:401|403))\b/i.test(
    content,
  );
}

function middlewareMatcherCoversRoute(
  middlewareContent: string,
  routePath: string,
): boolean {
  const matcherIndex = middlewareContent.search(/\bmatcher\s*:/i);

  if (matcherIndex < 0) {
    return true;
  }

  const matcherSection = middlewareContent.slice(matcherIndex, matcherIndex + THRESHOLD_800);
  const matcherStrings = [...matcherSection.matchAll(/["'`]([^"'`]+)["'`]/g)].map(
    (match) => match[1] ?? "",
  );
  const normalizedRoute = routePath.toLowerCase();

  return matcherStrings.some((matcher) => {
    const normalizedMatcher = matcher.toLowerCase();

    if (
      normalizedMatcher === normalizedRoute ||
      normalizedMatcher === "/:path*" ||
      normalizedMatcher === "/(.*)" ||
      normalizedMatcher === "/((?!_next|.*\\..*).*)"
    ) {
      return true;
    }

    if (normalizedMatcher.endsWith("/:path*")) {
      const prefix = normalizedMatcher.slice(0, -"/:path*".length);

      return normalizedRoute === prefix || normalizedRoute.startsWith(`${prefix}/`);
    }

    if (normalizedMatcher.endsWith("/(.*)")) {
      const prefix = normalizedMatcher.slice(0, -"/(.*)".length);

      return normalizedRoute === prefix || normalizedRoute.startsWith(`${prefix}/`);
    }

    return false;
  });
}

function hasMatchingMiddlewareProtection(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): boolean {
  const routePath = routePathForPublicExposure(file);

  if (!routePath || !projectFiles) {
    return false;
  }

  return projectFiles.some((candidate) => {
    if (!isMiddlewareOrProxyFile(candidate)) {
      return false;
    }

    return (
      middlewareHasProtectionSignal(candidate.content) &&
      middlewareMatcherCoversRoute(candidate.content, routePath)
    );
  });
}

function responseLooksSafeAllowlist(responseText: string): boolean {
  if (/\.\.\.(?:config|process\.env|session|headers|cookies|privateSettings)/i.test(responseText)) {
    return false;
  }

  return (
    /\b(?:publicApiUrl|apiBaseUrl|siteUrl|appName|version|build|analyticsId|stripePublishableKey|firebaseConfig|themeColor)\b/i.test(
      responseText,
    ) &&
    !/\b(?:secret|token|password|private|internal|admin|cookie|authorization|session|database|serviceRole)\b/i.test(
      responseText,
    )
  );
}

function routeReturnsSafeHealthOrVersion(file: ClassifiedFile): boolean {
  const pathValue = normalizedLowerPath(file);

  if (!/(?:health|status|version)/i.test(pathValue)) return false;

  return (
    /Response\.json\s*\(\s*\{\s*(?:ok\s*:\s*true|version\s*:\s*["'`][^"'`]+["'`]|build\s*:\s*["'`][^"'`]+["'`])\s*\}\s*\)/i.test(
      file.content,
    ) &&
    !/\b(?:stack|process\.env|headers|cookies|session|config|internal|secret|token|password)\b/i.test(
      file.content,
    )
  );
}

function findSensitiveRouteReturn(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): PublicExposureRisk | null {
  if (!isPublicRoute(file)) return null;
  if (routeReturnsSafeHealthOrVersion(file)) return null;

  const content = file.content;
  const returnRe =
    /\b(?:Response|NextResponse)\.json\s*\(([\s\S]{0,900})\)|\bres\.json\s*\(([\s\S]{0,900})\)|\breturn\s+json\s*\(([\s\S]{0,900})\)/gi;

  for (const match of content.matchAll(returnRe)) {
    const index = match.index ?? 0;
    const responseText = (match[1] ?? match[2] ?? match[3] ?? "").slice(0, THRESHOLD_800);
    const line = lineForIndex(content, index);

    if (responseLooksSafeAllowlist(responseText)) {
      continue;
    }

    const sensitive =
      /\bprocess\.env\b|\{\s*\.\.\.\s*process\.env\s*\}/i.test(responseText) ||
      /\b(?:headers|cookies|session|req\.headers|request\.headers|authorization|cookie)\b/i.test(responseText) ||
      /\b(?:stack|error|err)\.(?:stack|cause|message)\b/i.test(responseText) ||
      /\b(?:config|serverConfig|privateConfig|runtimeConfig|settings)\b/i.test(responseText) ||
      /\.\.\.(?:config|process\.env|session|headers|cookies|privateSettings)/i.test(responseText) ||
      /\b(?:privateReport|auditReport|scanFindings|billingRecords|privateSettings|tenantSettings|projectSettings|repositorySettings|apiKeys)\b/i.test(responseText) ||
      /\b(?:tenantId|projectId|repositoryId|installationId)\b[\s\S]{0,200}\b(?:private|internal|settings|provider|admin)\b/i.test(responseText);

    const tokenParam =
      /\b(?:searchParams|req\.query|query)\.get?\s*\(\s*["']token["']\s*\)|\btoken\s*[:=]\s*(?:searchParams|req\.query|query)/i.test(
        content.slice(0, index),
      );
    const publicShareOrDownload = /(?:share|download|report|export)/i.test(
      normalizedLowerPath(file),
    );

    if (!sensitive && !(tokenParam && publicShareOrDownload)) {
      continue;
    }

    if (hasLocalDevOnlyGuard(content, index)) return null;

    if (
      publicShareOrDownload &&
      (hasShareTokenVerificationBefore(content, index) ||
        /\b(?:isPublic|published|publicAccess)\s*:\s*true\b/i.test(content.slice(0, index)))
    ) {
      return null;
    }

    if (
      hasAuthOrAdminGuardBefore(content, index) ||
      hasMatchingMiddlewareProtection(file, projectFiles)
    ) {
      return null;
    }

    if (hasUnresolvedGuardBefore(content, index)) {
      return createRisk(file, {
        status: "low_confidence",
        confidence: "low",
        severity: "info",
        line,
        surfaceType: "public-debug/config-route",
        exposureType: "unresolved protected debug/config response",
        sensitiveSignal: "unresolved guard before sensitive response",
        problem:
          "A public debug/config/share route returns sensitive-looking data, but an unresolved helper may protect it.",
        evidence: [lineText(content, line), "unresolved guard helper appears before the response"],
        recommendation:
          "Verify the helper enforces server-side auth, admin/internal access, ownership, or share-token validation before returning sensitive data.",
      });
    }

    return createRisk(file, {
      confidence: "high",
      severity: /process\.env|headers|cookies|session|privateReport|scanFindings|billingRecords|apiKeys/i.test(
        responseText,
      )
        ? "critical"
        : "high",
      line,
      surfaceType: "public-debug/config-route",
      exposureType: inferRouteExposureType(responseText),
      sensitiveSignal: inferRouteSensitiveSignal(responseText, tokenParam),
      problem:
        "An unauthenticated public debug/config/status/share/download route returns sensitive, internal, private, or server-only data.",
      evidence: [
        `route path: ${normalizedPath(file)}`,
        lineText(content, line),
        tokenParam && publicShareOrDownload
          ? "token parameter is accepted without proven server-side verification"
          : "no server-side authentication, admin guard, or safe-field allowlist is proven before the response",
      ].filter(Boolean),
      recommendation:
        "Require server-side auth/admin/internal access before returning private data, verify share/download tokens against server state, and expose only strict safe public allowlists.",
    });
  }

  if (
    /\b(?:readFile|createReadStream|sendFile)\s*\([^)]*(?:public|artifact|report|export|upload)/i.test(
      content,
    ) &&
    !hasAuthOrAdminGuardBefore(content, content.search(/readFile|createReadStream|sendFile/i)) &&
    !hasMatchingMiddlewareProtection(file, projectFiles)
  ) {
    const index = content.search(/readFile|createReadStream|sendFile/i);

    return createRisk(file, {
      confidence: "high",
      severity: "critical",
      line: lineForIndex(content, index),
      surfaceType: "public-download-route",
      exposureType: "public file download",
      sensitiveSignal: "download route streams public artifact path without auth",
      problem:
        "A public download route streams a private-looking artifact without proven authentication, ownership, or share-token verification.",
      evidence: [lineText(content, lineForIndex(content, index))],
      recommendation:
        "Verify auth, ownership, or a server-stored share token before streaming private files or reports.",
    });
  }

  return null;
}

function inferRouteExposureType(responseText: string): string {
  if (/process\.env/i.test(responseText)) return "environment disclosure";
  if (/headers|cookies|authorization|cookie/i.test(responseText)) return "request header/cookie disclosure";
  if (/session/i.test(responseText)) return "session disclosure";
  if (/stack|error/i.test(responseText)) return "debug error disclosure";
  if (/report|finding|scan|billing|tenant|repository|project/i.test(responseText)) return "private data response";

  return "internal configuration";
}

function inferRouteSensitiveSignal(responseText: string, tokenParam: boolean): string {
  if (tokenParam) return "share/download token accepted without verification";
  if (/process\.env/i.test(responseText)) return "process.env returned to public route";
  if (/headers|cookies|authorization|cookie/i.test(responseText)) return "headers, cookies, or authorization returned";
  if (/session/i.test(responseText)) return "session data returned";
  if (/stack|error/i.test(responseText)) return "stack trace or verbose error returned";
  if (/\.\.\./.test(responseText)) return "full object spread into response";

  return "internal config or private data returned";
}

function detectBrowserRuntimeConfig(file: ClassifiedFile): PublicExposureRisk[] {
  if (!isSupportedCodeFile(file) && !/\.html?$/i.test(file.fileName)) {
    return [];
  }

  const risks: PublicExposureRisk[] = [];
  const runtimeConfigRe =
    /\b(?:window\.__ENV__|window\.__CONFIG__|window\.__APP_CONFIG__|__NEXT_DATA__)\s*=\s*([\s\S]{0,900})/gi;

  for (const match of file.content.matchAll(runtimeConfigRe)) {
    const index = match.index ?? 0;
    const value = match[1] ?? "";

    if (!hasSensitiveRuntimeConfig(value)) {
      continue;
    }

    risks.push(
      createRisk(file, {
        confidence: "high",
        severity: /process\.env|SECRET|TOKEN|PASSWORD|PRIVATE|SERVICE_ROLE/i.test(value)
          ? "critical"
          : "high",
        line: lineForIndex(file.content, index),
        surfaceType: "browser-runtime-config",
        exposureType: "runtime client configuration",
        sensitiveSignal: /\.\.\.(?:config|serverConfig|process\.env)/i.test(value)
          ? "full server config/env spread into browser runtime config"
          : "secret/internal data embedded into browser runtime config",
        problem:
          "Browser-visible runtime configuration includes sensitive, internal, private, or server-only data.",
        evidence: [lineText(file.content, lineForIndex(file.content, index))],
        recommendation:
          "Generate client runtime config from a strict allowlist of safe public fields and never spread server config, env, session, headers, or secrets into browser code.",
      }),
    );
  }

  if (/<script[\s\S]{0,800}process\.env[\s\S]{0,800}<\/script>/i.test(file.content)) {
    const index = file.content.search(/process\.env/i);

    risks.push(
      createRisk(file, {
        confidence: "high",
        severity: "critical",
        line: lineForIndex(file.content, index),
        surfaceType: "inline-browser-script",
        exposureType: "inline env disclosure",
        sensitiveSignal: "inline script embeds process.env",
        problem:
          "An inline browser script embeds server environment data into a public/client-reachable document.",
        evidence: [lineText(file.content, lineForIndex(file.content, index))],
        recommendation:
          "Remove server environment data from inline browser scripts and expose only safe public allowlisted config.",
      }),
    );
  }

  return risks;
}

function hasSensitiveRuntimeConfig(value: string): boolean {
  return (
    /\.\.\.(?:config|serverConfig|runtimeConfig|process\.env|session|headers|cookies)/i.test(value) ||
    /\b(?:SECRET|TOKEN|PASSWORD|PRIVATE_KEY|SERVICE_ROLE|DATABASE_URL|DB_URL|WEBHOOK_SECRET|SIGNING_SECRET|CLIENT_SECRET|API_SECRET|GITHUB_TOKEN|STRIPE_SECRET|SMTP_PASSWORD)\b/i.test(value) ||
    /\b(?:tenantId|projectId|repositoryId|installationId|internalApi|adminEndpoint|privateSettings|providerTokens?)\b/i.test(value)
  );
}

function isClientReachableCode(file: ClassifiedFile): boolean {
  return (
    /^\s*["']use client["'];?/m.test(file.content) ||
    (isPublicStaticPath(file) && /\.(?:js|jsx|ts|tsx|mjs)$/i.test(file.fileName))
  );
}

function detectClientServerImportExposure(
  file: ClassifiedFile,
  projectFiles?: readonly ClassifiedFile[],
): PublicExposureRisk[] {
  if (!isClientReachableCode(file)) return [];

  const risks: PublicExposureRisk[] = [];
  const importRe = /import\s+(?:[^"']+from\s+)?["']([^"']+)["']/gi;

  for (const match of file.content.matchAll(importRe)) {
    const specifier = match[1] ?? "";
    const index = match.index ?? 0;
    const suspiciousSpecifier =
      /(?:server|secret|admin|internal|private|service-role|serviceRole|server-only|config\/server|server-config|secret-config)/i.test(
        specifier,
      );
    const importedFile = projectFiles?.find((candidate) =>
      importMayResolveTo(file, candidate, specifier),
    );
    const importedSecret =
      importedFile &&
      /\bprocess\.env\.[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PRIVATE|SERVICE_ROLE|DATABASE_URL|DB_URL|API_KEY|GITHUB_TOKEN|STRIPE_SECRET)\b/i.test(
        importedFile.content,
      );

    if (!suspiciousSpecifier && !importedSecret) {
      continue;
    }

    risks.push(
      createRisk(file, {
        confidence: importedSecret ? "high" : "medium",
        severity: importedSecret ? "critical" : "high",
        line: lineForIndex(file.content, index),
        surfaceType: "client-bundle-import",
        exposureType: "server-only module imported into client code",
        sensitiveSignal: importedSecret
          ? "client import reaches module reading server-only environment"
          : "client import references server/internal/admin/secret module",
        problem:
          "Client-reachable code imports a server-only, secret, admin, or internal module that can expose privileged configuration or implementation details in the browser bundle.",
        evidence: [
          lineText(file.content, lineForIndex(file.content, index)),
          importedFile ? `resolved import: ${importedFile.path}` : `import specifier: ${specifier}`,
        ],
        recommendation:
          "Keep server-only config and privileged modules behind server boundaries and import only safe public config from client components or bundles.",
      }),
    );
  }

  if (
    isPublicStaticPath(file) &&
    /\b(?:adminRoutes|internalApiRoutes|serverConfig|privateSettings|process\.env\.[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|KEY))\b/i.test(
      file.content,
    )
  ) {
    const index = file.content.search(/adminRoutes|internalApiRoutes|serverConfig|privateSettings|process\.env/i);

    risks.push(
      createRisk(file, {
        confidence: "high",
        severity: "high",
        line: lineForIndex(file.content, index),
        surfaceType: "client-bundle",
        exposureType: "internal client bundle data",
        sensitiveSignal: "client bundle contains server-only admin/internal route map or config",
        problem:
          "A public client bundle includes server-only admin/internal configuration or implementation details.",
        evidence: [lineText(file.content, lineForIndex(file.content, index))],
        recommendation:
          "Remove server-only admin/internal config from client bundles and expose only safe public configuration.",
      }),
    );
  }

  return risks;
}

function importMayResolveTo(
  importingFile: ClassifiedFile,
  candidate: ClassifiedFile,
  specifier: string,
): boolean {
  if (!specifier.startsWith(".")) {
    return normalizedLowerPath(candidate).includes(specifier.replace(/^@\/?/, "").toLowerCase());
  }

  const importingDir = normalizedPath(importingFile)
    .split("/")
    .slice(0, -1)
    .join("/");
  const parts = `${importingDir}/${specifier}`.split("/");
  const normalizedParts: string[] = [];

  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") normalizedParts.pop();
    else normalizedParts.push(part);
  }

  const normalizedSpecifier = normalizedParts.join("/").replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/, "");
  const candidatePath = normalizedPath(candidate).replace(/\.(ts|tsx|js|jsx|mjs|cjs)$/, "");

  return candidatePath === normalizedSpecifier || candidatePath.endsWith(`${normalizedSpecifier}/index`);
}

function dedupeRisks(risks: PublicExposureRisk[]): PublicExposureRisk[] {
  const seen = new Set<string>();
  const output: PublicExposureRisk[] = [];

  for (const risk of risks) {
    const key = [
      risk.surface,
      risk.surfaceType,
      risk.exposureType,
      risk.sensitiveSignal,
      risk.line,
    ].join("::");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(risk);
  }

  return output;
}

function riskToFinding(risk: PublicExposureRisk): AuditV2DetectionResult {
  return {
    status: risk.status ?? "found",
    patternId: "P02-V2",
    severity: risk.severity,
    line: Math.max(1, risk.line),
    confidence: risk.confidence,
    evidence: [
      `ruleId: ${P02_EXTERNAL_RULE_ID}`,
      "title: Sensitive data is exposed through a public or client-reachable surface",
      `surface: ${risk.surface}`,
      `surfaceType: ${risk.surfaceType}`,
      `exposureType: ${risk.exposureType}`,
      `sensitiveSignal: ${risk.sensitiveSignal}`,
      `problem: ${risk.problem}`,
      ...risk.evidence.map((entry) => `evidence: ${entry}`),
      `severity: ${risk.severity}`,
      `confidence: ${risk.confidence}`,
      `recommendation: ${risk.recommendation}`,
    ].join("\n"),
  };
}

export const nextPublicLeakV2Detector: AuditV2PatternDetector = {
  patternId: "P02-V2",

  detect(
    file: ClassifiedFile,
    projectFiles?: readonly ClassifiedFile[],
  ): AuditV2DetectionResult[] {
    if (!hasApplicableRole(file)) {
      return [];
    }

    if (shouldSkipNonRuntimeFile(file)) {
      return [];
    }

    const risks: PublicExposureRisk[] = [];

    if (isEnvironmentFile(file)) {
      risks.push(...detectEnvironmentAssignments(file));
    }

    risks.push(...classifyPublicStaticFile(file));
    risks.push(...detectPublicSourceMapConfig(file));
    risks.push(...detectBuildCopyExposure(file));

    const routeRisk = findSensitiveRouteReturn(file, projectFiles);
    if (routeRisk) risks.push(routeRisk);

    if (isSupportedCodeFile(file)) {
      risks.push(...detectCodeEnvironmentAccess(file));
      risks.push(...detectBrowserRuntimeConfig(file));
      risks.push(...detectClientServerImportExposure(file, projectFiles));
    }

    return dedupeRisks(risks).map(riskToFinding);
  },
};
