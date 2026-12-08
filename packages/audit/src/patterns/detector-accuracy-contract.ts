import { existsSync } from "fs";
import path from "path";
import {
  auditV2PatternRegistry,
  expectedAuditV2PatternIds,
  type AuditV2Confidence,
  type AuditV2PatternId,
  type AuditV2Severity,
} from "./pattern-registry";

export type DetectorContractStatus =
  | "full"
  | "partial"
  | "legacy"
  | "deprecated";

export type DetectorFixtureCategory =
  | "positive"
  | "negative"
  | "manualReview"
  | "regression"
  | "benchmark"
  | "safeFile";

export type DetectorAccuracyContract = {
  externalRuleId: string;
  internalDetectorId: AuditV2PatternId;
  detectorVersion: string;
  name: string;
  category: string;
  subcategory: string;
  legacyContractStatus: DetectorContractStatus;
  statusReason?: string;
  owner?: string;
  defaultSeverity: AuditV2Severity;
  defaultConfidence: AuditV2Confidence;
  summary: string;
  coreFindingCondition: string;
  requiredSignals: string[];
  reportableSources: string[];
  reportableSinks: string[];
  validProtections: string[];
  invalidProtections: string[];
  nonFindingExamples: string[];
  severityRules: string[];
  confidenceRules: string[];
  evidenceFieldsRequired: string[];
  outputFieldsRequired: string[];
  safeFileExclusions: string[];
  fixtureCategoriesRequired: DetectorFixtureCategory[];
  fixtureReferences: Partial<Record<DetectorFixtureCategory, string[]>>;
  relatedDetectors: AuditV2PatternId[];
  duplicateBoundary: string;
  stableFindingIdStrategy: string;
  regressionPolicy: string;
  docsPath: string;
  testPath?: string;
  testPathExemptionReason?: string;
};

export type DetectorAccuracyValidationIssue = {
  contractId?: string;
  code: string;
  message: string;
};

export type DetectorAccuracyValidationOptions = {
  activeDetectorIds?: AuditV2PatternId[];
  checkPaths?: boolean;
  rootDir?: string;
};

export type DetectorAccuracyContractSummary = {
  total: number;
  full: number;
  partial: number;
  legacy: number;
  deprecated: number;
  validationIssueCount: number;
  missingDocs: string[];
  missingTests: string[];
  duplicateExternalIds: string[];
  duplicateInternalIds: string[];
};

const DETECTOR_CONTRACT_DOC_PATH = "docs/audit/detector-contracts.md";
const FULL_FIXTURE_CATEGORIES: DetectorFixtureCategory[] = [
  "positive",
  "negative",
  "manualReview",
  "regression",
];

const DEFAULT_SAFE_FILE_EXCLUSIONS = [
  "docs",
  "README",
  "tests",
  "fixtures",
  "examples",
  "generated files",
  "migrations",
  "seed scripts",
  "lock files",
  "storybook",
  "mock files",
  "type/generated clients",
];

const COMMON_OUTPUT_FIELDS = [
  "ruleId",
  "patternId",
  "title",
  "severity",
  "confidence",
  "file",
  "line",
  "problem",
  "evidence",
  "recommendation",
];

const COMMON_EVIDENCE_FIELDS = [
  "matchedSignal",
  "file",
  "line",
  "source",
  "sink",
  "missingControl",
];

const SHARED_REGRESSION_POLICY =
  "New false positives become negative regression fixtures, new false negatives become positive regression fixtures, ambiguous real-world cases become manual-review fixtures, and every regression must preserve the bug scenario without user-specific data.";

