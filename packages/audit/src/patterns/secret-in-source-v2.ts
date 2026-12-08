import type { ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import { redactSecret } from "@procli/shared/redaction";

const EXTERNAL_RULE_ID = "SEC-SECRETS-SOURCE-001";
const TITLE = "Hardcoded secret is present in source";
const PROBLEM =
  "A literal secret value is committed in source code instead of being loaded from a secret manager or environment variable.";
const RECOMMENDATION =
  "Revoke and rotate the exposed secret, remove it from source history, and load it from a secret manager or environment variable at runtime.";

type SecretSignal =
  | "provider-specific prefix"
  | "private key block"
  | "credential URI"
  | "sensitive assignment"
  | "authorization header literal"
  | "service account JSON"
  | "cloud credential object"
  | "registry token"
  | "CI/IaC secret literal"
  | "base64 or hex key material"
  | "manual-review entropy";

type SecretCandidate = {
  line: number;
  startIndex: number;
  endIndex: number;
  value: string;
  secretType: string;
  secretSignal: SecretSignal;
  context: string;
  evidence: string[];
  severity: "critical" | "high" | "warning" | "info";
  confidence: "high" | "medium" | "low";
};

type KnownSecretPattern = {
  secretType: string;
  regex: RegExp;
  severity: SecretCandidate["severity"];
  confidence: SecretCandidate["confidence"];
  signal?: SecretSignal;
  contextRequired?: RegExp;
};

const SUPPORTED_TEXT_PATH_RE =
  /(?:^|\/)(?:Dockerfile|docker-compose(?:\.[^.]+)?\.ya?ml|\.npmrc|\.pypirc|\.netrc|config\.json)$|(?:\.(?:ts|tsx|js|jsx|mjs|cjs|py|rb|php|java|cs|go|rs|ya?ml|json|toml|ini|xml|env|tf|tfvars|prisma|sh|bash|zsh|ps1|properties|conf|config|rc|npmrc|pypirc|netrc|dockerfile|lock)|\/\.env(?:\.[^\/]+)?|^\.env(?:\.[^\/]+)?$)/i;

const UNSUPPORTED_BINARY_PATH_RE =
  /\.(?:png|jpe?g|gif|webp|ico|pdf|zip|gz|tgz|tar|woff2?|ttf|eot|mp4|mov|avi|wasm)$/i;

const LOCK_FILE_RE =
  /(?:^|\/)(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock)$/i;

const SAFE_PATH_RE =
  /^(?:docs?|documentation|examples?)(?:\/|$)|(?:^|\/)(?:tests?|__tests__|fixtures?|mocks?|snapshots?|storybook|migrations?|seeds?)(?:\/|$)|\.(?:test|spec|fixture|mock|stories)\.[cm]?[jt]sx?$/i;

const GENERATED_PATH_RE =
  /(?:^|\/)(?:generated|__generated__|dist|build|coverage|\.next|out)(?:\/|$)|(?:^|\/)[^\/]*(?:generated|autogen)[^\/]*\.(?:ts|js|json)$/i;

const ENV_TEMPLATE_PATH_RE =
  /(?:^|\/)\.env\.(?:example|sample|template|schema)$|(?:^|\/)env\.(?:example|sample|template|schema)$/i;

const DETECTOR_PATTERN_CONTEXT_RE =
  /\b(?:regex|regexp|pattern|signature|matcher|scanner|detector|secretPattern|KNOWN_SECRET_PATTERNS)\b/i;

const SECRET_MANAGER_REFERENCE_RE =
  /\b(?:process\.env|import\.meta\.env|Deno\.env\.get|env\(|os\.environ|System\.getenv|getenv\(|\$\{\{\s*secrets\.|aws\s*secrets?\s*manager|secretsmanager|secretmanager|secret\s*manager|vault|key\s*vault|keyvault|ssm|getParameter|parameter\s*store|doppler|1password|op:\/\/|gcloud\s+secrets|az\s+keyvault)\b/i;

const SENSITIVE_NAME_RE =
  /(?:api[_-]?key|apikey|apiSecret|api[_-]?secret|secret|token|password|passwd|passphrase|private[_-]?key|client[_-]?secret|signing[_-]?secret|signing[_-]?key|webhook[_-]?secret|jwt[_-]?secret|session[_-]?secret|cookie[_-]?secret|csrf[_-]?secret|encryption[_-]?key|hmac[_-]?secret|service[_-]?role|connection[_-]?string|database[_-]?url|db[_-]?password|smtp[_-]?password|auth[_-]?token|bearer[_-]?token|credential|deploy[_-]?token|access[_-]?key|secret_key_base|app[_-]?key|accountKey|AccountKey)/i;

const WEAK_SECRET_CONTEXT_RE =
  /(?:credential|auth|bearer|access|provider|integration|opaque|license|encrypted|cipher|keyMaterial|secretCandidate)/i;

const PUBLIC_IDENTIFIER_CONTEXT_RE =
  /(?:publishable|public|client[_-]?id|site[_-]?key|analytics|measurement|NEXT_PUBLIC|PUBLIC_|api[_-]?url|base[_-]?url|sentry[_-]?dsn)/i;

const PRIVATE_KEY_BLOCK_RE =
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----[\s\S]{20,}?-----END (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----|-----BEGIN PGP PRIVATE KEY BLOCK-----[\s\S]{20,}?-----END PGP PRIVATE KEY BLOCK-----/g;

const CREDENTIAL_URI_RE =
  /\b(?:(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis(?:s)?|mssql|sqlserver|oracle):\/\/[^\s'"`<>]+|https?:\/\/[^\s:@\/'"`<>]+:[^\s@\/'"`<>]+@[^\s'"`<>]+)/gi;

const AUTH_HEADER_RE =
  /\bAuthorization\b\s*[:=]\s*["']?(?:Bearer|Basic)\s+([A-Za-z0-9+/_=.:_-]{12,})["']?/gi;

const AZURE_CONNECTION_STRING_RE =
  /\bDefaultEndpointsProtocol=https;AccountName=[A-Za-z0-9_-]+;AccountKey=([A-Za-z0-9+/=]{32,});EndpointSuffix=[A-Za-z0-9._-]+\b/gi;

const KNOWN_SECRET_PATTERNS: KnownSecretPattern[] = [
  {
    secretType: "Stripe secret key",
    regex: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9_]{16,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "OpenAI or compatible LLM API key",
    regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "Anthropic API key",
    regex: /\bsk-ant-api\d{2}-[A-Za-z0-9_-]{20,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "Groq API key",
    regex: /\bgsk_[A-Za-z0-9]{20,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "GitHub token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "GitHub fine-grained token",
    regex: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "GitLab token",
    regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/g,
    severity: "high",
    confidence: "high",
  },
  {
    secretType: "Slack token",
    regex: /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "SendGrid API key",
    regex: /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b/g,
    severity: "critical",
    confidence: "high",
  },
  {
    secretType: "AWS access key ID",
    regex: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
    severity: "high",
    confidence: "high",
  },
  {
    secretType: "npm registry token",
    regex: /\bnpm_[A-Za-z0-9]{20,}\b/g,
    severity: "critical",
    confidence: "high",
    signal: "registry token",
  },
  {
    secretType: "Discord bot token",
    regex: /\b[A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{27,}\b/g,
    severity: "high",
    confidence: "high",
    contextRequired: /\b(?:discord|bot|DISCORD_TOKEN|Authorization)\b/i,
  },
  {
    secretType: "JWT or service-role token",
    regex: /\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    severity: "critical",
    confidence: "medium",
    contextRequired:
      /\b(?:jwt|session|auth|bearer|token|service[_-]?role|supabase|authorization)\b/i,
  },
];

function findKnownSecretPattern(value: string): KnownSecretPattern | undefined {
  return KNOWN_SECRET_PATTERNS.find((pattern) => {
    const flags = pattern.regex.flags.replace("g", "");
    return new RegExp(pattern.regex.source, flags).test(value);
  });
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/^\.\/+/, "");
}

function isSupportedTextPath(path: string): boolean {
  const normalized = normalizePath(path);

  if (UNSUPPORTED_BINARY_PATH_RE.test(normalized)) {
    return false;
  }

  return SUPPORTED_TEXT_PATH_RE.test(normalized);
}

function isSafeContextPath(path: string): boolean {
  const normalized = normalizePath(path);
  return (
    SAFE_PATH_RE.test(normalized) ||
    GENERATED_PATH_RE.test(normalized) ||
    ENV_TEMPLATE_PATH_RE.test(normalized)
  );
}

function isLineComment(line: string): boolean {
  return /^\s*(?:\/\/|#|--|;|\*)/.test(line);
}

function lineNumberAt(source: string, index: number): number {
  let line = 1;

  for (let cursor = 0; cursor < index; cursor += 1) {
    if (source[cursor] === "\n") {
      line += 1;
    }
  }

  return line;
}

function maskComments(source: string): string {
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
        state = "line-comment";
        continue;
      }

      if (char === "/" && next === "*") {
        output += "  ";
        index += 2;
        state = "block-comment";
        continue;
      }

      if (char === "'") {
        output += char;
        index += 1;
        state = "single-quote";
        escaped = false;
        continue;
      }

      if (char === '"') {
        output += char;
        index += 1;
        state = "double-quote";
        escaped = false;
        continue;
      }

      if (char === "`") {
        output += char;
        index += 1;
        state = "template";
        escaped = false;
        continue;
      }

      output += char;
      index += 1;
      continue;
    }

    if (state === "line-comment") {
      output += char === "\n" ? "\n" : " ";
      if (char === "\n") state = "code";
      index += 1;
      continue;
    }

    if (state === "block-comment") {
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

    output += char;

    if (escaped) {
      escaped = false;
      index += 1;
      continue;
    }

    if (char === "\\") {
      escaped = true;
      index += 1;
      continue;
    }

    if (
      (state === "single-quote" && char === "'") ||
      (state === "double-quote" && char === '"') ||
      (state === "template" && char === "`")
    ) {
      state = "code";
    }

    index += 1;
  }

  return output;
}

function lineBoundsAt(source: string, index: number): { start: number; end: number } {
  const start = source.lastIndexOf("\n", Math.max(0, index - 1)) + 1;
  const nextBreak = source.indexOf("\n", index);
  return {
    start,
    end: nextBreak === -1 ? source.length : nextBreak,
  };
}

function lineTextAt(source: string, index: number): string {
  const bounds = lineBoundsAt(source, index);
  return source.slice(bounds.start, bounds.end).trim();
}

function contextWindowAt(source: string, index: number, radius = 2): string {
  const lines = source.split(/\r?\n/);
  const line = lineNumberAt(source, index) - 1;
  const start = Math.max(0, line - radius);
  const end = Math.min(lines.length, line + radius + 1);
  return lines.slice(start, end).join("\n");
}

function hasCredibleKeyMaterial(value: string): boolean {
  const material = value
    .replace(/-----[^-]+-----/g, "")
    .replace(/\\n/g, "\n")
    .replace(/\s+/g, "");

  if (material.length < 24) {
    return false;
  }

  if (/^(?:x+|0+|-+|\.+|_+|A+|a+)$/i.test(material)) {
    return false;
  }

  return /[A-Za-z]/.test(material) && /[0-9+/=]/.test(material);
}

function isReferenceOnly(value: string): boolean {
  const trimmed = value.trim();

  if (SECRET_MANAGER_REFERENCE_RE.test(trimmed)) {
    return true;
  }

  return (
    /^\$\{?[A-Z0-9_]+\}?$/.test(trimmed) ||
    /^%\w+%$/.test(trimmed) ||
    /^\$\{\{\s*secrets\.[A-Z0-9_]+\s*\}\}$/i.test(trimmed)
  );
}

// An UPPER_SNAKE_CASE token is an environment-variable *name*, not a secret
// value (e.g. the argument of `present("CLERK_SECRET_KEY")`). Real credentials
// are high-entropy strings, never underscore-separated all-caps identifiers.
function isEnvVarNameReference(value: string): boolean {
  return /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(value.trim().replace(/^["'`]|["'`]$/g, ""));
}

function isObviousPlaceholder(value: string): boolean {
  const normalized = value
    .trim()
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\\n/g, "")
    .trim();

  if (normalized.length === 0) {
    return true;
  }

  if (/^(?:null|undefined|nil|none|todo|tbd|n\/a)$/i.test(normalized)) {
    return true;
  }

  if (
    /^(?:your[-_ ]?(?:api[-_ ]?)?(?:key|token|secret|password)|replace[-_ ]?me|change[-_ ]?me|changeme|example|sample|dummy|fake|test|password|secret|token|from[-_ ]?real[-_ ]?env[-_ ]?only|from[-_ ]?(?:runtime|env)[-_ ]?only|runtime[-_ ]?only|env[-_ ]?only|xxx+|redacted|masked|<[^>]*(?:secret|token|key|password)[^>]*>)$/i.test(
      normalized,
    )
  ) {
    return true;
  }

  if (
    /(?:your[-_ ]?(?:api[-_ ]?)?(?:key|token|secret|password)|replace[-_ ]?me|change[-_ ]?me|placeholder|dummy|fake|example|redacted|masked|do[-_ ]?not[-_ ]?use|not[-_ ]?(?:a[-_ ]?)?real|donotuse|\*{3,})/i.test(
      normalized,
    )
  ) {
    return true;
  }

  // Self-labeled test/e2e fixture values (e.g. Playwright/Vitest webServer env)
  // such as `sk_test_e2e_secret_that_is_long_enough`. These phrases never occur
  // in real credentials, and the separator-delimited `e2e` cannot appear inside a
  // real high-entropy secret (which is alphanumeric with no underscores).
  if (
    /(?:that[-_]?is[-_]?long[-_]?enough|long[-_]?enough[-_]?(?:to[-_]?pass|for[-_]?tests?)|(?:^|[-_])e2e(?:[-_]|$)|(?:^|[-_])(?:throwaway|for[-_]?ci)(?:[-_]|$))/i.test(
      normalized,
    )
  ) {
    return true;
  }

  if (/^(?:x+|0+|1+|a+|A+|-+|_+|\.+|\*+)$/.test(normalized)) {
    return true;
  }

  if (/^(?:1234567890|0123456789|abcdef|ABCDEF)+$/.test(normalized)) {
    return true;
  }

  return false;
}

function isProbablyFakeProviderValue(value: string): boolean {
  const withoutPrefix = value
    .replace(/^(?:sk|rk)_(?:live|test)_/i, "")
    .replace(/^sk-(?:proj-)?/i, "")
    .replace(/^sk-ant-api\d{2}-/i, "")
    .replace(/^gsk_/i, "")
    .replace(/^(?:ghp|gho|ghu|ghs|ghr)_/i, "")
    .replace(/^github_pat_/i, "")
    .replace(/^npm_/i, "")
    .replace(/^xox[baprs]-/i, "")
    .replace(/^SG\./i, "")
    .replace(/\./g, "");

  return isObviousPlaceholder(withoutPrefix) || characterDiversity(withoutPrefix) < 6;
}

function characterDiversity(value: string): number {
  return new Set(value.replace(/[^A-Za-z0-9]/g, "").split("")).size;
}

function entropy(value: string): number {
  const counts = new Map<string, number>();

  for (const char of value) {
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }

  let result = 0;
  for (const count of counts.values()) {
    const probability = count / value.length;
    result -= probability * Math.log2(probability);
  }

  return result;
}

function isHighEntropyLike(value: string): boolean {
  const normalized = value.trim();

  if (normalized.length < 24) {
    return false;
  }

  if (!/^[A-Za-z0-9+/_=.:@-]+$/.test(normalized)) {
    return false;
  }

  if (!/[A-Za-z]/.test(normalized) || !/[0-9]/.test(normalized)) {
    return false;
  }

  return entropy(normalized) >= 3.25 && characterDiversity(normalized) >= 8;
}

function isBase64OrHexKeyMaterial(value: string): boolean {
  const normalized = value.trim();

  return (
    (/^[A-Fa-f0-9]{32,}$/.test(normalized) &&
      characterDiversity(normalized) >= 8) ||
    (/^[A-Za-z0-9+/]{32,}={0,2}$/.test(normalized) &&
      entropy(normalized) >= 3.5)
  );
}

function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME_RE.test(name);
}

function hasWeakSecretContext(name: string): boolean {
  return WEAK_SECRET_CONTEXT_RE.test(name);
}

function isPublicIdentifierContext(context: string, value: string): boolean {
  if (/^pk_(?:live|test)_/i.test(value)) {
    return true;
  }

  if (/^AIza[0-9A-Za-z_-]{20,}$/.test(value)) {
    return /firebaseConfig|site[_-]?key|browser|client|public/i.test(context);
  }

  if (/^https?:\/\//i.test(value) && !/:[^/@]+@/.test(value)) {
    return true;
  }

  return PUBLIC_IDENTIFIER_CONTEXT_RE.test(context) && !SENSITIVE_NAME_RE.test(context);
}

function identifierTokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .split(/[^A-Za-z0-9]+/)
    .map((token) => token.toLowerCase())
    .filter(Boolean);
}

function hasPublicNameSemantics(name: string): boolean {
  const tokens = identifierTokens(name);

  if (
    tokens.some((token) =>
      /^(?:public|publishable|anon|site|analytics|measurement)$/.test(token),
    )
  ) {
    return true;
  }

  return tokens.some(
    (token, index) => token === "client" && tokens[index + 1] === "id",
  );
}

function stripOuterQuotes(value: string): string {
  const trimmed = value.trim().replace(/[,;]+$/, "").trim();

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1);
  }

  return trimmed;
}

function extractStaticStringParts(expression: string): string[] | null {
  const parts: string[] = [];
  let index = 0;

  while (index < expression.length) {
    while (/\s/.test(expression[index] ?? "")) index += 1;

    const quote = expression[index];
    if (quote !== "'" && quote !== '"' && quote !== "`") return null;

    index += 1;
    let value = "";
    let closed = false;

    while (index < expression.length) {
      const char = expression[index] ?? "";

      if (char === "\\") {
        const next = expression[index + 1];
        if (next === undefined) return null;
        value += next === "n" ? "\n" : next;
        index += 2;
        continue;
      }

      if (quote === "`" && char === "$" && expression[index + 1] === "{") {
        return null;
      }

      if (char === quote) {
        closed = true;
        index += 1;
        break;
      }

      value += char;
      index += 1;
    }

    if (!closed) return null;
    parts.push(value);

    while (/\s/.test(expression[index] ?? "")) index += 1;
    if (index >= expression.length || /[,;}]$/.test(expression.slice(index).trim())) {
      break;
    }
    if (expression[index] !== "+") return null;
    index += 1;
  }

  return parts.length > 0 ? parts : null;
}

function extractLiteralValue(expression: string): string | null {
  let trimmed = expression.trim();

  if (!trimmed) return null;
  if (isReferenceOnly(trimmed)) return null;

  trimmed = trimmed
    .replace(/\s+#.*$/, "")
    .replace(/\s+\/\/.*$/, "")
    .replace(/[,;]+$/, "")
    .trim();

  const concatenated = extractStaticStringParts(trimmed);
  if (concatenated) {
    return concatenated.join("");
  }

  const bufferMatch = trimmed.match(/Buffer\.from\(\s*["'`]([^"'`]+)["'`]/);
  if (bufferMatch) {
    return bufferMatch[1] ?? null;
  }

  const quotedMatch = trimmed.match(/^["'`]([\s\S]*?)["'`]$/);
  if (quotedMatch) {
    return quotedMatch[1] ?? null;
  }

  const inlineQuotedMatch = trimmed.match(/["'`]([^"'`]{4,})["'`]/);
  if (inlineQuotedMatch) {
    return inlineQuotedMatch[1] ?? null;
  }

  if (/^[^\s#]+$/.test(trimmed)) {
    // A bare identifier, member access, or call expression is a runtime value,
    // not a hardcoded literal (e.g. `result.apiKey`, `githubToken`,
    // `present("X")`). Only quoted/base64 literals reaching the branches above
    // are real secret material.
    if (
      /^[A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*|\s*\([^)]*\))*$/.test(trimmed)
    ) {
      return null;
    }
    return stripOuterQuotes(trimmed);
  }

  return null;
}

function isBareConfigSecretPath(path: string): boolean {
  return /(?:^|\/)(?:Dockerfile|\.pypirc|\.netrc|\.npmrc|docker-compose(?:\.[^.]+)?\.ya?ml)$|(?:^|\/)\.env(?:\.[^\/]+)?$/i.test(
    normalizePath(path),
  );
}

function extractBareConfigSecretValue(expression: string): string | null {
  const trimmed = expression
    .trim()
    .replace(/\s+#.*$/, "")
    .replace(/\s+\/\/.*$/, "")
    .replace(/[,;]+$/, "")
    .trim();

  if (
    !trimmed ||
    isReferenceOnly(trimmed) ||
    isObviousPlaceholder(trimmed) ||
    isEnvVarNameReference(trimmed)
  ) {
    return null;
  }

  if (!/^[A-Za-z0-9+/_=.:@-]{10,}$/.test(trimmed)) {
    return null;
  }

  if (
    findKnownSecretPattern(trimmed) ||
    isCredentialUri(trimmed) ||
    isHighEntropyLike(trimmed) ||
    isBase64OrHexKeyMaterial(trimmed)
  ) {
    return trimmed;
  }

  return null;
}

function redactLine(line: string, value: string): string {
  const trimmed = line.trim();
  if (!value) return trimmed;

  const directlyRedacted = trimmed.split(value).join(redactSecret(value));
  if (directlyRedacted !== trimmed) {
    return directlyRedacted;
  }

  return directlyRedacted.replace(
    /(["'`])([^"'`]{8,})\1/g,
    (_match, quote: string, literal: string) =>
      `${quote}${redactSecret(literal)}${quote}`,
  );
}

function redactedPreview(value: string): string {
  return redactSecret(value);
}

function baseEvidence(
  sourceLine: string,
  value: string,
  evidence: string[],
): string[] {
  return [
    ...evidence,
    `source line: ${redactLine(sourceLine, value)}`,
    "value is a literal and not an environment or secret-manager reference",
  ];
}

function buildCandidate(input: {
  source: string;
  startIndex: number;
  endIndex: number;
  value: string;
  secretType: string;
  secretSignal: SecretSignal;
  context: string;
  evidence: string[];
  severity: SecretCandidate["severity"];
  confidence: SecretCandidate["confidence"];
}): SecretCandidate {
  const lineText = lineTextAt(input.source, input.startIndex);

  return {
    line: lineNumberAt(input.source, input.startIndex),
    startIndex: input.startIndex,
    endIndex: input.endIndex,
    value: input.value,
    secretType: input.secretType,
    secretSignal: input.secretSignal,
    context: input.context,
    evidence: baseEvidence(lineText, input.value, input.evidence),
    severity: input.severity,
    confidence: input.confidence,
  };
}

function isCredentialUri(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.password.length > 0;
  } catch {
    return /:\/\/[^:\s\/]+:[^@\s]+@/.test(value);
  }
}

function credentialUriPassword(value: string): string {
  try {
    return new URL(value).password;
  } catch {
    return value.match(/:\/\/[^:\s\/]+:([^@\s]+)@/)?.[1] ?? "";
  }
}

function credentialUriType(value: string): string {
  if (/^redis/i.test(value)) return "Redis connection string";
  if (/^mongodb/i.test(value)) return "MongoDB connection string";
  if (/^mysql/i.test(value)) return "MySQL connection string";
  if (/^postgres/i.test(value)) return "database URL";
  if (/^https?:/i.test(value)) return "Basic Auth URL";
  return "credential URI";
}

function providerTypeForContext(pattern: KnownSecretPattern, context: string): string {
  if (/clerk/i.test(context) && /^Stripe/.test(pattern.secretType)) {
    return "Clerk secret key";
  }

  if (/supabase|service[_-]?role/i.test(context) && /JWT/.test(pattern.secretType)) {
    return "Supabase service_role key";
  }

  return pattern.secretType;
}

function detectKnownSecrets(source: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];

  for (const pattern of KNOWN_SECRET_PATTERNS) {
    const regex = new RegExp(pattern.regex.source, pattern.regex.flags);

    for (const match of source.matchAll(regex)) {
      const value = match[0];
      const startIndex = match.index ?? 0;
      const context = contextWindowAt(source, startIndex);
      const sourceLine = lineTextAt(source, startIndex);

      if (!value || isObviousPlaceholder(value)) continue;
      if (pattern.contextRequired && !pattern.contextRequired.test(context)) {
        continue;
      }
      if (
        isLineComment(sourceLine) &&
        (isProbablyFakeProviderValue(value) ||
          /example|sample|dummy|fake/i.test(context))
      ) {
        continue;
      }
      if (DETECTOR_PATTERN_CONTEXT_RE.test(context) && /[_\[\]\{\}\\]/.test(sourceLine)) {
        continue;
      }

      const isAwsPair =
        pattern.secretType === "AWS access key ID" &&
        /AWS_SECRET_ACCESS_KEY|aws_secret_access_key|secretAccessKey/i.test(
          source,
        );
      const isSampleJwt =
        /JWT/.test(pattern.secretType) && /sample|example|demo/i.test(context);

      candidates.push(
        buildCandidate({
          source,
          startIndex,
          endIndex: startIndex + value.length,
          value,
          secretType: providerTypeForContext(pattern, context),
          secretSignal: pattern.signal ?? "provider-specific prefix",
          context: sourceLine,
          evidence: [
            `literal value matches ${pattern.secretType}`,
            isAwsPair
              ? "matching AWS secret access key context appears in the same file"
              : isSampleJwt
                ? "JWT-like value appears in sample/example context and requires review"
              : "provider-specific credential format is present",
          ],
          severity: isAwsPair
            ? "critical"
            : isSampleJwt
              ? "warning"
              : pattern.severity,
          confidence: isAwsPair ? "high" : isSampleJwt ? "low" : pattern.confidence,
        }),
      );
    }
  }

  return candidates;
}

function detectPrivateKeys(source: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];

  for (const match of source.matchAll(PRIVATE_KEY_BLOCK_RE)) {
    const value = match[0];
    const startIndex = match.index ?? 0;

    if (!value || !hasCredibleKeyMaterial(value)) continue;
    if (isObviousPlaceholder(value)) continue;

    const isPgp = /PGP PRIVATE KEY BLOCK/.test(value);
    const isOpenSsh = /OPENSSH PRIVATE KEY/.test(value);

    candidates.push(
      buildCandidate({
        source,
        startIndex,
        endIndex: startIndex + value.length,
        value,
        secretType: isPgp
          ? "PGP private key"
          : isOpenSsh
            ? "OpenSSH private key"
            : "private key material",
        secretSignal: "private key block",
        context: "private key PEM block",
        evidence: [
          "private key block delimiters are present",
          "private key block contains non-placeholder key material",
        ],
        severity: "critical",
        confidence: "high",
      }),
    );
  }

  return candidates;
}

function detectCredentialUris(source: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];
  const regex = new RegExp(CREDENTIAL_URI_RE.source, CREDENTIAL_URI_RE.flags);

  for (const match of source.matchAll(regex)) {
    const value = match[0];
    const startIndex = match.index ?? 0;

    if (!value || !isCredentialUri(value)) continue;
    if (isReferenceOnly(value) || isObviousPlaceholder(credentialUriPassword(value))) {
      continue;
    }

    candidates.push(
      buildCandidate({
        source,
        startIndex,
        endIndex: startIndex + value.length,
        value,
        secretType: credentialUriType(value),
        secretSignal: "credential URI",
        context: lineTextAt(source, startIndex),
        evidence: [
          "credential-bearing URI includes a username and password",
          "connection string is a literal source value",
        ],
        severity: /localhost|127\.0\.0\.1|\[::1\]/i.test(value)
          ? "warning"
          : "critical",
        confidence: "high",
      }),
    );
  }

  return candidates;
}

function detectAuthorizationHeaders(source: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];
  const regex = new RegExp(AUTH_HEADER_RE.source, AUTH_HEADER_RE.flags);

  for (const match of source.matchAll(regex)) {
    const value = match[1] ?? "";
    const startIndex = (match.index ?? 0) + match[0].indexOf(value);

    if (!value || isObviousPlaceholder(value) || isReferenceOnly(value)) {
      continue;
    }

    candidates.push(
      buildCandidate({
        source,
        startIndex,
        endIndex: startIndex + value.length,
        value,
        secretType: /Basic/i.test(match[0])
          ? "Authorization Basic credential"
          : "Authorization Bearer token",
        secretSignal: "authorization header literal",
        context: lineTextAt(source, startIndex),
        evidence: [
          "Authorization header contains a literal credential",
          "header value is not read from an environment variable or secret manager",
        ],
        severity: "critical",
        confidence: "high",
      }),
    );
  }

  return candidates;
}

function detectAzureConnectionStrings(source: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];
  const regex = new RegExp(
    AZURE_CONNECTION_STRING_RE.source,
    AZURE_CONNECTION_STRING_RE.flags,
  );

  for (const match of source.matchAll(regex)) {
    const value = match[0];
    const startIndex = match.index ?? 0;

    if (!value || isObviousPlaceholder(value)) continue;

    candidates.push(
      buildCandidate({
        source,
        startIndex,
        endIndex: startIndex + value.length,
        value,
        secretType: "Azure storage connection string",
        secretSignal: "cloud credential object",
        context: lineTextAt(source, startIndex),
        evidence: [
          "Azure storage connection string contains AccountKey",
          "cloud credential value is committed as a literal",
        ],
        severity: "critical",
        confidence: "high",
      }),
    );
  }

  return candidates;
}

function assignmentMatches(line: string): { name: string; expression: string }[] {
  const matches: { name: string; expression: string }[] = [];
  const patterns = [
    /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(.+)$/i,
    /\b(?:String|private\s+static\s+final\s+String|public\s+static\s+final\s+String)\s+([A-Za-z_$][\w$]*)\s*=\s*(.+)$/i,
    /^\s*\$?([A-Za-z_][\w.-]*)\s*=\s*(.+)$/i,
    /^\s*["']?([A-Za-z_][\w.-]*)["']?\s*:\s*(.+)$/i,
    /^\s*<([A-Za-z_][\w.-]*)>\s*([\s\S]+?)\s*<\/\1>\s*$/i,
    /^\s*(?:ENV|ARG)\s+([A-Za-z_][\w.-]*)[=\s]\s*(.+)$/i,
  ];

  for (const pattern of patterns) {
    const match = line.match(pattern);
    if (match?.[1] && match[2]) {
      matches.push({ name: match[1], expression: match[2] });
    }
  }

  return matches;
}

function severityForAssignment(
  name: string,
  value: string,
  sourceContext: string,
): SecretCandidate["severity"] {
  if (
    /(?:database[_-]?url|db[_-]?url|datasource)/i.test(name) &&
    /localhost|127\.0\.0\.1|\[::1\]/i.test(value)
  ) {
    return "warning";
  }

  if (
    /private[_-]?key|service[_-]?role|database[_-]?url|connection[_-]?string|jwt[_-]?secret|session[_-]?secret|cookie[_-]?secret|signing[_-]?secret|webhook[_-]?secret|client[_-]?secret|secret_key_base|app[_-]?key/i.test(
      name,
    )
  ) {
    return "critical";
  }

  if (/AWS_SECRET_ACCESS_KEY|aws_secret_access_key|AccountKey/i.test(name)) {
    return "critical";
  }

  if (/(?:Dockerfile|github\/workflows|gitlab-ci|terraform|tfvars|kind:\s*Secret|apiVersion:)/i.test(sourceContext)) {
    return "high";
  }

  return "high";
}

function signalForAssignment(
  name: string,
  value: string,
  sourceContext: string,
): SecretSignal {
  if (/registry|npm|yarn|pypi|docker|package/i.test(sourceContext)) {
    return "registry token";
  }

  if (/terraform|tfvars|github\/workflows|gitlab-ci|circleci|jenkins|Dockerfile|kind:\s*Secret|apiVersion:/i.test(sourceContext)) {
    return "CI/IaC secret literal";
  }

  if (/private[_-]?key/i.test(name)) {
    return "private key block";
  }

  if (isBase64OrHexKeyMaterial(value)) {
    return "base64 or hex key material";
  }

  return "sensitive assignment";
}

function secretTypeForAssignment(
  name: string,
  value: string,
  sourceContext: string,
): string {
  if (/AWS_SECRET_ACCESS_KEY|aws_secret_access_key/i.test(name)) {
    return "AWS secret access key";
  }
  if (/twilio/i.test(sourceContext)) return "Twilio auth token";
  if (/slack.*signing|signing.*slack/i.test(sourceContext)) return "Slack signing secret";
  if (/discord/i.test(sourceContext)) return "Discord bot token";
  if (/sendgrid/i.test(sourceContext)) return "SendGrid API key";
  if (/mailgun/i.test(sourceContext)) return "Mailgun API token";
  if (/postmark/i.test(sourceContext)) return "Postmark server token";
  if (/smtp/i.test(sourceContext)) return "SMTP password";
  if (/auth0/i.test(sourceContext)) return "Auth0 client secret";
  if (/clerk/i.test(sourceContext)) return "Clerk secret key";
  if (/oauth|oidc/i.test(sourceContext)) return "OAuth client secret";
  if (/supabase.*service[_-]?role|service[_-]?role.*supabase/i.test(sourceContext)) {
    return "Supabase service_role key";
  }
  if (/firebase|gcp|google.*service/i.test(sourceContext)) {
    return "GCP service account credential";
  }
  if (/jwt/i.test(name)) return "JWT signing secret";
  if (/session/i.test(name)) return "session secret";
  if (/cookie/i.test(name)) return "cookie secret";
  if (/csrf/i.test(name)) return "CSRF secret";
  if (/webhook/i.test(name)) return "webhook signing secret";
  if (/secret_key_base/i.test(name)) return "Rails secret_key_base";
  if (/app[_-]?key/i.test(name)) return "Laravel APP_KEY";
  if (/database[_-]?url|db[_-]?url|datasource/i.test(name)) return "database URL";
  if (/password/i.test(name)) return "password literal";
  if (/token/i.test(name)) return "token literal";
  if (/api[_-]?key|apikey/i.test(name)) return "API key";
  if (/client[_-]?secret/i.test(name)) return "client secret";
  if (/encryption|hmac/i.test(name)) return "signing or encryption secret";
  return "hardcoded credential";
}

function assignmentConfidence(
  value: string,
  sourceContext: string,
): SecretCandidate["confidence"] {
  if (findKnownSecretPattern(value)) {
    return "high";
  }

  if (/kind:\s*Secret|private_key|service_account|github\/workflows|gitlab-ci/i.test(sourceContext)) {
    return "high";
  }

  if (isBase64OrHexKeyMaterial(value) || isHighEntropyLike(value)) {
    return "medium";
  }

  return "low";
}

function isSampleReviewAssignment(name: string, value: string): boolean {
  return (
    /sample|example|demo/i.test(name) &&
    (/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/.test(
      value,
    ) ||
      isHighEntropyLike(value) ||
      isBase64OrHexKeyMaterial(value))
  );
}

function shouldReportAssignment(
  name: string,
  value: string,
  sourceContext: string,
): boolean {
  if (!value || isReferenceOnly(value) || isObviousPlaceholder(value)) {
    return false;
  }

  const hasKnownSecretFormat = Boolean(findKnownSecretPattern(value));

  if (
    (isPublicIdentifierContext(sourceContext, value) ||
      hasPublicNameSemantics(name)) &&
    !hasKnownSecretFormat &&
    !isCredentialUri(value)
  ) {
    return false;
  }

  if (isCredentialUri(value)) {
    return true;
  }

  if (hasKnownSecretFormat) {
    return true;
  }

  if (/password/i.test(name) && value.length >= 10 && !/^password\d*$/i.test(value)) {
    return true;
  }

  if (isSensitiveName(name)) {
    return (
      isHighEntropyLike(value) ||
      isBase64OrHexKeyMaterial(value) ||
      value.length >= 16 ||
      (value.length >= 8 && /[A-Za-z]/.test(value) && /[0-9]/.test(value))
    );
  }

  if (hasWeakSecretContext(name)) {
    return isHighEntropyLike(value);
  }

  return false;
}

function detectAssignments(source: string, path: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];
  const lines = source.split(/\r?\n/);
  let offset = 0;
  const pathContext = normalizePath(path);

  for (const line of lines) {
    const sourceLine = line.trim();
    const lineStart = offset;
    offset += line.length + 1;

    if (!sourceLine || (isLineComment(sourceLine) && !findKnownSecretPattern(sourceLine))) {
      continue;
    }

    for (const match of assignmentMatches(line)) {
      const sourceContext = `${pathContext}\n${contextWindowAt(source, lineStart)}`;
      const name = match.name;
      const expression = match.expression;
      const value =
        extractLiteralValue(expression) ??
        (isBareConfigSecretPath(path) && isSensitiveName(name)
          ? extractBareConfigSecretValue(expression)
          : null);

      if (!value) continue;
      if (
        /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----|-----BEGIN PGP PRIVATE KEY BLOCK-----/.test(
          value,
        )
      ) {
        continue;
      }
      const hasSensitiveContext =
        isSensitiveName(name) ||
        hasWeakSecretContext(name) ||
        /variable\s+["'][^"']*(?:secret|token|password|credential|access[_-]?key|api[_-]?key)[^"']*["']/i.test(
          sourceContext,
        );
      if (!hasSensitiveContext) continue;
      const effectiveName =
        isSensitiveName(name) || hasWeakSecretContext(name)
          ? name
          : "context_secret";
      if (!shouldReportAssignment(effectiveName, value, sourceContext)) continue;

      const expressionIndex = line.indexOf(expression);
      const valueIndexInExpression = Math.max(0, expression.indexOf(value));
      const startIndex =
        lineStart + Math.max(0, expressionIndex) + valueIndexInExpression;
      const sampleReview = isSampleReviewAssignment(name, value);
      const confidence =
        sampleReview
          ? "low"
          : !isSensitiveName(name) && hasWeakSecretContext(name)
          ? "low"
          : assignmentConfidence(value, sourceContext);

      candidates.push(
        buildCandidate({
          source,
          startIndex,
          endIndex: startIndex + value.length,
          value,
          secretType: secretTypeForAssignment(effectiveName, value, sourceContext),
          secretSignal: confidence === "low"
            ? "manual-review entropy"
            : signalForAssignment(name, value, sourceContext),
          context: `assigned to ${name}`,
          evidence: [
            `sensitive field or variable name: ${name}`,
            isHighEntropyLike(value) || isBase64OrHexKeyMaterial(value)
              ? "literal value has high-entropy credential-like material"
              : "literal value appears in a sensitive credential context",
          ],
          severity:
            confidence === "low"
              ? "warning"
              : severityForAssignment(effectiveName, value, sourceContext),
          confidence,
        }),
      );
    }
  }

  return candidates;
}

function detectBlockAssignments(source: string, path: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];
  const pathContext = normalizePath(path);
  const assignmentRe =
    /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=\s*([\s\S]*?);/g;

  for (const match of source.matchAll(assignmentRe)) {
    const name = match[1] ?? "";
    const expression = match[2] ?? "";
    const assignmentStart = match.index ?? 0;
    const sourceContext = `${pathContext}\n${contextWindowAt(
      source,
      assignmentStart,
    )}`;
    const value = extractLiteralValue(expression);

    if (!value) continue;
    if (
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----|-----BEGIN PGP PRIVATE KEY BLOCK-----/.test(
        value,
      )
    ) {
      continue;
    }

    const hasSensitiveContext =
      isSensitiveName(name) ||
      hasWeakSecretContext(name) ||
      /variable\s+["'][^"']*(?:secret|token|password|credential|access[_-]?key|api[_-]?key)[^"']*["']/i.test(
        sourceContext,
      );

    if (!hasSensitiveContext) continue;

    const effectiveName =
      isSensitiveName(name) || hasWeakSecretContext(name)
        ? name
        : "context_secret";

    if (!shouldReportAssignment(effectiveName, value, sourceContext)) continue;

    const literalOffset = match[0].indexOf(expression);
    const valueOffset = expression.indexOf(value);
    const startIndex =
      assignmentStart +
      Math.max(0, literalOffset) +
      Math.max(0, valueOffset);
    const sampleReview = isSampleReviewAssignment(name, value);
    const confidence =
      sampleReview
        ? "low"
        : !isSensitiveName(name) && hasWeakSecretContext(name)
        ? "low"
        : assignmentConfidence(value, sourceContext);

    candidates.push(
      buildCandidate({
        source,
        startIndex,
        endIndex: startIndex + value.length,
        value,
        secretType: secretTypeForAssignment(effectiveName, value, sourceContext),
        secretSignal:
          confidence === "low"
            ? "manual-review entropy"
            : signalForAssignment(effectiveName, value, sourceContext),
        context: `assigned to ${name}`,
        evidence: [
          `sensitive field or variable name: ${name}`,
          isHighEntropyLike(value) || isBase64OrHexKeyMaterial(value)
            ? "literal value has high-entropy credential-like material"
            : "literal value appears in a sensitive credential context",
        ],
        severity:
          confidence === "low"
            ? "warning"
            : severityForAssignment(effectiveName, value, sourceContext),
        confidence,
      }),
    );
  }

  return candidates;
}

function detectServiceAccountJson(source: string): SecretCandidate[] {
  const candidates: SecretCandidate[] = [];

  if (!/"type"\s*:\s*"service_account"/.test(source)) {
    return candidates;
  }

  const match = source.match(/"private_key"\s*:\s*"([^"]{40,})"/);
  if (!match?.[1]) return candidates;

  const value = match[1];
  const startIndex = match.index ? match.index + match[0].indexOf(value) : 0;

  if (!hasCredibleKeyMaterial(value)) return candidates;

  candidates.push(
    buildCandidate({
      source,
      startIndex,
      endIndex: startIndex + value.length,
      value,
      secretType: "GCP service account JSON private key",
      secretSignal: "service account JSON",
      context: "service_account private_key field",
      evidence: [
        "JSON object declares type service_account",
        "private_key field contains non-placeholder key material",
      ],
      severity: "critical",
      confidence: "high",
    }),
  );

  return candidates;
}

function detectKubernetesSecretData(source: string): SecretCandidate[] {
  if (!/kind:\s*Secret\b/i.test(source)) return [];
  return detectAssignments(source, "kubernetes-secret.yaml").map((candidate) => ({
    ...candidate,
    secretType: /password/i.test(candidate.context)
      ? "Kubernetes Secret password"
      : "Kubernetes Secret credential",
    secretSignal: "CI/IaC secret literal" as SecretSignal,
    severity: "critical",
    confidence:
      candidate.confidence === "low" ? "medium" : candidate.confidence,
  }));
}

function shouldSuppressCandidate(
  candidate: SecretCandidate,
  file: ClassifiedFile,
): boolean {
  const path = normalizePath(file.path);
  const sourceContext = contextWindowAt(file.content, candidate.startIndex, 3);

  if (LOCK_FILE_RE.test(path)) {
    return true;
  }

  if (ENV_TEMPLATE_PATH_RE.test(path)) {
    return isObviousPlaceholder(candidate.value) || isReferenceOnly(candidate.value);
  }

  if (
    candidate.secretSignal === "credential URI" &&
    isObviousPlaceholder(credentialUriPassword(candidate.value))
  ) {
    return true;
  }

  if (
    candidate.secretSignal !== "credential URI" &&
    (isObviousPlaceholder(candidate.value) ||
      isReferenceOnly(candidate.value) ||
      isEnvVarNameReference(candidate.value))
  ) {
    return true;
  }

  if (isSafeContextPath(path)) {
    if (
      candidate.confidence !== "high" ||
      isProbablyFakeProviderValue(candidate.value) ||
      /example|sample|dummy|fake|fixture|official sdk|detector corpus|mock/i.test(
        sourceContext,
      )
    ) {
      return true;
    }
  }

  if (
    GENERATED_PATH_RE.test(path) &&
    candidate.secretSignal !== "private key block" &&
    candidate.confidence !== "high"
  ) {
    return true;
  }

  return false;
}

function confidenceRank(confidence: SecretCandidate["confidence"]): number {
  if (confidence === "high") return 3;
  if (confidence === "medium") return 2;
  return 1;
}

function severityRank(severity: SecretCandidate["severity"]): number {
  switch (severity) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
  }
}

function dedupeCandidates(candidates: SecretCandidate[]): SecretCandidate[] {
  const byLocation = new Map<string, SecretCandidate>();

  for (const candidate of candidates) {
    const key = `${candidate.line}:${candidate.value}`;
    const existing = byLocation.get(key);

    if (!existing) {
      byLocation.set(key, candidate);
      continue;
    }

    const candidateRank =
      severityRank(candidate.severity) * 10 + confidenceRank(candidate.confidence);
    const existingRank =
      severityRank(existing.severity) * 10 + confidenceRank(existing.confidence);

    if (candidateRank > existingRank) {
      byLocation.set(key, candidate);
    }
  }

  return [...byLocation.values()].sort((left, right) => {
    if (left.startIndex !== right.startIndex) {
      return left.startIndex - right.startIndex;
    }
    return severityRank(right.severity) - severityRank(left.severity);
  });
}

function detectCandidates(file: ClassifiedFile): SecretCandidate[] {
  const source = file.content;
  const executableSource = maskComments(source);

  return dedupeCandidates([
    ...detectPrivateKeys(source),
    ...detectServiceAccountJson(source),
    ...detectAzureConnectionStrings(source),
    ...detectCredentialUris(source),
    ...detectAuthorizationHeaders(source),
    ...detectKnownSecrets(source),
    ...detectBlockAssignments(executableSource, file.path),
    ...detectAssignments(executableSource, file.path),
    ...detectKubernetesSecretData(source),
  ]).filter((candidate) => !shouldSuppressCandidate(candidate, file));
}

function buildEvidence(candidate: SecretCandidate, file: ClassifiedFile): string {
  return [
    `ruleId: ${EXTERNAL_RULE_ID}`,
    `title: ${TITLE}`,
    `secretType: ${candidate.secretType}`,
    `secretSignal: ${candidate.secretSignal}`,
    `exposedValuePreview: ${redactedPreview(candidate.value)}`,
    `context: ${redactLine(candidate.context, candidate.value)}`,
    `problem: ${PROBLEM}`,
    "evidence:",
    ...candidate.evidence.map((entry) => `- ${redactLine(entry, candidate.value)}`),
    `severity: ${candidate.severity}`,
    `confidence: ${candidate.confidence}`,
    `file: ${normalizePath(file.path)}`,
    `line: ${candidate.line}`,
    `recommendation: ${RECOMMENDATION}`,
  ].join("\n");
}

export const secretInSourceV2Detector: AuditV2PatternDetector = {
  patternId: "P01-V2",

  detect(file: ClassifiedFile): AuditV2DetectionResult[] {
    if (!isSupportedTextPath(file.path)) {
      return [];
    }

    const candidates = detectCandidates(file);

    return candidates.map((candidate) => ({
      status: "found",
      patternId: "P01-V2",
      line: candidate.line,
      severity: candidate.severity,
      confidence: candidate.confidence,
      evidence: buildEvidence(candidate, file),
    }));
  },
};
