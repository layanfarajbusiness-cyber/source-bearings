import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { sensitiveConsoleLogV2Detector } from "@procli/audit/patterns/sensitive-console-log-detector-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  name: string;
  content: string;
  path?: string;
  roles?: FileRole[];
};

const RULE_ID = "SEC-LOG-SENSITIVE-DATA-001";

function makeFile(fixture: Fixture): ClassifiedFile {
  const path = fixture.path ?? "src/app/api/auth/login/route.ts";
  const extension = path.match(/(\.[^.\/]+)$/)?.[1] ?? ".ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName: path.split("/").at(-1) ?? "route.ts",
    content: fixture.content,
    extension,
    roles: fixture.roles ?? [FileRole.API_ROUTE],
  };
}

function route(body: string): string {
  return `
    export async function POST(req: any) {
      const request = req;
      const cookieStore = cookies();
      const session = await getSession();
      const user = await getUser();
      const metadata = { route: "/auth/login" };
      ${body}
      return Response.json({ ok: true });
    }
  `;
}

function service(body: string): Fixture {
  return {
    name: "",
    path: "src/lib/service.ts",
    roles: [FileRole.SERVICE],
    content: `
      export async function run(req: any) {
        const request = req;
        const logger = console;
        ${body}
      }
    `,
  };
}

