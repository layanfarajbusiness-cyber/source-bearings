import { FileRole, type ClassifiedFile } from "../types/file-role";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import { isLineProductionReachable } from "../flow/production-reachability";

const PATTERN_ID = "P09-V2";
const RULE_ID = "SEC-WEBHOOK-SIGNATURE-VERIFY-001";

type WebhookSeverity = NonNullable<AuditV2DetectionResult["severity"]>;
type WebhookConfidence = NonNullable<AuditV2DetectionResult["confidence"]>;

type PatternMatch = {
  index: number;
  line: number;
  label: string;
};

type SideEffectMatch = PatternMatch & {
  kind: string;
};

type VerificationState = {
  verified: boolean;
  verificationIndex: number | null;
  hasVerifierSignal: boolean;
  hasRawBody: boolean;
  hasJsonBeforeVerification: boolean;
  signatureReadOnly: boolean;
  resultIgnored: boolean;
  missingAwait: boolean;
  catchContinues: boolean;
  nonTimingSafeCompare: boolean;
  weakSha1Only: boolean;
  missingTimestamp: boolean;
  idempotencyBeforeSink: boolean;
  hardcodedSecret: boolean;
  publicSecret: boolean;
  unresolvedHelper: boolean;
  middlewareMiss: boolean;
  wrongSecretOrMissingHeader: boolean;
};

const SAFE_FILE_PATH_RE =
  /(?:^|\/)(?:docs?|documentation|tests?|__tests__|fixtures?|examples?|mocks?|generated|__generated__|migrations?|seeds?|dev-fixtures|local-fixtures)(?:\/|$)|(?:^|\/)README(?:\.[a-z0-9]+)?$|\.(?:test|spec|stories|d)\.[cm]?[jt]sx?$/i;

const WEBHOOK_PATH_RE =
  /(?:^|\/)(?:api\/)?(?:webhooks?|stripe\/webhook|github\/webhook|clerk\/webhook|supabase\/webhook|svix\/webhook|slack\/(?:events|interactive)|discord\/interactions|twilio\/webhook|sendgrid\/webhook|mailgun\/webhook|postmark\/webhook|vercel\/webhook|netlify\/webhook|linear\/webhook|stripe\/connect\/webhook|shopify\/webhook|paypal\/webhook|paddle\/webhook|razorpay\/webhook|lemon-?squeezy\/webhook|coinbase\/webhook|payment\/webhook|billing\/webhook|provider\/callback)(?:\/|\.|$)|(?:^|\/)(?:webhook|webhooks|events|providerEvent|receiveWebhook|handleWebhook)\.[cm]?[jt]sx?$/i;

const WEBHOOK_CONTENT_RE =
  /\b(?:handleWebhook|receiveWebhook|providerEvent|webhookHandler|stripe\.webhooks|GraphQLWebhook|X-Hub-Signature|Stripe-Signature|svix-signature|X-Slack-Signature|X-Twilio-Signature|SendGrid|Mailgun|Shopify-Hmac|Paddle-Signature|PayPal-Transmission-Sig|X-Signature-Ed25519|X-Razorpay-Signature|webhook-signature)\b/i;

