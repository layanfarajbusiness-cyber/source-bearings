const CONTENT_SECURITY_POLICY = "content-security-policy";
const X_FRAME_OPTIONS = "x-frame-options";
const X_CONTENT_TYPE_OPTIONS = "x-content-type-options";
const REFERRER_POLICY = "referrer-policy";
const PERMISSIONS_POLICY = "permissions-policy";
export const REQUIRED_VERCEL_SECURITY_HEADERS = [
  CONTENT_SECURITY_POLICY,
  X_FRAME_OPTIONS,
  X_CONTENT_TYPE_OPTIONS,
  REFERRER_POLICY,
  PERMISSIONS_POLICY,
] as const;

export const HEADER_ALIASES = new Map<string, string>([
  [CONTENT_SECURITY_POLICY, CONTENT_SECURITY_POLICY],
  ["content-security-policy-report-only", CONTENT_SECURITY_POLICY],
  [X_FRAME_OPTIONS, X_FRAME_OPTIONS],
  [X_CONTENT_TYPE_OPTIONS, X_CONTENT_TYPE_OPTIONS],
  [REFERRER_POLICY, REFERRER_POLICY],
  [PERMISSIONS_POLICY, PERMISSIONS_POLICY],
  ["strict-transport-security", "strict-transport-security"],
]);

export const SENSITIVE_ENV_NAME_PATTERN =
  /(secret|service_role|private_key|token|password|database_url|db_url|stripe_secret|openai_api_key|anthropic_api_key|groq_api_key)/i;