const HARDCODED_USER_IDENTIFIER_RE =
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:user|account|org|organization|repo|repository|installation|customer)_[A-Za-z0-9_-]{6,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;

type PartialContractOptions = {
  category: string;
  subcategory: string;
  defaultConfidence?: AuditV2Confidence;
  reportableSources: string[];
  reportableSinks: string[];
  invalidProtections: string[];
  relatedDetectors: AuditV2PatternId[];
  duplicateBoundary: string;
  testPath: string;
  statusReason: string;
};

const PARTIAL_CONTRACT_OPTIONS: Record<
  AuditV2PatternId,
  PartialContractOptions
> = {
  "P01-V2": {
    category: "Secrets",
    subcategory: "Hardcoded source secrets",
    defaultConfidence: "high",
    reportableSources: ["literal credentials", "provider secret prefixes"],
    reportableSinks: ["source code", "configuration committed to source"],
    invalidProtections: [
      "Comments claiming the key is temporary",
      "Client-side hiding or minification",
    ],
    relatedDetectors: ["P02-V2", "P03-V2"],
    duplicateBoundary:
      "P01 reports secrets committed in source; P02 reports public environment exposure; P03 reports env files that can be committed.",
    testPath: "tests/audit/unit/audit-v2/secret-in-source-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for source secret precision.",
  },
  "P02-V2": {
    category: "Secrets",
    subcategory: "Public environment exposure",
    defaultConfidence: "high",
    reportableSources: ["NEXT_PUBLIC or public env variables"],
    reportableSinks: ["browser-visible configuration", "client bundle access"],
    invalidProtections: [
      "Variable names that merely look public-safe while carrying private values",
    ],
    relatedDetectors: ["P01-V2", "P15-V2"],
    duplicateBoundary:
      "P02 owns public environment leaks; P01 owns source literals; P15 owns proven Supabase service-role execution in client-reachable code.",
    testPath: "tests/audit/unit/audit-v2/next-public-leak-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for public-env leak boundaries.",
  },
  "P03-V2": {
    category: "Secrets",
    subcategory: "Environment file hygiene",
    defaultConfidence: "high",
    reportableSources: ["env files", "gitignore rules"],
    reportableSinks: ["repository tracking risk"],
    invalidProtections: ["Local-only naming without an ignore rule"],
    relatedDetectors: ["P01-V2"],
    duplicateBoundary:
      "P03 reports missing ignore coverage for env files; P01 reports secrets already present in source.",
    testPath: "tests/audit/unit/audit-v2/env-gitignore-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for env file edge cases.",
  },
  "P04-V2": {
    category: "Authorization",
    subcategory: "Private route authentication",
    reportableSources: ["private route path", "private page or API handler"],
    reportableSinks: ["private page render", "private API response"],
    invalidProtections: [
      "Client navigation guards without server-side authentication",
    ],
    relatedDetectors: ["P05-V2", "P08-V2"],
    duplicateBoundary:
      "P04 reports missing authentication on private routes; P05 reports callable server action mutations; P08 reports missing admin authorization on privileged surfaces.",
    testPath: "tests/audit/unit/audit-v2/private-route-auth-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for private route auth.",
  },
  "P05-V2": {
    category: "Authorization",
    subcategory: "Server action authentication",
    reportableSources: ["server action entrypoint", "mutation-capable action"],
    reportableSinks: ["database mutation", "privileged helper call"],
    invalidProtections: ["Client form hiding", "UI-only login checks"],
    relatedDetectors: ["P04-V2", "P07-V2", "P08-V2"],
    duplicateBoundary:
      "P05 reports missing authentication on server actions; P07 reports missing input validation; P08 reports privileged/admin authorization gaps.",
    testPath: "tests/audit/unit/audit-v2/server-action-auth-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for server action auth.",
  },
  "P06-V2": {
    category: "Authorization",
    subcategory: "Object ownership",
    defaultConfidence: "high",
    reportableSources: ["request-controlled record identifiers"],
    reportableSinks: ["record read", "record update", "record delete"],
    invalidProtections: ["Authentication without ownership comparison"],
    relatedDetectors: ["P10-V2", "P21-V2"],
    duplicateBoundary:
      "P06 owns per-record ownership checks; P10 owns client-supplied privilege or tenant claims; P21 owns broader SaaS boundary flows.",
    testPath: "tests/audit/unit/audit-v2/idor-ownership-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for IDOR and ownership boundaries.",
  },
  "P07-V2": {
    category: "Input Validation",
    subcategory: "Write validation",
    reportableSources: ["request body", "form data", "query input"],
    reportableSinks: ["database writes", "persistence helpers"],
    invalidProtections: ["TypeScript types without runtime validation"],
    relatedDetectors: ["P10-V2"],
    duplicateBoundary:
      "P07 reports missing shape/type validation; P10 reports trusting client-supplied privilege fields even when validation exists.",
    testPath: "tests/audit/unit/audit-v2/write-validation-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for write validation.",
  },
  "P08-V2": {
    category: "Authorization",
    subcategory: "Admin authorization",
    reportableSources: [],
    reportableSinks: [],
    invalidProtections: [],
    relatedDetectors: [],
    duplicateBoundary: "",
    testPath: "tests/audit/unit/audit-v2/admin-role-detector-v2.test.ts",
    statusReason: "",
  },
  "P09-V2": {
    category: "Webhook Security",
    subcategory: "Webhook signature verification",
    defaultConfidence: "high",
    reportableSources: ["provider webhook requests", "raw webhook body"],
    reportableSinks: ["webhook processing", "payment state mutation"],
    invalidProtections: ["Parsing JSON before provider signature verification"],
    relatedDetectors: ["P07-V2"],
    duplicateBoundary:
      "P09 reports missing provider authenticity checks; P07 reports generic input validation gaps after authenticity is established.",
    testPath: "tests/audit/unit/audit-v2/webhook-signature-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for webhook signature coverage.",
  },
  "P10-V2": {
    category: "Authorization",
    subcategory: "Client-trusted privileges",
    reportableSources: [],
    reportableSinks: [],
    invalidProtections: [],
    relatedDetectors: [],
    duplicateBoundary: "",
    testPath:
      "tests/audit/unit/audit-v2/client-trusted-role-detector-v2.test.ts",
    statusReason: "",
  },
  "P11-V2": {
    category: "File Upload",
    subcategory: "Upload validation",
    reportableSources: ["multipart uploads", "form files", "storage uploads"],
    reportableSinks: ["file storage", "file processing"],
    invalidProtections: ["Frontend accept attributes without server checks"],
    relatedDetectors: ["P07-V2"],
    duplicateBoundary:
      "P11 owns file type and size validation; P07 owns generic request write validation.",
    testPath: "tests/audit/unit/audit-v2/upload-validation-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for upload validation.",
  },
  "P12-V2": {
    category: "Abuse Prevention",
    subcategory: "Rate limiting",
    reportableSources: ["public route", "expensive provider call"],
    reportableSinks: ["paid API call", "email/SMS/payment action"],
    invalidProtections: ["Authentication without rate limiting"],
    relatedDetectors: ["P17-V2"],
    duplicateBoundary:
      "P12 reports missing rate limits on expensive actions; P17 reports LLM prompt injection exposure even if rate limiting exists.",
    testPath:
      "tests/audit/unit/audit-v2/expensive-rate-limit-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for rate-limit precision.",
  },
  "P13-V2": {
    category: "Information Disclosure",
    subcategory: "Raw error disclosure",
    reportableSources: ["caught exception", "raw error object"],
    reportableSinks: ["client response", "API JSON response"],
    invalidProtections: ["Logging raw error and returning it to the client"],
    relatedDetectors: ["P14-V2"],
    duplicateBoundary:
      "P13 reports data returned to clients; P14 reports sensitive data written to server logs.",
    testPath: "tests/audit/unit/audit-v2/raw-error-returned-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for error disclosure.",
  },
  "P14-V2": {
    category: "Information Disclosure",
    subcategory: "Sensitive server logs",
    reportableSources: ["sensitive runtime object", "credential value"],
    reportableSinks: ["console log", "console error", "console warning"],
    invalidProtections: ["Logging complete objects with a later comment"],
    relatedDetectors: ["P13-V2"],
    duplicateBoundary:
      "P14 reports sensitive values in logs; P13 reports sensitive errors returned to clients.",
    testPath:
      "tests/audit/unit/audit-v2/sensitive-console-log-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for logging precision.",
  },
  "P15-V2": {
    category: "Secrets",
    subcategory: "Supabase service role client exposure",
    defaultConfidence: "high",
    reportableSources: ["Supabase service role credential"],
    reportableSinks: ["client-reachable Supabase client"],
    invalidProtections: ["NEXT_PUBLIC naming or client import hiding"],
    relatedDetectors: ["P02-V2"],
    duplicateBoundary:
      "P15 owns proven service-role client reachability; P02 owns generic public environment leaks.",
    testPath:
      "tests/audit/unit/audit-v2/supabase-service-role-client-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for Supabase service-role exposure.",
  },
  "P16-V2": {
    category: "Security Configuration",
    subcategory: "Browser security headers",
    reportableSources: ["Next.js config", "headers config"],
    reportableSinks: ["deployed browser responses"],
    invalidProtections: ["Comments or external assumptions without visible header configuration"],
    relatedDetectors: [],
    duplicateBoundary:
      "P16 owns browser security header configuration and does not duplicate route or authorization detectors.",
    testPath: "tests/audit/unit/audit-v2/security-config-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for security header coverage.",
  },
  "P17-V2": {
    category: "AI Security",
    subcategory: "Prompt injection exposure",
    reportableSources: [],
    reportableSinks: [],
    invalidProtections: [],
    relatedDetectors: [],
    duplicateBoundary: "",
    testPath:
      "tests/audit/unit/audit-v2/ai-prompt-injection-detector-v2.test.ts",
    statusReason: "",
  },
  "P18-V2": {
    category: "Input Validation",
    subcategory: "Open redirect",
    reportableSources: ["request-controlled redirect target"],
    reportableSinks: ["redirect response", "navigation response"],
    invalidProtections: ["Checking that a URL string exists without same-origin or allowlist validation"],
    relatedDetectors: ["P07-V2"],
    duplicateBoundary:
      "P18 owns redirect destinations; P07 owns generic request validation and writes.",
    testPath: "tests/audit/unit/audit-v2/open-redirect-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for open redirect precision.",
  },
  "P19-V2": {
    category: "Injection",
    subcategory: "Raw SQL interpolation",
    defaultConfidence: "high",
    reportableSources: ["request-controlled input"],
    reportableSinks: ["raw SQL string", "unsafe query API"],
    invalidProtections: ["Escaping by string concatenation without parameters"],
    relatedDetectors: ["P07-V2"],
    duplicateBoundary:
      "P19 owns raw SQL string construction; P07 owns generic write validation.",
    testPath:
      "tests/audit/unit/audit-v2/raw-sql-interpolation-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for raw SQL precision.",
  },
  "P21-V2": {
    category: "Authorization",
    subcategory: "SaaS access-control boundary",
    reportableSources: ["installation state", "repository/project request data"],
    reportableSinks: ["SaaS boundary mutation", "token creation", "scan execution"],
    invalidProtections: ["Login alone without ownership, signed state, or same-origin checks"],
    relatedDetectors: ["P06-V2", "P08-V2", "P10-V2"],
    duplicateBoundary:
      "P21 owns multi-tenant SaaS boundary flows; P06 owns single-record ownership; P08 owns admin authorization; P10 owns client-trusted privilege claims.",
    testPath:
      "tests/audit/unit/audit-v2/saas-access-control-boundary-detector-v2.test.ts",
    statusReason:
      "Partial contract pending a dedicated Rule Accuracy Pack for SaaS boundary scenarios.",
  },
};

function getPatternContract(patternId: AuditV2PatternId) {
  const contract = auditV2PatternRegistry.find(
    (pattern) => pattern.patternId === patternId,
  );

  if (!contract) {
    throw new Error(`Missing pattern registry contract for ${patternId}`);
  }

  return contract;
}

function externalRuleIdFor(patternId: AuditV2PatternId): string {
  return patternId.replace("-V2", "");
}

function fixtureReferencesFor(
  categories: DetectorFixtureCategory[],
  testPath: string,
): Partial<Record<DetectorFixtureCategory, string[]>> {
  return Object.fromEntries(
    categories.map((category) => [category, [testPath]]),
  ) as Partial<Record<DetectorFixtureCategory, string[]>>;
}

function buildPartialContract(
  patternId: AuditV2PatternId,
): DetectorAccuracyContract {
  const pattern = getPatternContract(patternId);
  const options = PARTIAL_CONTRACT_OPTIONS[patternId];
  const fixtureCategories: DetectorFixtureCategory[] = [
    "positive",
    "negative",
    "regression",
  ];

  return {
    externalRuleId: externalRuleIdFor(patternId),
    internalDetectorId: patternId,
    detectorVersion: "V2",
    name: pattern.patternName,
    category: options.category,
    subcategory: options.subcategory,
    legacyContractStatus: "partial",
    statusReason: options.statusReason,
    owner: "Audit V2",
    defaultSeverity: pattern.severity,
    defaultConfidence: options.defaultConfidence ?? "medium",
    summary: pattern.whatIsWrong,
    coreFindingCondition: pattern.whatIsWrong,
    requiredSignals: pattern.dangerousSignals,
    reportableSources: options.reportableSources,
    reportableSinks: options.reportableSinks,
    validProtections: pattern.safetySignals,
    invalidProtections: options.invalidProtections,
    nonFindingExamples: pattern.safetySignals.slice(0, 3),
    severityRules: [`Default severity follows the registry: ${pattern.severity}.`],
    confidenceRules: pattern.confidenceRules,
    evidenceFieldsRequired: COMMON_EVIDENCE_FIELDS,
    outputFieldsRequired: COMMON_OUTPUT_FIELDS,
    safeFileExclusions: DEFAULT_SAFE_FILE_EXCLUSIONS,
    fixtureCategoriesRequired: fixtureCategories,
    fixtureReferences: fixtureReferencesFor(fixtureCategories, options.testPath),
    relatedDetectors: options.relatedDetectors,
    duplicateBoundary: options.duplicateBoundary,
    stableFindingIdStrategy:
      "Use the detector pattern ID plus the scanner finding sequence for stable public finding IDs; evidence must preserve line and file context for de-duplication.",
    regressionPolicy: SHARED_REGRESSION_POLICY,
    docsPath: DETECTOR_CONTRACT_DOC_PATH,
    testPath: options.testPath,
  };
}

function buildFullContract(
  base: DetectorAccuracyContract,
  full: Omit<
    Partial<DetectorAccuracyContract>,
    | "externalRuleId"
    | "internalDetectorId"
    | "detectorVersion"
    | "legacyContractStatus"
    | "statusReason"
  >,
): DetectorAccuracyContract {
  return {
    ...base,
    ...full,
    legacyContractStatus: "full",
    statusReason: undefined,
    fixtureCategoriesRequired: FULL_FIXTURE_CATEGORIES,
    fixtureReferences: fixtureReferencesFor(
      FULL_FIXTURE_CATEGORIES,
      full.testPath ?? base.testPath ?? "",
    ),
  };
}

const secretsInSourceContract = {
  ...buildFullContract(buildPartialContract("P01-V2"), {
    name: "Secret hardcoded in source",
    category: "Secrets",
    subcategory: "Secrets in source and hardcoded credentials",
    defaultSeverity: "critical",
    defaultConfidence: "high",
    summary:
      "Detects credible literal secrets, credentials, tokens, private keys, service account material, connection strings, registry tokens, cloud credentials, and signing/authentication material committed in source or configuration artifacts.",
    coreFindingCondition:
      "A repository source, config, build, IaC, CI, Docker, script, manifest, or env-like file contains a literal value that credibly looks like a secret, credential, token, password, private key, signing secret, connection string, service account credential, registry token, cloud credential, provider credential, or authentication material, and the value is not clearly a placeholder, fake docs/tests example, public identifier, generated safe fixture, test-only dummy value, or environment/secret-manager reference.",
    requiredSignals: [
      "provider-specific secret prefix or format such as Stripe secret keys, GitHub tokens, Slack tokens, SendGrid keys, AWS keys, npm tokens, OpenAI-compatible keys, Anthropic keys, or Supabase service-role JWT-like values",
      "private key, service account JSON private key, credential URI, Authorization header literal, registry token, cloud/IaC credential, CI/CD secret literal, or Kubernetes Secret data/stringData",
      "sensitive assignment context plus a non-placeholder high-entropy, base64-like, hex-like, JWT-like, password-like, signing, session, webhook, encryption, OAuth, SMTP, database, or provider credential value",
    ],
    reportableSources: [
      "source code, server-only modules, scripts, package scripts, and application configuration files",
      "YAML, JSON, TOML, INI, XML, env-like, Dockerfile, docker-compose, GitHub Actions, GitLab CI, Terraform, Kubernetes, Helm, package manager, cloud credential, and service account files",
      "literal provider tokens, private keys, service account JSON, credential URIs, Authorization headers, signing secrets, JWT/session/cookie/CSRF/webhook secrets, database passwords, cloud credentials, and registry tokens",
    ],
    reportableSinks: [
      "committed source-controlled artifact containing the secret value",
      "runtime configuration loaded from repository files rather than an environment variable or secret manager",
      "CI/CD, IaC, Docker, manifest, package manager, or service configuration that would expose the literal credential to repository readers or build/deploy systems",
    ],
    validProtections: [
      "environment variable references such as process.env, import.meta.env, env(), os.environ, System.getenv, or CI secrets expressions",
      "secret-manager references such as AWS Secrets Manager, Vault, SSM Parameter Store, GCP Secret Manager, Azure Key Vault, Doppler, and 1Password",
      "clearly fake placeholders, masked/redacted values, empty/null/undefined values, public identifiers, publishable keys, public client IDs, public URLs, analytics IDs, checksums, UUIDs, generated lockfile integrity hashes, and safe docs/tests/fixtures/examples",
      "safe .env.example, .env.sample, .env.template, and .env.schema files with placeholders only",
      "detector regex patterns, type/schema field names, generated SDK clients with token field names only, and public certificate material without private key material",
    ],
    invalidProtections: [
      "comments claiming a real-looking provider secret or private key is test-only in a production source path",
      ".gitignore or env-ignore coverage when the actual secret literal is already committed",
      "partial redaction that leaves usable key material, split string concatenation, base64 encoding, reversible obfuscation, or encryption with the encryption key committed nearby",
      "eslint-disable, secretlint-disable, scanner allow comments, route auth, rate limits, CORS, CSRF, validation, access control, moving the value to another committed config file, or placing the secret under Docker, CI, IaC, scripts, or package manager configuration",
      "public/client env prefixes, minification, build-time hiding, or server-side route guards when the risk is the source-controlled secret value itself",
    ],
    nonFindingExamples: [
      "process.env.SECRET, import.meta.env.SECRET, env(\"SECRET\"), os.environ, System.getenv, and CI secrets expressions",
      "AWS Secrets Manager, Vault, Key Vault, Secret Manager, SSM Parameter Store, Doppler, or 1Password references",
      "YOUR_API_KEY, replace-me, <secret>, dummy, fake, test, redacted, empty/null/undefined, and safe .env.example placeholders",
      "Stripe publishable keys, Firebase public client config, Google client IDs, public analytics IDs, public URLs, reCAPTCHA site keys, Sentry DSNs without secret auth, checksums, hashes, UUIDs, lockfile integrity strings, detector regexes, schema field names, and public keys/certificates only",
      "docs, tests, fixtures, examples, migrations, seeds, and generated files when values are clearly fake, placeholder-only, or detector test corpora",
    ],
    severityRules: [
      "Critical when private key material, service account JSON, cloud credential, database URL/password, OAuth client secret, signing secret, session/JWT/cookie secret, webhook secret, or provider token appears real in production/source/config/IaC/CI paths.",
      "Critical when the secret enables write/admin/cloud/provider/billing/deploy/repository access or when linked credential parts are present, such as AWS access key plus secret access key, username plus password plus host, or client ID plus client secret.",
      "High when a provider API key/token appears credible but exact privilege is unknown, when a test-mode provider secret appears in production source, or when SMTP, registry, package manager, database, Redis, GitHub, Slack, LLM, Stripe, Supabase service_role, Auth0, Clerk, Docker, CI, IaC, or app config values are hardcoded.",
      "Warning when the context is sensitive and high-entropy but provider/privilege is unclear, the credential appears local/dev in non-test source, a generated-file policy is unclear, or a base64/hex token requires manual review.",
      "Info/manual review when public-vs-private semantics, official example status, partial redaction, seed/migration deployment scope, or custom provider format cannot be proven locally.",
    ],
    confidenceRules: [
      "High when provider-specific formats, private key blocks, service account JSON, credential URIs, Authorization headers, registry tokens, cloud credentials, or CI/IaC secret contexts are visible.",
      "Medium when a sensitive field or assignment contains high-entropy base64, hex, JWT-like, password-like, or credential-like material but the provider is unclear.",
      "Low when the value is suspicious but may be fake, partially redacted, local/dev-only, public-vs-private ambiguous, generated, seed-like, or an unknown custom provider format.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "secretType",
      "secretSignal",
      "exposedValuePreview",
      "context",
      "problem",
      "evidence",
      "line",
      "file",
      "severity",
      "confidence",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "secretType",
      "secretSignal",
      "exposedValuePreview",
      "context",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "lock files",
      "mock files",
      "type/generated clients",
      ".env.example, .env.sample, .env.template, and .env.schema placeholder files",
      "detector regex and pattern corpora when values are explicitly fake",
    ],
    relatedDetectors: [
      "P02-V2",
      "P03-V2",
      "P04-V2",
      "P06-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P13-V2",
      "P14-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P01 owns actual hardcoded secret values in source, config, env-like files, CI/CD, IaC, Docker, scripts, manifests, package manager config, and repository artifacts. P03 owns env-file ignore/source-control hygiene when no actual secret value is required. P02 owns public/static/client exposure. P13 owns runtime raw error disclosure. P14 owns secrets written to logs. P17 owns prompt injection. P19 owns unsafe SQL construction. P04/P06/P08/P10/P12/P18/P21 own authentication, authorization, rate limiting, redirect, and SaaS boundary risks.",
    stableFindingIdStrategy:
      "Use detector ID plus normalized file path, line, secret type, and redacted preview/fingerprint; never use the full secret value in the stable finding ID.",
    regressionPolicy:
      "New false positives become negative regression fixtures, new false negatives become positive regression fixtures, ambiguous real-world cases become manual-review fixtures, and every regression must preserve the bug scenario without full secret values, user-specific data, or live credentials.",
    docsPath: "docs/audit/rule-accuracy-packs/secrets-in-source-rule-accuracy-pack-015.md",
    testPath: "tests/audit/unit/audit-v2/secret-in-source-v2.test.ts",
  }),
  externalRuleId: "SEC-SECRETS-SOURCE-001",
};

const publicExposureContract = {
  ...buildFullContract(buildPartialContract("P02-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/public-exposure-rule-accuracy-pack-008.md",
    testPath: "tests/audit/unit/audit-v2/next-public-leak-v2.test.ts",
    defaultSeverity: "critical",
    defaultConfidence: "high",
    summary:
      "Detects sensitive, internal, private, or server-only material exposed through public/static assets, browser-visible configuration, client bundles, public source maps, unauthenticated debug/config routes, public download/share surfaces, or public build output.",
    coreFindingCondition:
      "A public or client-reachable surface, such as public/static/assets/www/dist/build/out output, browser-public env prefixes, client runtime config, client bundle code, source maps, unauthenticated debug/config/env/status/download/share/report/export routes, or build-copy paths, exposes sensitive/internal/private/server-only material and no valid server-side guard, matching middleware, verified share/download authorization, strict safe allowlist, safe placeholder template, private source-map policy, or build exclusion is proven before exposure.",
    requiredSignals: [
      "Public or client-reachable surface",
      "Sensitive, internal, private, or server-only file, value, source map content, runtime config, route response, download, share, build output, or client import",
      "Absence of a valid protection or strict safe allowlist before the public/client exposure",
    ],
    reportableSources: [
      "public, static, assets, www, dist, build, and out directories, including monorepo app/package public output",
      "NEXT_PUBLIC, VITE, REACT_APP, PUBLIC, NUXT_PUBLIC, ASTRO_PUBLIC, GATSBY, and EXPO_PUBLIC environment variables",
      "public source maps and production source-map configuration",
      "window.__ENV__, window.__CONFIG__, window.__APP_CONFIG__, __NEXT_DATA__, inline browser scripts, and client bundles",
      "unauthenticated API/debug/config/env/status/diagnostics/download/share/report/export routes",
      "build, copy, deploy, and package scripts that move files into public/client output",
      "client-reachable imports of server-only, secret, admin, private, or internal modules",
    ],
    reportableSinks: [
      "public static file served without authentication",
      "browser-visible environment or runtime configuration",
      "client bundle or source map",
      "public route response, download, share, report, export, status, debug, env, or config response",
      "public build output or copy target",
      "client import boundary that can expose server-only implementation or configuration",
    ],
    validProtections: [
      "Safe public assets such as images, fonts, CSS, robots, sitemap, favicon, manifest, and public catalog data without sensitive content",
      "Placeholder-only .env.example, .env.sample, .env.template, or .env.schema files",
      "Strict safe-field allowlists for public config and intentionally public browser environment values",
      "Server-side requireAuth, requireAdmin, requireInternal, policy, ownership, or matching middleware protection before returning sensitive route data",
      "Verified share token, download authorization, public flag, or ownership check before private download/share/report responses",
      "Private, disabled, hidden, upload-only, or no-sourcesContent production source maps when no sensitive/internal public reference is visible",
      "Server-only module boundaries and build scripts that exclude sensitive files from public/client output",
    ],
    invalidProtections: [
      "robots.txt disallow rules, obscure filenames, README warnings, comments, TODOs, or logging",
      "gitignore when the file is already under public/static/client output",
      "CORS, CSRF, client redirects, hidden UI, page auth, or layout auth while the static asset itself is public",
      "Publicly served production source maps with sourcesContent, secret references, or internal/server paths",
      "Browser-public environment names carrying server-only secrets, tokens, database URLs, private keys, or provider secret values",
      "Partial redaction while returning full process.env, full config spreads, headers, cookies, sessions, or server config",
      "Debug query parameters, unverified share tokens, public download tokens, middleware matchers that miss the route, or unused safe helpers",
    ],
    nonFindingExamples: [
      "Harmless public assets, robots, sitemap, manifest, favicon, CSS, images, fonts, safe public catalogs, and bounded public metadata",
      "Docs, README, tests, fixtures, examples, generated files, migrations, seed data, and payload corpora that only mention public-exposure wording",
      "Safe public environment values such as app URLs, publishable keys, anonymous browser keys, analytics IDs, client IDs, site keys, DSNs, and browser-restricted API keys",
      "Protected debug/config/download/share routes where a server-side guard, matching middleware, verified share token, public flag, or ownership check happens before the sensitive response",
      "Safe placeholder env templates and source maps that are disabled, private, hidden/upload-only, or public without source content or sensitive/internal references",
    ],
    severityRules: [
      "Critical when public/client exposure includes credentials, env files, private keys, database URLs, service accounts, database dumps, private reports, headers, cookies, sessions, process.env, or protected business data.",
      "High when public/client exposure includes internal config, source maps with source content, server-only implementation details, build output leakage, or client imports of server/internal/admin modules.",
      "Warning when a public/client boundary is likely and sensitivity is inferred from internal names, config paths, or unresolved imports.",
      "Info/manual review when a public artifact, source map, copy script, placeholder, or unresolved guard is suspicious but sensitivity or reachability cannot be proven locally.",
    ],
    confidenceRules: [
      "High when the public/client surface and sensitive material are visible in the same file, route, build script, source map, env assignment, runtime config, or resolved import.",
      "Medium when client reachability is visible and server/internal exposure is strongly implied by import path or bundle content but the implementation is not fully resolved.",
      "Low when an artifact name, unresolved guard, source-map path, placeholder value, or config copy is suspicious but requires manual review to prove exposure.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "exposureType",
      "sensitiveSignal",
      "problem",
      "evidence",
      "line",
      "file",
      "severity",
      "confidence",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "exposureType",
      "sensitiveSignal",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "safe public assets",
      "placeholder env templates",
      "safe public catalogs and metadata",
    ],
    relatedDetectors: [
      "P01-V2",
      "P03-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P09-V2",
      "P10-V2",
      "P11-V2",
      "P12-V2",
      "P15-V2",
      "P17-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P02 owns public/client-reachable exposure of sensitive, internal, private, or server-only material through public assets, browser config, client bundles, source maps, debug/config routes, downloads/shares, and build output; P01 owns generic hardcoded source secrets; P03 owns env ignore/source-control hygiene; P06 owns object ownership authorization; P07 owns write validation; P08 owns admin authorization; P09 owns webhook authenticity; P10 owns client-trusted privilege claims; P11 owns upload validation; P12 owns abuse throttling; P15 owns Supabase service-role client execution; P17 owns prompt-injection exposure; P21 owns broader SaaS boundary flows.",
  }),
  externalRuleId: "SEC-DATA-PUBLIC-EXPOSURE-001",
};

const envIgnoreContract = buildFullContract(buildPartialContract("P03-V2"), {
  docsPath: "docs/audit/rule-accuracy-packs/env-ignore-rule-accuracy-pack-005.md",
  testPath: "tests/audit/unit/audit-v2/env-gitignore-v2.test.ts",
  defaultConfidence: "high",
  summary:
    "Detects real environment files that are committed, trackable, insufficiently ignored, or accidentally re-included by gitignore rules.",
  coreFindingCondition:
    "A real .env, .env.*, .envrc, or env-like file exists or is referenced by tooling, and effective .gitignore coverage is missing, incomplete, misleading, overridden by unsafe unignore rules, or present only in deployment/package ignore files that do not protect source control.",
  requiredSignals: [
    "Repository-visible sensitive env file, env tooling reference, unsafe .gitignore unignore, or misleading env ignore pattern",
    "Missing effective .gitignore coverage for the real env file path",
    "No safe-template-only condition such as placeholder .env.example, .env.sample, .env.template, or .env.schema",
  ],
  reportableSources: [
    ".env and sensitive .env.* files",
    ".envrc files that export secrets or load real env files",
    ".gitignore rules",
    "docker-compose env_file entries",
    "package scripts and dotenv/env-cmd references",
    ".dockerignore, .npmignore, and .vercelignore env rules without .gitignore coverage",
    "nested package/app env files in monorepos",
  ],
  reportableSinks: [
    "git-trackable environment file",
    "unsafe gitignore unignore",
    "incomplete gitignore coverage",
    "misleading deployment/package ignore coverage",
    "tooling reference to an unignored real env file",
  ],
  validProtections: [
    ".gitignore uses .env* or **/.env* to cover real env files",
    "Safe unignore exceptions only for .env.example, .env.sample, .env.template, or .env.schema",
    "Package-local .gitignore covers the nested env file",
    "Tooling references only safe templates or references real env files already ignored by .gitignore",
    "Placeholder-only example/template env files are intentionally tracked",
  ],
  invalidProtections: [
    ".dockerignore, .npmignore, or .vercelignore without matching .gitignore protection",
    "Comments or README warnings saying not to commit env files",
    ".gitignore ignores .env only while .env.local, .env.production, or .env.* remain trackable",
    ".gitignore has .env* but later unignores !.env, !.env.local, or !.env.production",
    "Ineffective patterns such as env, *.env, or .env/",
    "A secret scanner exists while env files remain git-trackable",
  ],
  nonFindingExamples: [
    ".env.example, .env.sample, .env.template, or .env.schema with placeholder-only values",
    "Docs, README, tests, fixtures, generated examples, and CI secret expressions that only mention env names",
    ".gitignore correctly ignores real env files and unignores only safe templates",
    "Package script copies .env.example to .env while .env is ignored",
    "Docker Compose references .env while .env is ignored",
  ],
  severityRules: [
    "Critical when a repository-visible real env file appears to contain production credentials, database URLs, private keys, API keys, tokens, payment keys, or admin credentials.",
    "High when a sensitive env file is trackable, a sensitive env file is explicitly unignored, production/staging env files are referenced without ignore coverage, or monorepo env files are uncovered.",
    "Medium when ignore rules appear intended but incomplete or ineffective.",
    "Low/manual review when an unusual env-like file, .envrc loader, nested ignore scope, or sample/template app is ambiguous.",
  ],
  confidenceRules: getPatternContract("P03-V2").confidenceRules,
  evidenceFieldsRequired: [
    "envFile",
    "ignoreEvidence",
    "problem",
    "line",
    "file",
    "recommendation",
  ],
  outputFieldsRequired: [
    ...COMMON_OUTPUT_FIELDS,
    "envFile",
    "ignoreEvidence",
    "problem",
    "recommendation",
  ],
  safeFileExclusions: [
    "docs",
    "README",
    "tests",
    "fixtures",
    "generated examples",
    "safe template env files",
  ],
  relatedDetectors: ["P01-V2", "P02-V2", "P15-V2"],
  duplicateBoundary:
    "P03 reports environment files being committed, trackable, insufficiently ignored, or accidentally re-included; P01 reports actual secret values regardless of file type; P02 reports browser-public environment exposure; P15 reports Supabase service-role client reachability.",
});

const privateRouteAuthContract = {
  ...buildFullContract(buildPartialContract("P04-V2"), {
    docsPath: "docs/audit/rule-accuracy-packs/private-route-auth-rule-accuracy-pack-011.md",
    testPath: "tests/audit/unit/audit-v2/private-route-auth-v2.test.ts",
    defaultConfidence: "high",
    summary:
      "Detects private, authenticated-only, or protected request surfaces that reach private data, private page rendering, or protected server actions without proven server-side authentication before the access or action.",
    coreFindingCondition:
      "A private route path, private page, authenticated-only API handler, server action, tRPC procedure, GraphQL resolver, Express/Fastify/Koa/Hono/Nest route, or protected-data helper reaches private business data, private responses, downloads, jobs, repository/integration/account/billing data, or protected mutations, and no effective server-side authentication guard, authenticated wrapper, matching middleware, layout protection, verified API key/session/JWT/provider check, protectedProcedure, GraphQL context guard, framework middleware, AuthGuard, or machine/internal signature is proven before that access or action.",
    requiredSignals: [
      "Private/authenticated-only surface or protected data/action signal such as dashboard, account, settings, profile, billing, projects, repositories, scans, findings, reports, integrations, notifications, files, workflows, organization, team, private API, or server action",
      "Reachable request, page, RPC, GraphQL, framework, or server-action surface",
      "Private page render, private API response, database read/mutation, private service read, protected mutation/job, file download, provider action, or private business-data sink",
      "Absence of a valid server-side authentication guard before the protected access or action",
    ],
    reportableSources: [
      "Next.js app/pages private routes and API route handlers",
      "server actions and form actions",
      "tRPC public procedures and callable RPC handlers",
      "GraphQL queries and mutations",
      "Express, Fastify, Koa, Hono, and Nest request handlers",
      "private route groups, dashboard/account/settings/billing/project paths, and protected service helpers called by request surfaces",
      "private business data, repository, installation, report, scan, finding, integration, notification, file, workflow, organization, and member access",
    ],
    reportableSinks: [
      "private page render",
      "private API or RPC response",
      "database read or private service read",
      "database mutation or protected server action",
      "private file download or stream",
      "private job, scan, workflow, export, notification, provider, repository, or integration action",
    ],
    validProtections: [
      "Server-side requireAuth, requireUser, requireSession, requireAuthenticatedUser, assertAuth/assertUser/assertSession, or equivalent blocking guard before protected access",
      "auth().protect, auth.protect, Clerk auth/currentUser with a blocking user/session check, NextAuth getServerSession with a blocking check, Auth0 withApiAuthRequired, Supabase/Firebase/provider verification, JWT verification, or trusted API key/session-cookie verification before protected access",
      "requireAdmin, requireRole, requirePermission, policy, or authorization guard when it also proves authentication before protected data access",
      "Authenticated wrapper or resolved helper that enforces server-side authentication before invoking the handler",
      "Auth-derived user identity passed into a scoped get...ForUser-style service before private data is returned, with a not-found/return path for missing data",
      "Middleware whose matcher actually covers the private route before execution",
      "Layout protection that actually wraps child private pages",
      "protectedProcedure, GraphQL context guard, Express/Fastify/Koa/Hono/Nest middleware, or AuthGuard before handler work",
      "Server actions guarded before mutation",
      "Internal machine signature, cron secret, verified share token, or trusted delegated token only for routes designed for that boundary",
    ],
    invalidProtections: [
      "Client-side requireAuth/useUser/useSession checks, client redirects, hidden buttons, hidden sidebars, route group names, localStorage, sessionStorage, or window checks",
      "Unused auth imports, ignored auth results, missing await, auth helpers called after protected access, or auth wrappers that do not enforce authentication",
      "request body, query, header, cookie, form, or unverified JWT identity claims used as authentication",
      "JWT decode without verification, cookie existence checks, header existence checks, comments, TODOs, logging, monitoring, CORS, CSRF, input validation, or rate limiting",
      "Middleware matchers that miss the private route, layout guards that do not wrap the child page, page-only auth while a private API/server action remains open, or API/page cross-surface assumptions without direct protection",
    ],
    nonFindingExamples: [
      "Public marketing, pricing, blog, docs, login, signup, logout, health, sitemap, robots, public catalog, and safe public config routes",
      "Docs, README, tests, fixtures, generated files, migrations, seed data, UI-only links, and logging-only private-sounding strings",
      "Private routes protected by server-side guards, wrappers, matching middleware, layout protection, protectedProcedure, GraphQL context checks, framework middleware, AuthGuard, or trusted delegated machine/share tokens before protected access",
      "Optional-auth public fallback routes that query explicitly public data and do not require a private account/session boundary",
      "Server-only helpers that are not request reachable unless called by an unprotected request surface",
    ],
    severityRules: [
      "Critical when unauthenticated access reaches billing, invoice, repository, installation, scan, report, finding, integration, API key, token, secret, organization, member, private file, export, workflow, job, or private mutation/provider action.",
      "High when unauthenticated access reaches private dashboard, project, profile, account, settings, notification, message, private page, private API response, or protected service read.",
      "Warning when private reachability, wrapper behavior, middleware coverage, layout coverage, internal-only status, or helper enforcement is ambiguous and needs manual review.",
      "No finding when a valid server-side authentication boundary is proven before the protected access/action or the surface is public/low-risk by contract.",
    ],
    confidenceRules: [
      "High when a concrete private request surface and protected data/action sink are visible with no valid server-side authentication before the sink.",
      "Medium when a private data/action sink is visible on a request surface but private reachability is inferred from names, paths, or framework conventions.",
      "Low when an unresolved helper, ambiguous middleware/proxy, internal-only route, optional-auth fallback, tiny wrapper, or private path without a proven sink requires manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "privateSignal",
      "sink",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "severity",
      "confidence",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "privateSignal",
      "sink",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "public marketing and auth pages",
      "safe public config and catalog routes",
      "UI-only components and links",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P09-V2",
      "P10-V2",
      "P11-V2",
      "P12-V2",
      "P15-V2",
      "P17-V2",
      "P18-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P04 owns missing server-side authentication on private/authenticated-only routes, pages, API handlers, server actions, RPC/GraphQL/framework request surfaces, and protected data/actions; P08 owns missing admin/privileged authorization after authentication; P06 owns object ownership/IDOR; P07 owns unsafe writes; P10 owns client-trusted roles or scopes; P12 owns abuse throttling; P17 owns prompt-injection exposure; P02 owns public/client data exposure; P18 owns unsafe redirects; P09 owns webhook authenticity; P01 owns hardcoded secrets.",
  }),
  externalRuleId: "SEC-AUTH-PRIVATE-ROUTE-001",
};

const serverActionAuthContract = {
  ...buildFullContract(buildPartialContract("P05-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/server-action-auth-rule-accuracy-pack-018.md",
    testPath: "tests/audit/unit/audit-v2/server-action-auth-v2.test.ts",
    defaultSeverity: "high",
    defaultConfidence: "high",
    summary:
      "Detects callable Next.js or React Server Actions and Server Functions that perform sensitive reads, writes, provider work, jobs, cache invalidation, redirects, or private returns without proven action-level server-side authentication and authorization before the work.",
    coreFindingCondition:
      "A reachable Server Action, inline server function, action-named export, client-imported action, form action, safe-action wrapper, or server-action helper reaches a sensitive/private database read, database mutation, provider call, job/export/scan creation, storage/signing action, cache invalidation, redirect after mutation, membership/billing/admin/security change, or private data return, and no effective server-side authentication and authorization guard, resolved protected action wrapper, or resolved secure DAL/service authorization is proven before that operation or return.",
    requiredSignals: [
      "Server Action or Server Function indicator such as file-level use server, inline use server, exported async action, action-named file, client-imported action, form action, formAction, useActionState, startTransition, event handler action call, protectedAction/authAction/withAuthAction/actionClient/safeAction/serverAction/zsa wrapper, or server action passed to a client component",
      "Reachable or callable action surface rather than a server-only helper with no action signal",
      "Sensitive/private operation such as protected database read/mutation, private DTO/raw record return, provider call, job/scan/export/report creation, storage signed URL/file action, cache revalidation after private work, redirect after mutation, membership/billing/API-key/integration/admin/support/security change, email/notification tied to private data, or action using form/input/client IDs to mutate server state",
      "Absence of action-level server-side authentication and authorization, resolved secure wrapper, or resolved secure DAL/service guard before the sensitive operation or return",
    ],
    reportableSources: [
      "FormData values, hidden form fields, bound action arguments, action parameters, input/body objects, action state values, client component props, inline action closures, route/search params captured by actions, request headers/cookies used insecurely, and client-supplied user, org, project, repository, installation, scan, finding, report, artifact, role, permission, token, callback, provider, or storage identifiers",
      "Server action entrypoints in app/actions.ts, app/**/actions.ts, src/actions, server/actions, server-actions.ts, *.actions.ts, inline page/component actions, and exported functions imported into Client Components",
      "Action wrappers and helper clients such as protectedAction, authAction, withAuthAction, createSafeAction, actionClient, safeAction, serverAction, zsa, and next-safe-action-style clients",
    ],
    reportableSinks: [
      "database create, update, upsert, delete, updateMany, deleteMany, insert, set, push, mutate, private find/read returned to the client, and raw private record returns",
      "user, account, profile, project, repository, workflow, scan, finding, report, artifact, organization, team, membership, invitation, billing, subscription, invoice, payment, refund, role, permission, admin, support, impersonation, integration, API-key, token, or security mutations",
      "provider calls, GitHub/installation/repository actions, email/SMS/notification sending tied to private data, queue/job/scan/export/report/workflow creation, upload/store/delete/sign URL/download actions, cache revalidation after private work, and redirects after mutation",
    ],
    validProtections: [
      "requireAuth, requireUser, requireSession, assertAuthenticated, ensureAuthenticated, getAuthenticatedUser, auth/currentUser/getServerSession/getUser with a blocking session or user check before sensitive work",
      "requirePermission, requireRole, requireAdmin, can, policy, ability, authorize, requireProjectAccess, requireOrgAccess, requireRepositoryAccess, requireScanAccess, requireObjectAccess, ownership, membership, hierarchy, provider-ID mapping, or object/tenant/project/repository authorization before the sensitive operation",
      "Resolved protectedAction, authAction, withAuthAction, actionClient/safeAction/serverAction/zsa middleware, or equivalent wrapper that rejects unauthenticated/unauthorized callers before the handler runs",
      "Resolved DAL/service helper that requires trusted server-derived user, session, organization, project, repository, or scoped context and authorizes before mutation/read",
      "Trusted identity from server cookies, headers, session providers, or server-owned mappings, not from action parameters or hidden form fields",
      "Public login, signup, password-reset, magic-link, contact, newsletter, validation-only, safe public DTO, and public catalog actions that do not perform private reads/writes/provider-cost work requiring existing auth",
      "Safe DTO returns, scoped job payloads after authorization, signed scoped tokens after authorization, object/project/org membership checks before work, and docs/tests/fixtures/examples/generated/migrations/seed safe files",
    ],
    invalidProtections: [
      "Protected page/layout, route group name, authenticated dashboard page, hidden button, disabled form control, hidden sidebar, client redirect, useUser/useSession, localStorage/sessionStorage, comments, TODOs, logging, monitoring, CORS, CSRF, rate limiting, frontend debounce, CAPTCHA, or input/schema validation only",
      "Trusting action parameters, formData/body/query/header/cookie values, hidden userId/orgId/role/token, client-supplied scope, unverified token, or model/AI output as authorization",
      "Unused auth imports, imported-but-unused wrappers, auth result ignored, auth() or getServerSession() called without blocking failure, missing await on async auth, auth after mutation/provider/job/signing/cache/return, unauthorized catch that continues, fallback anonymous/system user, or wrapper declared while a raw action is exported separately",
      "Protected route/API/page assumptions, middleware coverage assumptions, service helper calls whose implementation ignores or does not receive trusted context, partial object checks that leave P06-owned ownership gaps, and downstream boundary loss that belongs to P21",
    ],
    nonFindingExamples: [
      "Public signup, login, password reset, magic link, contact, newsletter, validation-only, public catalog, and safe public DTO actions with no private read/write/provider-cost operation requiring existing authentication",
      "Actions that call requireAuth, auth plus blocking session/user check, getServerSession plus blocking check, currentUser plus blocking check, requirePermission, requireProjectAccess, requireOrgAccess, requireRepositoryAccess, requireObjectAccess, or equivalent before sensitive work",
      "Actions wrapped in a resolved protectedAction/withAuthAction/authAction/actionClient/safeAction/serverAction/zsa auth middleware before the handler",
      "Actions delegating to resolved secure DAL/service helpers that enforce trusted user/org/project/repository context before protected work",
      "Server-only helpers that are not exported/imported as actions, docs/tests/fixtures/examples/generated/migrations/seeds, and cases where P04, P06, P08, P10, P12, P13, P14, P16, P17, P18, P19, P21, P01, P02, or P03 is the more precise owner",
    ],
    severityRules: [
      "Critical when unauthenticated or unauthorized action callers can change role, permission, admin, membership, billing, provider, API-key, token, secret, impersonation, organization, repository, project, scan, finding, report, artifact, storage, or security state, sign private URLs, create/delete keys, trigger provider actions, delete private resources, or create scan/export/job workflows from client IDs.",
      "High when an action reads/returns private dashboard/account/project/report/finding/billing data, mutates private records, sends private notifications, triggers provider/email/export/scan/revalidation work, or relies on page/layout protection without action-level guard.",
      "Medium when partial auth exists but object/project/org authorization, wrapper coverage, DAL behavior, private DTO boundary, or ordering is incomplete.",
      "Info/manual review when reachability, public-vs-private intent, unresolved wrapper/helper behavior, service-layer authorization, bound authenticated page context, signed-token helper behavior, or cache sensitivity cannot be proven locally.",
    ],
    confidenceRules: [
      "High when a concrete Server Action signal and sensitive operation are visible in the same action with no valid pre-operation auth/authz.",
      "Medium when the action is callable and sensitive work is visible but some source, wrapper, helper, or DTO boundary is partially inferred.",
      "Low when the action appears sensitive but reachability, wrapper enforcement, service-layer auth, page-bound action reachability, public/private intent, signed form token, custom session helper, or cache/data sensitivity is unresolved and needs manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "actionSignal",
      "sensitiveOperation",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "severity",
      "confidence",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "actionSignal",
      "sensitiveOperation",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "storybook",
      "mock files",
      "public auth flows and validation-only public forms",
      "server-only helpers without action reachability",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P03-V2",
      "P04-V2",
      "P06-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P13-V2",
      "P14-V2",
      "P16-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P05 owns callable Server Actions and Server Functions that perform private/sensitive work without action-level server-side authentication/authorization or a resolved secure wrapper/DAL before the work. P04 owns missing authentication on private pages/API/RPC routes when no server action surface exists. P06 owns simple object ownership/IDOR when action-level auth exists but object authorization is missing. P08 owns admin/role authorization gaps on admin surfaces. P10 owns direct trust of client-supplied role, user, org, tenant, scope, or privilege claims. P21 owns downstream SaaS boundary continuity after partial guard. P12 owns rate limits, P13 raw errors, P14 logs, P16 headers, P17 prompt injection, P18 redirects, P19 SQL, P01 source secrets, P02 public/client exposure, and P03 env ignore hygiene.",
  }),
  externalRuleId: "SEC-AUTH-SERVER-ACTION-001",
};

const idorOwnershipContract = {
  ...buildFullContract(buildPartialContract("P06-V2"), {
    docsPath: "docs/audit/rule-accuracy-packs/idor-ownership-rule-accuracy-pack-007.md",
    testPath: "tests/audit/unit/audit-v2/idor-ownership-detector-v2.test.ts",
    defaultSeverity: "critical",
    defaultConfidence: "high",
    summary:
      "Detects reachable IDOR, BOLA, and object ownership gaps where a request-controlled object identifier reaches protected object access without object-level authorization before the sink.",
    coreFindingCondition:
      "A user-controllable route param, query, body, header, cookie, form, JWT, GraphQL argument, tRPC input, service parameter, storage key, repository identifier, installation identifier, or object slug reaches a protected object read, update, delete, download, export, signed URL, sharing, job, or provider action, and no trusted ownership scope, membership check, object policy, parent-child authorization chain, admin/system guard, public/share token verification, or equivalent server-side object authorization is proven before that sink.",
    requiredSignals: [
      "Request-controlled object or resource identifier",
      "Protected object read, mutation, download, export, signed URL, share, job, provider, storage, raw SQL, ORM, GraphQL, tRPC, Express, Fastify, or server action sink",
      "Absence of object-level authorization or trusted ownership scope before the protected data access or mutation",
    ],
    reportableSources: [
      "route params",
      "query parameters",
      "request body",
      "headers and cookies",
      "form data",
      "JWT/session-like client input",
      "GraphQL arguments",
      "tRPC input",
      "service parameters reached from request surfaces",
      "client-supplied storage keys, file paths, repository names, installation IDs, object slugs, and share targets",
    ],
    reportableSinks: [
      "ORM, Supabase, Mongo, Sequelize, TypeORM, Drizzle, or raw SQL object read/update/delete/upsert",
      "object download, storage read, signed URL creation, file stream, export, report, share, invite, or job trigger",
      "repository, installation, scan, finding, billing, payment, API key, token, or provider object action",
      "GraphQL, tRPC, Express, Fastify, and server action request handlers that perform protected object work",
    ],
    validProtections: [
      "Lookup scoped by trusted server-side session user, owner, tenant, organization, account, workspace, repository, project, or membership data before the sink",
      "Parent-child authorization chain proving the protected child belongs to the authorized parent before access",
      "requireOwnership, requireProjectAccess, requireOrgAccess, requireRepositoryAccess, requireScanAccess, requireFindingAccess, requireMembership, requireTenantAccess, assertCanAccessResource, authorizeObject, policy, can, or equivalent guard before the sink",
      "Object loaded first and rejected before return, mutation, download, signed URL, export, share, job, or provider action",
      "Trusted DB/session/provider-derived identifiers, verified admin/system guard, resolved service authorization, storage key derived from trusted scope, public/share token verification, raw SQL trusted predicate, composite where clause, or transaction ordering before protected work",
      "GraphQL/tRPC middleware, route middleware, or service wrapper that actually covers the object surface and enforces object authorization before the sink",
    ],
    invalidProtections: [
      "requireAuth, login checks, protectedProcedure, auth middleware, CSRF, CORS, input validation, UUID/CUID/ULID/Hashid/Zod/type validation, comments, TODOs, logging, monitoring, or client UI guards without object authorization",
      "User existence checks, organization membership checks without object relationship, parent checks that do not prove child ownership, or authorization after the protected sink",
      "Trusting body.userId, body.orgId, body.ownerId, body.tenantId, x-user-id, x-org-id, x-tenant-id, client role, client admin flag, decoded but unverified JWT, or any client-controlled scope as ownership",
      "findUnique or raw SQL by request id followed by return, mutation, download, signed URL, export, share, job, or provider work without an object-level guard",
      "Controls owned by P08, P10, P17, P03, P12, P11, P01, or P09 that do not prove object ownership for the P06 sink",
    ],
    nonFindingExamples: [
      "Harmless IDOR wording, params.id examples, object IDs, ownership strings, or admin text in docs, tests, fixtures, generated files, migrations, seed data, Prisma enums, UI display, or logging-only code",
      "Authorization lookup queries before the guard decision when no protected business data has been returned or mutated yet",
      "Object access scoped by trusted session, DB membership, provider identity, admin/system guard, verified share token, public flag, parent-child relationship, or composite trusted predicate before the protected sink",
      "Low-risk health checks, robots, sitemap, static assets, cached public reads, and bounded CRUD that does not use a client-selected protected object identifier",
    ],
    severityRules: [
      "Critical when cross-tenant or cross-user sensitive reads, destructive mutations, downloads, exports, signed URLs, shares, jobs, provider calls, API keys, tokens, payments, repository, installation, scan, finding, report, or storage objects are reachable without object authorization.",
      "High when a route, query, body, header, form, GraphQL, tRPC, Express, Fastify, server action, or service parameter can access or mutate a protected object by request-controlled id without a guard.",
      "Warning when partial checks exist but object relationship, helper coverage, middleware coverage, transaction ordering, or trusted scope cannot be proven.",
      "Info/manual review when only unresolved service, public/internal gateway, transaction, wrapper, policy, or deployment assumptions are visible locally.",
    ],
    confidenceRules: [
      "High when a concrete request-controlled object identifier and protected object sink are visible in the same reachable handler with no valid pre-sink authorization.",
      "Medium when the request identifier flows through a same-file helper, imported service, parent-child chain, middleware, or service wrapper and object authorization is incomplete or unresolved.",
      "Low when reachability, helper implementation, gateway protection, service trust boundary, or transaction ordering is ambiguous and requires manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "objectType",
      "objectIdSource",
      "sink",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "objectType",
      "objectIdSource",
      "sink",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "generated files",
      "migrations",
      "seed scripts",
      "lock files",
      "storybook",
      "mock files",
      "Prisma enums and schema-only files",
      "UI-only display and logging-only code",
    ],
    relatedDetectors: [
      "P01-V2",
      "P03-V2",
      "P08-V2",
      "P09-V2",
      "P10-V2",
      "P11-V2",
      "P12-V2",
      "P17-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P06 reports object-level authorization and ownership gaps for request-controlled protected object access; P08 reports admin authorization gaps; P10 reports trust of client-supplied roles, scopes, or tenant claims; P17 reports prompt-injection exposure; P03 reports env ignore hygiene; P12 reports abuse throttling; P11 reports upload validation; P01 reports committed secrets; P09 reports webhook authenticity; P21 reports broader SaaS tenant, repository, and installation boundary workflows.",
  }),
  externalRuleId: "SEC-AUTH-IDOR-OWNERSHIP-001",
};

const adminRoleContract = buildFullContract(buildPartialContract("P08-V2"), {
  docsPath: "docs/audit/rule-accuracy-packs/admin-role-detector-rule-accuracy-pack-001.md",
  testPath: "tests/audit/unit/audit-v2/admin-role-detector-v2.test.ts",
  defaultConfidence: "high",
  summary:
    "Detects reachable admin or privileged server surfaces that lack server-side authorization before protected reads or mutations.",
  coreFindingCondition:
    "A reachable admin, privileged, billing, role-management, secret-management, impersonation, repository-management, or organization-management surface reaches protected data access or mutation without a proven server-side requireAdmin, requireRole, requirePermission, policy, middleware, layout, procedure, or membership authorization guard that covers that exact surface before the sensitive operation.",
  requiredSignals: [
    "Reachable admin route, admin API, admin page, server action, service handler, tRPC/GraphQL resolver, Express/Fastify route, or privileged management operation",
    "Protected read, mutation, impersonation, billing, API key, secret, role, permission, repository, installation, or organization action",
    "Absence of a trusted server-side authorization guard before the protected operation",
  ],
  reportableSources: [
    "admin routes and pages",
    "privileged API routes",
    "server actions",
    "GraphQL/tRPC procedures",
    "Express/Fastify handlers",
    "privileged service methods reachable from request surfaces",
  ],
  reportableSinks: [
    "protected business data read",
    "privileged mutation",
    "role or permission change",
    "secret or API key management",
    "billing or organization management",
    "repository or installation management",
  ],
  validProtections: [
    "requireAdmin, requireRole, requirePermission, or equivalent policy check before protected data access or mutation",
    "adminProcedure, protectedAdminProcedure, withAdminAuth, or equivalent server-side wrapper",
    "middleware matcher that actually covers the admin route and enforces role or permission",
    "server layout guard that actually protects child admin pages",
    "org-scoped owner/admin membership authorization before the protected operation",
  ],
  invalidProtections: [
    "requireAuth or login checks without role/permission authorization",
    "client redirects",
    "hidden buttons or hidden sidebars",
    "hardcoded user emails or account identifiers",
    "authorization checks that occur after protected data access or mutation",
    "middleware matchers that do not cover the route",
    "layout guards that do not protect child admin pages",
  ],
  nonFindingExamples: [
    "Harmless admin wording in docs, tests, generated files, seeds, migrations, type declarations, or UI labels",
    "Authorization lookup queries before the guard decision when no protected business data has been read or mutated yet",
    "Protected admin route covered by a matching server-side middleware, layout, policy, or procedure guard",
  ],
  severityRules: [
    "Critical when a reachable admin or privileged surface can read or mutate protected data without authorization.",
    "High when privileged reachability is likely but the sensitive action is less direct.",
    "Low/manual review when route exposure or middleware coverage cannot be proven locally.",
  ],
  confidenceRules: getPatternContract("P08-V2").confidenceRules,
  evidenceFieldsRequired: [
    "surface",
    "surfaceType",
    "privilegedAction",
    "missingControl",
    "line",
    "file",
  ],
  outputFieldsRequired: [
    ...COMMON_OUTPUT_FIELDS,
    "surface",
    "surfaceType",
    "missingControl",
  ],
  safeFileExclusions: DEFAULT_SAFE_FILE_EXCLUSIONS,
  relatedDetectors: ["P04-V2", "P05-V2", "P10-V2", "P21-V2"],
  duplicateBoundary:
    "P08 reports reachable admin or privileged request surfaces missing server-side authorization; P10 reports server-side trust of client-supplied privilege claims; P04/P05 report authentication gaps; P21 reports broader SaaS tenant or installation boundary gaps.",
});

const webhookSignatureContract = {
  ...buildFullContract(buildPartialContract("P09-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/webhook-signature-rule-accuracy-pack-021.md",
    testPath:
      "tests/audit/unit/audit-v2/webhook-signature-detector-v2.test.ts",
    name: "Webhook signature verification missing",
    category: "Webhook Security",
    subcategory: "Provider webhook authenticity",
    defaultSeverity: "critical",
    defaultConfidence: "high",
    summary:
      "Detects public/provider webhook or signed callback endpoints that process provider event payloads or perform side effects before proving provider authenticity with correct signature/raw-body verification, failure blocking, replay controls where required, and idempotency before duplicate side effects.",
    coreFindingCondition:
      "A request-reachable endpoint appears to receive provider/public webhook events or signed callbacks, and the endpoint reads, parses, routes, processes, or acts on the webhook payload before proving provider authenticity with the correct provider signature/header/raw-body verification and a blocking failure path.",
    requiredSignals: [
      "clear webhook or provider callback surface such as /api/webhook, /api/webhooks, /api/stripe/webhook, /api/github/webhook, /api/clerk/webhook, /api/svix/webhook, /api/slack/events, /api/discord/interactions, /api/twilio/webhook, /api/sendgrid/webhook, /api/mailgun/webhook, /api/postmark/webhook, /api/vercel/webhook, /api/netlify/webhook, /api/linear/webhook, /api/stripe/connect/webhook, /api/payment/webhook, /api/billing/webhook, /api/provider/callback, or handler names handleWebhook, receiveWebhook, providerEvent, or webhookHandler",
      "provider/public event payload or webhook signal from request body, raw body, parsed JSON, framework body parser, route event, signature headers, webhook headers, or provider callback values",
      "side effect or provider work such as database write, billing/customer/subscription/payment update, account/user/membership update, repository/installation sync, queue/job/scan/report/export creation, notification sending, cache invalidation, storage action, provider API call, internal API call, or webhook event dispatch",
      "no valid signature/raw-body verification, failure blocking, provider timestamp/replay check where required, and idempotency/dedupe before duplicate side effects",
    ],
    reportableSources: [
      "public/provider webhook API routes and provider callback routes",
      "Express, Fastify, Hono, serverless, and service handlers that receive webhook events",
      "request.json(), request.text(), request.arrayBuffer(), req.body, req.rawBody, framework body parser state, raw payload variables, provider event objects, and signature/header families such as Stripe-Signature, X-Hub-Signature-256, svix headers, X-Slack-Signature, X-Twilio-Signature, Shopify HMAC, Paddle, PayPal, Discord, and generic HMAC signature headers",
      "internal signed service callbacks only when authenticity proof is missing, weak, late, or unresolved",
    ],
    reportableSinks: [
      "database create, update, upsert, delete, insert, patch, or set operations",
      "billing, payment, subscription, invoice, refund, checkout, customer, connected account, account, user, membership, role, organization, project, repository, installation, issue, workflow, provider, integration, API key, session, or token mutation",
      "queue, job, worker, scan, report, export, workflow, notification, email, SMS, cache, CDN, deploy, storage, signed URL, provider API, or internal API action",
      "event routing or processing helpers that perform downstream webhook side effects",
    ],
    validProtections: [
      "official provider signature verification before parsing or processing, such as Stripe constructEvent with raw body and Stripe-Signature, GitHub Webhooks.verify or HMAC SHA-256 with X-Hub-Signature-256 and timing-safe compare, Svix/Clerk Webhook.verify with svix headers and raw payload, Slack signature plus timestamp freshness, Twilio validateRequest, SendGrid/Mailgun/Shopify/PayPal/Discord/Paddle/Razorpay provider verification, or validated internal HMAC/JWT/mTLS callback auth",
      "raw request body preserved for providers that require raw-body verification and no JSON/body-parser mutation before verification",
      "verification failure returns or throws 400/401/403 before side effects",
      "timestamp or replay freshness checks where the provider requires them",
      "event ID idempotency/dedupe before duplicate side effects for retryable provider webhooks",
      "provider object IDs mapped to server-owned tenant, customer, organization, repository, or project records before mutations when boundary risk is present",
      "routes that only acknowledge with 200/204 and perform no side effect",
      "docs, tests, fixtures, examples, generated files, migrations, seeds, local development fixtures, and utility-only verifier modules",
    ],
    invalidProtections: [
      "checking event.type, provider field, user agent, IP address allowlist, Referer, Origin, CORS, CSRF, rate limit, request schema, Zod/Yup/Joi validation, comments, TODOs, logging, or monitoring without signature verification",
      "shared secret in query/body/header, API key header, requireAuth/user session, or normal user authentication for public provider webhooks when provider signature verification is absent",
      "request.json(), JSON.parse, express.json, or bodyParser before Stripe/GitHub/Svix/Slack/raw-body verification when the provider requires raw body",
      "verification after database writes, queue jobs, provider calls, cache invalidation, billing/account updates, storage actions, or internal workflow work",
      "signature header read but not verified, imported verifier unused, verification result computed but ignored, missing await, catch verification failure and continue, non-timing-safe HMAC comparison, SHA1-only GitHub verification, hardcoded webhook secret literal, public env webhook secret, wrong secret/header, middleware matcher misses, or unresolved custom helper treated as high-confidence proof",
      "idempotency/dedupe without signature verification or signature verification without idempotency before duplicate side effects where provider retries are expected",
    ],
    nonFindingExamples: [
      "Stripe constructEvent over raw request body and Stripe-Signature before billing work, with event ID dedupe before duplicate side effects",
      "GitHub Webhooks.verify or HMAC SHA-256 with timingSafeEqual before repository/installation sync",
      "Svix/Clerk Webhook.verify with svix-id, svix-timestamp, svix-signature, and raw body before user/account mutation",
      "Slack, Twilio, SendGrid, Mailgun, Shopify, PayPal, Discord, Paddle, Razorpay, or generic internal HMAC/JWT/mTLS callback verification before side effects",
      "verified webhook maps provider customer, tenant, repository, or installation IDs to server-owned records before mutation",
      "webhook route that only returns 200/204 and performs no state change, provider call, queue job, cache action, storage action, or sensitive processing",
      "user-authenticated OAuth callback or generic POST route that is not a provider/public webhook",
      "docs, tests, fixtures, examples, generated files, migrations, seed data, local provider CLI fixtures, and utility-only verifier modules",
    ],
    severityRules: [
      "Critical when a public webhook can mutate billing, payment, subscription, customer, account, auth, user, organization, project, repository, installation, provider, storage, cache, job, scan, export, refund, or role state without effective signature verification, or when verification happens after destructive side effects or uses hardcoded/public webhook secrets.",
      "High when a webhook performs database writes, queue jobs, provider calls, duplicate side effects without idempotency, parsed-body verification for raw-body providers, ignored/missing-await/catch-continued verification, weak HMAC comparison, missing provider replay checks, or other side effects before authenticity is proven.",
      "Medium when webhook authenticity is partially attempted with weak controls such as API key headers, shared query/body secrets, IP/user-agent/origin checks, unclear middleware coverage, or lower-sensitivity records.",
      "Info/manual review when custom/internal webhook authentication, gateway/proxy verification, unclear idempotency, unclear side effect, or unknown provider context cannot be proven locally.",
    ],
    confidenceRules: [
      "High when a concrete webhook/provider callback surface, event source, and side effect are visible with no valid signature verification before the side effect.",
      "Medium when verification exists but is weak, late, incomplete, missing raw-body/timestamp/idempotency proof, or partially enforced.",
      "Low when a custom helper, gateway, proxy, internal policy, unclear provider, or ambiguous side effect requires manual review.",
      "No finding when valid provider/internal signature verification and required idempotency/replay controls are proven before processing or side effects.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "provider",
      "webhookSignal",
      "sideEffect",
      "missingControl",
      "problem",
      "evidence",
      "severity",
      "confidence",
      "file",
      "line",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "provider",
      "webhookSignal",
      "sideEffect",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "local development webhook fixtures",
      "utility-only verifier modules without reachable request handling",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P03-V2",
      "P04-V2",
      "P05-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P10-V2",
      "P11-V2",
      "P12-V2",
      "P13-V2",
      "P14-V2",
      "P15-V2",
      "P16-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P09 owns provider/internal webhook endpoint authenticity, raw-body signature verification, verification ordering, timing-safe comparison, replay/timestamp checks where required, and idempotency before duplicate side effects. P04 owns normal user/private route authentication; P05 owns server action authentication; P06 owns object ownership after identity/auth context; P08 owns admin authorization; P10 owns trusting client-supplied privilege/scope claims; P12 owns abuse throttling and resource caps; P13 owns raw error responses; P14 owns logging webhook payloads, signatures, or secrets; P15 owns Supabase service-role misuse; P16 owns response headers; P17 owns prompt-injection exposure; P18 owns unsafe redirects; P19 owns raw SQL construction; P21 owns tenant/customer/provider object mapping after authenticity; P01/P02/P03/P11 own secrets, public exposure, env hygiene, and upload issues.",
    stableFindingIdStrategy:
      "Use detector ID plus normalized file path, line, surface, provider, side-effect kind, and missing-control category; never include raw webhook secret, signature, or payload values.",
    regressionPolicy:
      "New false positives become negative fixtures, new false negatives become positive fixtures, ambiguous helper/gateway/proxy/idempotency cases become manual-review fixtures, and every regression must preserve provider authenticity ordering without user-specific identifiers or live webhook secrets.",
  }),
  externalRuleId: "SEC-WEBHOOK-SIGNATURE-VERIFY-001",
};

const clientTrustedRolesContract = buildFullContract(
  buildPartialContract("P10-V2"),
  {
    docsPath:
      "docs/audit/rule-accuracy-packs/client-trusted-roles-rule-accuracy-pack-003.md",
    testPath:
      "tests/audit/unit/audit-v2/client-trusted-role-detector-v2.test.ts",
    defaultConfidence: "high",
    summary:
      "Detects server-side trust of client-supplied role, permission, admin, tenant, ownership, plan, scope, or privilege claims.",
    coreFindingCondition:
      "A client-controlled privilege or scope value from body, query, header, cookie, form data, session-like input, unverified JWT decode, or model output reaches a meaningful server-side authorization branch, privileged persistence sink, tenant/org/project scope selector, token/API key claim minting sink, or feature-enablement action without server-side authorization, trusted lookup, membership validation, hierarchy enforcement, self-promotion blocking, verified JWT, or safe DTO allowlist before the sink.",
    requiredSignals: [
      "Client-controlled role, permission, admin, owner, tenant, org, plan, tier, scope, capability, or privilege field",
      "Meaningful server-side authorization, persistence, scope-selection, token-minting, or privileged action sink",
      "No valid server-side authorization, trusted lookup, membership, hierarchy, verified JWT, or safe-field allowlist before the sink",
    ],
    reportableSources: [
      "request body",
      "query parameters",
      "headers",
      "cookies",
      "form data",
      "client-provided session values",
      "unverified JWT decode",
      "model output influenced by client input",
    ],
    reportableSinks: [
      "authorization branch",
      "role or permission assignment",
      "mass assignment into privileged model",
      "tenant/org/project scope selection",
      "token or API key claim minting",
      "sensitive feature enablement",
    ],
    validProtections: [
      "requireAdmin, requireRole, requirePermission, policy, hierarchy, or membership guard before the sink",
      "Role/permission loaded from trusted server-side database, verified session, or provider",
      "safe DTO allowlist or omit that excludes privilege fields before persistence",
      "verified JWT/session middleware before claim use",
      "membership validation, role hierarchy, and self-promotion blocking before role changes",
    ],
    invalidProtections: [
      "requireAuth alone",
      "role enum validation without authorization",
      "client-side hidden controls",
      "unverified JWT decoding",
      "safe-looking types without server-side allowlist or authorization",
      "tenant/org values trusted directly from the request without membership validation",
    ],
    nonFindingExamples: [
      "Harmless role strings in docs, tests, migrations, Prisma enums, generated files, seeds, UI display, or logging-only code",
      "Role or permission loaded from trusted server-side DB/session/provider",
      "Safe DTO allowlist that excludes role, isAdmin, permissions, ownerId, tenantId, orgId, plan, tier, scopes, and capability fields",
      "Membership validation, role hierarchy, and self-promotion blocking proven before the sink",
    ],
    severityRules: [
      "Critical when client input can grant admin/owner/permission, select tenant/user scope, mint credentials, or persist sensitive privilege fields.",
      "High when client privilege fields influence admin, billing, user-management, organization, or project behavior.",
      "Medium when privilege influence is server-side but non-critical or partially mitigated.",
      "Low/manual review when a privilege-bearing field is passed to an unresolved helper and authorization cannot be proven locally.",
    ],
    confidenceRules: getPatternContract("P10-V2").confidenceRules,
    evidenceFieldsRequired: [
      "source",
      "sink",
      "privilegeField",
      "missingControl",
      "line",
      "file",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "source",
      "sink",
      "privilegeField",
      "missingControl",
    ],
    safeFileExclusions: DEFAULT_SAFE_FILE_EXCLUSIONS,
    relatedDetectors: ["P06-V2", "P08-V2", "P21-V2"],
    duplicateBoundary:
      "P10 reports server-side trust of client-supplied role, permission, scope, tenant, owner, plan, or capability values; P08 reports admin surfaces missing authorization even without client-supplied privilege claims; P06 reports object ownership checks; P21 reports broader tenant or SaaS boundary flows.",
  },
);

const uploadValidationContract = {
  ...buildFullContract(buildPartialContract("P11-V2"), {
    docsPath: "docs/audit/rule-accuracy-packs/upload-validation-rule-accuracy-pack-020.md",
    testPath: "tests/audit/unit/audit-v2/upload-validation-detector-v2.test.ts",
    name: "Unsafe file upload validation",
    category: "File Upload",
    subcategory: "Upload validation and safe storage controls",
    defaultSeverity: "high",
    defaultConfidence: "high",
    summary:
      "Detects user-controlled files, blobs, upload streams, archives, documents, media, remote file URLs, or object-storage completion values reaching storage, public serving, signed URL creation, parsing, extraction, processing, forwarding, or downstream provider work without sufficient server-side validation and safe storage controls before the sink.",
    coreFindingCondition:
      "A user-controlled file/blob/FormData upload stream/object storage object/archive/document/image/media/base64/data URL/remote file URL reaches a file upload, storage, public serving, signed URL, parser, archive extraction, CSV import, image/document processor, email/provider forwarding, shell processing, or object-storage completion sink, and required server-side controls are missing, weak, bypassable, wrongly ordered, ignored, or not enforced before that sink.",
    requiredSignals: [
      "user-controlled upload source such as request.formData(), FormData file fields, multipart upload, multer/formidable/busboy/multiparty, GraphQL Upload, tRPC/base64/data URL, request stream, remote file URL, or object-storage callback metadata",
      "meaningful file sink such as local/public storage, Supabase/S3/R2/GCS/Azure upload, signed/public URL, file parser/processor, archive extraction, CSV import, provider/OCR/LLM forwarding, email attachment, shell processing, or upload completion callback",
      "missing or insufficient server-side size/count/type/signature/extension/safe-name/path/storage/archive/remote-import/AV/CDR/access controls before the sink",
    ],
    reportableSources: [
      "request.formData() and FormData file fields",
      "multipart/form-data middleware and req.file/req.files",
      "Next.js route handlers and server actions receiving File, Blob, arrayBuffer, stream, or FormData files",
      "Express, Fastify, Koa, Hono, NestJS, GraphQL Upload, tRPC, multer, formidable, busboy, multiparty, and fileUpload sources",
      "base64 file bodies, data URLs, user-provided remote file URLs, uploaded archives/documents/images/media/CSV files, direct-upload completion callbacks, and user-controlled filename/contentType/extension/path/key/bucket/size values",
    ],
    reportableSinks: [
      "local filesystem writes, public/static/uploads/webroot writes, object storage uploads, Supabase Storage, S3/R2/GCS/Azure uploads, public buckets, getPublicUrl, createSignedUrl, and controlled download/serving responses",
      "image processing, PDF/document parsing, CSV import, archive unzip/tar/decompression/extraction, shell commands, email forwarding, and LLM/OCR/provider forwarding",
      "using original filenames, user-supplied paths, bucket names, storage keys, content types, sizes, extensions, or response Content-Type values",
      "object-storage direct upload or presigned completion callbacks trusting client-provided key, size, bucket, or contentType",
    ],
    validProtections: [
      "server-side file-size and file-count limits before buffering, storage, parsing, extraction, or forwarding",
      "allowed extension allowlist after filename normalization/decoding plus MIME/content-type allowlist and magic-byte/file-signature validation where applicable",
      "server-generated filename/storage key, path traversal prevention, basename/path normalization, private bucket or storage outside webroot, and no execution permission",
      "public access only through authorized download handlers, verified share/public tokens, safe content disposition, nosniff, and safe content types",
      "SVG/HTML/JS blocked, sanitized, or served safely; AV/malware/CDR/sandbox result enforced before use/public access where policy requires",
      "archive extraction traversal, symlink, entry count, total uncompressed size, and decompression-bomb controls before extraction",
      "remote URL import SSRF controls, allow/block lists, timeout, max size, content-type/signature validation, and safe storage",
      "CSV size, row, column, and schema limits before import; image/document parsing only after validation and size caps",
      "signed URLs generated only after auth/ownership and safe object key validation; original filename stored only as metadata",
      "docs, tests, fixtures, examples, generated files, migrations, seed data, safe helper implementations, and server-generated static assets",
    ],
    invalidProtections: [
      "frontend accept attribute, client-side size/type checks, hidden UI, comments, TODOs, CSRF/CORS, rate limits, auth only, page/layout auth only, provider metadata, .gitignore, or env-ignore controls",
      "file.type, Content-Type, original filename extension, denylist, includes/endsWith, UUID filename, private bucket, random hard-to-guess URL, or generated filename as the only upload control",
      "regex extension checks without normalization/decode, double-extension bypasses, null-byte-like names, user-provided filename/path/bucket/key/contentType/size, or public folder/bucket storage without safe controls",
      "validator, file-type, or AV/CDR helper imported but unused; validation or scan result computed but ignored; validation after storage, public URL generation, parsing, extraction, serving, or forwarding",
      "unresolved custom helpers treated as high-confidence proof",
    ],
    nonFindingExamples: [
      "no user-controlled upload source or no meaningful file sink",
      "static file read only, server-generated file write only, docs/tests/fixtures/generated examples, and safe helper/config implementation files",
      "upload validates size/count/type/signature, generates server-side key, stores privately, and serves only through ownership-checked handlers",
      "public image upload limited to safe types with signature validation and safe serving policy",
      "archive extraction, CSV import, remote URL import, image/document parsing, email/provider forwarding, and signed URLs performed only after the relevant upload-specific controls",
    ],
    severityRules: [
      "Critical when active/executable/server-interpreted content can be uploaded to public/webroot/public buckets, user input controls paths/keys or traversal, archives can escape or bomb extraction, uploaded files are parsed/executed/shelled before validation, signed/public URLs are created without access/type controls, or remote URL imports can cause SSRF plus file storage/processing.",
      "High when upload lacks server-side type/extension/signature validation, lacks size/count limits before buffering/storage/processing, uses original filename/path/key, stores in public/static/webroot, allows active content inline, misses required AV/CDR, or trusts object-storage key/bucket/contentType metadata.",
      "Medium when only MIME, only extension, denylist-only, generated-name-only, private-bucket-only, or otherwise incomplete partial validation exists.",
      "Info/manual review when upload helper, framework middleware, storage policy, AV/CDR policy, parser validation, direct-upload trust model, or internal-only reachability is unresolved.",
    ],
    confidenceRules: [
      "High when a concrete upload source, risky file sink, and missing prior controls are visible in the same file.",
      "Medium when some upload controls exist but are incomplete or weak before the sink.",
      "Low when custom helper or external policy behavior cannot be resolved locally.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "uploadSource",
      "sink",
      "missingControl",
      "problem",
      "evidence",
      "severity",
      "confidence",
      "file",
      "line",
      "recommendation",
    ],
    outputFieldsRequired: [
      "ruleId",
      "patternId",
      "title",
      "surface",
      "surfaceType",
      "uploadSource",
      "sink",
      "missingControl",
      "problem",
      "evidence",
      "severity",
      "confidence",
      "file",
      "line",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "mock files",
      "safe helper implementations",
      "server-generated static asset builders",
      "local development fixtures",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P03-V2",
      "P04-V2",
      "P05-V2",
      "P06-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P13-V2",
      "P14-V2",
      "P15-V2",
      "P16-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P11 owns unsafe user-controlled file/blob/archive/document/media upload handling, validation, safe filename/path/key generation, safe storage, parsing, extraction, signed/public URL creation, and file forwarding before or during upload. P02 owns sensitive/private material exposed through public/static/client surfaces after it exists. P04 owns missing authentication on private routes. P05 owns action-level auth. P06 owns object ownership/download access. P12 owns abuse throttling and generic resource limits unless file-specific upload controls are missing. P16 owns serving headers. P21 owns broader SaaS boundary propagation. P01/P03/P08/P10/P13/P14/P15/P17/P18/P19 own their separate risks unless a distinct upload validation issue is present.",
    stableFindingIdStrategy:
      "Use the P11-V2 detector ID plus scanner sequence while preserving file, line, surface, upload source, sink, and missing-control evidence; never include raw uploaded file contents or user-provided file payload values in stable IDs or evidence.",
    regressionPolicy:
      "False positives become negative fixtures, false negatives become positive fixtures, ambiguous helper/policy cases become manual-review fixtures, and regressions must preserve the upload validation scenario without user-specific data or raw uploaded file contents.",
  }),
  externalRuleId: "SEC-FILE-UPLOAD-VALIDATION-001",
};

const rateLimitContract = {
  ...buildFullContract(buildPartialContract("P12-V2"), {
    docsPath: "docs/audit/rule-accuracy-packs/rate-limit-rule-accuracy-pack-006.md",
    testPath:
      "tests/audit/unit/audit-v2/expensive-rate-limit-detector-v2.test.ts",
    defaultConfidence: "high",
    summary:
      "Detects abuse-prone, provider-cost, auth-sensitive, or resource-intensive request surfaces that lack effective server-side rate limiting, throttling, quota, cooldown, concurrency, idempotency, or request/resource caps before the operation.",
    coreFindingCondition:
      "A user-controllable request path, API handler, server action, RPC procedure, GraphQL resolver, webhook, or public handler performs an abuse-prone, provider-cost, auth-sensitive, or resource-intensive operation, and no effective server-side limiter, quota, cooldown, idempotency/dedupe, concurrency control, or request/resource cap is proven before that operation.",
    requiredSignals: [
      "User-controllable request surface such as API route, server action, tRPC/GraphQL resolver, Express/Fastify/Nest/Hono/Koa route, webhook, or public handler",
      "Abuse-prone, provider-cost, auth-sensitive, or resource-intensive operation such as login, signup, password reset, OTP/MFA, invite/contact/newsletter email, AI/LLM, embeddings, image generation, scan/job/import/export, upload/PDF/archive parsing, search, payment, or webhook-triggered work",
      "No valid server-side limiter, quota, cooldown, attempt cap, idempotency/dedupe, concurrency limit, or request/resource cap before the operation",
    ],
    reportableSources: [
      "request body, query, headers, cookies, form data, files, route params, and webhook payloads",
      "public API routes and handlers",
      "server actions",
      "tRPC procedures",
      "GraphQL resolvers",
      "Express, Fastify, Nest, Hono, or Koa routes",
      "webhooks and job trigger endpoints",
    ],
    reportableSinks: [
      "credential verification and session creation",
      "password reset, magic link, OTP/MFA, verification, invite, contact, or newsletter provider calls",
      "LLM, embedding, image generation, email, SMS, payment, refund, or external provider calls",
      "scan, audit, repository analysis, import, export, report, or queue job creation",
      "file upload, PDF parsing, archive extraction, public search, autocomplete, or unbounded request ranges",
      "webhook-triggered jobs, payment state changes, or provider effects",
    ],
    validProtections: [
      "Route or middleware limiter whose matcher actually covers the route and rejects before the operation",
      "Per-IP, per-user, per-tenant, per-organization, per-phone, per-email, API-key, token, or trusted-principal quota/cooldown before the operation",
      "Redis, Upstash, Vercel KV, token bucket, sliding window, fixed window, express-rate-limit, Fastify/Nest/tRPC/GraphQL, or equivalent server-side limiter before the sink",
      "OTP/MFA max attempts and lockout before verification",
      "Upload byte size, file count, PDF page count, archive entry/expansion, search result/page-size/query-length, and date-range caps before processing",
      "Queue active-job, concurrency, and per-user/tenant quota checks before enqueue",
      "Webhook provider signature verification plus event idempotency/dedupe before work",
      "Payment idempotency or abuse/fraud check before provider or business-state mutation",
    ],
    invalidProtections: [
      "Client debounce, disabled submit button, frontend cooldown timer, frontend CAPTCHA only, hidden UI, or client redirect",
      "requireAuth, CORS, CSRF, input validation, comments, TODOs, docs, logging, monitoring, or provider quota references without a server-side limiter",
      "Retry-After headers without actual enforcement",
      "Imported but unused limiter, limiter result ignored, missing await, or limiter/check placed after the provider or expensive operation",
      "In-memory process-local limiter for critical serverless or multi-instance auth/provider routes",
      "Limiter keyed by client-supplied user, account, tenant, organization, or arbitrary identity headers instead of trusted server-side identity",
      "Middleware matcher that does not cover the route, method-only mismatch, page-only limiter when the API/server action is unprotected, or external gateway coverage that is not locally proven",
      "Webhook signature verification without idempotency/dedupe for duplicate side effects",
    ],
    nonFindingExamples: [
      "Static assets, health checks, sitemap, robots, docs, tests, fixtures, generated files, migrations, seeds, and limiter utility implementation files",
      "Low-risk bounded CRUD or cached read-only routes without provider cost or meaningful abuse sink",
      "Routes protected by an effective server-side limiter, quota, cooldown, attempt cap, idempotency/dedupe, concurrency limit, or request/resource cap before the operation",
      "Signed webhooks that verify authenticity and dedupe event IDs before work",
      "AI/LLM routes with per-user or per-tenant quota plus token budget before provider calls",
      "Uploads, PDFs, archives, searches, exports, and imports with server-side caps before expensive work",
    ],
    severityRules: [
      "Critical when unauthenticated or public auth, OTP/MFA, payment/refund, provider-cost, webhook duplicate-effect, file expansion, or unlimited job surfaces can be abused before a server-side control.",
      "High when authenticated but user-triggered provider-cost, job, scan, import/export, repository analysis, email/SMS, AI, or GraphQL/tRPC surfaces lack effective controls.",
      "Warning when the operation is lower-cost, bounded in part, or protection may be present but is invalid or incomplete.",
      "Info/manual review when the operation, gateway coverage, wrapper limiter, deployment topology, or internal-only reachability is ambiguous.",
    ],
    confidenceRules: [
      "High when a concrete request surface and concrete expensive/abuse-prone operation are visible in the same handler with no valid pre-operation control.",
      "Medium when framework or middleware reachability is visible but some call-chain or deployment details are inferred.",
      "Low when only wrapper names, external gateway hints, unclear internal-only routing, imported complexity plugins, or unresolved helper coverage suggest missing controls.",
    ],
    evidenceFieldsRequired: [
      "surface",
      "surfaceType",
      "operation",
      "missingControl",
      "problem",
      "evidence",
      "recommendation",
      "line",
      "file",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "operation",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: DEFAULT_SAFE_FILE_EXCLUSIONS,
    relatedDetectors: ["P01-V2", "P08-V2", "P09-V2", "P10-V2", "P11-V2", "P17-V2"],
    duplicateBoundary:
      "P12 owns abuse-prone, provider-cost, auth-sensitive, and resource-intensive request surfaces missing server-side throttling, quota, idempotency, concurrency, or request/resource caps; P08 owns missing admin authorization; P10 owns trust of client-supplied roles or scopes; P17 owns prompt-injection exposure; P01 owns committed secrets; P09 owns webhook authenticity; P11 owns generic upload type/size validation.",
  }),
  externalRuleId: "SEC-API-RATE-LIMIT-001",
};

const rawErrorReturnedContract = {
  ...buildFullContract(buildPartialContract("P13-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/raw-error-returned-rule-accuracy-pack-012.md",
    testPath:
      "tests/audit/unit/audit-v2/raw-error-returned-detector-v2.test.ts",
    defaultSeverity: "high",
    defaultConfidence: "high",
    summary:
      "Detects request-reachable handlers, server actions, RPC procedures, GraphQL formatters, exception filters, error pages, and debug endpoints that return raw exception, error, debug, request/runtime, provider, database, validation, or internal failure details to clients without a proven safe public mapping.",
    coreFindingCondition:
      "An exception, Error object, caught error variable, framework error, provider error, database or ORM error, validation error with internals, stack trace, debug object, request/runtime object, or internal failure detail reaches a client-visible response, server action return, GraphQL/tRPC error output, error page render, redirect/error response, or public debug/status/diagnostics endpoint without a proven sanitizer, safe public mapping, generic response, or production-safe handler before the sink.",
    requiredSignals: [
      "request-reachable API, handler, server action, RPC, GraphQL, exception filter, error page, or public debug/status surface",
      "raw exception, Error object, caught error variable, framework/provider/database/validation error, stack trace, debug object, request/runtime object, process.env, config, headers, cookies, session, SQL/query, path, or internal failure detail",
      "client-visible response/output sink without proven safe public error mapping or sanitization before the sink",
    ],
    reportableSources: [
      "catch variables named error, err, e, exception, or ex",
      "Error fields such as name, message, stack, cause, errors, issues, code, errno, syscall, path, digest, meta, details, response, config, request, headers, query, and SQL details",
      "Prisma, SQL, Postgres, MySQL, MongoDB, Mongoose, Sequelize, TypeORM, Stripe, GitHub, OpenAI, Anthropic, AWS, Azure, GCP, Supabase, Clerk/Auth0, email/SMS, Axios, fetch, GraphQL, tRPC, Zod/Yup/Joi, and framework error objects",
      "request/runtime debug objects such as req, request, headers, cookies, session, process.env, full config, internal URLs, filesystem paths, package/framework versions, and public debug/status/diagnostics state",
    ],
    reportableSinks: [
      "NextResponse.json, Response.json, new Response, throw new Response, redirect/error query responses, and HTML/error page renders",
      "Express res.json/res.send/res.end, Fastify reply.send, Koa ctx.body, Hono c.json/c.text, Nest exception filters, Remix or generic framework responses",
      "server action return values, route action returns, webhook responses, public debug/status/diagnostics/health endpoints, and error-page props rendered to users",
      "GraphQL error extensions, Apollo/Yoga formatted errors, tRPC errorFormatter output, TRPCError/DubApiError construction, and raw cause/stack/originalError/exception extensions",
    ],
    validProtections: [
      "server-side logging, monitoring, or tracing of detailed errors with a generic client response",
      "constant safe public messages such as Something went wrong, Internal server error, Invalid request, Not found, Unauthorized, Forbidden, Request failed, or Provider unavailable",
      "safe public error helpers such as toPublicError, sanitizeError, safeErrorResponse, createErrorResponse, formatPublicError, redactError, publicErrorResponse, toProblemJson, safeProblemJson, or equivalent when the sanitized result is the returned result",
      "AppError/PublicError publicMessage, safeMessage, publicCode, or safeCode values that avoid raw internals",
      "known business, Prisma/database, provider, validation, GraphQL, tRPC, and global error-handler mappings to reviewed public fields without stack, cause, meta, details, query, config, request, headers, input values, secrets, or debug objects",
      "development-only raw stack/detail branches only when statically gated out of production and followed by a production-safe generic response",
      "safe problem+json responses containing only public type/title/status/detail/instance fields, correlation/error IDs returned while details are logged server-side, and notFound/unauthorized/forbidden helpers",
    ],
    invalidProtections: [
      "status code 500 alone, try/catch alone, instanceof Error, CORS, CSRF, authentication, authorization, rate limiting, comments, TODOs, logging, Sentry capture, or monitoring before returning raw details",
      "wrapping raw errors in error, err, details, debug, cause, stack, message, meta, config, response, request, headers, or spreading the raw Error object",
      "String(error), error.toString(), JSON.stringify(error), unknown internal error.message, error.stack, error.cause, error.meta, error.details, error.response, error.config, error.request, or error.headers returned to clients",
      "deleting or redacting one field while returning remaining raw stack, query, config, path, meta, debug, provider, or request fields",
      "validation schemas or Zod/Yup/Joi checks when raw issue objects, paths, input values, received values, or debug detail are returned",
      "imported sanitizer/helper that is unused, sanitizer result computed but ignored, sanitization after response construction, or global error handler bypassed by a manual raw response",
      "process.env.NODE_ENV development checks that return raw errors without a visible production-safe fallback or whose production branch still returns raw details",
    ],
    nonFindingExamples: [
      "console.error, logger.error, Sentry.captureException, OpenTelemetry span recording, or server-side stack logging followed by a generic public response",
      "safe public error helper result returned, AppError publicMessage/safeMessage returned, safe public code returned, known business/provider/database error mapped to public status/message, and validation errors mapped to field-level messages only",
      "GraphQL/tRPC formatter strips stack/cause/originalError/internal extensions in production and global framework error handlers return generic responses",
      "docs, README, tests, fixtures, examples, generated files, migrations, seeds, framework default throw without manual raw serialization, generic health/status responses, correlation IDs, and safe problem+json responses",
    ],
    severityRules: [
      "Critical when client-visible error output can expose secrets, tokens, authorization headers, cookies, session data, database URLs, connection strings, private keys, API keys, provider credentials, full config, process.env, private customer or tenant data, private reports, or raw provider/database/config objects likely to contain credentials or operational data.",
      "High when production routes return raw Error objects, unknown internal error.message, stack traces, filesystem paths, SQL queries, ORM/provider meta, internal URLs, service/package/framework versions, GraphQL originalError/extensions.exception, tRPC cause/stack, public debug/status/diagnostics runtime details, or raw database/provider errors.",
      "Warning when a lower-sensitivity route, authenticated-only route, validation mapping, provider code, error code/path, or development-gated branch may expose internals but no secret/private data is proven.",
      "Info/manual review when an unresolved sanitizer/helper, imported formatter, framework/global handler, feature flag, internal-only debug endpoint, custom AppError boundary, provider field allowlist, or route reachability cannot be proven locally.",
    ],
    confidenceRules: [
      "High when a raw error source and client-visible sink are visible in the same request-reachable handler, action, formatter, page, exception filter, or endpoint with no valid pre-sink sanitizer or public mapping.",
      "Medium when raw error.message, code, path, validation internals, authenticated-only output, or ambiguous development gating reaches a client-visible sink but sensitivity is lower or partially inferred.",
      "Low when helper behavior, framework/global error handling, feature flags, internal-only reachability, formatter imports, provider field allowlists, or custom AppError public/private semantics require manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "errorSource",
      "sink",
      "exposedDetail",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "errorSource",
      "sink",
      "exposedDetail",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "mock files",
      "storybook",
      "development-only fixtures",
      "safe error helper implementation files without client-visible sinks",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P04-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P14-V2",
      "P17-V2",
      "P18-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P13 owns runtime raw exception, verbose error, debug, request/runtime, provider, database, validation, GraphQL, tRPC, and internal failure details reaching client-visible outputs without sanitization. P01 owns actual secret literals in source/config/files; P02 owns sensitive material placed in public/static/client surfaces; P04/P06/P07/P08/P10/P21 own authentication, object ownership, write validation, admin authorization, client-trusted privileges, and SaaS boundary gaps; P12 owns abuse throttling; P14 owns sensitive server logs; P17 owns prompt-injection exposure; P18 owns unsafe redirect targets. Duplicate findings are acceptable only when a distinct raw error response path and another distinct risk are both present.",
  }),
  externalRuleId: "SEC-ERROR-RAW-RETURN-001",
};

const sensitiveConsoleLogContract = {
  ...buildFullContract(buildPartialContract("P14-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/sensitive-console-log-rule-accuracy-pack-017.md",
    testPath:
      "tests/audit/unit/audit-v2/sensitive-console-log-detector-v2.test.ts",
    name: "Sensitive console log",
    category: "Information Disclosure",
    subcategory: "Sensitive log disclosure",
    defaultSeverity: "warning",
    defaultConfidence: "high",
    summary:
      "Detects sensitive, secret, credential, private runtime, provider, request, session, customer, tenant, debug, or browser auth data being written to console, structured logger, telemetry, monitoring, analytics, audit-log, morgan, or file-log sinks without proven minimization or redaction.",
    coreFindingCondition:
      "A sensitive value, sensitive object, credential, token, secret, session, cookie, authorization header, request body, private customer/tenant data, payment data, personal data, raw provider response, raw error context, config/env object, uploaded content, LLM prompt/response, report/finding, debug object, or client-side auth/session value reaches a log-like sink without a proven redaction, masking, hashing, filtering, field allowlist, structured logger redaction policy, or safe logging wrapper applied before the sink.",
    requiredSignals: [
      "a concrete console, structured logger, monitoring, telemetry, analytics, audit-log, morgan, or file-log sink that writes application data to logs or observability output",
      "a sensitive runtime source such as env/config, credentials, auth headers, cookies, sessions, request bodies, webhook payloads, provider responses, raw errors with request/config context, private customer/tenant/report data, uploaded document text, LLM prompts/responses, or browser auth/session data",
      "absence of visible redaction, masking, hashing, filtering, field allowlisting, safe logging wrapper, or covered logger redaction configuration before the log sink",
    ],
    reportableSources: [
      "process.env, full config objects, database URLs, connection strings, private keys, signing secrets, webhook secrets, API keys, bearer/basic authorization headers, cookies, sessions, JWTs, access/refresh tokens, OAuth codes, magic links, reset tokens, OTP/MFA codes, passwords, and password hashes",
      "request bodies, headers, cookies, form data, session objects, user/account/customer/tenant/profile/billing/payment objects, private scan/report/finding data, audit/security reports, API key metadata, storage keys, signed URLs, raw database records, ORM results, webhook payloads, and support/impersonation context",
      "raw provider responses/errors from authentication, token, payment, billing, repository, LLM, cloud, storage, email/SMS, and webhook integrations; raw error request/config/header/body/session context; uploaded file content; parsed document text; LLM prompts/messages/responses; browser auth tokens or sessions",
    ],
    reportableSinks: [
      "console.log, console.debug, console.info, console.warn, console.error, debug(), Nest Logger, Fastify request loggers, and structured logger debug/info/warn/error/fatal/trace/log calls",
      "pino, winston, bunyan, log4js, consola, custom logger helpers, auditLog/eventLog, and request logger configurations that serialize sensitive objects without covered redaction",
      "Sentry setContext/setUser/addBreadcrumb/captureMessage/captureException extra or context payloads, Datadog/New Relic/OpenTelemetry logs/events/spans/attributes, analytics track/identify/page/group/capture calls, morgan custom tokens, and fs write/append calls to log/debug files",
    ],
    validProtections: [
      "redaction, masking, hashing, tokenization, pseudonymization, summarization, safe logging wrappers, or safe audit summaries applied to the exact value that is logged before the sink",
      "field allowlists that log only safe identifiers, status, counts, durations, operation names, correlation/request IDs, hashes/fingerprints, payment brand, or last4 values without private payloads",
      "structured logger redaction configuration that visibly covers password, token, authorization, cookie, secret, API key, access token, refresh token, private key, header, body, and session paths before request/object logging",
      "safe provider, error, request, user, payment, LLM, report, scan, and file-content summaries that remove secrets, private text, internal instructions, raw request/config details, and private customer data before logging",
      "production-safe dev-only gating that prevents sensitive logging in production, and docs/tests/fixtures/examples/generated/migration/seed/local-dev safe files excluded by policy",
    ],
    invalidProtections: [
      "debug level, TODOs, comments, private log destinations, secure transport to observability systems, authentication, authorization, CSRF, CORS, input validation, rate limits, secret-scanner disable comments, or local-only comments without clear safe-file or production-safe gating",
      "redaction helper imported but unused, sanitizer result computed but ignored, logger call before redaction, sanitization after the log call, JSON.stringify before logging, object spread of a sensitive object, or destructuring safe fields while also logging rest data",
      "masking only one field while logging the full request/session/header/body/config/user/provider object, deleting password while leaving token/cookie/header/config/private fields, or logger redaction configuration that does not cover the fields being logged",
      "Sentry, Datadog, New Relic, OpenTelemetry, analytics, audit logs, morgan, file logs, and browser console logs treated as safe merely because the destination is internal or third-party managed",
      "generic error logging used as a suppression when the logged error includes request, provider, config, headers, cookies, body, session, token, secret, or private data context",
    ],
    nonFindingExamples: [
      "constant diagnostic messages, safe event names, status codes, counts, durations, route/method/path metadata, operation names, correlation IDs, request IDs, public error codes, and safe action/object/outcome audit metadata",
      "user ID only where policy treats it as safe metadata, hashed or fingerprinted identifiers, masked email/phone/IP values, safe payment last4/brand values, safe public AppError/PublicError codes/messages, and provider status/code-only mappings",
      "redacted objects, safe log payload helpers, safe user summaries, logger utilities that define redaction but do not log sensitive values, logger configs whose redact paths cover logged sensitive objects, and Sentry captureException without sensitive extra/context",
      "docs, README, tests, fixtures, examples, generated files, migrations, seed data, detector regex patterns, fake corpus values, comments, and debug-only local-dev fixtures excluded by safe-file policy",
    ],
    severityRules: [
      "Critical when logs include secrets, access or refresh tokens, authorization or cookie headers, session cookies, private keys, database URLs, service account material, JWT signing secrets, provider tokens, webhook secrets, passwords, password hashes, OTP/MFA codes, payment card or bank data, full process.env/config/headers/cookies/session/request body, or credentials in auth, billing, provider, serverless, CI, background job, admin, or support workflows.",
      "High when logs include raw user/account/tenant/customer/billing/profile objects, raw provider/webhook payloads, private operational data, LLM prompts/responses with customer data, private code or internal instructions, raw errors with request/config/provider/session/body details, request logger configs that capture full bodies/headers, private reports/findings, uploaded document text, or raw database records.",
      "Warning when logs include lower-sensitivity PII, internal storage keys, signed URLs, repository/installation/report metadata, private operational details, raw debug objects, or debug-level code whose production exclusion is unclear.",
      "Info/manual review when logged object shape, helper redaction, dynamic logger configuration, custom wrapper behavior, dev-only gating, analytics policy, provider wrapper fields, LLM prompt sensitivity, or file-content sensitivity cannot be proven locally.",
    ],
    confidenceRules: [
      "High when a concrete sensitive source and log-like sink are visible in the same reachable file or through local aliases with no valid pre-sink redaction/minimization.",
      "High when a raw provider, request, session, header, cookie, body, config, env, credential, payment, report, LLM, file-content, or browser auth/session object is logged wholesale in production-reachable code.",
      "Medium when the source is private or sensitive by context but some object shape or call-chain details are inferred, or when lower-sensitivity private data reaches a log sink without minimization.",
      "Low when unresolved redaction helpers, dynamic logger configs, unknown custom logger wrappers, unclear analytics policy, development gating, provider wrapper shape, LLM sensitivity, or file-content sensitivity require manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "sink",
      "sensitiveSource",
      "sensitiveType",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "sink",
      "sensitiveSource",
      "sensitiveType",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "mock files",
      "storybook",
      "detector regex or pattern corpora",
      "logger utility implementations that define redaction only",
      "local-dev fixtures with clear non-production scope",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P03-V2",
      "P04-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P13-V2",
      "P16-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P14 owns sensitive, secret, credential, private runtime, provider, request, session, customer, tenant, debug, LLM, report, file-content, and browser auth/session data written to console, logger, telemetry, monitoring, analytics, audit-log, morgan, or file-log sinks without minimization. P01 owns actual hardcoded secret values in source/config/files. P02 owns public/static/client data exposure. P03 owns env-file hygiene. P04 owns missing authentication. P06/P07 own object ownership and write validation. P08 owns admin authorization. P10 owns direct client-trusted privilege or tenant claims. P12 owns abuse throttling. P13 owns raw error details returned to clients. P16 owns security headers. P17 owns prompt injection. P18 owns open redirects. P19 owns unsafe SQL construction. P21 owns SaaS access-boundary continuity.",
    stableFindingIdStrategy:
      "Use the detector pattern ID plus the scanner finding sequence while preserving file, line, sink, and sensitive source evidence; never include the full sensitive runtime value in finding IDs, evidence, snapshots, logs, or reports.",
    regressionPolicy:
      "False positives become negative fixtures, false negatives become positive fixtures, ambiguous custom logger/redaction/policy cases become manual-review fixtures, and every regression must preserve the sensitive logging scenario without user-specific data or full sensitive values.",
  }),
  externalRuleId: "SEC-LOG-SENSITIVE-DATA-001",
};

const supabaseServiceRoleClientContract = {
  ...buildFullContract(buildPartialContract("P15-V2"), {
    name: "Supabase service role misuse",
    category: "Secrets",
    subcategory: "Supabase service-role exposure and privileged misuse",
    defaultSeverity: "critical",
    defaultConfidence: "high",
    summary:
      "Detects Supabase service-role credentials, service-role clients, or RLS-bypassing Supabase operations that become public/client reachable or are used by request, action, webhook, worker, job, storage, admin, or delegated repository workflows without proven server-only isolation and prior server-side authorization.",
    coreFindingCondition:
      "A Supabase service-role credential, service-role client, public service-role environment value, auth.admin/storage/data operation, or delegated service-role client reaches a client/public/request/worker/job/webhook surface, client-visible output, or privileged Supabase sink before server-only isolation plus authorization, mapping, ownership, webhook verification, or signed job scope is proven.",
    requiredSignals: [
      "Supabase service-role credential, sb_secret value, service_role JWT, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_SERVICE_KEY, SUPABASE_SECRET_KEY, SUPABASE_ADMIN_KEY, or service-role helper/client name",
      "client/browser/public reachability through use client, browser globals, client imports, public environment prefixes, runtime config, headers, logs, or client-visible responses",
      "request-reachable or callable server surface such as API route, server action, tRPC procedure, GraphQL resolver, Express/Fastify/Hono route, edge function, webhook, worker, or job",
      "privileged Supabase sink such as auth.admin, storage signed URL/read/write/delete, elevated from/rpc data access or mutation, delegated repository client use, or service-role key exposure",
    ],
    reportableSources: [
      "Supabase service-role environment variables and public-prefixed service-role environment assignments",
      "literal sb_secret values, legacy service_role JWTs, and service-role helper/client names",
      "client imports of server modules that construct or export service-role Supabase clients",
      "body, query, header, cookie, form, route, GraphQL, tRPC, action, webhook, worker, or job payload values used with elevated Supabase clients",
    ],
    reportableSinks: [
      "browser/client bundle, client import graph, public runtime config, response JSON, response headers, URL/query parameters, logs, telemetry, or browser globals containing service-role material",
      "Supabase auth.admin create/update/delete/invite/link/list operations",
      "Supabase storage signed URL, download, upload, remove, move, copy, or private object operations",
      "Supabase from/rpc read, insert, update, upsert, delete, filter, tenant, user, org, project, or delegated repository operations executed with service-role privileges",
      "webhook, worker, job, support, impersonation, provider, or repository workflows that pass service-role authority downstream before scope proof",
    ],
    validProtections: [
      "server-only module boundaries for helper construction when the helper is not client, public, request, worker, job, or webhook reachable",
      "explicit requireAdmin, requirePermission, requireRole, membership, tenant/org/project/object ownership, storage ownership, policy, or authorization checks before the elevated Supabase operation",
      "verified webhook signature plus provider-to-tenant/org/customer mapping before service-role mutation",
      "signed scoped job payloads or worker-side revalidation before service-role work",
      "anon, publishable, or user-session Supabase clients with RLS for normal user operations",
      "docs, tests, fixtures, examples, generated files, migrations, seeds, type-only imports, schema-only env references, and placeholder .env templates",
    ],
    invalidProtections: [
      "requireAuth, session presence, client-side useUser/useSession, hidden fields, disabled buttons, redirects, comments, or UI-only gating",
      "service-role client construction before authorization when the request-controlled operation still executes without a prior boundary",
      "public environment prefixes, public runtime config, response headers, response bodies, logs, telemetry, or browser globals carrying service-role material",
      "imported-but-unused guards, ignored guard results, missing await on async guards, or guards after Supabase auth.admin/storage/data/provider/repository work",
      "webhook signature verification without provider-to-tenant mapping before mutation",
      "worker/job payload trust without a signed scoped payload or worker-side access revalidation",
      "server-only comments, variable names, or wrapper names whose implementation cannot be resolved",
    ],
    nonFindingExamples: [
      "server-only Supabase admin module that constructs and exports a service-role client but is not imported by client or request-reachable code",
      "browser Supabase client using anon or publishable keys with RLS",
      "request route that verifies admin/permission/object/storage/tenant scope before service-role use",
      "verified webhook that maps provider customer or installation IDs to server-owned tenant records before mutation",
      "signed worker job that revalidates scoped access before service-role work",
      "docs, tests, fixtures, examples, generated files, migrations, seeds, env schemas, and placeholder .env.example files",
    ],
    severityRules: [
      "Critical when service-role credentials are public/client reachable, exposed through client-visible output, or used for auth.admin, private storage, request-controlled scope, support, impersonation, or privileged data mutation without prior authorization.",
      "High when a request-reachable or worker/job surface uses service-role data access without a proven boundary but no direct client exposure or critical admin/storage operation is visible.",
      "Warning when reachable service-role use is visible but the operation is lower risk and no request-controlled scope is proven.",
      "Info/manual review when helper identity, custom protection, import reachability, job scope, provider mapping, or wrapper behavior is unresolved.",
    ],
    confidenceRules: [
      "High when service-role signal, reachable surface, privileged Supabase sink, and missing prior authorization are visible in the same file or resolved import chain.",
      "Medium when service-role use and reachability are visible but a receiver, delegated helper, or downstream sink is partially inferred.",
      "Low when unresolved helpers, custom wrappers, dynamic key sources, framework boundaries, or unclear worker/webhook mappings require manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "supabaseSignal",
      "sensitiveOperation",
      "missingControl",
      "problem",
      "evidence",
      "severity",
      "confidence",
      "file",
      "line",
      "recommendation",
    ],
    outputFieldsRequired: [
      "ruleId",
      "patternId",
      "title",
      "surface",
      "surfaceType",
      "supabaseSignal",
      "sensitiveOperation",
      "missingControl",
      "problem",
      "evidence",
      "severity",
      "confidence",
      "file",
      "line",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "mock files",
      "type-only imports",
      "schema-only env references",
      ".env.example, .env.sample, .env.template, and .env.schema placeholder files",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P03-V2",
      "P04-V2",
      "P05-V2",
      "P06-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P13-V2",
      "P14-V2",
      "P16-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P15 owns Supabase-specific service-role credentials, public service-role environment exposure, client import reachability of service-role clients, and request/webhook/worker/job use of service-role Supabase authority before authorization. P01 owns generic hardcoded secrets. P02 owns generic public asset/client exposure. P03 owns env ignore hygiene. P04 owns simple missing authentication. P05 owns callable server action auth when no Supabase service-role authority is involved. P06 owns object ownership/IDOR. P08 owns general admin authorization. P10 owns direct trust of client-supplied role/scope/tenant claims. P12 owns abuse throttling. P13 owns raw error disclosure. P14 owns sensitive logging. P16 owns browser security headers. P17 owns prompt injection. P18 owns redirects. P19 owns SQL construction. P21 owns broader SaaS boundary continuity after trusted context is established or lost.",
    docsPath:
      "docs/audit/rule-accuracy-packs/supabase-service-role-client-rule-accuracy-pack-019.md",
    testPath:
      "tests/audit/unit/audit-v2/supabase-service-role-client-detector-v2.test.ts",
  }),
  externalRuleId: "SEC-SUPABASE-SERVICE-ROLE-MISUSE-001",
};

const securityHeadersContract = {
  ...buildFullContract(buildPartialContract("P16-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/security-headers-rule-accuracy-pack-016.md",
    testPath: "tests/audit/unit/audit-v2/security-config-v2.test.ts",
    defaultSeverity: "warning",
    defaultConfidence: "medium",
    summary:
      "Detects missing, weak, late, unused, or incorrectly scoped browser security headers on browser-facing, sensitive, download, or global web response surfaces.",
    coreFindingCondition:
      "A browser-facing page, HTML response, private/sensitive web surface, download/export/upload preview, SharedArrayBuffer surface, session cookie response, cacheable private response, middleware, Next.js header configuration, hosting/CDN/reverse-proxy header policy, or global web response surface lacks effective server-side browser security headers, weakens them, applies them after response work, ignores a header helper result, or scopes middleware/configuration so the protected browser route is not actually covered, and no matching route, middleware, Next.js, hosting, CDN, reverse-proxy, or proven framework security helper protection is visible before the response.",
    requiredSignals: [
      "browser-facing, sensitive, download, session-cookie, cache-sensitive, SharedArrayBuffer, middleware, hosting, reverse-proxy, or global web response surface",
      "missing baseline header coverage, weak header value, unsafe cookie/cache/download/header configuration, late/ignored header application, or matcher/coverage gap",
      "absence of visible server-side route, middleware, Next.js, hosting, CDN, reverse-proxy, or proven framework protection before the browser response",
    ],
    reportableSources: [
      "Next.js next.config headers(), middleware/proxy, vercel.json, netlify.toml, _headers, nginx/apache/caddy/cloudflare/CDN/gateway configuration, and route-level response header code",
      "browser-facing pages, HTML route handlers, Express/Fastify/Koa/Hono/Nest web routes, private/account/admin/billing/report pages, download/export/upload preview routes, SharedArrayBuffer pages, session-cookie responses, and cache-sensitive private responses",
      "Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy, Strict-Transport-Security, Permissions-Policy, Set-Cookie, Cache-Control, Content-Disposition, COOP/COEP, CORS, X-Powered-By, Server, X-XSS-Protection, Expect-CT, and Public-Key-Pins header values",
    ],
    reportableSinks: [
      "client-visible browser response, HTML page, page render, route handler response, Express/Fastify/Koa/Hono response, middleware response, download/export response, upload preview, session cookie, cacheable private response, and deployed hosting/proxy response",
      "NextResponse, Response/new Response, res.send/json/end/download/sendFile, reply.send/header, ctx.body/set, c.html/json/text, Next.js headers(), middleware headers, hosting header rules, and reverse-proxy add_header/header directives",
    ],
    validProtections: [
      "Next.js headers(), middleware, hosting, CDN, or reverse-proxy rule that visibly covers the protected browser route before response delivery",
      "baseline browser headers including X-Frame-Options or CSP frame-ancestors, X-Content-Type-Options: nosniff, and Referrer-Policy",
      "strict enforced CSP without wildcard default/script execution, unsafe-eval, unsafe-inline without nonce/hash, request-controlled policy values, static nonces, or report-only-only deployment",
      "safe HSTS, least-privilege Permissions-Policy, disabled framework/server banners, no deprecated HPKP/Expect-CT/X-XSS-Protection reliance, and CORS credentials without wildcard origins",
      "session cookies with HttpOnly, Secure, and SameSite; private/sensitive browser responses with no-store/private cache policy; downloads with nosniff and safe Content-Disposition; SharedArrayBuffer surfaces with COOP/COEP",
      "Helmet/fastify-helmet/koa-helmet/secure header helpers only when applied before the response and not disabling equivalent baseline protections",
    ],
    invalidProtections: [
      "requireAuth, requireAdmin, login checks, role checks, CSRF, CORS, input validation, rate limits, hidden buttons, client redirects, comments, TODOs, or logging without effective browser security headers",
      "headers configured after response construction/send, helper results computed but ignored, imported helpers never applied, or production branches that remove security headers",
      "middleware matchers, Next.js headers() sources, hosting rules, CDN policies, or reverse-proxy locations that do not cover the protected browser route",
      "Content-Security-Policy-Report-Only without an enforced CSP, wildcard CSP sources, unsafe-eval, unsafe-inline without nonce/hash, static nonces, request-controlled CSP, ALLOW-FROM/empty X-Frame-Options, missing nosniff, unsafe-url referrer policy, weak HSTS, broad Permissions-Policy, wildcard credentialed CORS, server banners, and deprecated HPKP/Expect-CT/X-XSS-Protection headers",
      "framework defaults, platform/CDN defaults, or gateway-managed policies that are only assumed and not visible in local configuration",
    ],
    nonFindingExamples: [
      "health checks, readiness probes, static assets, sitemap, robots, favicon, CSS/images/fonts, docs, tests, fixtures, examples, generated files, migrations, seed data, and detector payload corpora",
      "generic JSON APIs, low-risk bounded CRUD, redirects, server actions returning data objects, framework throws without manual browser response serialization, and private JSON routes where the issue belongs to P04/P06/P08/P10/P12/P21 instead of browser headers",
      "complete Next.js, middleware, hosting, CDN, reverse-proxy, or route-level baseline header coverage for the protected browser route",
      "strict CSP, safe cache/cookie/download/COOP/COEP configuration, safe Helmet defaults, safe header helpers whose result is applied, and public catalog caching without sensitive browser data",
      "normal mentions of security header names in UI display, comments, docs, logging, tests, migrations, or generated/header utility files that are not themselves response surfaces",
    ],
    severityRules: [
      "High when explicit unsafe header values, request-controlled CSP, credentialed wildcard CORS, insecure auth/session cookies, cacheable sensitive browser responses, ignored/late header application, or missing download protections are visible on protected browser-facing surfaces.",
      "Warning when baseline browser headers are missing or incomplete in Next.js/middleware/hosting/global web configuration or sensitive browser pages, while deployment/CDN/reverse-proxy headers could exist outside local proof.",
      "Info/manual review when helper, CDN, gateway, reverse-proxy, or platform-managed header behavior cannot be resolved locally and no direct weak deployed header value is proven.",
    ],
    confidenceRules: [
      "High when the vulnerable header value, cookie/cache/download response, late mutation, ignored helper, or matcher miss is visible in the same file and route/config surface.",
      "Medium when missing local header coverage is visible for a browser-facing or sensitive surface, but deployment-time headers may exist outside the repository.",
      "Low when unresolved helpers, CDN policies, gateway controls, reverse-proxy inheritance, platform defaults, or framework plugins require manual review to prove the effective deployed header policy.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "header",
      "headerIssue",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "severity",
      "confidence",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "header",
      "headerIssue",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "static assets",
      "robots, sitemap, favicon, and manifest files",
      "generic JSON APIs, low-risk bounded CRUD, redirects, and utility-only header helper files without response reachability",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P04-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P09-V2",
      "P10-V2",
      "P11-V2",
      "P12-V2",
      "P13-V2",
      "P14-V2",
      "P15-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P16 owns browser security header presence, strength, ordering, application, and coverage on browser-facing/private/download/global web response surfaces. P01 owns actual hardcoded secrets. P02 owns public/static/client data exposure. P04 owns missing authentication. P06 owns object ownership/IDOR. P07 owns write validation. P08 owns admin authorization. P09 owns webhook authenticity. P10 owns client-trusted privilege/tenant claims. P11 owns upload validation. P12 owns abuse throttling. P13 owns raw error disclosure. P14 owns sensitive logs. P15 owns Supabase service-role client exposure. P17 owns prompt injection. P18 owns open redirects. P19 owns raw SQL injection. P21 owns broader SaaS access-boundary continuity. P16 must not report those issues unless an independent browser security header misconfiguration is present.",
    stableFindingIdStrategy:
      "Use detector ID plus normalized file path, line, surface, header, and headerIssue so route-level/config-level header findings remain stable without embedding environment-specific domains or account identifiers.",
    regressionPolicy:
      "New false positives become negative regression fixtures, new false negatives become positive regression fixtures, ambiguous CDN/helper/platform cases become manual-review fixtures, and regressions must avoid user-specific paths, domains, emails, account IDs, organization IDs, repository IDs, and installation IDs.",
  }),
  externalRuleId: "SEC-WEB-SECURITY-HEADERS-001",
};

const aiPromptInjectionContract = buildFullContract(
  buildPartialContract("P17-V2"),
  {
    docsPath: "docs/audit/rule-accuracy-packs/ai-prompt-injection-rule-accuracy-pack-002.md",
    testPath:
      "tests/audit/unit/audit-v2/ai-prompt-injection-detector-v2.test.ts",
    defaultConfidence: "high",
    summary:
      "Detects untrusted content influencing privileged LLM workflows without deterministic controls.",
    coreFindingCondition:
      "Untrusted request, RAG, email, ticket, web, repository, chat, document, or user-controlled content reaches a system/developer/agent instruction, prompt template, tool-calling workflow, model-selected privileged action, model-controlled authorization/data/query/code/URL decision, or prompt containing secrets/internal instructions without deterministic isolation, allowlist, policy gate, human approval, or read-only limitation.",
    requiredSignals: [
      "Untrusted content source such as request, RAG, email, ticket, web, chat, repository, or document data",
      "LLM prompt, agent instruction, tool-calling workflow, or model-output-controlled sink",
      "Privileged capability, sensitive context, secret exposure, write-capable tool, or deterministic decision influenced by the model",
      "No deterministic isolation, allowlist, permission gate, human approval, or read-only boundary before the sink",
    ],
    reportableSources: [
      "request input",
      "retrieved documents",
      "email or ticket content",
      "web or repository content",
      "chat/user content",
      "model output derived from untrusted content",
    ],
    reportableSinks: [
      "system/developer/agent instruction",
      "tool or function call",
      "privileged action",
      "authorization decision",
      "SQL, shell, code, URL, webhook, or credential sink",
      "prompt carrying secrets or internal instructions",
    ],
    validProtections: [
      "untrusted content isolated as user/data content",
      "read-only summarization with no tools, secrets, or privileged downstream action",
      "deterministic authorization, policy, or tool permission gate",
      "strict schema plus allowlist before model-selected actions",
      "human approval before privileged execution",
    ],
    invalidProtections: [
      "Prompt wording that asks the model to ignore malicious instructions",
      "Sanitizing text without deterministic action constraints",
      "Schema validation that does not restrict the privileged action",
      "Rate limiting without prompt or tool policy",
      "Safe Response.json(result) when result is read-only and not privileged is not a finding",
    ],
    nonFindingExamples: [
      "Docs, tests, payload corpora, or harmless prompt-injection wording",
      "Read-only summarization with no tools, secrets, or privileged downstream action",
      "Untrusted content kept in user/data message fields with deterministic tool authorization",
      "Response.json(result) returning safe read-only model output",
    ],
    severityRules: [
      "Critical when untrusted content can trigger privileged actions, authorization decisions, secret exposure, SQL, shell, or code execution.",
      "High when untrusted content reaches system/developer/agent instructions or write-capable tools without deterministic controls.",
      "Medium when untrusted content influences a non-critical model-driven application decision.",
      "Low/manual review when retrieval or web content reaches an LLM but privileged capability cannot be proven locally.",
    ],
    confidenceRules: getPatternContract("P17-V2").confidenceRules,
    evidenceFieldsRequired: [
      "source",
      "sink",
      "capability",
      "missingControl",
      "line",
      "file",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "source",
      "sink",
      "capability",
      "missingControl",
    ],
    safeFileExclusions: DEFAULT_SAFE_FILE_EXCLUSIONS,
    relatedDetectors: ["P10-V2", "P12-V2", "P19-V2"],
    duplicateBoundary:
      "P17 reports untrusted content influencing privileged LLM workflows; P10 reports client-trusted role or permission values; P12 reports missing rate limits; P19 reports raw SQL interpolation even when no LLM is involved.",
  },
);

const openRedirectContract = {
  ...buildFullContract(buildPartialContract("P18-V2"), {
    docsPath: "docs/audit/rule-accuracy-packs/open-redirect-rule-accuracy-pack-009.md",
    testPath: "tests/audit/unit/audit-v2/open-redirect-detector-v2.test.ts",
    defaultSeverity: "high",
    defaultConfidence: "high",
    summary:
      "Detects user-controlled redirect, callback, return, destination, Location, navigation, OAuth state, or stored redirect targets reaching redirect/navigation/forward sinks without proven safe destination validation.",
    coreFindingCondition:
      "A client-controlled URL, path, route, callback, return target, destination, header, cookie, form/body/query value, OAuth/OIDC/SAML state/RelayState, client router query, or stored profile/tenant redirect URL reaches a redirect, forward, navigation, Location header, OAuth callback, post-auth, or framework redirect sink, and no strict same-origin, strict relative-path, exact allowlist, route-token mapping, signed/server-stored state mapping, interstitial confirmation, or enforced safe redirect helper is proven before that sink.",
    requiredSignals: [
      "User-controllable redirect destination source",
      "Redirect, navigation, Location, forward, rewrite, OAuth callback, post-auth, or client navigation sink",
      "No proven safe destination validation before the sink",
    ],
    reportableSources: [
      "query parameters such as next, returnTo, returnUrl, redirect, redirectUrl, redirect_uri, callbackUrl, continueUrl, destination, url, target, goto, path, nextUrl, state, RelayState, and fwd",
      "route params, request body fields, formData, cookies, headers, Referer, Origin, Host, X-Forwarded-Host, and X-Return-To",
      "OAuth/OIDC/SAML callback and state values, magic-link/password-reset/login/signup/invite/checkout return targets",
      "client router query values and URLSearchParams values used for automatic navigation",
      "stored user, profile, tenant, branding, shortlink, or configuration redirect URLs used automatically",
    ],
    reportableSinks: [
      "Next.js redirect, permanentRedirect, NextResponse.redirect, NextResponse.rewrite, and Response.redirect",
      "Express, Fastify, Koa, Hono, Nest, Remix, and common framework redirect helpers",
      "3xx Location headers and Response/NextResponse Location objects",
      "window.location, location.href, location.assign, location.replace, router.push, router.replace, navigate, and history.pushState",
      "OAuth provider authorization URL redirect_uri/callbackUrl construction and post-login redirect helpers",
      "server forwards, rewrites, and internal path redirects that can bypass access control",
    ],
    validProtections: [
      "constant internal redirect path or fixed known-safe route",
      "server-mapped short token/ID to allowlisted internal destination",
      "safeRedirect, validateRedirectUrl, isSafeRedirectTarget, isAllowedRedirect, assertSafeReturnTo, or equivalent helper result enforced before the sink",
      "strict relative-path validation that allows only a single leading slash and rejects //, backslashes, encoded slash/backslash, control characters, and schemes",
      "URL resolved against trusted app origin with url.origin equality enforced before redirect",
      "exact origin or exact hostname allowlist from trusted server config",
      "registered/server-configured OAuth redirect_uri, signed/encrypted state mapped to server-stored safe target, and safe auth-library same-origin/baseUrl fallback",
      "external redirect interstitial confirmation page and middleware/helper validation that actually covers the redirect route before the sink",
    ],
    invalidProtections: [
      "requireAuth, CSRF, CORS, input validation, string checks, trimming, encoding/decoding, URL parsing, or Zod URL validation without destination constraints",
      "startsWith('/') without rejecting //, encoded slash/backslash, backslashes, control characters, and schemes",
      "substring contains checks, unsafe suffix checks, regexes that are not anchored, denylist-only validation, and arbitrary subdomain acceptance",
      "comparison to request Host or X-Forwarded-Host without trusted proxy/server config",
      "Referer redirects, client-only validation before server redirect, hidden fields, comments, TODOs, and imported safe helpers that are unused or ignored",
      "validation after the redirect, middleware matchers that miss the route, fallback routes while untrusted input is still preferred, and URL shortener routes without allowlists",
    ],
    nonFindingExamples: [
      "constant internal redirects, relative hardcoded routes, fixed login/logout routes, and fixed framework redirect config",
      "route-token maps to server-defined destinations and fixed enum route names",
      "strict same-origin validation, strict relative-path validation, exact allowlists, signed state mapping, and safe fallback when validation fails",
      "OAuth redirect_uri from server config only and auth library callback that enforces same-origin/baseUrl fallback",
      "external links rendered as normal anchors, interstitial confirmation pages, docs, README, tests, fixtures, examples, generated files, migrations, and seeds",
    ],
    severityRules: [
      "Critical when auth, OAuth/OIDC/SAML, login, password reset, magic link, MFA, invite, checkout/payment, admin, session, token/code, or privileged internal forward flows redirect to unvalidated destinations.",
      "High when a server-side redirect or automatic client navigation sends users to arbitrary request-controlled destinations or weak validation accepts protocol-relative, encoded, scheme, Host-header, substring, or suffix bypasses.",
      "Warning when authenticated-only, lower-sensitivity, or stored profile/tenant redirect targets are used automatically without allowlist validation.",
      "Info/manual review when unresolved helpers, imported allowlists, gateway controls, signed cookies, framework callbacks, provider SDKs, internal-only reachability, or click-only client navigation make protection unclear.",
    ],
    confidenceRules: [
      "High when the user-controlled source and redirect/navigation/Location sink are visible in the same handler/component with no valid pre-sink validation.",
      "Medium when stored redirect destinations, lower-sensitivity automatic navigation, or framework indirection is visible but data control is inferred.",
      "Low when helper behavior, allowlist values, gateway constraints, signing, provider SDK behavior, reachability, or user-click-only navigation requires manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "source",
      "sink",
      "redirectTarget",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "source",
      "sink",
      "redirectTarget",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "safe redirect helper implementation files",
      "static framework redirect config with constant destinations",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P17-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P18 owns untrusted redirect, navigation, callback, Location, rewrite, forward, and OAuth/SAML return targets reaching redirect sinks without safe destination validation; P08 owns missing admin authorization; P10 owns client-supplied privilege or tenant claims; P06/P07 own object ownership and write validation; P12 owns abuse throttling; P17 owns prompt-injection exposure; P02 owns public/client data exposure; P01 owns actual secret leakage; P21 owns broader SaaS boundary workflows.",
  }),
  externalRuleId: "SEC-WEB-OPEN-REDIRECT-001",
};

const rawSqlInterpolationContract = {
  ...buildFullContract(buildPartialContract("P19-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/raw-sql-interpolation-rule-accuracy-pack-013.md",
    testPath:
      "tests/audit/unit/audit-v2/raw-sql-interpolation-detector-v2.test.ts",
    defaultSeverity: "high",
    defaultConfidence: "high",
    summary:
      "Detects user-controlled or untrusted values that influence raw SQL strings, identifiers, clauses, fragments, or stored procedure names which are executed without parameter binding, safe query builder semantics, or strict allowlisted mapping.",
    coreFindingCondition:
      "A route, query, body, form, header, cookie, GraphQL arg, tRPC input, server action input, webhook payload, tenant config, saved report filter, uploaded field, external API value, or LLM/model output influences SQL text, identifiers, clauses, fragments, filters, sort/order/limit/table/column/schema/operator/procedure names, and that SQL reaches a raw database/ORM/query execution sink without proven placeholders plus bound values, safe tagged template parameterization, safe query builder semantics, or strict server-side allowlisted fragment mapping before execution.",
    requiredSignals: [
      "user-controlled or untrusted source",
      "dynamic raw SQL string, identifier, clause, fragment, filter, sort/order, limit/offset, table, column, schema, operator, IN list, LIKE pattern, stored procedure, or generated SQL construction",
      "database, ORM, raw-query, unsafe raw fragment, or generic SQL execution sink without binding or allowlist proof",
    ],
    reportableSources: [
      "route params, query params, request body fields, formData fields, headers, cookies, GraphQL args/input, tRPC input, server action form inputs, and webhook payload fields",
      "user profile fields, tenant config, saved filters, saved reports, dashboard settings, search strings, custom SQL snippets, slugs, uploaded CSV/report config fields, external API data, and LLM/model SQL output",
      "runtime/environment config only when user- or tenant-controlled, untrusted helper output, and stored report/query builder fields crossing a trust boundary",
    ],
    reportableSinks: [
      "Prisma $queryRawUnsafe, $executeRawUnsafe, misused $queryRaw/$executeRaw function calls, Prisma.raw, and Prisma.sql containing Prisma.raw",
      "postgres.js sql.unsafe, sql.raw, Slonik unsafe, Drizzle/Kysely raw fragments, and db.execute of unsafe raw fragments",
      "node-postgres client/pool query, mysql/mysql2 query/execute, sqlite/better-sqlite3 prepare/all/get/run/exec, knex.raw, whereRaw, objection.raw, sequelize.query, TypeORM/queryRunner query, MikroORM raw query, and generic query/execute/raw SQL helpers",
      "raw ORDER BY, GROUP BY, HAVING, LIMIT, OFFSET, WHERE, IN, LIKE/ILIKE/SIMILAR TO, table, column, schema, operator, stored procedure, full-text/vector SQL, JSON path, report, or tenant SQL fragments that reach execution",
    ],
    validProtections: [
      "prepared statements and parameterized queries with placeholders and separate values array/object",
      "Prisma $queryRaw/$executeRaw tagged templates without Prisma.raw of untrusted input",
      "postgres.js, Slonik, Kysely, Drizzle, or equivalent sql tagged templates that bind interpolated values",
      "knex, TypeORM, Sequelize, and ORM query builders using bound params, named params, replacements, bind options, where objects, whereIn, or safe builder semantics",
      "strict server-side allowlists for identifiers, table names, column names, sort keys, sort direction, operators, schemas, report fields, and stored procedure names, with the mapped value actually used",
      "numeric LIMIT/OFFSET values parsed, clamped/bounded, and used only as numbers that cannot alter SQL structure",
      "LLM-generated SQL displayed but not executed, or parsed into a strict allowlisted AST and converted to parameterized query",
    ],
    invalidProtections: [
      "input validation, Zod string schemas, typeof checks, UUID validation, parseInt alone for general fragments, regex denylists, startsWith/includes checks, or TypeScript types when raw interpolation remains",
      "manual escaping helpers such as mysql.escape, escapeSql, sanitizeSql, replaceAll quotes, HTML escaping, URL encoding, JSON.stringify, Base64, or partial escaping as the only defense",
      "requireAuth, admin checks, CORS, CSRF, rate limits, comments, TODOs, logging the query, ORM usage elsewhere, or validation after execution",
      "$queryRawUnsafe, $executeRawUnsafe, Prisma.raw, sql.unsafe, sql.raw, raw, whereRaw, or query builder raw fragments with user-influenced text",
      "allowlist or sanitizer computed but not used, parameter array present while a different user value still controls table/order/where text, and escaping only some values while identifiers or clauses remain raw",
    ],
    nonFindingExamples: [
      "constant raw SQL with no untrusted input",
      "placeholder queries with bound values, safe tagged templates, prepared statements, safe ORM where objects, and query builders with bindings",
      "strict allowlisted identifiers/directions/tables/columns used before interpolation and bounded numeric LIMIT/OFFSET values",
      "SQL strings in docs, README, tests, fixtures, examples, generated files, migrations, seed scripts, schema definitions, comments, logging-only code, display-only model SQL, and static server maintenance scripts",
      "IDOR-prone ORM findUnique/findMany where objects without raw SQL interpolation",
    ],
    severityRules: [
      "Critical when untrusted input reaches raw SQL execution in write/destructive/admin/auth-sensitive queries, stored procedure execution, auth/login, billing/payment, API key/session, tenant/org/user access, cross-tenant, privileged database, or directly executed LLM/user/tenant SQL flows.",
      "High when untrusted values, identifiers, clauses, filters, ORDER/GROUP/LIMIT/OFFSET, table, column, schema, operator, IN, LIKE, report, or provider data reaches raw SELECT/query execution without binding or allowlisting.",
      "Warning when partially validated values, weak numeric bounds, incomplete identifier mapping, or lower-sensitivity raw query construction still lacks binding or strict allowlists.",
      "Info/manual review when helper behavior, source trust, execution sink reachability, admin console controls, imported allowlists, LLM validators, report builders, migration-like context, safe tagged template library semantics, or numeric bounds cannot be proven.",
    ],
    confidenceRules: [
      "High when the untrusted source, dynamic SQL construction, and execution sink are visible in the same file with no valid binding, safe tagged template, query builder, or strict allowlist before the sink.",
      "Medium when source trust or the exact SQL fragment is partially inferred but a raw execution path is visible.",
      "Low when unresolved helpers, imported wrappers, admin-only SQL consoles, unavailable report builders, unknown tagged template libraries, unclear source trust, or ambiguous execution reachability require manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "source",
      "sink",
      "queryPart",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "source",
      "sink",
      "queryPart",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "schema definitions",
      "static admin maintenance scripts with constant SQL",
      "benchmark fixtures under safe test paths",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P04-V2",
      "P06-V2",
      "P07-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P13-V2",
      "P17-V2",
      "P18-V2",
      "P21-V2",
    ],
    duplicateBoundary:
      "P19 owns SQL injection and unsafe raw query construction when untrusted input controls SQL values, identifiers, fragments, clauses, stored procedure names, or generated SQL reaching execution without parameterization or strict allowlists. P01 owns actual secret literals; P02 owns public/static/client exposure; P04 owns missing authentication; P06/P07 own object ownership and write validation; P08 owns admin authorization; P10 owns client-trusted privilege/tenant claims; P12 owns abuse throttling; P13 owns raw error disclosure; P17 owns prompt-injection workflow exposure unless LLM SQL is executed, where P19 owns the SQL execution risk; P18 owns redirects; P21 owns broader SaaS boundary workflows. Constant raw SQL, safe bound SQL, and ORM where-object IDOR cases without raw SQL are outside P19.",
  }),
  externalRuleId: "SEC-SQL-RAW-INTERPOLATION-001",
};

const saasAccessBoundaryContract = {
  ...buildFullContract(buildPartialContract("P21-V2"), {
    docsPath:
      "docs/audit/rule-accuracy-packs/saas-access-boundary-rule-accuracy-pack-014.md",
    testPath:
      "tests/audit/unit/audit-v2/saas-access-control-boundary-detector-v2.test.ts",
    defaultSeverity: "high",
    defaultConfidence: "high",
    summary:
      "Detects multi-tenant SaaS workflows where trusted user, organization, tenant, project, repository, provider, job, cache, storage, report, billing, or integration scope is not consistently enforced and propagated before downstream access or side effects.",
    coreFindingCondition:
      "A SaaS workflow or request handles user, organization, tenant, workspace, membership, project, repository, GitHub installation, scan, finding, report, artifact, workflow, integration, API key, invitation, subscription, billing, cache, storage, webhook, internal service, support, impersonation, background job, export, analytics, or provider-scoped data/actions, and the trusted access boundary is not proven before a downstream query, mutation, job, provider call, cache lookup, storage operation, export, report generation, webhook side effect, or internal API call.",
    requiredSignals: [
      "SaaS workflow, request surface, service function, job worker, webhook, provider callback, cache/storage helper, export/report flow, internal API call, GraphQL resolver, tRPC procedure, or support/admin workflow",
      "trusted context such as authenticated user, membership-derived org/tenant/workspace/project, API-key scope, verified provider event, signed job context, support permission, or parent-child resource chain",
      "downstream access/action where that trusted boundary is absent, ignored, widened, delayed until after work, replaced by client input, or not propagated",
    ],
    reportableSources: [
      "authenticated session user IDs, membership/org/project context, API key scope, support/admin impersonation context, verified webhook/provider events, service function arguments, job payloads, queue messages, cache keys, storage object keys, internal service headers, route params, query/body IDs, GraphQL args, tRPC input, and server action input",
      "organizationId, tenantId, workspaceId, projectId, repositoryId, installationId, scanId, findingId, reportId, artifactId, workflowId, integrationId, customerId, subscriptionId, invoiceId, invitation IDs, API key IDs, provider external IDs, and saved tenant configuration",
    ],
    reportableSinks: [
      "database reads/writes, cross-tenant list queries, parent-child resource queries, membership/invitation actions, API-key use, dashboard/analytics aggregation, and tenant configuration reads",
      "GitHub installation/repository/provider calls, billing customer/subscription/invoice actions, integration actions, notification sends, webhook side effects, and provider callbacks",
      "scan/audit job creation, queue/background workers, export/report generation, finding/report/artifact reads, signed URL/storage read/delete, cache reads/writes, internal API calls, server actions, GraphQL resolvers, tRPC procedures, and support/admin/impersonation workflows",
    ],
    validProtections: [
      "query scoped by authenticated session user ID, membership-derived organization/tenant/workspace ID, API-key tenant/project scope, or trusted GraphQL/tRPC context",
      "project/repository/scan/finding/report/artifact/workflow/integration parent-child chain proven before child access",
      "GitHub installation/repository and billing/customer/subscription/invoice IDs resolved through server-owned tenant/org/project/customer mappings",
      "jobs created only after boundary proof and carrying signed scoped payloads, or workers revalidate tenant/project/repository/scan/report access before work",
      "cache keys include tenant, organization, user, workspace, or project scope for tenant-specific data",
      "storage keys are derived from trusted context or checked through ownership/membership before signed URL/read/delete",
      "webhooks verify provider signatures and map external IDs to server-owned tenant/org/customer/project records before side effects",
      "support/admin/impersonation requires explicit permission, scoped tenant/customer selection, and audit logging",
      "internal service calls use server-signed boundary context or trusted service auth and re-check scope downstream",
      "policy/ability helpers or service-layer helpers prove relationship-based access before the downstream sink when locally resolvable",
    ],
    invalidProtections: [
      "requireAuth, login checks, user existence, route group names, comments, TODOs, CORS, CSRF, rate limits, input validation, UUID/CUID/ULID validation, or Zod schemas without boundary propagation",
      "requireAdmin alone for tenant/customer-scoped support access without explicit cross-tenant purpose, scoped tenant selection, and audit logging",
      "checking organization membership but not constraining downstream child resources to that org",
      "checking project/repository/scan/report access but not proving child repository, scan, finding, artifact, workflow, report, or provider ID belongs to that parent",
      "trusting body/query/header/cookie/org/user/tenant/project/repository/installation/provider IDs, forwarded x-org-id/x-tenant-id/x-user-id headers, client-provided API-key scope, or provider IDs without server-owned mapping",
      "service helpers accepting userId/orgId/accessContext but not using it, helper names such as ForUser while queries are global, ignored helper results, boundary context computed but not passed, or boundary checks after job/provider/export/cache/storage work",
      "cache keys based only on tenant-specific resource IDs, storage keys from request paths, webhook signatures without tenant/customer mapping, public/share IDs without token/public proof, or unresolved helpers treated as high-confidence proof",
    ],
    nonFindingExamples: [
      "public route intentionally returning public data",
      "private/authenticated route whose query is scoped by trusted user/org/tenant/project/membership/API-key context",
      "single-object IDOR or missing-auth cases without broader SaaS workflow propagation, owned by P06/P04",
      "client-trusted role/scope claim cases without multi-hop boundary loss, owned by P10",
      "jobs with signed scoped payloads or worker-side revalidation; cache keys with tenant/org/user/project namespace; provider IDs resolved from server-owned mappings; verified share tokens; scoped exports/reports; scoped support access with audit",
      "docs, README, tests, fixtures, examples, generated files, migrations, seeds, and safe mocked multi-tenant examples under test paths",
    ],
    severityRules: [
      "Critical when cross-tenant read, write, export, delete, storage/cache leak, billing/integration/API-key misuse, provider action, background job, or support/impersonation access can affect another tenant/org/project/repository/scan/report/artifact/customer.",
      "High when an authenticated SaaS workflow has a partial guard but a downstream query/action/job/provider/cache/export/storage/internal API call is unscoped or uses raw request/payload IDs.",
      "Warning when boundary propagation is partially present but a parent-child chain, provider mapping, cache namespace, worker revalidation, or support audit/scope is incomplete.",
      "Info/manual review when helper behavior, policy engine configuration, signed job helpers, provider mapping helpers, internal-only reachability, GraphQL/tRPC context wrappers, cache scoping, or service-layer enforcement cannot be proven locally.",
    ],
    confidenceRules: [
      "High when a SaaS surface/context, downstream sink, and missing boundary propagation are visible in the same file.",
      "Medium when the sink and partial boundary are visible but source trust or parent-child relationship is partially inferred.",
      "Low when unresolved helpers, wrappers, signed payload builders, external policy engines, internal-only routes, provider mappings, or service-layer enforcement require manual review.",
    ],
    evidenceFieldsRequired: [
      "ruleId",
      "surface",
      "surfaceType",
      "boundary",
      "trustedContext",
      "downstreamSink",
      "missingControl",
      "problem",
      "evidence",
      "line",
      "file",
      "severity",
      "confidence",
      "recommendation",
    ],
    outputFieldsRequired: [
      ...COMMON_OUTPUT_FIELDS,
      "surface",
      "surfaceType",
      "boundary",
      "trustedContext",
      "downstreamSink",
      "missingControl",
      "problem",
      "recommendation",
    ],
    safeFileExclusions: [
      "docs",
      "README",
      "tests",
      "fixtures",
      "examples",
      "generated files",
      "migrations",
      "seed scripts",
      "safe mocked multi-tenant examples under test paths",
      "public catalog/static data without tenant-specific state",
    ],
    relatedDetectors: [
      "P01-V2",
      "P02-V2",
      "P04-V2",
      "P06-V2",
      "P08-V2",
      "P10-V2",
      "P12-V2",
      "P13-V2",
      "P17-V2",
      "P18-V2",
      "P19-V2",
    ],
    duplicateBoundary:
      "P21 owns broken continuity of trusted SaaS user/org/tenant/project/repository/integration/job/cache/storage/provider boundaries across workflows, services, jobs, exports, reports, internal APIs, webhooks, cache/storage, and support/impersonation flows. P04 owns missing authentication when no auth exists. P06 owns simple single-object ownership/IDOR without broader workflow propagation. P08 owns admin/privileged authorization. P10 owns direct trust of client-supplied role, permission, tenant, org, or scope claims. P12 owns rate limiting. P13 owns raw error disclosure. P17 owns prompt injection. P18 owns redirects. P19 owns unsafe SQL construction. P02 owns public/client exposure. P01 owns actual secret leakage.",
  }),
  externalRuleId: "SEC-SAAS-ACCESS-BOUNDARY-001",
};

const FULL_CONTRACTS: Partial<Record<AuditV2PatternId, DetectorAccuracyContract>> =
  {
    "P01-V2": secretsInSourceContract,
    "P02-V2": publicExposureContract,
    "P03-V2": envIgnoreContract,
    "P04-V2": privateRouteAuthContract,
    "P05-V2": serverActionAuthContract,
    "P06-V2": idorOwnershipContract,
    "P08-V2": adminRoleContract,
    "P09-V2": webhookSignatureContract,
    "P10-V2": clientTrustedRolesContract,
    "P11-V2": uploadValidationContract,
    "P12-V2": rateLimitContract,
    "P13-V2": rawErrorReturnedContract,
    "P14-V2": sensitiveConsoleLogContract,
    "P15-V2": supabaseServiceRoleClientContract,
    "P16-V2": securityHeadersContract,
    "P17-V2": aiPromptInjectionContract,
    "P18-V2": openRedirectContract,
    "P19-V2": rawSqlInterpolationContract,
    "P21-V2": saasAccessBoundaryContract,
  };

export const detectorAccuracyContracts: DetectorAccuracyContract[] =
  expectedAuditV2PatternIds.map(
    (patternId) => FULL_CONTRACTS[patternId] ?? buildPartialContract(patternId),
  );

export function getDetectorAccuracyContract(
  internalDetectorId: AuditV2PatternId,
): DetectorAccuracyContract {
  const contract = detectorAccuracyContracts.find(
    (candidate) => candidate.internalDetectorId === internalDetectorId,
  );

  if (!contract) {
    throw new Error(
      `Missing Audit V2 detector accuracy contract for ${internalDetectorId}`,
    );
  }

  return contract;
}

export function validateDetectorAccuracyContracts(
  contracts: DetectorAccuracyContract[] = detectorAccuracyContracts,
  options: DetectorAccuracyValidationOptions = {},
): DetectorAccuracyValidationIssue[] {
  const issues: DetectorAccuracyValidationIssue[] = [];
  const activeDetectorIds = options.activeDetectorIds ?? expectedAuditV2PatternIds;
  const rootDir = options.rootDir ?? process.cwd();
  const checkPaths = options.checkPaths ?? true;

  const contractsById = new Map<AuditV2PatternId, DetectorAccuracyContract>();
  const externalIds = new Map<string, DetectorAccuracyContract[]>();
  const internalIds = new Map<string, DetectorAccuracyContract[]>();

  for (const contract of contracts) {
    if (contract.internalDetectorId) {
      contractsById.set(contract.internalDetectorId, contract);
    }

    addGrouped(externalIds, contract.externalRuleId, contract);
    addGrouped(internalIds, contract.internalDetectorId, contract);
  }

  for (const detectorId of activeDetectorIds) {
    if (!contractsById.has(detectorId)) {
      issues.push({
        contractId: detectorId,
        code: "missing_contract",
        message: `Active Audit V2 detector ${detectorId} has no accuracy contract.`,
      });
    }
  }

  pushDuplicateIssues(issues, externalIds, "duplicate_external_rule_id");
  pushDuplicateIssues(issues, internalIds, "duplicate_internal_detector_id");

  for (const contract of contracts) {
    validateContract(contract, issues, { rootDir, checkPaths });
  }

  return issues;
}

export function assertDetectorAccuracyContractsAreValid(): void {
  const issues = validateDetectorAccuracyContracts();

  if (issues.length > 0) {
    throw new Error(formatDetectorAccuracyValidationIssues(issues));
  }
}

export function summarizeDetectorAccuracyContracts(
  contracts: DetectorAccuracyContract[] = detectorAccuracyContracts,
  options: DetectorAccuracyValidationOptions = {},
): DetectorAccuracyContractSummary {
  const issues = validateDetectorAccuracyContracts(contracts, options);
  const statusCounts = {
    full: 0,
    partial: 0,
    legacy: 0,
    deprecated: 0,
  };

  for (const contract of contracts) {
    statusCounts[contract.legacyContractStatus] += 1;
  }

  return {
    total: contracts.length,
    ...statusCounts,
    validationIssueCount: issues.length,
    missingDocs: idsForCodes(issues, ["missing_docs_path", "docs_path_not_found"]),
    missingTests: idsForCodes(issues, ["missing_test_path", "test_path_not_found"]),
    duplicateExternalIds: idsForCodes(issues, ["duplicate_external_rule_id"]),
    duplicateInternalIds: idsForCodes(issues, [
      "duplicate_internal_detector_id",
    ]),
  };
}

export function formatDetectorAccuracyValidationIssues(
  issues: DetectorAccuracyValidationIssue[],
): string {
  return issues
    .map((issue) => {
      const prefix = issue.contractId ? `${issue.contractId}: ` : "";

      return `${prefix}${issue.code}: ${issue.message}`;
    })
    .join("\n");
}

function validateContract(
  contract: DetectorAccuracyContract,
  issues: DetectorAccuracyValidationIssue[],
  options: { rootDir: string; checkPaths: boolean },
): void {
  const contractId = contract.internalDetectorId;

  requireText(issues, contractId, "externalRuleId", contract.externalRuleId);
  requireText(issues, contractId, "internalDetectorId", contract.internalDetectorId);
  requireText(issues, contractId, "detectorVersion", contract.detectorVersion);
  requireText(issues, contractId, "name", contract.name);
  requireText(issues, contractId, "category", contract.category);
  requireText(issues, contractId, "subcategory", contract.subcategory);
  requireText(
    issues,
    contractId,
    "coreFindingCondition",
    contract.coreFindingCondition,
  );
  requireText(issues, contractId, "summary", contract.summary);

  requireArray(issues, contractId, "requiredSignals", contract.requiredSignals);
  requireArray(issues, contractId, "severityRules", contract.severityRules);
  requireArray(issues, contractId, "confidenceRules", contract.confidenceRules);
  requireArray(
    issues,
    contractId,
    "evidenceFieldsRequired",
    contract.evidenceFieldsRequired,
  );
  requireArray(
    issues,
    contractId,
    "outputFieldsRequired",
    contract.outputFieldsRequired,
  );
  requireArray(
    issues,
    contractId,
    "safeFileExclusions",
    contract.safeFileExclusions,
  );
  requireArray(
    issues,
    contractId,
    "fixtureCategoriesRequired",
    contract.fixtureCategoriesRequired,
  );
  requireArray(
    issues,
    contractId,
    "reportableSources",
    contract.reportableSources,
  );
  requireArray(issues, contractId, "reportableSinks", contract.reportableSinks);
  requireArray(
    issues,
    contractId,
    "validProtections",
    contract.validProtections,
  );
  requireArray(
    issues,
    contractId,
    "invalidProtections",
    contract.invalidProtections,
  );
  requireArray(
    issues,
    contractId,
    "nonFindingExamples",
    contract.nonFindingExamples,
  );
  requireText(
    issues,
    contractId,
    "stableFindingIdStrategy",
    contract.stableFindingIdStrategy,
  );

  if (!["critical", "high", "warning", "info"].includes(contract.defaultSeverity)) {
    issues.push({
      contractId,
      code: "invalid_default_severity",
      message: `Invalid defaultSeverity ${String(contract.defaultSeverity)}.`,
    });
  }

  if (!["high", "medium", "low"].includes(contract.defaultConfidence)) {
    issues.push({
      contractId,
      code: "invalid_default_confidence",
      message: `Invalid defaultConfidence ${String(contract.defaultConfidence)}.`,
    });
  }

  if (
    !["full", "partial", "legacy", "deprecated"].includes(
      contract.legacyContractStatus,
    )
  ) {
    issues.push({
      contractId,
      code: "invalid_contract_status",
      message: `Invalid legacyContractStatus ${String(
        contract.legacyContractStatus,
      )}.`,
    });
  }

  if (
    contract.legacyContractStatus !== "full" &&
    !hasText(contract.statusReason)
  ) {
    issues.push({
      contractId,
      code: "missing_status_reason",
      message:
        "Partial, legacy, and deprecated detector contracts must include an explicit reason.",
    });
  }

  if (
    contract.legacyContractStatus === "full" &&
    !hasText(contract.regressionPolicy)
  ) {
    issues.push({
      contractId,
      code: "missing_regression_policy",
      message: "Full detector contracts must define a regression policy.",
    });
  }

  if (
    contract.relatedDetectors.length > 0 &&
    !hasText(contract.duplicateBoundary)
  ) {
    issues.push({
      contractId,
      code: "missing_duplicate_boundary",
      message:
        "Contracts with related or overlapping detectors must define a duplicate boundary.",
    });
  }

  if (contract.legacyContractStatus === "full") {
    validateFullContractFixtures(contract, issues);
  }

  validatePaths(contract, issues, options);
  validateNoHardcodedUserIdentifiers(contract, issues);
}

function validateFullContractFixtures(
  contract: DetectorAccuracyContract,
  issues: DetectorAccuracyValidationIssue[],
): void {
  const required: DetectorFixtureCategory[] = [
    "positive",
    "negative",
    "regression",
  ];

  for (const category of required) {
    if (!contract.fixtureCategoriesRequired.includes(category)) {
      issues.push({
        contractId: contract.internalDetectorId,
        code: "missing_full_fixture_category",
        message: `Full detector contract is missing fixture category ${category}.`,
      });
    }

    if ((contract.fixtureReferences[category] ?? []).length === 0) {
      issues.push({
        contractId: contract.internalDetectorId,
        code: "missing_full_fixture_reference",
        message: `Full detector contract is missing fixture references for ${category}.`,
      });
    }
  }
}

function validatePaths(
  contract: DetectorAccuracyContract,
  issues: DetectorAccuracyValidationIssue[],
  options: { rootDir: string; checkPaths: boolean },
): void {
  if (!hasText(contract.docsPath)) {
    issues.push({
      contractId: contract.internalDetectorId,
      code: "missing_docs_path",
      message: "Detector contract must define docsPath.",
    });
  } else if (
    options.checkPaths &&
    !existsSync(path.resolve(options.rootDir, contract.docsPath))
  ) {
    issues.push({
      contractId: contract.internalDetectorId,
      code: "docs_path_not_found",
      message: `docsPath does not exist: ${contract.docsPath}.`,
    });
  }

  if (!hasText(contract.testPath)) {
    if (!hasText(contract.testPathExemptionReason)) {
      issues.push({
        contractId: contract.internalDetectorId,
        code: "missing_test_path",
        message:
          "Detector contract must define testPath or an explicit testPathExemptionReason.",
      });
    }
  } else if (
    options.checkPaths &&
    !existsSync(path.resolve(options.rootDir, contract.testPath))
  ) {
    issues.push({
      contractId: contract.internalDetectorId,
      code: "test_path_not_found",
      message: `testPath does not exist: ${contract.testPath}.`,
    });
  }
}

function validateNoHardcodedUserIdentifiers(
  contract: DetectorAccuracyContract,
  issues: DetectorAccuracyValidationIssue[],
): void {
  const serialized = JSON.stringify(contract);

  if (HARDCODED_USER_IDENTIFIER_RE.test(serialized)) {
    issues.push({
      contractId: contract.internalDetectorId,
      code: "hardcoded_user_identifier",
      message:
        "Detector contracts must not contain hardcoded emails or user/account/org/repo/installation identifiers.",
    });
  }
}

function addGrouped(
  groups: Map<string, DetectorAccuracyContract[]>,
  key: string,
  contract: DetectorAccuracyContract,
): void {
  if (!hasText(key)) {
    return;
  }

  const existing = groups.get(key) ?? [];
  existing.push(contract);
  groups.set(key, existing);
}

function pushDuplicateIssues(
  issues: DetectorAccuracyValidationIssue[],
  groups: Map<string, DetectorAccuracyContract[]>,
  code: string,
): void {
  for (const [id, contracts] of groups.entries()) {
    if (contracts.length <= 1) {
      continue;
    }

    issues.push({
      contractId: id,
      code,
      message: `Duplicate detector contract identifier ${id}.`,
    });
  }
}

function requireText(
  issues: DetectorAccuracyValidationIssue[],
  contractId: string | undefined,
  field: string,
  value: unknown,
): void {
  if (hasText(value)) {
    return;
  }

  issues.push({
    contractId,
    code: `missing_${field}`,
    message: `Detector contract field ${field} is required.`,
  });
}

function requireArray(
  issues: DetectorAccuracyValidationIssue[],
  contractId: string | undefined,
  field: string,
  value: unknown,
): void {
  if (Array.isArray(value) && value.some((item) => hasText(item))) {
    return;
  }

  issues.push({
    contractId,
    code: `missing_${field}`,
    message: `Detector contract field ${field} must contain at least one value.`,
  });
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function idsForCodes(
  issues: DetectorAccuracyValidationIssue[],
  codes: string[],
): string[] {
  return issues
    .filter((issue) => codes.includes(issue.code))
    .map((issue) => issue.contractId ?? "unknown");
}