const pack017PositiveFixtures: Fixture[] = [
  { name: "001 console.log(process.env)", content: route("console.log(process.env);") },
  { name: "002 console.log(process.env.STRIPE_SECRET_KEY)", content: route("console.log(process.env.STRIPE_SECRET_KEY);") },
  { name: "003 logger.info({ env: process.env })", content: route("logger.info({ env: process.env });") },
  { name: "004 console.log(req.headers)", content: route("console.log(req.headers);") },
  { name: "005 console.log(req.headers.authorization)", content: route("console.log(req.headers.authorization);") },
  { name: "006 logger.warn({ authorization: req.headers.authorization })", content: route("logger.warn({ authorization: req.headers.authorization });") },
  { name: "007 console.log(req.cookies)", content: route("console.log(req.cookies);") },
  { name: "008 console.log(cookieStore.getAll())", content: route("console.log(cookieStore.getAll());") },
  { name: "009 console.log(session)", content: route("console.log(session);") },
  { name: "010 logger.info({ session })", content: route("logger.info({ session });") },
  { name: "011 console.log(req.body) in login route", content: route("console.log(req.body);") },
  { name: "012 console.log({ password })", content: route("const password = req.body.password; console.log({ password });") },
  { name: "013 logger.debug({ email, password })", content: route("const email = req.body.email; const password = req.body.password; logger.debug({ email, password });") },
  { name: "014 console.log({ accessToken })", content: route("const accessToken = await getAccessToken(); console.log({ accessToken });") },
  { name: "015 logger.info({ refreshToken })", content: route("const refreshToken = await getRefreshToken(); logger.info({ refreshToken });") },
  { name: "016 logger.debug({ jwt })", content: route("const jwt = await createJwt(); logger.debug({ jwt });") },
  { name: "017 logger.error({ apiKey })", content: route("const apiKey = await loadApiKey(); logger.error({ apiKey });") },
  { name: "018 logger.info({ privateKey })", content: route("const privateKey = await loadPrivateKey(); logger.info({ privateKey });") },
  { name: "019 console.log(databaseUrl)", content: route("const databaseUrl = process.env.DATABASE_URL; console.log(databaseUrl);") },
  { name: "020 logger.debug({ connectionString })", content: route("const connectionString = process.env.REDIS_URL; logger.debug({ connectionString });") },
  { name: "021 logger.info({ webhookSecret })", content: route("const webhookSecret = process.env.WEBHOOK_SECRET; logger.info({ webhookSecret });") },
  { name: "022 console.log(otpCode)", content: route("const otpCode = await createOtp(); console.log(otpCode);") },
  { name: "023 logger.info({ magicLink })", content: route("const magicLink = await createMagicLink(); logger.info({ magicLink });") },
  { name: "024 console.log(passwordResetToken)", content: route("const passwordResetToken = await createResetToken(); console.log(passwordResetToken);") },
  { name: "025 logger.info({ stripeEvent }) raw webhook", content: route("const stripeEvent = await req.json(); logger.info({ stripeEvent });") },
  { name: "026 logger.error({ stripeError })", content: route("const stripeError = await getStripeError(); logger.error({ stripeError });") },
  { name: "027 logger.error({ githubResponse })", content: route("const githubResponse = await github.request(); logger.error({ githubResponse });") },
  { name: "028 logger.debug({ openaiRequest })", content: route("const openaiRequest = await createOpenAIRequest(); logger.debug({ openaiRequest });") },
  { name: "029 logger.debug({ prompt, messages }) with customer data", content: route("const prompt = await buildPrompt(); const messages = await loadMessages(); logger.debug({ prompt, messages });") },
  { name: "030 Sentry.setContext request details", content: route("const headers = req.headers; const cookies = req.cookies; const body = req.body; Sentry.setContext('request', { headers, cookies, body });") },
  { name: "031 Sentry.addBreadcrumb with req.body", content: route("Sentry.addBreadcrumb({ data: req.body });") },
  { name: "032 Sentry.captureMessage(JSON.stringify(session))", content: route("Sentry.captureMessage(JSON.stringify(session));") },
  { name: "033 Sentry.captureException with sensitive extra", content: route("const error = new Error('failed'); const headers = req.headers; const cookies = req.cookies; const body = req.body; Sentry.captureException(error, { extra: { headers, cookies, body } });") },
  { name: "034 analytics.identify(user.id, user)", content: route("analytics.identify(user.id, user);") },
  { name: "035 analytics.track billing invoice", content: route("const invoice = await loadInvoice(); analytics.track('billing', invoice);") },
  { name: "036 telemetry.event scan findings", content: route("const findings = await loadFindings(); telemetry.event('scan', { findings });") },
  { name: "037 OpenTelemetry authorization attribute", content: route("const token = req.headers.authorization; span.setAttribute('authorization', token);") },
  { name: "038 Datadog custom event with request body", content: route("datadog.event('request', req.body);") },
  { name: "039 pino logger logs full request without redaction", content: route("const reqLogger = pino(); reqLogger.info({ req });") },
  { name: "040 winston logger logs user object", content: route("winston.info(user);") },
  { name: "041 bunyan logger logs provider response", content: route("const providerResponse = await provider.call(); bunyan.info(providerResponse);") },
  { name: "042 Nest Logger logs request body", content: route("Logger.log(req.body);") },
  { name: "043 Fastify logger logs headers", content: route("fastify.log.info(req.headers);") },
  { name: "044 morgan custom token logs Authorization header", content: route("morgan.token('auth', (req) => req.headers.authorization);") },
  { name: "045 fs.appendFile debug log with request body", content: route("fs.appendFile('debug.log', JSON.stringify(req.body), () => undefined);") },
  { name: "046 fs.writeFile logs full config", content: route("const config = process.env; fs.writeFile('debug.log', JSON.stringify(config), () => undefined);") },
  { name: "047 logger.info(JSON.stringify(process.env))", content: route("logger.info(JSON.stringify(process.env));") },
  { name: "048 logger.info(JSON.stringify(user))", content: route("logger.info(JSON.stringify(user));") },
  { name: "049 logger.info({ ...session })", content: route("logger.info({ ...session });") },
  { name: "050 logger.info({ user, ...metadata })", content: route("logger.info({ user, ...metadata });") },
  { name: "051 logger.info(rest) where rest contains token", content: route("const token = await getAccessToken(); const rest = { token }; logger.info(rest);") },
  { name: "052 delete password then log object still containing token", content: route("const account = { token: await getAccessToken(), password: req.body.password }; delete account.password; logger.info(account);") },
  { name: "053 redaction helper imported but raw object logged", content: route("const safe = redact(user); logger.info(user);") },
  { name: "054 redaction result computed but ignored", content: route("const redacted = redact(session); logger.info(session);") },
  { name: "055 logger redacts password only while token logged", content: route("const logger = pino({ redact: ['password'] }); const token = await getAccessToken(); const cookie = req.headers.cookie; logger.info({ token, cookie });") },
  { name: "056 console.debug signed URL", content: route("const signedUrl = await createSignedUrl(); console.debug(signedUrl);") },
  { name: "057 logger.info private storage key", content: route("const storageKey = await getPrivateStorageKey(); logger.info(storageKey);") },
  { name: "058 logger.info private report/finding object", content: route("const report = await loadReport(); const findings = await loadFindings(); logger.info({ report, findings });") },
  { name: "059 logger.info raw DB record", content: route("const dbRecord = await db.user.findFirst(); logger.info(dbRecord);") },
  { name: "060 logger.error(error.response.config.headers)", content: route("const error = await getProviderError(); logger.error(error.response.config.headers);") },
  { name: "061 logger.error(error.request)", content: route("const error = await getProviderError(); logger.error(error.request);") },
  { name: "062 logger.error(error.config)", content: route("const error = await getProviderError(); logger.error(error.config);") },
  { name: "063 logger.error(providerError.response)", content: route("const providerError = await getProviderError(); logger.error(providerError.response);") },
  { name: "064 console.log(uploadedFileText)", content: route("const uploadedFileText = await readUploadedFile(); console.log(uploadedFileText);") },
  { name: "065 logger.debug(parsedDocumentText)", content: route("const parsedDocumentText = await parseDocument(); logger.debug(parsedDocumentText);") },
  { name: "066 logger.info(adminImpersonationContext)", content: route("const adminImpersonationContext = await getAdminContext(); logger.info(adminImpersonationContext);") },
  { name: "067 logger.info({ apiKeyMetadata, rawKey })", content: route("const apiKeyMetadata = await loadKeyMetadata(); const rawKey = await mintRawKey(); logger.info({ apiKeyMetadata, rawKey });") },
  { name: "068 server action logs formData containing password/token", path: "src/app/actions.ts", roles: [FileRole.SERVER_ACTION], content: "'use server'; export async function save(formData: FormData) { console.log(formData); }" },
  { name: "069 GraphQL resolver logs args including token/password", path: "src/graphql/resolver.ts", roles: [FileRole.SERVICE], content: "export const resolver = (_parent, args) => { logger.info({ token: args.token, password: args.password }); return true; };" },
  { name: "070 tRPC procedure logs input containing secret", path: "src/server/trpc.ts", roles: [FileRole.SERVICE], content: "export const procedure = protectedProcedure.mutation(({ input }) => { logger.info({ secret: input.secret }); return true; });" },
  { name: "071 background job logs installationToken", path: "src/jobs/install.ts", roles: [FileRole.SERVICE], content: "export async function job(payload) { logger.info({ installationToken: payload.installationToken }); }" },
  { name: "072 webhook handler logs raw payload with signature", path: "src/app/api/webhooks/route.ts", content: route("const webhookPayload = await req.json(); const signature = req.headers.signature; logger.info({ webhookPayload, signature });") },
  { name: "073 CI script logs deployment token", path: "scripts/deploy.ts", roles: [FileRole.CONFIG], content: "const deploymentToken = process.env.DEPLOYMENT_TOKEN; console.log(deploymentToken);" },
  { name: "074 build script echoes secret env variable", path: "scripts/build.ts", roles: [FileRole.CONFIG], content: "const deploymentToken = process.env.BUILD_DEPLOYMENT_TOKEN; logger.info({ deploymentToken });" },
  { name: "075 client-side console.log auth token/session", path: "src/components/AuthDebug.tsx", roles: [FileRole.COMPONENT], content: "'use client'; export function AuthDebug({ session }) { console.log(session); return null; }" },
];

