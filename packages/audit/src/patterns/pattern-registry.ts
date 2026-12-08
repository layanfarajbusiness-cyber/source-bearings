import { FileRole } from "../types/file-role";
const CRITICAL_TEXT = "critical";

export type AuditV2Severity = "critical" | "high" | "warning" | "info";
export type AuditV2Confidence = "high" | "medium" | "low";

export type AuditV2PatternId =
  | "P01-V2"
  | "P02-V2"
  | "P03-V2"
  | "P04-V2"
  | "P05-V2"
  | "P06-V2"
  | "P07-V2"
  | "P08-V2"
  | "P09-V2"
  | "P10-V2"
  | "P11-V2"
  | "P12-V2"
  | "P13-V2"
  | "P14-V2"
  | "P15-V2"
  | "P16-V2"
  | "P17-V2"
  | "P18-V2"
  | "P19-V2"
  | "P21-V2";

export type AuditV2PatternContract = {
  patternId: AuditV2PatternId;
  patternName: string;
  severity: AuditV2Severity;
  appliesToRoles: FileRole[];
  dangerousSignals: string[];
  safetySignals: string[];
  confidenceRules: string[];
  whatIsWrong: string;
  whyThisHappened: string;
  whatToDo: string;
  limitations: string;
};

export const auditV2PatternRegistry: AuditV2PatternContract[] = [
  {
    patternId: "P01-V2",
    patternName: "Secret hardcoded in source",
    severity: CRITICAL_TEXT,
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.PAGE,
      FileRole.COMPONENT,
      FileRole.SERVICE,
      FileRole.AUTH_CONFIG,
    ],
    dangerousSignals: [
      "provider-specific secret prefixes such as sk_live_, ghp_, github_pat_, xoxb-, SG., AKIA, and npm_",
      "private key, service account, cloud credential, registry token, CI/IaC secret, or Kubernetes Secret material",
      "credential-bearing database, Redis, MongoDB, Postgres, MySQL, or Basic Auth URLs",
      "Authorization Bearer or Basic headers with literal credentials",
      "sensitive assignment names such as apiKey, client_secret, jwt_secret, session_secret, webhook_secret, password, token, or connection_string with non-placeholder high-entropy values",
    ],
    safetySignals: [
      "environment variable references such as process.env, import.meta.env, env(), os.environ, System.getenv, or CI secrets expressions",
      "secret manager references such as AWS Secrets Manager, Vault, SSM Parameter Store, GCP Secret Manager, Azure Key Vault, Doppler, or 1Password",
      "placeholders, public identifiers, publishable keys, checksums, UUIDs, generated lock integrity hashes, and fake docs/tests/fixtures examples",
    ],
    confidenceRules: [
      "High when a provider-specific credential, private key, credential URI, service account JSON, registry token, or CI/IaC secret context is matched.",
      "Medium when a sensitive assignment contains high-entropy base64/hex or credential-like material but the provider is unclear.",
      "Low when the value is suspicious but production-vs-example status, provider semantics, or public-vs-private risk requires manual review.",
    ],
    whatIsWrong:
      "A credible secret, credential, token, private key, service account, signing secret, connection string, registry token, or cloud/provider credential appears to be written directly inside source/configuration artifacts instead of being loaded from a secret manager or environment variable.",
    whyThisHappened:
      "The key was treated like normal configuration. But a secret is a password, and passwords should never travel with the codebase or git history.",
    whatToDo:
      "Revoke and rotate the exposed value, remove it from source history, and load it from a secret manager or environment variable at runtime.",
    limitations:
      "This pattern detects credible literal secrets in current source/config/CI/IaC files, but it cannot verify whether a credential is still active or whether previous git history contains additional exposures.",
  },
  {
    patternId: "P02-V2",
    patternName: "Public asset or client exposure",
    severity: CRITICAL_TEXT,
    appliesToRoles: [
      FileRole.CONFIG,
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.PAGE,
      FileRole.COMPONENT,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "Sensitive or server-only files under public, static, assets, www, dist, build, or out",
      "Browser-public environment prefixes carrying private credential names or values",
      "Public source maps, client bundles, or runtime config exposing source content, internal paths, server config, process.env, headers, cookies, or private settings",
      "Unauthenticated debug, config, env, status, diagnostics, download, share, report, or export routes returning sensitive/internal data",
      "Build or copy scripts moving .env, credential, database dump, backup, or internal config files into public/client output",
      "Client-reachable imports of server-only, secret, admin, or internal modules",
      "Browser-public environment assignment containing a recognized private credential value",
    ],
    safetySignals: [
      "Safe public assets such as images, fonts, CSS, robots, sitemap, favicon, and manifest files",
      "Placeholder-only .env.example, .env.sample, .env.template, and .env.schema files",
      "Docs, README, tests, fixtures, examples, generated files, migrations, and seed data",
      "Public environment names appearing only inside strings, regexes, types, comments, or detector metadata",
      "Strict safe-field allowlists for public config and intentionally public environment values",
      "Server-side auth/admin guards, matching middleware, verified share tokens, ownership checks, or public flags before sensitive route responses",
      "Private or disabled production source maps and source maps without source content or sensitive/internal references",
    ],
    confidenceRules: [
      "High when a concrete public/client surface and sensitive material are visible in the same file or route.",
      "Medium when a client import or bundle reference strongly suggests server/internal material but the imported implementation is not fully resolved.",
      "Low/manual review when a public artifact, source map, copy script, or unresolved guard looks private but sensitivity or reachability cannot be proven locally.",
      "Generic KEY-like names alone do not produce a finding.",
    ],
    whatIsWrong:
      "Sensitive, internal, private, or server-only material is exposed through a public/static asset, browser-visible configuration, client bundle, public source map, unauthenticated debug/config route, public download/share surface, or build output.",
    whyThisHappened:
      "A file, value, route, bundle, source map, runtime config object, or build script crossed a public/client boundary without a proven server-side guard or strict safe allowlist.",
    whatToDo:
      "Remove sensitive files from public output, keep server-only config behind server boundaries, disable or privatize production source maps, protect private route responses before returning data, and expose only strict public allowlists.",
    limitations:
      "This detector is not a generic secret scanner. It reports only when a public or client-reachable surface is visible, and ambiguous artifacts or unresolved protection helpers may be reported as manual review.",
  },
  {
    patternId: "P03-V2",
    patternName: "Environment file is trackable or insufficiently ignored",
    severity: CRITICAL_TEXT,
    appliesToRoles: [FileRole.CONFIG],
    dangerousSignals: [
      "SEC-SECRETS-ENV-IGNORE-001",
      "repository-visible .env, .env.local, .env.production, .env.prod, or .env.secrets file",
      "tooling references a real .env* file without effective .gitignore coverage",
      ".gitignore ignores only .env while .env.local or .env.production remains trackable",
      ".gitignore uses ineffective env patterns such as env, *.env, or .env/",
      ".gitignore unignores sensitive env files such as !.env or !.env.production",
      ".dockerignore, .npmignore, or .vercelignore protects env files but .gitignore does not",
      ".envrc exports secret-like values or loads env files without git ignore coverage",
    ],
    safetySignals: [
      ".env* or **/.env* in .gitignore",
      "safe unignore exceptions only for .env.example, .env.sample, .env.template, or .env.schema",
      "package-local .gitignore covering the nested env file",
      "placeholder-only .env.example, .env.sample, .env.template, or .env.schema files",
      "README, docs, tests, fixtures, and generated examples that only mention env file names",
      "package script copies .env.example to .env while .env is ignored",
      "docker-compose references .env while .env is ignored by .gitignore",
    ],
    confidenceRules: [
      "Critical when a repository-visible real env file appears to contain non-placeholder production credentials, database URLs, private keys, API keys, tokens, payment keys, or admin secrets.",
      "High when a sensitive env file is repository-visible, a sensitive env file is explicitly unignored, or production/staging env tooling references are not ignored.",
      "Medium when ignore rules appear intended but incomplete or ineffective, such as .env only, env, *.env, or .env/.",
      "Low/manual review when an env-like file name, .envrc behavior, nested ignore scope, or sample/template app path is ambiguous.",
      "No finding for safe placeholder templates, docs/tests/fixtures/generated examples, or real env references protected by effective .gitignore rules.",
    ],
    whatIsWrong:
      "A real environment file is committed, trackable, insufficiently ignored, or accidentally re-included by gitignore rules.",
    whyThisHappened:
      "Environment files are local runtime configuration, but git will still track them unless .gitignore effectively covers real .env files and only unignores safe templates.",
    whatToDo:
      "Ignore real environment files with .env* or **/.env*, only unignore safe templates such as .env.example or .env.template, and remove or rotate any real env files that were committed.",
    limitations:
      "This detector focuses on source-control exposure and ignore coverage for environment files. It is distinct from generic secret scanning and cannot prove whether a local ignored env file was previously committed in git history.",
  },
  {
    patternId: "P04-V2",
    patternName: "Private route no auth",
    severity: "high",
    appliesToRoles: [
      FileRole.PAGE,
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "/dashboard",
      "/account",
      "/settings",
      "/profile",
      "/orders",
      "/billing",
      "/admin",
      "/inbox",
      "/notifications",
      "/workspace",
      "/members",
      "/team",
      "/manage",
      "/portal",
      "/private",
      "/api/dashboard",
      "/api/account",
      "/api/projects",
      "/api/reports",
      "/api/integrations",
      "server action",
      "publicProcedure",
      "GraphQL resolver",
      "Express/Fastify/Hono/Nest route",
      "private database read or mutation",
    ],
    safetySignals: [
      "auth()",
      "auth().protect()",
      "getAuth(",
      "currentUser(",
      "getServerSession(",
      "getSession(",
      "requireAuth",
      "requireUser",
      "requireSession",
      "withAuth",
      "withApiAuthRequired",
      "protectedProcedure",
      "AuthGuard",
      "verified API key/session/JWT/provider check",
      "matching middleware or parent layout",
      "redirect('/login')",
      "verifyToken(",
    ],
    confidenceRules: [
      "High when a concrete private request surface and protected data/action sink are visible with no valid server-side authentication before the sink.",
      "Medium when private reachability is inferred from names, paths, or framework conventions but the protected data/action sink is visible.",
      "Low/manual review when wrapper behavior, middleware/layout coverage, internal-only reachability, optional-auth behavior, or a private path without a proven sink is ambiguous.",
    ],
    whatIsWrong:
      "A route path looks private but no authentication check is visible before the page or handler runs.",
    whyThisHappened:
      "The route was probably built assuming users reach it through the app flow, but URLs can be opened directly by anyone.",
    whatToDo:
      "Add a server-side auth check before fetching or rendering private data, and redirect or reject unauthenticated users.",
    limitations:
      "This pattern may miss auth checks hidden in shared wrappers, middleware, or layout files unless the scanner models those relationships.",
  },
  {
    patternId: "P05-V2",
    patternName: "Server action no auth",
    severity: "high",
    appliesToRoles: [FileRole.SERVER_ACTION],
    dangerousSignals: [
      "'use server'",
      '"use server"',
      "form action",
      "formAction",
      "useActionState(",
      "startTransition(",
      ".insert(",
      ".create(",
      ".update(",
      ".upsert(",
      ".delete(",
      ".set(",
      ".push(",
      ".mutate(",
      "prisma.",
      "revalidatePath(",
      "revalidateTag(",
      "getSignedUrl(",
      "createScanJob(",
      "exportReport(",
    ],
    safetySignals: [
      "requireAuth",
      "requirePermission",
      "requireProjectAccess",
      "requireOrgAccess",
      "requireRepositoryAccess",
      "protectedAction",
      "withAuthAction",
      "actionClient.use(requireAuth)",
      "auth()",
      "getAuth(",
      "currentUser(",
      "getServerSession(",
      "session.user",
      "verifyToken(",
    ],
    confidenceRules: [
      "High when a reachable Server Action or Server Function performs sensitive private work before any action-level server-side auth/authz guard.",
      "Medium when a sensitive action/helper path is visible but wrapper, DTO, or service authorization is partially inferred.",
      "Low/manual review when reachability, public-vs-private intent, or unresolved helper/wrapper behavior cannot be proven locally.",
    ],
    whatIsWrong:
      "A callable Server Action or Server Function performs sensitive private work without proving the caller is authenticated and authorized inside the action or a resolved secure wrapper before that work.",
    whyThisHappened:
      "Server actions feel internal because they live in server files, but they compile into callable endpoints and must enforce their own server-side auth boundary.",
    whatToDo:
      "Use a blocking auth/authz guard inside the Server Action or a resolved secure action wrapper before reading or mutating private data. Derive identity from trusted cookies/session, not action parameters or hidden form fields. Limitations: unresolved wrappers, service layers, and public-vs-private action intent may require manual review.",
    limitations:
      "This pattern is intentionally action-level and may downgrade unresolved wrappers, service layers, and public-vs-private intent to manual review rather than treating every action as requiring auth.",
  },
  {
    patternId: "P06-V2",
    patternName: "IDOR / no ownership check",
    severity: CRITICAL_TEXT,
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      ".eq('id', params.id)",
      '.eq("id", params.id)',
      "searchParams.get('id')",
      "req.body.id",
      "body.id",
      "findById(params.id)",
      "findUnique({ where: { id: params.id",
      "storage.getSignedUrl(params.fileId)",
      "queue.add({ projectId: input.projectId })",
    ],
    safetySignals: [
      ".eq('user_id', userId)",
      '.eq("user_id", userId)',
      ".eq('owner_id'",
      '.eq("owner_id"',
      "where: { userId:",
      "session.user.id",
      "requireOwnership",
      "requireProjectAccess",
      "authorizeObject",
    ],
    confidenceRules: [
      "High when request ID is used as the only query filter.",
      "Medium when userId exists but is not used in the same query.",
      "Low when the route appears to be an admin route.",
    ],
    whatIsWrong:
      "The code appears to use a request-controlled object ID for protected object access without proving the object belongs to the current user, tenant, organization, project, or authorized parent.",
    whyThisHappened:
      "Authentication was treated as enough protection, but login only proves identity; it does not prove ownership of a specific record.",
    whatToDo:
      "Scope the lookup to trusted server-side ownership or membership data, or run a proven object authorization guard before returning, mutating, downloading, exporting, sharing, signing, or enqueueing work for the object.",
    limitations:
      "This pattern may not detect ownership checks performed inside database policies or helper functions.",
  },
  {
    patternId: "P07-V2",
    patternName: "Write no validation",
    severity: "high",
    appliesToRoles: [FileRole.API_ROUTE, FileRole.SERVER_ACTION],
    dangerousSignals: [
      "req.json()",
      "request.json()",
      "req.body",
      "formData.get(",
      ".insert(",
      ".create(",
      ".update(",
      ".upsert(",
    ],
    safetySignals: [
      ".parse(",
      ".safeParse(",
      "validate(",
      "schema.validate(",
      "check(",
      "z.object(",
      "z.string(",
    ],
    confidenceRules: [
      "High when request body is read and written to the database in the same function with no validation.",
      "Medium when validation may happen in a called utility.",
    ],
    whatIsWrong:
      "The route appears to accept user input and write it to storage without validating the shape, type, or allowed fields.",
    whyThisHappened:
      "The frontend was trusted to send correct data, but any user can bypass the frontend and send custom requests.",
    whatToDo:
      "Validate request input with a schema before any database write and reject invalid input with a clear 400 response.",
    limitations:
      "This pattern cannot always see validation performed in imported helper functions or middleware.",
  },
  {
    patternId: "P08-V2",
    patternName: "Admin no role check",
    severity: CRITICAL_TEXT,
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.PAGE,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "/admin",
      "/api/admin",
      "dashboard admin page",
      "role/permission management",
      "user management",
      "organization settings",
      "billing management",
      "impersonation",
      "audit logs",
      "API key/secret management",
      "GitHub installation/repository management",
      "createUser",
      "deleteUser",
      "updateUserRole",
      "grantRole",
      "revokeRole",
      "impersonateUser",
      "deleteOrganization",
      "updateBilling",
      "rotateSecret",
      "createApiKey",
      "deleteRepository",
      "changeOwner",
      "updatePermissions",
      "manageInstallation",
    ],
    safetySignals: [
      "requireAdmin()",
      "requireRole()",
      "requirePermission()",
      "policy/ability checks before the action",
      "org-scoped owner/admin membership checks",
      "withAdminAuth()",
      "adminProcedure",
      "matching route middleware with role/permission enforcement",
      "server layout guard protecting children",
      "server action guard before mutation",
      "Express/Fastify/router middleware before handler",
      "GraphQL/tRPC admin middleware",
    ],
    confidenceRules: [
      "High when an admin/API/admin route or privileged mutation reaches protected data/actions without a trusted server-side guard.",
      "Medium when a privileged function or management surface is present but route exposure is inferred.",
      "Low/manual-review when an admin route shell is exposed but the protected data/action is ambiguous, or middleware coverage cannot be proven.",
      "No finding for harmless admin wording in components, docs, tests, seeds, generated clients, or examples.",
    ],
    whatIsWrong:
      "An admin or privileged surface appears reachable without proven server-side role or permission enforcement before protected data or actions are reached.",
    whyThisHappened:
      "Authentication, UI hiding, route naming, comments, hardcoded email lists, or client-provided role fields were treated as authorization. A logged-in user or hidden button is not proof of admin permission.",
    whatToDo:
      "Add a server-side authorization guard before the read or mutation: requireAdmin(), requireRole(), requirePermission(), adminProcedure, withAdminAuth(), policy/ability checks, or an org-scoped owner/admin membership check. Make sure middleware matchers actually cover the route.",
    limitations:
      "This detector recognizes common server-side guards, route/layout/middleware wrappers, and admin procedure conventions. Custom authorization helpers with opaque names may require manual review, and low-confidence route shells do not prove a completed exploit.",
  },
  {
    patternId: "P09-V2",
    patternName: "Webhook signature verification missing",
    severity: CRITICAL_TEXT,
    appliesToRoles: [FileRole.API_ROUTE, FileRole.SERVICE],
    dangerousSignals: [
      "request-reachable webhook or provider callback route such as /api/webhook, /api/stripe/webhook, /api/github/webhook, /api/clerk/webhook, /api/slack/events, /api/provider/callback, or route names handleWebhook/receiveWebhook/providerEvent",
      "provider/public event payload read from request.json(), request.text(), request.arrayBuffer(), req.body, req.rawBody, headers, or framework body parser state",
      "side effects such as database writes, billing/customer/subscription updates, account changes, repository/installation sync, queue/job/scan/export creation, notifications, cache invalidation, storage actions, provider calls, or internal workflow triggers",
      "signature headers read without verification, verification after work, ignored verification results, missing await, catch-and-continue, parsed-body verification for raw-body providers, weak HMAC compare, missing replay/timestamp check, hardcoded webhook secret, public env webhook secret, or missing idempotency before duplicate side effects",
    ],
    safetySignals: [
      "official provider signature verification before parsing or processing, such as Stripe constructEvent with raw body and Stripe-Signature, GitHub Webhooks.verify/HMAC SHA-256, Svix/Clerk Webhook.verify, Slack timestamped HMAC, Twilio/SendGrid/Mailgun/Shopify/PayPal/Discord verification, or validated internal HMAC/JWT/mTLS callbacks",
      "raw request body preserved for providers that require raw-body signature verification",
      "verification failure returns or throws 400/401/403 before side effects",
      "timestamp/replay freshness checks where provider protocols require them",
      "event ID idempotency/dedupe before duplicate side effects for retryable provider webhooks",
      "docs, tests, fixtures, examples, generated files, migrations, seeds, utility-only verifier files, and no-side-effect acknowledgement routes",
    ],
    confidenceRules: [
      "High when a clear provider webhook surface performs billing, account, repository, job, storage, notification, provider, or database side effects before valid signature verification.",
      "Medium when webhook authenticity is partially attempted but weak, late, unenforced, or missing replay/idempotency controls.",
      "Low/manual review when a custom helper, gateway, proxy, or internal policy may verify signatures but coverage or ordering cannot be proven locally.",
    ],
    whatIsWrong:
      "A provider or public webhook endpoint processes event payloads or performs side effects before proving webhook authenticity with the correct signature/raw-body verification and failure blocking.",
    whyThisHappened:
      "The webhook route trusts event payloads, headers, route names, user sessions, body validation, API keys, user agents, IP allowlists, or comments instead of proving that the request was signed by the provider before work begins.",
    whatToDo:
      "Verify the provider signature over the raw request body before parsing or processing, return or throw on failure, add timestamp/replay checks where required, and dedupe provider event IDs before duplicate side effects.",
    limitations:
      "This detector is scoped to webhook/provider callback authenticity. Verified webhooks that later lose tenant/customer mapping belong to P21, payload logging belongs to P14, source hardcoded secrets belong to P01, throttling belongs to P12, and unresolved custom gateway verification may require manual review.",
  },
  {
    patternId: "P10-V2",
    patternName: "Client-trusted roles",
    severity: CRITICAL_TEXT,
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "SEC-AUTH-CLIENT-TRUSTED-ROLES-001",
      "body.role",
      "body.isAdmin",
      "body.permissions",
      "body.ownerId",
      "body.tenantId",
      "headers.get('x-user-role')",
      "jwt.decode(token).role",
      "data: body",
      "formData.get('isAdmin')",
      "searchParams.get('role')",
    ],
    safetySignals: [
      "requireAdmin()/requirePermission() before role changes",
      "role/permission loaded from trusted database or verified session",
      "membership lookup validates tenant/org/project scope",
      "safe-field allowlist excludes role/isAdmin/permissions",
      "verified JWT/session middleware",
      "role hierarchy and self-promotion checks",
    ],
    confidenceRules: [
      "Critical when client input can grant admin/owner/permissions, select tenant/user scope, mint credentials, or persist sensitive privilege fields.",
      "High when client body/query/header/cookie/JWT values control admin, billing, user-management, organization, or project behavior.",
      "Medium when client privilege fields influence non-critical server behavior or partial checks are visible.",
      "Low/manual review when a privilege-bearing field is passed to an unresolved helper or trusted internal source cannot be proven.",
    ],
    whatIsWrong:
      "The server appears to trust a role, permission, admin flag, ownership, tenant, plan, or privilege claim supplied by the client.",
    whyThisHappened:
      "The browser was used to pass useful state to the server, but anything sent by the client can be modified and must not become authorization truth.",
    whatToDo:
      "Fetch actor identity, role, permissions, tenant membership, and billing state from trusted server-side sources. Use safe-field allowlists, reject privileged request fields, and enforce explicit authorization before changing roles or scopes.",
    limitations:
      "This detector recognizes common Next.js, server action, Express, Fastify, Nest, GraphQL, tRPC, ORM, JWT, header, cookie, and mass-assignment patterns. Deep service-layer authorization may require manual review when helper bodies are unavailable.",
  },
  {
    patternId: "P11-V2",
    patternName: "Unsafe file upload validation",
    severity: "high",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "request.formData(), FormData file fields, multipart parsers, multer, busboy, formidable, GraphQL Upload, tRPC/base64 uploads, request streams, data URLs, and remote file URLs",
      "Supabase/S3/R2/GCS/Azure/local storage uploads, public/webroot writes, public URLs, signed URLs, file parsers, archive extraction, CSV imports, provider forwarding, email attachments, shell processing, and object-storage completion callbacks",
      "original filename, user-provided path/storageKey/bucket/contentType/extension/size, public uploads folders, public buckets, inline active content, archive extraction, or remote URL import",
    ],
    safetySignals: [
      "server-side max file size and count limits before buffering, storage, parsing, extraction, or forwarding",
      "allowed extension allowlist after normalization/decoding plus MIME/signature validation where applicable",
      "generated server-side filename/storage key, path traversal prevention, private storage outside webroot, and controlled download/signing handlers",
      "archive traversal, symlink, entry count, total uncompressed size, and decompression-bomb controls before extraction",
      "remote URL import SSRF controls, timeouts, size limits, and type/signature validation",
      "AV/CDR/sandbox scan result enforced before use or public availability where policy requires it",
      "docs, tests, fixtures, examples, generated files, migrations, seed data, safe upload helper implementations, and static server-generated assets",
    ],
    confidenceRules: [
      "High when a concrete upload source reaches storage, parsing, extraction, signing, serving, or forwarding with no valid server-side controls before the sink.",
      "Medium when some controls exist but are incomplete, such as MIME-only, extension-only, generated-name-only, private-bucket-only, or size-only validation.",
      "Low/manual review when custom helpers, storage policy, framework middleware, AV/CDR, parser, direct-upload, or internal reachability behavior cannot be resolved locally.",
    ],
    whatIsWrong:
      "A user-controlled file, blob, upload stream, archive, document, image, media file, remote URL, or object-storage callback value reaches file storage, public serving, signed URL creation, parsing, extraction, processing, forwarding, or downstream provider work without sufficient server-side upload validation and safe storage controls before the sink.",
    whyThisHappened:
      "Upload flows often inherit trust from the browser picker, content-type header, original filename, provider metadata, or UI/auth flow, but clients can send arbitrary bytes, names, paths, and metadata.",
    whatToDo:
      "Enforce upload size and count before buffering, allowlist normalized extensions and validated MIME/signature, generate server-side filenames and storage keys, prevent path traversal, store outside public webroot or in private buckets, validate archives/remote imports before processing, and serve uploaded files only through authorized handlers.",
    limitations:
      "This detector requires both a user-controlled upload source and a meaningful file sink. It does not report generic FormData use, public exposure of already stored files, missing authentication alone, object ownership alone, rate limiting alone, security headers alone, or unresolved helper behavior as high confidence.",
  },
  {
    patternId: "P12-V2",
    patternName: "Rate limit / abuse throttling missing",
    severity: "high",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "verifyPassword(",
      "sendPasswordResetEmail(",
      "sendOtp(",
      "verifyOtp(",
      "sendInvite(",
      "sendContactEmail(",
      "openai.chat.completions.create(",
      "groq.chat.completions.create(",
      "anthropic.messages.create(",
      "openai.embeddings.create(",
      "openai.images.generate(",
      "queue.add(",
      "exportReport(",
      "request.formData(",
      "parsePdf(",
      "unzip(",
      "search(",
      "resend.emails.send(",
      "sendgrid.send(",
      "postmark.sendEmail(",
      "twilio.messages.create(",
      "stripe.charges.create(",
    ],
    safetySignals: [
      "rateLimit(",
      "rateLimiter(",
      "checkRateLimit(",
      "redis.incr(",
      "redis.get(",
      "limit.check(",
      "useRateLimit(",
      "limitRequests(",
      "throttle(",
      "consumeQuota(",
      "enforceUsageBudget(",
      "guardAiQuota(",
      "idempotencyKey",
      "maxFileSize",
      "maxPages",
      "depthLimit(",
      "createComplexityLimitRule(",
    ],
    confidenceRules: [
      "High when a concrete request surface and expensive or abuse-prone operation are visible in the same handler with no valid pre-operation control.",
      "Medium when framework, middleware, or call-chain coverage is partially inferred.",
      "Low when only wrapper names, gateway hints, imported plugins, or internal-only reachability are visible.",
    ],
    whatIsWrong:
      "A request surface appears to trigger an abuse-prone, provider-cost, auth-sensitive, or resource-intensive operation without effective server-side rate limiting, quota, idempotency, concurrency, or request/resource caps before the operation.",
    whyThisHappened:
      "The endpoint was built for legitimate users, but request surfaces can be repeated by scripts or bots and can multiply provider cost, brute-force attempts, duplicate side effects, or resource usage.",
    whatToDo:
      "Add server-side rate limiting, quota, cooldown, idempotency/dedupe, concurrency control, or request/resource caps before the operation and key the control to a trusted server-side principal.",
    limitations:
      "Gateway-level controls, custom wrappers, deployment topology, and internal-only routes may require manual review unless coverage is visible in scanned code.",
  },
  {
    patternId: "P13-V2",
    patternName: "Raw error returned",
    severity: "high",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.PAGE,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "SEC-ERROR-RAW-RETURN-001",
      "catch variables, Error objects, framework errors, provider errors, database errors, validation errors, stack traces, debug objects, request/runtime objects, or internal failure details",
      "raw error.message, stack, cause, details, meta, response, config, request, headers, query, SQL, path, errno, syscall, digest, input, or issue objects returned to a client-visible sink",
      "NextResponse.json, Response.json, new Response, res.json, res.send, reply.send, ctx.body, c.json, server action returns, GraphQL/tRPC formatters, exception filters, error pages, or public debug/status/diagnostics endpoints exposing raw details",
      "logger, Sentry, monitoring, status code, try/catch, instanceof Error, or imported sanitizer presence followed by returning the raw error anyway",
    ],
    safetySignals: [
      "Detailed error logged server-side while the client response uses a constant safe public message or code",
      "safeErrorResponse, sanitizeError, toPublicError, createErrorResponse, formatPublicError, redactError, publicErrorResponse, or equivalent returned before the client-visible sink",
      "AppError/PublicError publicMessage, safeMessage, publicCode, or safeCode returned without raw internals",
      "safe validation mapping to field-level messages or codes without raw input values, stack, paths, or debug objects",
      "Prisma, database, provider, GraphQL, tRPC, and global error handlers mapping unknown internals to generic public responses",
      "development-only raw stack gated out of production with a visible production-safe fallback",
      "docs, tests, fixtures, examples, generated files, migrations, seeds, generic health/status responses, correlation IDs, notFound, unauthorized, forbidden, and safe problem+json responses",
    ],
    confidenceRules: [
      "Critical when the client-visible response can expose secrets, tokens, authorization headers, cookies, sessions, database URLs, provider credentials, config, request/runtime objects, private customer data, or raw provider/database/config objects.",
      "High when production code returns a raw Error object, stack trace, cause, ORM/provider meta, SQL/query/path/internal detail, GraphQL originalError/extensions.exception, tRPC cause/stack, or unknown internal error.message.",
      "Medium when a lower-sensitivity route returns raw error.message/code/path, validation issue internals, authenticated-only raw details, or development gating is ambiguous.",
      "Low/manual review when unresolved helper, framework/global error behavior, feature flags, internal-only reachability, custom AppError public/private semantics, or imported formatter behavior cannot be proven locally.",
    ],
    whatIsWrong:
      "A request-reachable surface returns raw exception, error, debug, request/runtime, provider, database, validation, GraphQL, tRPC, or internal failure details to the client without a proven safe public mapping or sanitizer.",
    whyThisHappened:
      "Detailed errors are useful for server-side debugging, but raw runtime details become information disclosure when serialized into browser, API, RPC, GraphQL, server action, error-page, or debug endpoint responses.",
    whatToDo:
      "Log detailed errors server-side, return a generic public message or safe application error code, map known business/validation/provider/database errors to reviewed public fields, and use a sanitizing error response helper for unknown internals.",
    limitations:
      "This detector focuses on client-visible error disclosure and avoids generic catch-block findings. Cross-file sanitizers, framework defaults, feature flags, gateway-only protections, and internal-only reachability may require manual review unless safe behavior is visible locally.",
  },
  {
    patternId: "P14-V2",
    patternName: "Sensitive console log",
    severity: "warning",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
      FileRole.AUTH_CONFIG,
      FileRole.CONFIG,
      FileRole.PAGE,
      FileRole.COMPONENT,
    ],
    dangerousSignals: [
      "Real console.log, console.error, console.warn, console.info, or console.debug call expressions",
      "Structured logger, monitoring, telemetry, analytics, audit-log, morgan, and file-log sinks that serialize sensitive payloads",
      "Complete request, body, header, cookie, session, credential, authentication, token-response, webhook, payment, or customer objects",
      "Unredacted password, token, secret, authorization, API-key, JWT, bearer, or cookie values",
      "Aliases that resolve to sensitive runtime objects or credential values",
      "Provider response objects logged in explicit authentication, token, credential, webhook, or payment contexts",
      "Serialized complete sensitive objects, object spreads, raw provider errors, request/debug snapshots, LLM prompts, scan reports, and browser auth/session logging",
    ],
    safetySignals: [
      "Static diagnostic strings, field names, detector metadata, comments, and regular-expression examples",
      "Safe scalar values such as IDs, statuses, URLs, counts, booleans, timestamps, sizes, and lengths",
      "Explicitly redacted or masked values",
      "Recognized redaction, masking, sanitization, hashing, and safe-log wrappers",
      "Covered structured logger redaction configuration before request, header, body, cookie, token, or secret logging",
      "Field allowlists that log only safe operation metadata, correlation IDs, hashes, fingerprints, payment brand, or last4 values",
      "Locally shadowed objects named console",
      "Unknown logger receivers, redaction helpers, or deployment-only logging policies whose identity cannot be proven",
    ],
    confidenceRules: [
      "High when a real global console call logs a complete sensitive runtime object or an unredacted credential value.",
      "High when a real structured logger, Sentry, telemetry, analytics, morgan, or file-log sink logs sensitive request, auth, session, credential, provider, payment, customer, tenant, scan, report, or debug data without a proven redaction path.",
      "High when a complete provider response is logged in explicit authentication, credential, token, webhook, or payment context.",
      "Medium when a complete provider response is logged without enough sensitive context to prove its contents.",
      "Low/manual review when an unresolved helper, dynamic redaction configuration, custom logger wrapper, or ambiguous object shape may provide protection but cannot be proven locally.",
      "Static text, safe scalar properties, derived hashes or lengths, and redacted values do not produce findings.",
    ],
    whatIsWrong:
      "A real console, logger, monitoring, telemetry, analytics, audit-log, morgan, or file-log call appears to expose an unredacted sensitive value, complete runtime object, request payload, credential, provider response, private customer data, or debug snapshot to logs.",
    whyThisHappened:
      "Debug logging captured complete runtime values instead of intentionally selected operational metadata, and the log may persist in production or third-party observability systems.",
    whatToDo:
      "Remove complete sensitive objects from logs, log only necessary scalar metadata, and apply explicit structured redaction, masking, hashing, field allowlists, or approved safe-log wrappers before logging.",
    limitations:
      "The detector analyzes real console and logger call expressions, argument shapes, aliases, local initializers, redaction wrappers, logger redaction configuration, and selected provider-result origins. It does not confirm unknown custom logger receivers and cannot prove the contents of every dynamically constructed or cross-file value.",
  },
  {
    patternId: "P15-V2",
    patternName: "Supabase service role misuse",
    severity: CRITICAL_TEXT,
    appliesToRoles: [
      FileRole.COMPONENT,
      FileRole.PAGE,
      FileRole.CONFIG,
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "A proven Supabase createClient call receives a service-role credential, sb_secret value, service_role JWT, or service-role environment variable",
      "A client-reachable runtime import chain reaches a proven Supabase service-role client",
      "A public environment prefix such as NEXT_PUBLIC, VITE, REACT_APP, PUBLIC, EXPO_PUBLIC, or NUXT_PUBLIC exposes a Supabase service-role key",
      "A request-reachable API route, RPC resolver, server action, edge function, webhook, worker, or job uses a Supabase service-role client for auth.admin, storage, data access, mutation, or delegated repository work before authorization",
      "A service-role key reaches a client-visible response, runtime config, header, log, telemetry, URL parameter, or browser global",
    ],
    safetySignals: [
      "Anonymous, publishable, or user-session Supabase clients that rely on RLS",
      "Anonymous or publishable Supabase keys",
      "Type-only imports",
      "Server-only modules that only construct the service-role client and are not client, request, worker, job, or public-runtime reachable",
      "Request routes that prove admin, permission, membership, object, tenant, storage, or provider mapping before the elevated Supabase operation",
      "Verified webhooks with provider-to-tenant mapping before mutation",
      "Signed scoped worker/job payloads or worker-side revalidation before service-role work",
      "Docs, tests, fixtures, examples, generated files, migrations, seeds, and placeholder env templates",
    ],
    confidenceRules: [
      "High when a service-role credential or client and a client/public/request-reachable elevated Supabase sink are visible with no prior valid server-side boundary.",
      "High when a public browser env prefix carries a Supabase service-role key or a service-role key is returned through client-visible output.",
      "Medium when service-role use is visible in a reachable server workflow but some receiver or helper details are inferred.",
      "Low/manual review when helper identity, import reachability, job scope, provider mapping, or custom authorization is unresolved.",
    ],
    whatIsWrong:
      "A Supabase service-role credential, service-role client, or RLS-bypassing Supabase operation is public/client reachable or is used by a request, action, webhook, worker, job, storage, admin, or repository workflow without proving server-only isolation and prior server-side authorization.",
    whyThisHappened:
      "The service role key is often used to bypass RLS or perform administrative Supabase work, but it grants elevated access and must stay behind server-only boundaries plus explicit authorization for the specific workflow.",
    whatToDo:
      "Keep Supabase service-role and secret keys in server-only modules, never expose them through public runtime config or browser prefixes, use anon or publishable clients with RLS for normal user operations, and run elevated Supabase work only after explicit server-side authorization, mapping, ownership, webhook, or signed job checks.",
    limitations:
      "This detector is Supabase service-role specific. It is not a generic secret scanner, generic public-exposure detector, generic missing-auth detector, IDOR detector, rate-limit detector, or SaaS boundary detector, and unresolved helpers may require manual review.",
  },
  {
    patternId: "P16-V2",
    patternName: "Missing security headers",
    severity: "warning",
    appliesToRoles: [
      FileRole.CONFIG,
      FileRole.MIDDLEWARE,
      FileRole.API_ROUTE,
      FileRole.PAGE,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "SEC-WEB-SECURITY-HEADERS-001",
      "browser-facing or sensitive web surface without visible baseline browser security headers",
      "weak Content-Security-Policy such as wildcard sources, unsafe-eval, unsafe-inline without nonce/hash, static nonces, report-only-only, or request-controlled policy values",
      "unsafe frame, nosniff, referrer, HSTS, permissions, cookie, cache, CORS, server banner, or deprecated security header configuration",
      "download, export, upload preview, SharedArrayBuffer, middleware, hosting, CDN, reverse-proxy, or Next.js header coverage that is missing, weak, late, unused, or scoped by a matcher that misses browser routes",
    ],
    safetySignals: [
      "Next.js headers(), middleware, hosting, CDN, or reverse-proxy configuration that visibly covers the browser route",
      "X-Frame-Options or CSP frame-ancestors, X-Content-Type-Options: nosniff, and Referrer-Policy on browser responses",
      "strict enforced CSP, safe production HSTS, least-privilege Permissions-Policy, disabled server banners, and no deprecated HPKP/Expect-CT/X-XSS-Protection reliance",
      "session cookies with HttpOnly, Secure, and SameSite; private responses using no-store/private cache controls",
      "downloads with nosniff and safe Content-Disposition, SharedArrayBuffer surfaces with COOP/COEP, and framework security helpers whose applied headers and coverage are visible",
      "health checks, static assets, sitemap, robots, docs, tests, fixtures, generated files, migrations, seed data, generic JSON APIs, and low-risk bounded CRUD",
    ],
    confidenceRules: [
      "High when an explicit unsafe header value, insecure cookie/cache/download header, CORS credentials wildcard, request-controlled CSP, ignored helper, or late header mutation is visible on a browser-facing surface.",
      "Medium when Next.js, middleware, hosting, or browser-surface code visibly lacks baseline header coverage, but CDN, hosting, or reverse-proxy deployment headers could exist outside local files.",
      "Low/manual review when a CDN, gateway, reverse-proxy, hosting helper, or custom security header helper is referenced but local code cannot prove the effective deployed policy or matcher coverage.",
    ],
    whatIsWrong:
      "A browser-facing, sensitive, download, or global web surface appears to be missing or weakening browser security headers.",
    whyThisHappened:
      "Security headers are invisible during development, so the app can look finished while browser-level protections are missing.",
    whatToDo:
      "Add effective server-side security headers in route, middleware, Next.js headers(), hosting, CDN, or reverse-proxy configuration before the browser response is sent.",
    limitations:
      "This pattern can prove local route, middleware, Next.js, hosting, and reverse-proxy configuration, but unresolved CDN or platform-managed headers remain manual-review unless modeled in project files.",
  },
  {
    patternId: "P17-V2",
    patternName: "AI prompt injection exposure",
    severity: "warning",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "SEC-AI-PROMPT-INJECTION-001",
      "untrusted content in system/developer prompt",
      "RAG/email/web/GitHub content in agent workflow",
      "LLM tool/function calling without policy gate",
      "model output controls authorization, SQL, shell, code, URL, webhook, or privileged action",
      "prompt includes secrets or internal instructions with untrusted input",
    ],
    safetySignals: [
      "untrusted content isolated as user/data content",
      "read-only summarization with no tools, secrets, or privileged downstream action",
      "deterministic tool/action permission gate",
      "human approval before privileged execution",
      "strict schema plus allowlist before using model-selected URL/action",
    ],
    confidenceRules: [
      "Critical when untrusted prompt context can trigger privileged actions, authorization decisions, secret exposure, SQL, shell, or code execution.",
      "High when untrusted request, RAG, email, chat, web, GitHub, or ticket content reaches system/developer/agent instructions or write-capable tools without deterministic controls.",
      "Medium when untrusted content influences a non-critical model-driven application decision.",
      "Low/manual review when retrieval/web context reaches an LLM but no privileged capability can be proven locally.",
    ],
    whatIsWrong:
      "Untrusted user, external, or retrieved content appears to enter an LLM prompt, agent instruction, tool-calling workflow, or model-controlled decision path with sensitive context or privileged capability.",
    whyThisHappened:
      "The prompt was treated like a normal function input, but in an LLM workflow untrusted text can become competing instructions, influence tool selection, or steer downstream application decisions.",
    whatToDo:
      "Keep untrusted content as isolated data, remove it from system/developer/agent instructions, and gate tool execution or model-selected actions with deterministic authorization, allowlists, strict validation, or human approval.",
    limitations:
      "This pattern uses local static signals for common LLM providers, agent wrappers, prompt templates, RAG flows, and model-output execution paths. Cross-file tool policies and dynamic wrappers may require manual review.",
  },
  {
    patternId: "P18-V2",
    patternName: "Open redirect / unsafe redirect target",
    severity: "high",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
      FileRole.AUTH_CONFIG,
      FileRole.PAGE,
      FileRole.COMPONENT,
    ],
    dangerousSignals: [
      "SEC-WEB-OPEN-REDIRECT-001",
      "query, body, form, cookie, route param, header, OAuth state, RelayState, or stored profile/tenant redirect target reaching a redirect sink",
      "NextResponse.redirect, redirect, permanentRedirect, Response.redirect, res.redirect, reply.redirect, ctx.redirect, Location header, rewrite, or forward using user-controlled destination",
      "client router.push/router.replace/navigate/window.location using URL/query-controlled target",
      "auth, OAuth/OIDC/SAML, magic-link, password-reset, signup, invite, checkout, or session flow forwarding callbackUrl/returnTo/redirect_uri without validation",
      "weak destination checks such as startsWith('/') only, includes('trusted'), unsafe endsWith, parser-only new URL, Zod URL-only validation, denylist-only validation, or request Host/X-Forwarded-Host origin construction",
    ],
    safetySignals: [
      "constant internal redirect path",
      "server-mapped route token to allowlisted internal destinations",
      "safeRedirect, validateRedirectUrl, isSafeRedirectTarget, isAllowedRedirect, assertSafeReturnTo, or equivalent enforced before the sink",
      "strict relative-path validation rejecting //, backslash, encoded slash/backslash, control characters, and schemes",
      "URL resolved against trusted app origin with origin equality enforced before redirect",
      "exact origin/hostname allowlist, signed/encrypted OAuth state mapped server-side, safe auth callback fallback, or interstitial confirmation for external redirects",
      "docs, tests, fixtures, examples, generated files, migrations, seeds, normal anchors, and fixed route-name navigation",
    ],
    confidenceRules: [
      "Critical when an unvalidated redirect appears in auth, OAuth/OIDC/SAML, login, password reset, magic link, MFA, invite, checkout/payment, admin, or session-establishment flow.",
      "High when a server-side or automatic client-side redirect sends users to a request-controlled external or internal destination without safe validation.",
      "Warning when a lower-sensitivity or stored redirect target is used automatically without allowlist validation.",
      "Low/manual review when helper behavior, imported allowlist values, gateway validation, signed cookie/state handling, provider SDK redirect behavior, internal-only reachability, or click-only client navigation is unclear.",
    ],
    whatIsWrong:
      "A user-controlled URL, path, callback, return target, header, cookie, state value, or stored redirect destination can influence a redirect/navigation/Location/forward sink without proven safe destination validation.",
    whyThisHappened:
      "Redirect targets were treated like ordinary request data, but attackers can replace them with phishing destinations, protocol-relative URLs, dangerous schemes, deceptive trusted-domain strings, or privileged internal paths.",
    whatToDo:
      "Redirect only to constant internal routes, map short server-side tokens to destinations, enforce strict same-origin or strict relative-path validation, use exact origin/hostname allowlists, sign and server-map OAuth state, and fall back to a safe internal route when validation fails.",
    limitations:
      "This detector focuses on visible local source-to-sink redirect flows. Complex framework callbacks, imported helper implementations, gateway constraints, database allowlists, and dynamic middleware coverage may require manual review.",
  },
  {
    patternId: "P19-V2",
    patternName: "Raw SQL interpolation",
    severity: "high",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
    ],
    dangerousSignals: [
      "SEC-SQL-RAW-INTERPOLATION-001",
      "route, query, body, form, header, cookie, GraphQL args, tRPC input, server action input, webhook payload, tenant config, saved report filters, uploaded CSV fields, external API data, or LLM output influencing raw SQL text",
      "template literals, string concatenation, concat, join, replace, format/sprintf, appended clauses, raw where/order/table/column/schema/operator fragments, or object-to-SQL manual builders",
      "Prisma $queryRawUnsafe/$executeRawUnsafe, misused $queryRaw/$executeRaw function calls, Prisma.raw, Prisma.sql with Prisma.raw, sql.unsafe, sql.raw, db/client/pool/mysql query/execute, sqlite prepare/all/get/run/exec, knex.raw/whereRaw, sequelize.query, TypeORM query, and generic raw SQL execution helpers",
      "dynamic ORDER BY, GROUP BY, LIMIT, OFFSET, table, column, schema, operator, WHERE, IN list, LIKE, stored procedure, full-text/vector SQL, report, tenant, or LLM-generated SQL without parameterization or allowlisting",
    ],
    safetySignals: [
      "prepared statements or parameterized queries with placeholders and separate values array/object",
      "Prisma $queryRaw/$executeRaw tagged templates, postgres.js/Slonik/Kysely/Drizzle sql tagged templates, and safe ORM/query-builder where objects",
      "knex/TypeORM/Sequelize query builders or raw helpers with bindings, replacements, bind options, or named parameters",
      "strict server-side allowlists for identifiers, table names, columns, sort keys, directions, operators, schemas, report fields, and stored procedure names",
      "numeric LIMIT/OFFSET values parsed, clamped, and used only as bounded numbers",
      "docs, tests, fixtures, examples, generated files, migrations, seeds, constant raw SQL, query logging only, and generated SQL displayed but not executed",
    ],
    confidenceRules: [
      "Critical when user-controlled input reaches write/destructive/admin/auth-sensitive raw SQL, table/schema/where/operator/order control in cross-tenant or privileged data access, directly executed LLM/user/tenant SQL, or privileged database execution.",
      "High when request-controlled values, identifiers, clauses, filters, sort/order/limit/table/column/schema names, report filters, or LLM output reach raw SQL execution without binding or allowlists.",
      "Medium when values are partially validated, numeric bounds are weak, identifier mapping is incomplete, or SQL-like helper safety is partially inferred.",
      "Low/manual review when helper behavior, source trust, execution reachability, admin SQL console controls, imported allowlists, migration-like context, LLM validators, report builders, tagged template library semantics, or numeric bounds cannot be proven locally.",
      "No finding for constant raw SQL, parameterized queries, safe tagged templates, safe ORM query objects, query builders with bindings, strict allowlists, safe files, or SQL that is logged/displayed but not executed.",
    ],
    whatIsWrong:
      "User-controlled or untrusted input appears to influence raw SQL text, identifiers, clauses, fragments, or stored procedure names that are executed without proven parameter binding, safe query builder semantics, or strict allowlisted mapping.",
    whyThisHappened:
      "The SQL was assembled like normal text, but user-controlled text can alter query structure, identifiers, filters, sort order, limits, or write/destructive operations when it is not bound as a parameter or reduced to a server-defined allowlisted fragment.",
    whatToDo:
      "Use parameterized queries or safe ORM/query-builder APIs for values. For dynamic identifiers, operators, directions, schemas, tables, columns, report fields, or stored procedures, map short server-controlled tokens through strict allowlists before interpolation.",
    limitations:
      "This detector focuses on raw SQL/query construction safety. Cross-file query builders, custom wrappers, imported allowlists, admin SQL consoles, migration-like scripts outside normal paths, and ambiguous source trust may require manual review unless safety is visible locally.",
  },
  {
    patternId: "P21-V2",
    patternName: "SaaS access-control boundary gap",
    severity: "high",
    appliesToRoles: [
      FileRole.API_ROUTE,
      FileRole.SERVER_ACTION,
      FileRole.SERVICE,
      FileRole.AUTH_CONFIG,
      FileRole.UNKNOWN,
    ],
    dangerousSignals: [
      "SEC-SAAS-ACCESS-BOUNDARY-001",
      "Authenticated or partially authorized SaaS route reads tenant, organization, project, repository, scan, finding, report, artifact, billing, integration, API-key, membership, or dashboard data without propagating trusted scope",
      "Membership, organization, project, repository, scan, or report guard exists, but a downstream child query, job, provider call, cache lookup, export, storage action, or service call uses a raw request or payload ID",
      "Background job, queue worker, export/report generation, scan worker, or internal service re-fetches tenant-scoped data globally without revalidation or signed scoped context",
      "GitHub installation/repository, billing customer/subscription/invoice, integration, storage, webhook, API-key, or provider IDs are used without server-owned tenant/org/project mapping",
      "Tenant-specific cache keys, storage keys, internal headers, share links, support/impersonation flows, or analytics queries omit the trusted user/org/tenant/project boundary",
      "Boundary checks run after provider calls, job creation, export/report generation, cache access, or mutation, or the computed boundary context is ignored by downstream services",
    ],
    safetySignals: [
      "Queries scoped by authenticated user, membership-derived organization/tenant/workspace, API-key scope, or proven parent-child chain",
      "Repository, installation, billing, integration, provider, storage, report, finding, artifact, and workflow IDs resolved through authorized server-side mappings",
      "Background jobs use signed scoped payloads or revalidate tenant/project/repository/scan/report access before work",
      "Cache keys include tenant, organization, user, or project scope when results are tenant-specific",
      "Storage keys are derived from trusted context or checked through DB ownership/membership before signed URLs or reads",
      "Provider webhooks verify signatures and map external IDs to server-owned tenant/org/customer/project records before side effects",
      "Support/admin/impersonation flows require explicit permission, scoped tenant/customer selection, and audit logging",
      "GraphQL/tRPC context carries authenticated membership scope and resolvers use it in downstream queries/actions",
      "Docs, tests, fixtures, examples, generated files, migrations, seeds, and simple IDOR/private-auth/client-trusted-role cases owned by other detectors",
    ],
    confidenceRules: [
      "Critical when cross-tenant read/write/export/delete, provider action, cache/storage leak, billing/integration/API-key misuse, or unbounded support/impersonation access is likely.",
      "High when an authenticated SaaS workflow has a partial guard but the downstream query, provider call, job, export, storage, cache, webhook, internal API, or service action is unscoped.",
      "Medium when boundary propagation is partly present but a parent-child chain, provider mapping, worker revalidation, cache scope, or support audit/scope is incomplete.",
      "Low/manual review when helper behavior, policy engines, signed job helpers, provider mappings, internal-only reachability, GraphQL/tRPC wrappers, or service-layer enforcement are unresolved.",
      "No finding when the trusted boundary is proven before the downstream sink, or when the scenario belongs solely to private route auth, IDOR, admin authorization, client-trusted roles, rate limiting, prompt injection, public exposure, raw error, open redirect, raw SQL, or secret leakage.",
    ],
    whatIsWrong:
      "A multi-tenant SaaS access boundary is established or implied, but the trusted user, organization, tenant, project, repository, integration, job, cache, report, storage, billing, or provider scope is not consistently enforced before downstream work.",
    whyThisHappened:
      "Authentication, a partial membership check, a helper name, a client-supplied ID, or an earlier route guard was treated as enough proof, but SaaS workflows must carry trusted scope through every service, job, provider, cache, storage, export, and integration boundary.",
    whatToDo:
      "Resolve resources through trusted user/org/tenant/project membership, prove parent-child relationships before child access, pass signed scoped job payloads or revalidate inside workers, map provider IDs to server-owned tenant records, scope cache/storage/internal API calls, and require scoped audited support access.",
    limitations:
      "This detector focuses on SaaS boundary continuity rather than missing login, simple single-object IDOR, admin role authorization, client-trusted role/scope claims, rate limits, prompt injection, public exposure, raw errors, open redirects, raw SQL, or secret leakage. Opaque policy engines and cross-file helper behavior may require manual review.",
  },
];

export const expectedAuditV2PatternIds: AuditV2PatternId[] = [
  "P01-V2",
  "P02-V2",
  "P03-V2",
  "P04-V2",
  "P05-V2",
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
  "P16-V2",
  "P17-V2",
  "P18-V2",
  "P19-V2",
  "P21-V2",
];

export function getAuditV2PatternContract(
  patternId: AuditV2PatternId,
): AuditV2PatternContract {
  const contract = auditV2PatternRegistry.find(
    (pattern) => pattern.patternId === patternId,
  );

  if (!contract) {
    throw new Error(`Missing Audit V2 pattern contract for ${patternId}`);
  }

  return contract;
}