const BODY_OR_EVENT_RE =
  /\b(?:request|req)\.(?:json|text|arrayBuffer|body|rawBody)\b|\bheaders\.get\s*\(|\b(?:event|payload|body)\s*=\s*(?:await\s+)?(?:request|req)\.(?:json|text|arrayBuffer)\s*\(/i;

const RAW_BODY_RE =
  /\b(?:request|req)\.(?:text|arrayBuffer)\s*\(\s*\)|\b(?:rawBody|rawPayload|rawRequestBody|buffer|buf)\b|\bexpress\.raw\s*\(|\bbodyParser\.raw\s*\(/i;

const JSON_BODY_RE =
  /\b(?:request|req)\.json\s*\(\s*\)|\bJSON\.parse\s*\(/i;

const SIGNATURE_HEADER_RE =
  /\b(?:Stripe-Signature|stripe-signature|X-Hub-Signature-256|x-hub-signature-256|X-Hub-Signature|x-hub-signature|svix-id|svix-timestamp|svix-signature|X-Slack-Signature|x-slack-signature|X-Slack-Request-Timestamp|X-Twilio-Signature|x-twilio-signature|X-Twilio-Email-Event-Webhook-Signature|shopify-hmac|X-Shopify-Hmac-Sha256|Paddle-Signature|X-Signature|X-Razorpay-Signature|PayPal-Transmission-Sig|X-Signature-Ed25519|x-webhook-signature|webhook-signature|x-signature|x-signature-256)\b/i;

const VERIFIER_RE =
  /\b(?:stripe\.webhooks\.constructEvent|webhooks\.constructEvent|constructEvent|new\s+Webhook\s*\([^)]*\)\.verify|Webhook\.verify|webhook\.verify|verifyAndReceive|webhooks\.verify|verifyWebhookSignature|validateWebhookSignature|verifyStripeSignature|verifyGithubSignature|verifyGitHubSignature|verifySlackSignature|verifyShopifyHmac|verifyPaypalWebhookSignature|verifyWebhook|validateRequest|validateWebhook|verifySignature|verifyHmac|timingSafeEqual|verifyEd25519|verifyDiscordSignature|verifySvixWebhook|verifyClerkWebhook|verifySendGridSignature|verifyMailgunSignature|verifyPaddleSignature|verifyRazorpaySignature|verifyProviderWebhook)\s*\(/i;

const INTERNAL_AUTH_RE =
  /\b(?:verifyInternalWebhook|verifyServiceWebhook|verifySignedCallback|verifyServerSignedJwt|verifyMtlsClient|assertMtls|verifyInternalApiKey|requireInternalApiKey|verifyQstashSignature)\s*\(/i;

const IDEMPOTENCY_RE =
  /\b(?:idempotenc|dedupe|deduplicate|alreadyProcessed|processedEvent|eventId|providerEventId|markEventProcessed|recordWebhookEvent|findUnique|upsert\s*\(|onConflict|insertIgnore|oncePerEvent)\b/i;

const UNRESOLVED_REVIEW_RE =
  /\b(?:customVerifyWebhook|maybeVerifyWebhook|sharedWebhookVerifier|gatewayVerifiedWebhook|proxyVerifiedWebhook|unknownWebhookAuth|verifyWebhookMaybe|customCompareSignature|maybeDedupeWebhook|maybeTimestampFresh|platformWebhookAdapter|delegatesToWebhookService|internalWebhookPolicy|verifyProviderWebhook)\s*\(/i;

const SIDE_EFFECT_PATTERNS: Array<{ re: RegExp; label: string; kind: string }> = [
  {
    re: /\b(?:db|prisma|supabase|knex|drizzle)\.[A-Za-z0-9_$.\s]*(?:create|update|upsert|delete|insert|patch|set)\s*\(/i,
    label: "database write",
    kind: "database write",
  },
  {
    re: /\b(?:updateSubscription|upsertSubscription|activateSubscription|markPaymentSucceeded|activateAccount|fulfillOrder|fulfillCheckout|processPayment|processStripeEvent|handleStripeEvent|handleCheckout|updateBilling|refundPayment|createRefund|updateInvoice|updateCustomer|updateConnectedAccount|syncStripeCustomer|billing\.[A-Za-z0-9_$]+)\s*\(/i,
    label: "billing or payment update",
    kind: "billing update",
  },
  {
    re: /\b(?:createUser|updateUser|deleteUser|updateAccount|grantAccess|provisionAccount|updateMembership|assignRole|auth\.admin\.[A-Za-z0-9_$]+)\s*\(/i,
    label: "user/account update",
    kind: "account update",
  },
  {
    re: /\b(?:queue|jobQueue|jobs|worker|scanQueue|exportQueue)\.(?:add|enqueue|create|push|dispatch)\s*\(|\b(?:createScan|triggerScan|startWorkflow|generateReport|createExport|syncRepository|syncInstallation|updateRepository|updateIssue|updateProjectIssue)\s*\(/i,
    label: "job, scan, export, or repository action",
    kind: "job creation",
  },
  {
    re: /\b(?:sendEmail|sendSms|sendNotification|notify|mailgun|sendgrid|resend|twilio)\.[A-Za-z0-9_$.\s]*(?:send|create|messages)\s*\(/i,
    label: "notification sending",
    kind: "notification sending",
  },
  {
    re: /\b(?:revalidatePath|revalidateTag|cache\.(?:delete|del|invalidate|set)|invalidateCache|purgeCdn|deploySite|triggerDeploy)\s*\(/i,
    label: "cache invalidation or deploy action",
    kind: "cache invalidation",
  },
  {
    re: /\b(?:storage|bucket|s3|r2|gcs|supabase\.storage)[A-Za-z0-9_$.\s]*(?:upload|delete|remove|createSignedUrl|put)\s*\(/i,
    label: "storage action",
    kind: "storage action",
  },
  {
    re: /\b(?:fetch|axios\.(?:post|put|patch|delete))\s*\([^)]*(?:internal|provider|github|stripe|billing|workflow|repository|scan)/i,
    label: "provider or internal API call",
    kind: "provider action",
  },
  {
    re: /\b(?:handleProviderEvent|processWebhookEvent|routeWebhookEvent|handleWebhookEvent|processProviderCallback|processProviderEvent|dispatchWebhookEvent|delegatesToWebhookService)\s*\(/i,
    label: "webhook event processing",
    kind: "webhook processing",
  },
];

function normalizePath(input: string): string {
  return input.replace(/\\/g, "/");
}

function stripComments(content: string): string {
  return content.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

function lineForIndex(content: string, index: number): number {
  return content.slice(0, Math.max(0, index)).split(/\r?\n/).length;
}

function findPattern(content: string, pattern: RegExp, label: string): PatternMatch | null {
  const match = pattern.exec(content);
  if (!match || match.index < 0) return null;

  return {
    index: match.index,
    line: lineForIndex(content, match.index),
    label,
  };
}

function isSafeFile(file: ClassifiedFile): boolean {
  return SAFE_FILE_PATH_RE.test(normalizePath(file.path || file.fileName));
}

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVICE)
  );
}

function looksWebhookSurface(file: ClassifiedFile): boolean {
  const path = normalizePath(file.path || file.fileName);
  const content = file.content;

  return WEBHOOK_PATH_RE.test(path) || WEBHOOK_CONTENT_RE.test(content);
}

function providerFor(file: ClassifiedFile): string {
  const haystack = `${normalizePath(file.path || file.fileName)}\n${file.content}`;

  if (/stripe/i.test(haystack)) return "Stripe";
  if (/github|x-hub-signature/i.test(haystack)) return "GitHub";
  if (/svix|clerk/i.test(haystack)) return /clerk/i.test(haystack) ? "Clerk/Svix" : "Svix";
  if (/slack/i.test(haystack)) return "Slack";
  if (/twilio/i.test(haystack)) return "Twilio";
  if (/sendgrid/i.test(haystack)) return "SendGrid";
  if (/mailgun/i.test(haystack)) return "Mailgun";
  if (/shopify/i.test(haystack)) return "Shopify";
  if (/paypal/i.test(haystack)) return "PayPal";
  if (/discord|ed25519/i.test(haystack)) return "Discord";
  if (/supabase/i.test(haystack)) return "Supabase";
  if (/vercel|netlify/i.test(haystack)) return "Vercel/Netlify";
  if (/linear/i.test(haystack)) return "Linear";
  if (/paddle/i.test(haystack)) return "Paddle";
  if (/razorpay/i.test(haystack)) return "Razorpay";

  return "generic";
}

function rawBodyProvider(provider: string): boolean {
  return /Stripe|GitHub|Svix|Clerk|Slack|Discord|Shopify|Paddle|Razorpay|generic/i.test(provider);
}

function timestampProvider(provider: string): boolean {
  return /Slack|Svix|Clerk|Discord/i.test(provider);
}

function retryProvider(provider: string): boolean {
  return /Stripe|GitHub|Svix|Clerk|Slack|Twilio|SendGrid|Mailgun|Shopify|PayPal|Paddle|Razorpay|Vercel|Netlify|Linear|Supabase|generic/i.test(provider);
}

function findWebhookSource(content: string): PatternMatch | null {
  return findPattern(content, BODY_OR_EVENT_RE, "provider webhook route and event payload");
}

function findFirstSideEffect(content: string): SideEffectMatch | null {
  let best: SideEffectMatch | null = null;

  for (const pattern of SIDE_EFFECT_PATTERNS) {
    const match = findPattern(content, pattern.re, pattern.label);
    if (!match) continue;

    const sideEffect = { ...match, kind: pattern.kind };
    if (!best || sideEffect.index < best.index) best = sideEffect;
  }

  return best;
}

function firstIndex(content: string, pattern: RegExp): number | null {
  const match = pattern.exec(content);
  return match && match.index >= 0 ? match.index : null;
}

function hasReturnOrThrowBetween(content: string, start: number, end: number): boolean {
  return /\b(?:return|throw)\b/i.test(content.slice(Math.max(0, start), Math.max(start, end)));
}

function verificationState(content: string, provider: string, sinkIndex: number): VerificationState {
  const clean = stripComments(content);
  const beforeSink = clean.slice(0, Math.max(0, sinkIndex));
  const verifierIndex = firstIndex(beforeSink, VERIFIER_RE);
  const internalAuthIndex = firstIndex(beforeSink, INTERNAL_AUTH_RE);
  const verificationIndex =
    verifierIndex === null
      ? internalAuthIndex
      : internalAuthIndex === null
        ? verifierIndex
        : Math.min(verifierIndex, internalAuthIndex);
  const beforeVerification =
    verificationIndex === null ? beforeSink : beforeSink.slice(0, verificationIndex);
  const afterVerification =
    verificationIndex === null ? "" : beforeSink.slice(verificationIndex);
  const hasRawBody = RAW_BODY_RE.test(beforeSink);
  const hasVerifierSignal = verificationIndex !== null;
  const signatureReadOnly = SIGNATURE_HEADER_RE.test(beforeSink) && !hasVerifierSignal;
  const rawRequired = rawBodyProvider(provider);
  const hasJsonBeforeVerification = rawRequired && JSON_BODY_RE.test(beforeVerification);
  const hasSignatureHeader = SIGNATURE_HEADER_RE.test(beforeSink);
  const officialVerifier =
    /\b(?:constructEvent|new\s+Webhook\s*\([^)]*\)\.verify|Webhook\.verify|webhook\.verify|verifyAndReceive|webhooks\.verify|validateRequest|verifyWebhookSignature|validateWebhookSignature|verifyStripeSignature|verifyGithubSignature|verifyGitHubSignature|verifySvixWebhook|verifyClerkWebhook|verifySlackSignature|verifyShopifyHmac|verifyPaypalWebhookSignature|verifyDiscordSignature|verifySendGridSignature|verifyMailgunSignature|verifyPaddleSignature|verifyRazorpaySignature|verifyQstashSignature)\s*\(/i.test(
      beforeSink,
    );
  const manualTimingSafe =
    /\bcreateHmac\s*\(/i.test(beforeSink) &&
    /\btimingSafeEqual\s*\(/i.test(beforeSink) &&
    hasSignatureHeader;
  const internalAuth = internalAuthIndex !== null;
  const verified =
    hasVerifierSignal &&
    (internalAuth ||
      ((officialVerifier || manualTimingSafe) &&
        (!rawRequired || hasRawBody) &&
        !hasJsonBeforeVerification));

  const resultIgnored =
    /\bconst\s+(?:valid|verified|ok|isValid|verification|result)\s*=\s*(?:await\s+)?(?:verify|validate)[A-Za-z0-9_$]*\s*\(/i.test(
      beforeSink,
    ) &&
    !/\bif\s*\(\s*!?(?:valid|verified|ok|isValid|verification|result)(?:\.ok|\.valid|\.verified)?\b/i.test(
      beforeSink,
    ) ||
    /^\s*(?:await\s+)?(?:stripe\.webhooks\.)?constructEvent\s*\(/im.test(
      beforeSink,
    );
  const missingAwait =
    /\b(?:verifyWebhookSignature|validateWebhookSignature|verifySignature|verifySlackSignature|verifyGithubSignature|verifyProviderWebhook)\s*\(/i.test(
      beforeSink,
    ) &&
    !/\b(?:await\s+|if\s*\(\s*await\s+)(?:verifyWebhookSignature|validateWebhookSignature|verifySignature|verifySlackSignature|verifyGithubSignature|verifyProviderWebhook)\s*\(/i.test(
      beforeSink,
    ) &&
    /\basync\b/i.test(clean);
  const catchMatch = /\bcatch\s*\([^)]*\)\s*\{([\s\S]{0,180})\}/i.exec(beforeSink);
  const catchContinues = !!catchMatch && !/\b(?:return|throw)\b/i.test(catchMatch[1] ?? "");
  const nonTimingSafeCompare =
    /\b(?:signature|expectedSignature|computedSignature|digest)\s*(?:==|===)\s*(?:signature|expectedSignature|computedSignature|digest)/i.test(
      beforeSink,
    ) && !/\btimingSafeEqual\s*\(/i.test(beforeSink);
  const weakSha1Only =
    /x-hub-signature\b|sha1=/i.test(beforeSink) &&
    !/x-hub-signature-256|sha256=/i.test(beforeSink);
  const missingTimestamp =
    timestampProvider(provider) &&
    hasVerifierSignal &&
    !/\b(?:timestamp|svix-timestamp|x-slack-request-timestamp|X-Slack-Request-Timestamp|replay|fresh|fiveMinutes|Date\.now)\b/i.test(
      beforeSink,
    );
  const idempotencyBeforeSink = IDEMPOTENCY_RE.test(beforeSink);
  const hardcodedSecret =
    /\b(?:whsec|webhook_secret|stripe_webhook_secret|github_webhook_secret|svix_secret|slack_signing_secret|twilio_auth_token)_[A-Za-z0-9_-]{6,}\b|(?:WEBHOOK_SECRET|STRIPE_WEBHOOK_SECRET|GITHUB_WEBHOOK_SECRET)\s*[:=]\s*["'][A-Za-z0-9_-]{10,}["']/i.test(
      clean,
    );
  const publicSecret = /\b(?:NEXT_PUBLIC|VITE|REACT_APP|PUBLIC)_.*WEBHOOK.*SECRET\b/i.test(clean);
  const unresolvedHelper = UNRESOLVED_REVIEW_RE.test(beforeSink);
  const middlewareMiss =
    /\bmatcher\s*:\s*\[[^\]]+\]/i.test(clean) &&
    /webhook/i.test(clean) &&
    /miss|exclude|api\/((?!webhook).)*$/i.test(clean);
  const wrongSecretOrMissingHeader =
    /\b(?:wrongSecret|missingHeader|undefinedSignature|badSecret)\b/i.test(clean) ||
    (hasVerifierSignal && !hasSignatureHeader && !internalAuth);

  return {
    verified,
    verificationIndex,
    hasVerifierSignal,
    hasRawBody,
    hasJsonBeforeVerification,
    signatureReadOnly,
    resultIgnored,
    missingAwait,
    catchContinues,
    nonTimingSafeCompare,
    weakSha1Only,
    missingTimestamp,
    idempotencyBeforeSink,
    hardcodedSecret,
    publicSecret,
    unresolvedHelper,
    middlewareMiss,
    wrongSecretOrMissingHeader,
  };
}

function isDuplicateSensitive(sideEffect: SideEffectMatch, provider: string): boolean {
  return retryProvider(provider) &&
    /billing|payment|job|notification|provider|repository|storage|database|account|cache/i.test(
      `${sideEffect.kind} ${sideEffect.label}`,
    );
}

function missingControlFor(state: VerificationState, provider: string, sideEffect: SideEffectMatch): string {
  if (state.hardcodedSecret) return "effective provider signature verification without hardcoded webhook secret literals";
  if (state.publicSecret) return "webhook secret must not be exposed through public environment prefixes";
  if (state.signatureReadOnly) return "provider signature header verification before processing";
  if (state.hasJsonBeforeVerification) return "raw request body signature verification before JSON parsing or processing";
  if (state.resultIgnored) return "verification result must be enforced before side effects";
  if (state.missingAwait) return "awaited asynchronous signature verification before side effects";
  if (state.catchContinues) return "verification failure must return or throw before side effects";
  if (state.nonTimingSafeCompare) return "timing-safe comparison for HMAC signature verification";
  if (state.weakSha1Only) return "GitHub X-Hub-Signature-256 verification instead of SHA1-only verification";
  if (state.missingTimestamp) return `${provider} timestamp/replay freshness check before processing`;
  if (state.verified && !state.idempotencyBeforeSink && isDuplicateSensitive(sideEffect, provider)) {
    return "event idempotency/dedupe before duplicate side effects";
  }
  if (state.middlewareMiss) return "middleware signature matcher that actually covers the webhook route";
  if (state.wrongSecretOrMissingHeader) return "correct provider secret and signature header verification";

  return "provider signature verification on the raw request body before processing";
}

function severityFor(provider: string, state: VerificationState, sideEffect: SideEffectMatch): WebhookSeverity {
  if (
    state.hardcodedSecret ||
    state.publicSecret ||
    state.hasJsonBeforeVerification ||
    /billing|payment|account|repository|storage|provider|job|cache|database/i.test(
      `${sideEffect.kind} ${sideEffect.label}`,
    )
  ) {
    return "critical";
  }

  if (state.verified && !state.idempotencyBeforeSink && isDuplicateSensitive(sideEffect, provider)) {
    return "high";
  }

  return "high";
}

function confidenceFor(state: VerificationState, provider: string, sideEffect: SideEffectMatch): WebhookConfidence {
  if (state.unresolvedHelper) return "low";
  if (state.hasVerifierSignal || state.nonTimingSafeCompare || state.missingTimestamp) return "medium";
  if (/generic/i.test(provider) && /webhook processing/i.test(sideEffect.kind)) return "medium";

  return "high";
}

function surfaceTypeFor(file: ClassifiedFile): string {
  const path = normalizePath(file.path || file.fileName);
  const content = file.content;

  if (file.roles.includes(FileRole.API_ROUTE) || /\/api\//i.test(path)) return "api-route";
  if (/\b(?:app|router)\.(?:post|put|patch)\s*\(/i.test(content)) return "framework-route";
  if (/\bfastify\.(?:post|put|patch)\s*\(/i.test(content)) return "fastify-route";
  if (/\bnew\s+Hono\b|\.post\s*\(/i.test(content)) return "framework-route";
  if (/\b(?:handler|serve|serverless)\s*\(/i.test(content)) return "serverless-handler";

  return "service";
}

function surfaceFor(file: ClassifiedFile): string {
  const path = normalizePath(file.path || file.fileName);
  const routeMatch = file.content.match(/\b(?:app|router|fastify)\.(?:post|put|patch)\s*\(\s*["']([^"']+)["']/i);
  if (routeMatch?.[1]) return routeMatch[1];

  if (/\/api\//i.test(path)) {
    return `/${path.split("/api/")[1]?.replace(/\/route\.[cm]?[jt]sx?$/i, "") ?? path}`;
  }

  const functionMatch = file.content.match(/\b(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/);
  if (functionMatch?.[1]) return functionMatch[1];

  return path.includes("/") ? path.split("/").at(-1) ?? path : path;
}

function problemFor(sideEffect: SideEffectMatch, missingControl: string): string {
  return `The webhook route processes a provider event and performs ${sideEffect.label} before proving ${missingControl}.`;
}

function formatEvidence(input: {
  file: ClassifiedFile;
  provider: string;
  source: PatternMatch;
  sideEffect: SideEffectMatch;
  missingControl: string;
  problem: string;
  severity: WebhookSeverity;
  confidence: WebhookConfidence;
}): string {
  return [
    `ruleId: ${RULE_ID}`,
    "title: Webhook processes provider event without signature verification",
    `surface: ${surfaceFor(input.file)}`,
    `surfaceType: ${surfaceTypeFor(input.file)}`,
    `provider: ${input.provider}`,
    `webhookSignal: ${input.source.label}`,
    `sideEffect: ${input.sideEffect.label}`,
    `missingControl: ${input.missingControl}`,
    `problem: ${input.problem}`,
    `evidence: ${input.provider} webhook-like surface reads a provider/public event payload before ${input.sideEffect.label}; business processing before provider signature verification means required authenticity controls are missing, weak, late, or not enforced; full webhook secrets and signatures are not included`,
    `severity: ${input.severity}`,
    `confidence: ${input.confidence}`,
    `file: ${normalizePath(input.file.path || input.file.fileName)}`,
    `line: ${input.sideEffect.line}`,
    "recommendation: Verify the provider signature using the raw request body and webhook secret before parsing or processing the event, return 401/403 on failure, and apply idempotency using the provider event ID before side effects.",
  ].join("; ");
}

function shouldSuppressVerifiedNoIssue(
  state: VerificationState,
  provider: string,
  sideEffect: SideEffectMatch,
): boolean {
  if (!state.verified) return false;
  if (state.resultIgnored || state.missingAwait || state.catchContinues) return false;
  if (state.nonTimingSafeCompare || state.weakSha1Only || state.missingTimestamp) return false;
  if (state.hardcodedSecret || state.publicSecret || state.wrongSecretOrMissingHeader) return false;
  if (isDuplicateSensitive(sideEffect, provider) && !state.idempotencyBeforeSink) return false;

  return true;
}

export const webhookSignatureV2Detector: AuditV2PatternDetector = {
  patternId: PATTERN_ID,

  detect(file: ClassifiedFile): AuditV2DetectionResult[] {
    const content = file.content;
    const clean = stripComments(content);

    if (content.trim().length === 0) return [];
    if (isSafeFile(file)) return [];
    if (!isRelevantRole(file)) return [];
    if (!looksWebhookSurface(file)) return [];

    const source = findWebhookSource(clean);
    if (!source) return [];

    const sideEffect = findFirstSideEffect(clean);
    if (!sideEffect) return [];

    if (!isLineProductionReachable(content, sideEffect.line)) return [];

    const provider = providerFor(file);
    const state = verificationState(content, provider, sideEffect.index);

    if (shouldSuppressVerifiedNoIssue(state, provider, sideEffect)) return [];

    const missingControl = missingControlFor(state, provider, sideEffect);
    const confidence = confidenceFor(state, provider, sideEffect);
    const severity: WebhookSeverity =
      confidence === "low" ? "info" : severityFor(provider, state, sideEffect);
    const problem = problemFor(sideEffect, missingControl);

    return [
      {
        status: "found",
        patternId: PATTERN_ID,
        severity,
        line: sideEffect.line,
        confidence,
        evidence: formatEvidence({
          file,
          provider,
          source,
          sideEffect,
          missingControl,
          problem,
          severity,
          confidence,
        }),
      },
    ];
  },
};