const pack017NegativeFixtures: Fixture[] = [
  { name: "076 console.log constant string", content: route("console.log('started');") },
  { name: "077 logger.info constant string", content: route("logger.info('server started');") },
  { name: "078 logger.info route status duration", content: route("logger.info({ route: '/health', status: 200, duration: 12 });") },
  { name: "079 logger.info count", content: route("const users = []; logger.info({ count: users.length });") },
  { name: "080 logger.info correlationId", content: route("logger.info({ correlationId: req.id });") },
  { name: "081 logger.info userId safe metadata", content: route("logger.info({ userId: user.id });") },
  { name: "082 logger.info hashed user id", content: route("logger.info({ userId: hash(user.id) });") },
  { name: "083 logger.info emailHash", content: route("logger.info({ emailHash });") },
  { name: "084 logger.info safeUserSummary(user)", content: route("logger.info(safeUserSummary(user));") },
  { name: "085 logger.info(redact(user))", content: route("logger.info(redact(user));") },
  { name: "086 logger.info(maskSensitive(req.body))", content: route("logger.info(maskSensitive(req.body));") },
  { name: "087 logger.info(safeLogPayload(payload))", content: route("logger.info(safeLogPayload(payload));") },
  { name: "088 pino redaction config covers request", content: route("const logger = pino({ redact: ['password', 'token', 'authorization', 'cookie', 'secret', 'apiKey'] }); logger.info({ req });") },
  { name: "089 winston formatter redacts before logging", content: route("const redacted = redactSensitive(user); logger.info(redacted);") },
  { name: "090 Sentry.captureException(error) alone", content: route("const error = new Error('failed'); Sentry.captureException(error);") },
  { name: "091 console.error(error) generic", content: route("const error = new Error('failed'); console.error(error);") },
  { name: "092 logger.error(new Error('failed'))", content: route("logger.error(new Error('failed'));") },
  { name: "093 logger.info errorCode only", content: route("logger.info({ errorCode: 'PAYMENT_FAILED' });") },
  { name: "094 logger.info payment last4 brand", content: route("logger.info({ paymentLast4, brand });") },
  { name: "095 logger.info login_failed userId", content: route("logger.info({ event: 'login_failed', userId: user.id });") },
  { name: "096 auditLog action object outcome only", content: route("auditLog.record({ action: 'login', objectId: user.id, outcome: 'failed' });") },
  { name: "097 analytics signup event plan", content: route("analytics.track('signup_completed', { plan: 'free' });") },
  { name: "098 OpenTelemetry route status only", content: route("span.setAttribute('route', '/login'); span.setAttribute('status', 200);") },
  { name: "099 docs contain unsafe logging example", path: "docs/logging.md", roles: [FileRole.UNKNOWN], content: "Do not run console.log(process.env)." },
  { name: "100 tests contain sensitive log fixture", path: "tests/logging.test.ts", roles: [FileRole.SERVICE], content: "expect('console.log(token)').toBeTruthy();" },
  { name: "101 fixtures contain fake sensitive log examples", path: "fixtures/logging.ts", roles: [FileRole.SERVICE], content: "console.log(process.env.SECRET_KEY);" },
  { name: "102 generated logger types", path: "src/generated/logger.ts", roles: [FileRole.SERVICE], content: "export type Log = { token: string };" },
  { name: "103 logger utility implementation defining redaction only", path: "src/lib/logger.ts", roles: [FileRole.SERVICE], content: "export function redactSensitive(value) { return value; }" },
  { name: "104 detector regex patterns for sensitive fields", path: "src/lib/log-patterns.ts", roles: [FileRole.SERVICE], content: "export const pattern = /console\\.log\\(token\\)/;" },
  { name: "105 process.env key name appears but value is not logged", content: route("logger.info('STRIPE_SECRET_KEY configured');") },
  { name: "106 env reference used but not logged", content: route("const key = process.env.STRIPE_SECRET_KEY; logger.info('provider configured');") },
  { name: "107 safe AppError code logged", content: route("logger.info({ code: new AppError('PAYMENT_FAILED').code });") },
  { name: "108 debug log under safe local-dev fixture", path: "local-dev/debug.ts", roles: [FileRole.SERVICE], content: "console.log(process.env);" },
  { name: "109 comment says console.log token", content: route("// console.log(token);\nlogger.info('done');") },
  { name: "110 console.log token label only", content: route("console.log('token');") },
  { name: "111 public analytics event name only", content: route("analytics.track('marketing_page_view');") },
  { name: "112 hashed IP address logged", content: route("logger.info({ ipHash: hashIp(req.ip) });") },
  { name: "113 masked email literal logged", content: route("logger.info('masked-email');") },
  { name: "114 route logs request method/path only", content: route("logger.info({ method: req.method, path: req.path });") },
  { name: "115 log call removed/commented out", content: route("/* logger.info({ token }); */ logger.info('removed');") },
];

