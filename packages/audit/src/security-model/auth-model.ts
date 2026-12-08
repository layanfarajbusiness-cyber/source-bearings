import {
  Node,
  SyntaxKind,
  type CallExpression,
  type IfStatement,
  type SourceFile,
} from "ts-morph";
const MIDDLEWARE_MATCHER_ID = "middleware_matcher";
const SESSION_CALL_ID = "session_call";
const NEXT_AUTH_ID = "next_auth";
const SUPABASE_TEXT = "supabase";

const REQUIRE_AUTH_CALL = "require_auth_call";
const VERIFY_TOKEN_CALL = "verify_token_call";
const SUPABASE_GET_USER_CALL = "supabase_get_user_call";
const AUTH_CALL_TEXT = "auth_call";
const CURRENT_USER_CALL = "current_user_call";

export type AuthProvider =
  | "clerk"
  | "next_auth"
  | "supabase"
  | "custom"
  | "unknown";

export type AuthSignalKind =
  | "auth_call"
  | "current_user_call"
  | "session_call"
  | "require_auth_call"
  | "verify_token_call"
  | "supabase_get_user_call"
  | "middleware_matcher"
  | "unauthorized_response"
  | "redirect_to_login"
  | "unknown";

export type AuthGuardStrength = "none" | "weak" | "medium" | "strong";

export type AuthSignal = {
  kind: AuthSignalKind;
  provider: AuthProvider;
  line: number;
  text: string;
  confidence: "low" | "medium" | "high";
};

export type AuthGuard = {
  provider: AuthProvider;
  strength: AuthGuardStrength;
  line: number;
  text: string;
  confidence: "low" | "medium" | "high";
  reason: string;
};

export type AuthModelAnalysisResult = {
  filePath: string;
  provider: AuthProvider;
  signals: AuthSignal[];
  guards: AuthGuard[];
  hasAuthSignal: boolean;
  hasStrongGuard: boolean;
  strongestGuard: AuthGuardStrength;
};