const pack017ManualReviewFixtures: Fixture[] = [
  { ...service("logger.info(user);"), name: "116 logger.info(user) shape unavailable" },
  { name: "117 logger.info(payload) source unclear", content: route("const payload = await loadPayload(); logger.info(payload);") },
  { name: "118 redaction helper imported from shared package unavailable", content: route("logger.info(sharedRedact(user));") },
  { name: "119 logger redaction config imported but values unavailable", content: route("const logger = pino({ redact: redactionConfig }); logger.info(req);") },
  { name: "120 Sentry beforeSend redaction unresolved", content: route("Sentry.init({ beforeSend }); Sentry.setContext('request', { headers: req.headers });") },
  { name: "121 pino redact config built dynamically", content: route("const logger = pino({ redact: redactionPaths }); logger.info(req);") },
  { name: "122 custom logger may redact internally", content: route("const safeLogger = createSafeLogger(); safeLogger.info(user);") },
  { ...service("if (process.env.NODE_ENV !== 'production' || flags.debugLogs) { logger.info(user); }"), name: "123 debug-only branch with unclear gating" },
  { name: "124 object may contain sensitive fields but type unavailable", content: route("const payload = await loadUnknown(); logger.info(payload);") },
  { name: "125 analytics destination policy unclear", content: route("const payload = await getProfilePayload(); analytics.track('profile', payload);") },
  { ...service("logger.info(user);"), name: "126 user/email logging policy unclear" },
  { name: "127 provider response wrapper shape unclear", content: route("const payload = await providerWrapper(); logger.info(payload);") },
  { name: "128 LLM prompt sensitivity unclear", content: route("const payload = await buildModelPayload(); logger.info(payload);") },
  { name: "129 file content logged but sensitivity unclear", content: route("const payload = await readFilePayload(); logger.info(payload);") },
  { ...service("customLogger.info(user);"), name: "130 custom log sink behavior uncertain" },
];

describe("P14-V2 sensitive console log detector", () => {
  it("keeps the Pack 017 corpus shape explicit", () => {
    expect(pack017PositiveFixtures).toHaveLength(75);
    expect(pack017NegativeFixtures).toHaveLength(40);
    expect(pack017ManualReviewFixtures).toHaveLength(15);
  });

  it.each(pack017PositiveFixtures)(
    "reports Pack 017 positive fixture $name",
    (fixture) => {
      const file = makeFile(fixture);
      const findings = sensitiveConsoleLogV2Detector.detect(file);

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P14-V2",
      });
      expect(findings[0]?.evidence).toContain(`ruleId: ${RULE_ID}`);
      expect(findings[0]?.evidence).toContain("sink:");
      expect(findings[0]?.evidence).toContain("sensitiveSource:");
      expect(findings[0]?.evidence).toContain("sensitiveType:");
      expect(findings[0]?.evidence).toContain("missingControl:");
      expect(findings[0]?.evidence).toContain("problem:");
      expect(findings[0]?.evidence).toContain("recommendation:");
      expect(findings[0]?.evidence).not.toContain("pack017-secret-value");
    },
  );

  it.each(pack017NegativeFixtures)(
    "stays quiet for Pack 017 negative fixture $name",
    (fixture) => {
      expect(sensitiveConsoleLogV2Detector.detect(makeFile(fixture))).toEqual([]);
    },
  );

  it.each(pack017ManualReviewFixtures)(
    "keeps Pack 017 ambiguous fixture manual-review $name",
    (fixture) => {
      const findings = sensitiveConsoleLogV2Detector.detect(makeFile(fixture));

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P14-V2",
        severity: "info",
        confidence: "low",
      });
    },
  );

  it("does not print full sensitive values in finding evidence", () => {
    const file = makeFile({
      name: "redaction evidence",
      content: route(`
        const token = "pack017-secret-value";
        logger.info({ token });
      `),
    });

    const findings = sensitiveConsoleLogV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).not.toContain("pack017-secret-value");
    expect(findings[0]?.evidence).toContain("sensitiveType:");
  });

  it("registers P14 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P14-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P14-V2");
  });
});