const CLERK_IMPORT_PATTERNS = [
  /from\s+['"]@clerk\/nextjs\/server['"]/,
  /from\s+['"]@clerk\/nextjs['"]/,
];

const NEXT_AUTH_IMPORT_PATTERNS = [
  /from\s+['"]next-auth['"]/,
  /from\s+['"]next-auth\/next['"]/,
  /from\s+['"]next-auth\/react['"]/,
];

const SUPABASE_IMPORT_PATTERNS = [
  /from\s+['"]@supabase\/supabase-js['"]/,
  /from\s+['"]@supabase\/ssr['"]/,
  /createServerClient/,
];

const AUTH_CALL_PATTERNS = [/\bauth\s*\(/, /\bgetAuth\s*\(/];

const CURRENT_USER_PATTERNS = [/\bcurrentUser\s*\(/];

const SESSION_PATTERNS = [
  /\bgetServerSession\s*\(/,
  /\bgetSession\s*\(/,
  /\bsession\.user\b/,
];

const REQUIRE_AUTH_PATTERNS = [
  /\b(?:requireAuth|requireUser|assertAuthenticated|ensureAuthenticated|ensureAuth|withAuth)\s*\(/,
];

const VERIFY_TOKEN_PATTERNS = [
  /\bverifyToken\s*\(/,
  /\bverifyJwt\s*\(/,
  /\bverifySession\s*\(/,
];

const SUPABASE_USER_PATTERNS = [
  /\.auth\.getUser\s*\(/,
  /\.auth\.getSession\s*\(/,
];

const UNAUTHORIZED_RESPONSE_PATTERNS = [
  /status\s*:\s*401/,
  /status\s*:\s*403/,
  /Unauthorized/,
  /Forbidden/,
];

const REDIRECT_LOGIN_PATTERNS = [
  /redirect\s*\(\s*['"]\/login['"]\s*\)/,
  /redirect\s*\(\s*['"]\/sign-in['"]\s*\)/,
  /redirect\s*\(\s*['"]\/auth['"]\s*\)/,
];

export function analyzeAuthModel(
  sourceFile: SourceFile,
  input: { filePath: string },
): AuthModelAnalysisResult {
  const provider = inferAuthProvider(sourceFile);
  const signals = collectAuthSignals(sourceFile, provider);
  const guards = collectAuthGuards(sourceFile, provider, signals);
  const strongestGuard = getStrongestGuard(guards);

  return {
    filePath: input.filePath,
    provider,
    signals,
    guards,
    hasAuthSignal: signals.length > 0,
    hasStrongGuard: strongestGuard === "strong",
    strongestGuard,
  };
}

export function inferAuthProvider(sourceFile: SourceFile): AuthProvider {
  const text = sourceFile.getFullText();

  if (
    CLERK_IMPORT_PATTERNS.some((pattern) => pattern.test(text)) ||
    /\bclerkMiddleware\s*\(/.test(text)
  ) {
    return "clerk";
  }

  if (NEXT_AUTH_IMPORT_PATTERNS.some((pattern) => pattern.test(text))) {
    return NEXT_AUTH_ID;
  }

  if (
    SUPABASE_IMPORT_PATTERNS.some((pattern) => pattern.test(text)) ||
    /\.auth\.getUser\s*\(/.test(text) ||
    /\.auth\.getSession\s*\(/.test(text)
  ) {
    return SUPABASE_TEXT;
  }

  if (
    REQUIRE_AUTH_PATTERNS.some((pattern) => pattern.test(text)) ||
    VERIFY_TOKEN_PATTERNS.some((pattern) => pattern.test(text))
  ) {
    return "custom";
  }

  return "unknown";
}

export function collectAuthSignals(
  sourceFile: SourceFile,
  provider: AuthProvider = inferAuthProvider(sourceFile),
): AuthSignal[] {
  const signals: AuthSignal[] = [];
  const calls = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);

  for (const call of calls) {
    const kind = inferAuthSignalKindFromCall(call);

    if (!kind) {
      continue;
    }

    signals.push({
      kind,
      provider: inferProviderForSignal(kind, provider),
      line: call.getStartLineNumber(),
      text: call.getText(),
      confidence: getSignalConfidence(kind),
    });
  }

  const text = sourceFile.getFullText();

  if (/matcher\s*:/.test(text) || /config\s*=\s*\{[^}]*matcher/s.test(text)) {
    signals.push({
      kind: MIDDLEWARE_MATCHER_ID,
      provider,
      line: findLineNumber(sourceFile, /matcher\s*:/),
      text: "middleware matcher",
      confidence: "medium",
    });
  }

  return dedupeSignals(signals);
}

export function collectAuthGuards(
  sourceFile: SourceFile,
  provider: AuthProvider,
  signals: AuthSignal[] = collectAuthSignals(sourceFile, provider),
): AuthGuard[] {
  const guards: AuthGuard[] = [];

  const ifStatements = sourceFile.getDescendantsOfKind(SyntaxKind.IfStatement);

  for (const ifStatement of ifStatements) {
    const guard = inferGuardFromIfStatement(ifStatement, provider);

    if (guard) {
      guards.push(guard);
    }
  }

  for (const signal of signals) {
    if (
      signal.kind === REQUIRE_AUTH_CALL ||
      signal.kind === VERIFY_TOKEN_CALL ||
      signal.kind === SUPABASE_GET_USER_CALL
    ) {
      guards.push({
        provider: signal.provider,
        strength: "strong",
        line: signal.line,
        text: signal.text,
        confidence: signal.confidence,
        reason: `${signal.kind} is usually a direct server-side authentication guard.`,
      });
    }
  }

  return dedupeGuards(guards);
}

export function hasAuthBeforeLine(
  sourceFile: SourceFile,
  line: number,
): boolean {
  return collectAuthGuards(sourceFile, inferAuthProvider(sourceFile)).some(
    (guard) => guard.line < line && guard.strength !== "none",
  );
}

export function hasStrongAuthGuard(sourceFile: SourceFile): boolean {
  return collectAuthGuards(sourceFile, inferAuthProvider(sourceFile)).some(
    (guard) => guard.strength === "strong",
  );
}

export function getStrongestGuard(guards: AuthGuard[]): AuthGuardStrength {
  const score: Record<AuthGuardStrength, number> = {
    none: 0,
    weak: 1,
    medium: 2,
    strong: 3,
  };

  return guards.reduce<AuthGuardStrength>((best, guard) => {
    return score[guard.strength] > score[best] ? guard.strength : best;
  }, "none");
}

function inferAuthSignalKindFromCall(
  call: CallExpression,
): AuthSignalKind | null {
  const text = call.getExpression().getText();

  if (text === "auth" || text === "getAuth") {
    return AUTH_CALL_TEXT;
  }

  if (text === "currentUser") {
    return CURRENT_USER_CALL;
  }

  if (text === "getServerSession" || text === "getSession") {
    return SESSION_CALL_ID;
  }

  if (
    /^(requireAuth|requireUser|assertAuthenticated|ensureAuthenticated|ensureAuth|withAuth)$/.test(
      text,
    )
  ) {
    return REQUIRE_AUTH_CALL;
  }

  if (
    text === "verifyToken" ||
    text === "verifyJwt" ||
    text === "verifySession"
  ) {
    return VERIFY_TOKEN_CALL;
  }

  if (text.endsWith(".auth.getUser") || text.endsWith(".auth.getSession")) {
    return SUPABASE_GET_USER_CALL;
  }

  return null;
}

function inferGuardFromIfStatement(
  ifStatement: IfStatement,
  provider: AuthProvider,
): AuthGuard | null {
  const expressionText = ifStatement.getExpression().getText();
  const fullText = ifStatement.getText();

  const blocksUnauthenticatedUser =
    UNAUTHORIZED_RESPONSE_PATTERNS.some((pattern) => pattern.test(fullText)) ||
    REDIRECT_LOGIN_PATTERNS.some((pattern) => pattern.test(fullText));

  if (!blocksUnauthenticatedUser) {
    return null;
  }

  if (
    /!userId/.test(expressionText) ||
    /userId\s*={2,3}\s*null/.test(expressionText) ||
    /userId\s*={2,3}\s*undefined/.test(expressionText)
  ) {
    return {
      provider,
      strength: "strong",
      line: ifStatement.getStartLineNumber(),
      text: ifStatement.getText(),
      confidence: "high",
      reason: "The route blocks execution when userId is missing.",
    };
  }

  if (
    /!user/.test(expressionText) ||
    /!session/.test(expressionText) ||
    /!session\.user/.test(expressionText) ||
    /!token/.test(expressionText)
  ) {
    return {
      provider,
      strength: "strong",
      line: ifStatement.getStartLineNumber(),
      text: ifStatement.getText(),
      confidence: "high",
      reason: "The route blocks execution when user/session/token is missing.",
    };
  }

  if (
    /user/.test(expressionText) ||
    /session/.test(expressionText) ||
    /token/.test(expressionText)
  ) {
    return {
      provider,
      strength: "medium",
      line: ifStatement.getStartLineNumber(),
      text: ifStatement.getText(),
      confidence: "medium",
      reason:
        "The route appears to check authentication state before continuing.",
    };
  }

  return null;
}

function inferProviderForSignal(
  kind: AuthSignalKind,
  fallback: AuthProvider,
): AuthProvider {
  switch (kind) {
    case AUTH_CALL_TEXT:
    case CURRENT_USER_CALL:
      return fallback === "unknown" ? "clerk" : fallback;

    case SESSION_CALL_ID:
      return fallback === "unknown" ? NEXT_AUTH_ID : fallback;

    case SUPABASE_GET_USER_CALL:
      return SUPABASE_TEXT;

    case REQUIRE_AUTH_CALL:
    case VERIFY_TOKEN_CALL:
      return fallback === "unknown" ? "custom" : fallback;

    default:
      return fallback;
  }
}

function getSignalConfidence(kind: AuthSignalKind): "low" | "medium" | "high" {
  switch (kind) {
    case REQUIRE_AUTH_CALL:
    case VERIFY_TOKEN_CALL:
    case SUPABASE_GET_USER_CALL:
      return "high";

    case AUTH_CALL_TEXT:
    case CURRENT_USER_CALL:
    case SESSION_CALL_ID:
      return "medium";

    case MIDDLEWARE_MATCHER_ID:
      return "medium";

    default:
      return "low";
  }
}

function dedupeSignals(signals: AuthSignal[]): AuthSignal[] {
  const seen = new Set<string>();
  const deduped: AuthSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.text}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(signal);
  }

  return deduped.sort((a, b) => a.line - b.line);
}

function dedupeGuards(guards: AuthGuard[]): AuthGuard[] {
  const seen = new Set<string>();
  const deduped: AuthGuard[] = [];

  for (const guard of guards) {
    const key = `${guard.strength}:${guard.line}:${guard.text}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(guard);
  }

  return deduped.sort((a, b) => a.line - b.line);
}

function findLineNumber(sourceFile: SourceFile, pattern: RegExp): number {
  const text = sourceFile.getFullText();
  const match = pattern.exec(text);

  if (typeof match?.index !== "number") {
    return 1;
  }

  return text.slice(0, match.index).split(/\r?\n/).length;
}
