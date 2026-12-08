import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { secretInSourceV2Detector } from "@procli/audit/patterns/secret-in-source-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

type Fixture = {
  id: number;
  name: string;
  path: string;
  content: string;
  secrets?: string[];
};

const MATERIAL = "Ab3Cd4Ef5Gh6Ij7Kl8Mn9Op0Qr1St2Uv3Wx4Yz5Za6Yb7Xc8Wd9";
const UPPER_MATERIAL = "A1B2C3D4E5F6G7H8J9K0L1M2N3P4Q5R6S7T8U9V0";

function body(length: number): string {
  let output = "";
  while (output.length < length) output += MATERIAL;
  return output.slice(0, length);
}

function upperBody(length: number): string {
  let output = "";
  while (output.length < length) output += UPPER_MATERIAL;
  return output.slice(0, length);
}

function token(prefix = "", length = 36): string {
  return `${prefix}${body(length)}`;
}

function base64ish(length = 72): string {
  return body(length).replace(/-/g, "A");
}

function pem(label = "PRIVATE KEY"): string {
  return [
    `-----BEGIN ${label}-----`,
    base64ish(64),
    base64ish(64).split("").reverse().join(""),
    `-----END ${label}-----`,
  ].join("\\n");
}

function jwt(): string {
  return `eyJ${body(28)}.${body(20)}.${body(36)}`;
}

function discordToken(): string {
  return `${body(24)}.${body(8)}.${body(28)}`;
}

function makeFile(fixture: Fixture): ClassifiedFile {
  const fileName = fixture.path.split("/").pop() ?? "config.ts";
  const extensionMatch = fileName.match(/\.[^.]+$/);

  return {
    absolutePath: `/workspace/${fixture.path}`,
    path: fixture.path,
    fileName,
    content: fixture.content,
    extension: extensionMatch?.[0] ?? "",
    roles: [FileRole.SERVICE],
  };
}

function detect(fixture: Fixture) {
  return secretInSourceV2Detector.detect(makeFile(fixture));
}

function expectStructuredEvidence(fixture: Fixture) {
  const findings = detect(fixture);
  expect(findings.length, fixture.name).toBeGreaterThan(0);
  expect(findings[0]).toMatchObject({
    status: "found",
    patternId: "P01-V2",
  });

  const evidence = findings.map((finding) => finding.evidence ?? "").join("\n");
  expect(evidence).toContain("ruleId: SEC-SECRETS-SOURCE-001");
  expect(evidence).toContain("secretType:");
  expect(evidence).toContain("secretSignal:");
  expect(evidence).toContain("exposedValuePreview:");
  expect(evidence).toContain("context:");
  expect(evidence).toContain("problem:");
  expect(evidence).toContain("evidence:");
  expect(evidence).toContain("recommendation:");

  for (const secret of fixture.secrets ?? []) {
    expect(evidence, fixture.name).not.toContain(secret);
  }

  return findings;
}

const awsAccessKey = `AKIA${upperBody(16)}`;
const awsSecret = token("", 40);
const stripeLive = token("sk_live_", 32);
const stripeTest = token("sk_test_", 32);
const openAiKey = token("sk-", 40);
const anthropicKey = token("sk-ant-api03-", 40);
const slackToken = token("xoxb-", 32);
const sendGridKey = `SG.${body(22)}.${body(24)}`;
const githubClassic = token("ghp_", 36);
const githubFineGrained = token("github_pat_", 42);
const npmToken = token("npm_", 36);
const serviceJwt = jwt();
const databaseUrl = `postgres://app:${token("", 24)}@localhost:5432/app`;
const redisUrl = `redis://:${token("", 24)}@localhost:6379/0`;
const mongoUrl = `mongodb+srv://app:${token("", 24)}@localhost/app`;
const basicUrl = `https://deploy:${token("", 24)}@localhost/api`;
const bearer = token("", 42);
const basicHeader = Buffer.from(`deploy:${token("", 24)}`).toString("base64");
const syntheticUuid = ["123e4567", "e89b", "12d3", "a456", "426614174000"].join("-");

const positiveFixtures: Fixture[] = [
  { id: 1, name: "AWS access key with matching secret access key", path: "src/config/aws.ts", content: `export const AWS_ACCESS_KEY_ID = "${awsAccessKey}";\nexport const AWS_SECRET_ACCESS_KEY = "${awsSecret}";`, secrets: [awsAccessKey, awsSecret] },
  { id: 2, name: "AWS secret access key assigned", path: "src/config/aws-secret.ts", content: `export const AWS_SECRET_ACCESS_KEY = "${awsSecret}";`, secrets: [awsSecret] },
  { id: 3, name: "GitHub classic token in source", path: "src/integrations/github.ts", content: `export const githubToken = "${githubClassic}";`, secrets: [githubClassic] },
  { id: 4, name: "GitHub fine-grained token in config", path: "config/github.json", content: `{ "github_token": "${githubFineGrained}" }`, secrets: [githubFineGrained] },
  { id: 5, name: "GitHub App private key PEM", path: "src/integrations/github-app.ts", content: `export const githubAppPrivateKey = "${pem()}";`, secrets: [pem()] },
  { id: 6, name: "Stripe live secret key", path: "src/billing/stripe.ts", content: `export const STRIPE_SECRET_KEY = "${stripeLive}";`, secrets: [stripeLive] },
  { id: 7, name: "Stripe test key in production source", path: "src/billing/production.ts", content: `export const STRIPE_SECRET_KEY = "${stripeTest}";`, secrets: [stripeTest] },
  { id: 8, name: "OpenAI provider key", path: "src/ai/openai.ts", content: `export const OPENAI_API_KEY = "${openAiKey}";`, secrets: [openAiKey] },
  { id: 9, name: "Anthropic provider key", path: "src/ai/anthropic.ts", content: `export const ANTHROPIC_API_KEY = "${anthropicKey}";`, secrets: [anthropicKey] },
  { id: 10, name: "Slack bot token", path: "src/slack/bot.ts", content: `export const SLACK_BOT_TOKEN = "${slackToken}";`, secrets: [slackToken] },
  { id: 11, name: "Slack signing secret", path: "src/slack/signing.ts", content: `export const slackSigningSecret = "${token("", 40)}";` },
  { id: 12, name: "Discord bot token", path: "src/discord/bot.ts", content: `export const DISCORD_BOT_TOKEN = "${discordToken()}";` },
  { id: 13, name: "Twilio auth token", path: "src/sms/twilio.ts", content: `export const TWILIO_AUTH_TOKEN = "${token("", 32)}";` },
  { id: 14, name: "SendGrid API key", path: "src/mail/sendgrid.ts", content: `export const SENDGRID_API_KEY = "${sendGridKey}";`, secrets: [sendGridKey] },
  { id: 15, name: "Mailgun SMTP token", path: "src/mail/mailgun.ts", content: `export const MAILGUN_SMTP_PASSWORD = "${token("", 36)}";` },
  { id: 16, name: "SMTP password literal", path: "src/mail/smtp.ts", content: `export const smtp_password = "${token("", 30)}";` },
  { id: 17, name: "Auth0 client secret", path: "src/auth/auth0.ts", content: `export const AUTH0_CLIENT_SECRET = "${token("", 44)}";` },
  { id: 18, name: "Clerk secret key", path: "src/auth/clerk.ts", content: `export const CLERK_SECRET_KEY = "${token("sk_live_", 32)}";` },
  { id: 19, name: "OAuth client secret", path: "src/auth/oauth.ts", content: `export const oauth_client_secret = "${token("", 42)}";` },
  { id: 20, name: "JWT signing secret", path: "src/auth/jwt.ts", content: `export const JWT_SECRET = "${token("", 48)}";` },
  { id: 21, name: "session secret", path: "src/auth/session.ts", content: `export const SESSION_SECRET = "${token("", 48)}";` },
  { id: 22, name: "cookie secret", path: "src/auth/cookies.ts", content: `export const COOKIE_SECRET = "${token("", 48)}";` },
  { id: 23, name: "CSRF secret", path: "src/auth/csrf.ts", content: `export const csrf_secret = "${token("", 36)}";` },
  { id: 24, name: "webhook signing secret", path: "src/webhooks/config.ts", content: `export const WEBHOOK_SECRET = "${token("", 44)}";` },
  { id: 25, name: "Supabase service_role key", path: "src/db/supabase.ts", content: `export const SUPABASE_SERVICE_ROLE_KEY = "${serviceJwt}";`, secrets: [serviceJwt] },
  { id: 26, name: "Firebase service account JSON private key", path: "config/firebase-service-account.json", content: `{ "type": "service_account", "private_key": "${pem()}", "private_key_id": "${token("", 24)}" }`, secrets: [pem()] },
  { id: 27, name: "GCP service account JSON private_key", path: "config/gcp-service-account.json", content: `{ "type": "service_account", "project_id": "demo-project", "private_key": "${pem()}" }`, secrets: [pem()] },
  { id: 28, name: "Azure storage connection string", path: "config/azure.ts", content: `export const AZURE_STORAGE_CONNECTION_STRING = "DefaultEndpointsProtocol=https;AccountName=assets;AccountKey=${base64ish(44)};EndpointSuffix=core.windows.net";` },
  { id: 29, name: "database URL with username and password", path: "src/db/config.ts", content: `export const DATABASE_URL = "${databaseUrl}";`, secrets: [databaseUrl] },
  { id: 30, name: "Redis URL with password", path: "src/cache/redis.ts", content: `export const REDIS_URL = "${redisUrl}";`, secrets: [redisUrl] },
  { id: 31, name: "MongoDB URI with credentials", path: "src/db/mongo.ts", content: `export const MONGODB_URI = "${mongoUrl}";`, secrets: [mongoUrl] },
  { id: 32, name: "Postgres URL with credentials", path: "src/db/postgres.ts", content: `export const POSTGRES_URL = "${databaseUrl}";`, secrets: [databaseUrl] },
  { id: 33, name: "Basic Auth URL with credentials", path: "src/deploy/endpoint.ts", content: `export const deployUrl = "${basicUrl}";`, secrets: [basicUrl] },
  { id: 34, name: "Authorization Bearer literal header", path: "src/lib/http.ts", content: `headers: { Authorization: "Bearer ${bearer}" }`, secrets: [bearer] },
  { id: 35, name: "Authorization Basic literal header", path: "src/lib/basic.ts", content: `headers: { Authorization: "Basic ${basicHeader}" }`, secrets: [basicHeader] },
  { id: 36, name: ".npmrc auth token", path: ".npmrc", content: `//registry.npmjs.org/:_authToken=${npmToken}`, secrets: [npmToken] },
  { id: 37, name: ".pypirc password token", path: ".pypirc", content: `[pypi]\npassword = ${token("", 36)}` },
  { id: 38, name: ".netrc machine password", path: ".netrc", content: `machine localhost login deploy\npassword = ${token("", 32)}` },
  { id: 39, name: "Dockerfile ENV API_KEY literal", path: "Dockerfile", content: `ENV API_KEY=${token("", 36)}` },
  { id: 40, name: "docker-compose environment DB_PASSWORD", path: "docker-compose.yml", content: `services:\n  app:\n    environment:\n      DB_PASSWORD: "${token("", 30)}"` },
  { id: 41, name: "GitHub Actions literal provider token", path: ".github/workflows/deploy.yml", content: `env:\n  PROVIDER_TOKEN: "${token("", 40)}"` },
  { id: 42, name: "GitLab CI YAML literal secret", path: ".gitlab-ci.yml", content: `variables:\n  DEPLOY_TOKEN: "${token("", 40)}"` },
  { id: 43, name: "Terraform variable default cloud secret", path: "infra/variables.tf", content: `variable "cloud_secret" {\n  default = "${token("", 42)}"\n}` },
  { id: 44, name: "Kubernetes Secret stringData password", path: "k8s/secret.yaml", content: `kind: Secret\nstringData:\n  password: "${token("", 32)}"` },
  { id: 45, name: "Kubernetes Secret data base64 credential", path: "k8s/api-secret.yaml", content: `kind: Secret\ndata:\n  api_token: "${base64ish(44)}"` },
  { id: 46, name: "Helm values database password", path: "charts/app/values.yaml", content: `database:\n  password: "${token("", 32)}"` },
  { id: 47, name: "JSON config apiSecret literal", path: "config/provider.json", content: `{\n  "apiSecret": "${token("", 40)}"\n}` },
  { id: 48, name: "YAML config private_key literal", path: "config/provider.yaml", content: `private_key: "${base64ish(64)}"` },
  { id: 49, name: "TOML config password literal", path: "config/service.toml", content: `password = "${token("", 32)}"` },
  { id: 50, name: "TypeScript secretKey export", path: "src/config/providers.ts", content: `export const secretKey = "${token("", 44)}";` },
  { id: 51, name: "Python settings SECRET_KEY", path: "src/settings.py", content: `SECRET_KEY = "${token("", 44)}"` },
  { id: 52, name: "Rails secrets secret_key_base", path: "config/secrets.yml", content: `production:\n  secret_key_base: "${token("", 64)}"` },
  { id: 53, name: "Django SECRET_KEY literal", path: "app/settings.py", content: `SECRET_KEY = "${token("", 44)}"` },
  { id: 54, name: "Laravel APP_KEY literal", path: "config/app.php", content: `$APP_KEY = "${base64ish(44)}";` },
  { id: 55, name: "private key PEM block", path: "src/crypto/private-key.ts", content: `export const privateKey = "${pem()}";`, secrets: [pem()] },
  { id: 56, name: "OpenSSH private key block", path: "src/crypto/ssh.ts", content: `export const sshPrivateKey = "${pem("OPENSSH PRIVATE KEY")}";`, secrets: [pem("OPENSSH PRIVATE KEY")] },
  { id: 57, name: "PGP private key block", path: "src/crypto/pgp.ts", content: `export const pgpPrivateKey = "${pem("PGP PRIVATE KEY BLOCK")}";`, secrets: [pem("PGP PRIVATE KEY BLOCK")] },
  { id: 58, name: "certificate key pair includes private key", path: "src/crypto/tls.ts", content: `export const tlsPrivateKey = "${pem("RSA PRIVATE KEY")}";`, secrets: [pem("RSA PRIVATE KEY")] },
  { id: 59, name: "secret split across string concatenation", path: "src/config/split.ts", content: `export const STRIPE_SECRET_KEY = "sk_live_" + "${body(32)}";`, secrets: [`sk_live_${body(32)}`] },
  { id: 60, name: "secret base64 encoded in source", path: "src/config/encoded.ts", content: `export const api_token = "${base64ish(48)}";` },
  { id: 61, name: "encrypted secret with key nearby", path: "src/config/encrypted.ts", content: `export const encryptedSecret = "${base64ish(64)}";\nexport const encryptionKey = "${base64ish(44)}";` },
  { id: 62, name: "high entropy token assigned to api_token", path: "src/config/tokens.ts", content: `export const api_token = "${token("", 48)}";` },
  { id: 63, name: "provider token in package script", path: "package.json", content: `{\n  "scripts": { "deploy": "deploy --token ${token("", 42)}" },\n  "deploy_token": "${token("", 42)}"\n}` },
  { id: 64, name: "registry token in yarnrc", path: ".yarnrc.yml", content: `npmAuthToken: "${npmToken}"`, secrets: [npmToken] },
  { id: 65, name: "service account file under config", path: "config/service-account.json", content: `{ "type": "service_account", "private_key": "${pem()}" }`, secrets: [pem()] },
  { id: 66, name: "JWT literal assigned to auth token", path: "src/auth/token.ts", content: `export const auth_token = "${jwt()}";` },
  { id: 67, name: "tenant integration secret in production seed-like file", path: "src/bootstrap/tenant-integration.ts", content: `export const customerIntegrationSecret = "${token("", 42)}";` },
  { id: 68, name: "webhook secret in Next route config", path: "src/app/api/webhook/route.ts", content: `export const webhook_secret = "${token("", 44)}";` },
  { id: 69, name: "cloud provider access token in Terraform provider", path: "infra/provider.tf", content: `provider "cloud" {\n  access_token = "${token("", 44)}"\n}` },
  { id: 70, name: "deploy token in CI job", path: ".github/workflows/release.yml", content: `jobs:\n  deploy:\n    env:\n      DEPLOY_TOKEN: "${token("", 42)}"` },
  { id: 71, name: "GitHub token in Procli integration config", path: "src/integrations/procli-github.ts", content: `export const procliGithubToken = "${githubClassic}";`, secrets: [githubClassic] },
  { id: 72, name: "OpenAI key in AI service module", path: "src/services/ai.ts", content: `export const openaiApiKey = "${openAiKey}";`, secrets: [openAiKey] },
  { id: 73, name: "database credentials in Prisma datasource URL", path: "prisma/schema.prisma", content: `datasource db {\n  provider = "postgresql"\n  url = "${databaseUrl}"\n}`, secrets: [databaseUrl] },
  { id: 74, name: "JWT session secret in auth middleware", path: "src/middleware/auth.ts", content: `export const session_secret = "${token("", 48)}";\nexport const jwt_secret = "${token("", 48)}";` },
  { id: 75, name: "server-only hardcoded API key", path: "src/server/provider.ts", content: `export const providerApiKey = "${token("", 44)}";` },
];

const negativeFixtures: Fixture[] = [
  { id: 76, name: "environment references are safe", path: "src/config/env.ts", content: `const stripe = process.env.STRIPE_SECRET_KEY;\nconst db = env("DATABASE_URL");\nconst jwt = System.getenv("JWT_SECRET");` },
  { id: 77, name: "CI secret expression is safe", path: ".github/workflows/deploy.yml", content: `env:\n  STRIPE_SECRET_KEY: \${{ secrets.STRIPE_SECRET_KEY }}` },
  { id: 78, name: "secret manager references are safe", path: "src/config/secrets.ts", content: `const apiKey = await secretsManager.getSecretValue("PROVIDER_API_KEY");\nconst password = vault.read("secret/app/password");` },
  { id: 79, name: "cloud vault references are safe", path: "src/config/cloud.ts", content: `const key = await keyVault.getSecret("API_KEY");\nconst token = await secretManager.accessSecretVersion(name);` },
  { id: 80, name: "SSM parameter reference is safe", path: "src/config/ssm.ts", content: `const token = await ssm.getParameter({ Name: "/app/token", WithDecryption: true });` },
  { id: 81, name: "placeholder API keys are safe", path: "src/config/placeholders.ts", content: `const apiKey = "YOUR_API_KEY";\nconst secret = "replace-me";\nconst token = "<secret>";` },
  { id: 82, name: "redacted value is safe", path: "src/config/redacted.ts", content: `const stripe = "sk_live_****";` },
  { id: 83, name: "empty null undefined secrets are safe", path: "src/config/empty.ts", content: `const secret = "";\nconst token = null;\nconst password = undefined;` },
  { id: 84, name: ".env.example placeholder is safe", path: ".env.example", content: `STRIPE_SECRET_KEY=YOUR_API_KEY\nDATABASE_URL=\${DATABASE_URL}` },
  { id: 85, name: ".env.sample placeholder is safe", path: ".env.sample", content: `JWT_SECRET=replace-me` },
  { id: 86, name: ".env.template and schema empty keys are safe", path: ".env.template", content: `API_KEY=\nSESSION_SECRET=` },
  { id: 87, name: "README fake API key is safe", path: "README.md", content: `Use YOUR_API_KEY for local examples.` },
  { id: 88, name: "docs fake GitHub token is safe", path: "docs/integrations.md", content: `Example token: ghp_000000000000000000000000000000000000` },
  { id: 89, name: "test dummy AWS key is safe", path: "tests/fixtures/aws.ts", content: `const AWS_ACCESS_KEY_ID = "AKIA0000000000000000";\nconst AWS_SECRET_ACCESS_KEY = "fake";` },
  { id: 90, name: "detector corpus fixture is safe", path: "tests/audit/unit/audit-v2/fixtures/secret-corpus.ts", content: `const api_token = "${token("", 48)}"; // detector corpus fixture` },
  { id: 91, name: "lock integrity hashes are safe", path: "package-lock.json", content: `{ "integrity": "sha512-${base64ish(96)}" }` },
  { id: 92, name: "yarn integrity hash is safe", path: "yarn.lock", content: `integrity sha512-${base64ish(96)}` },
  { id: 93, name: "UUID id is safe", path: "src/config/ids.ts", content: `const id = "${syntheticUuid}";` },
  { id: 94, name: "checksum constant is safe", path: "src/config/checksum.ts", content: `const checksum = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";` },
  { id: 95, name: "Stripe publishable key is safe", path: "src/config/public.ts", content: `const publishableKey = "pk_live_${body(24)}";` },
  { id: 96, name: "Firebase public config is safe", path: "src/client/firebase.ts", content: `const firebaseConfig = { apiKey: "AIza${body(28)}", projectId: "demo-project" };` },
  { id: 97, name: "Google OAuth client ID only is safe", path: "src/auth/google.ts", content: `const googleClientId = "client-id.apps.googleusercontent.com";` },
  { id: 98, name: "public analytics IDs and site keys are safe", path: "src/client/analytics.ts", content: `const measurementId = "G-ABCDEFG123";\nconst recaptchaSiteKey = "6Lc${body(28)}";` },
  { id: 99, name: "public API URLs are safe", path: "src/client/public-config.ts", content: `const NEXT_PUBLIC_API_URL = "https://localhost/api";\nconst PUBLIC_SITE_URL = "https://localhost";` },
  { id: 100, name: "Sentry DSN without secret auth is safe", path: "src/monitoring/sentry.ts", content: `const sentryDsn = "https://${body(16)}@localhost/1";` },
  { id: 101, name: "detector regex pattern is safe", path: "src/audit/patterns/example-detector.ts", content: `const re = /sk_live_[A-Za-z0-9]{20,}/;` },
  { id: 102, name: "schema field names are safe", path: "src/schema.ts", content: `const schema = z.object({ apiKey: z.string(), token: z.string().optional() });` },
  { id: 103, name: "generated SDK token field names are safe", path: "src/generated/client.ts", content: `export type Client = { token?: string; apiKey?: string };` },
  { id: 104, name: "migration fake local password is safe", path: "db/migrations/001_init.ts", content: `const password = "password";` },
  { id: 105, name: "seed fake password is safe", path: "db/seeds/demo.ts", content: `const password = "fake";` },
  { id: 106, name: "local compose example password is safe", path: "examples/docker-compose.yml", content: `services:\n  db:\n    environment:\n      password: password` },
  { id: 107, name: "docs fake JWT is safe", path: "docs/jwt.md", content: `Use eyJfake.header.payload as a dummy JWT.` },
  { id: 108, name: "low entropy token test is safe", path: "src/config/test-token.ts", content: `const token = "test";` },
  { id: 109, name: "secret label text is safe", path: "src/messages.ts", content: `const label = "secret";\nconst message = "token";` },
  { id: 110, name: "NEXT_PUBLIC URL names are safe", path: "src/env/public.ts", content: `const NEXT_PUBLIC_API_URL = "https://localhost/api";` },
  { id: 111, name: "secret manager runtime assignment is safe", path: "src/config/runtime.ts", content: `const runtimeSecret = await loadFromSecretManager("runtime-secret");` },
  { id: 112, name: "comment without value is safe", path: "src/config/comments.ts", content: `// TODO wire API_KEY from environment\nexport const ok = true;` },
  { id: 113, name: "private key placeholder block is safe", path: "src/config/key-placeholder.ts", content: `const privateKey = "-----BEGIN PRIVATE KEY-----\\nreplace-me\\n-----END PRIVATE KEY-----";` },
  { id: 114, name: "generated high entropy test fixture is safe", path: "tests/audit/unit/secret-fixture.ts", content: `const api_token = "${token("", 48)}"; // fixture` },
  { id: 115, name: "public certificate is safe", path: "src/certs/public.ts", content: `const cert = "-----BEGIN PUBLIC KEY-----\\n${base64ish(64)}\\n-----END PUBLIC KEY-----";` },
  { id: 116, name: "variable KEY alone is safe", path: "src/config/key-name.ts", content: `const KEY = "${token("", 40)}";` },
  { id: 117, name: "process env SECRET alone is safe", path: "src/config/process-env.ts", content: `const secret = process.env.SECRET;` },
  { id: 118, name: "scanner disable comment does not create a finding by itself", path: "src/config/disable.ts", content: `// secretlint-disable\nconst ok = true;` },
  { id: 119, name: "public project ID is safe", path: "src/config/project.ts", content: `const projectId = "public-project-12345";` },
  { id: 120, name: "runtime-only env placeholder is safe", path: ".env.local", content: `STRIPE_SECRET_KEY=from-real-env-only` },
];

const manualReviewFixtures: Fixture[] = [
  { id: 126, name: "high entropy value in weak context", path: "src/config/opaque.ts", content: `const opaqueValue = "${token("", 48)}";` },
  { id: 127, name: "test-looking provider key outside tests", path: "src/config/demo-provider.ts", content: `const demoProviderToken = "provider_test_${body(32)}";` },
  { id: 128, name: "Sentry DSN with secret-like auth", path: "src/monitoring/custom-sentry.ts", content: `const sentryAuthToken = "${token("", 32)}";` },
  { id: 129, name: "Firebase apiKey outside client config", path: "src/server/firebase-admin-ish.ts", content: `const googleApiKey = "AIza${body(32)}";` },
  { id: 130, name: "JWT literal may be sample or real", path: "src/config/sample-jwt.ts", content: `const sampleAuthToken = "${jwt()}";` },
  { id: 131, name: "base64 value in secret context", path: "src/config/base64.ts", content: `const possible_secret_blob = "${base64ish(36)}";` },
  { id: 132, name: "local dev credential in non-test source path", path: "src/config/local-db.ts", content: `const DATABASE_URL = "postgres://dev:${token("", 12)}@localhost:5432/app";` },
  { id: 133, name: "custom provider key format unknown", path: "src/integrations/custom.ts", content: `const customProviderToken = "cp_${body(32)}";` },
  { id: 134, name: "encrypted blob without nearby key", path: "src/config/blob.ts", content: `const encryptedSecret = "${base64ish(72)}";` },
  { id: 135, name: "short token in sensitive context", path: "src/config/short.ts", content: `const auth_token = "tok9A2bc";` },
  { id: 136, name: "generated-looking file outside generated path", path: "src/runtime/codegen-client.ts", content: `const api_token = "${token("", 40)}";` },
  { id: 137, name: "official example key outside docs", path: "src/config/sdk-example.ts", content: `const officialExampleToken = "${token("", 42)}";` },
  { id: 138, name: "credential in possible production seed", path: "src/bootstrap/prod-seed.ts", content: `const seedApiToken = "${token("", 42)}";` },
  { id: 139, name: "secret-like IaC variable unclear scope", path: "infra/optional.tfvars", content: `maybe_secret = "${token("", 36)}"` },
  { id: 140, name: "partially masked but possibly usable token fragment", path: "src/config/partial.ts", content: `const api_token = "live-${body(12)}-partial-${body(12)}";` },
];

describe("P01-V2 secrets in source accuracy pack", () => {
  it("has the Pack 015 corpus shape", () => {
    expect(positiveFixtures).toHaveLength(75);
    expect(negativeFixtures).toHaveLength(45);
    expect(manualReviewFixtures).toHaveLength(15);
  });

  it.each(positiveFixtures)("$id positive: $name", (fixture) => {
    const findings = expectStructuredEvidence(fixture);
    expect(findings.some((finding) => finding.confidence !== "low")).toBe(true);
  });

  it.each(negativeFixtures)("$id negative: $name", (fixture) => {
    expect(detect(fixture)).toEqual([]);
  });

  it("does not flag a provider-prefixed value whose suffix is an obvious placeholder", () => {
    expect(
      detect({
        id: 900,
        name: "placeholder suffix on provider prefix",
        path: "src/app/api/example/route.ts",
        content: `const label = "example: authorization: Bearer sk_live_do_not_use";`,
      }),
    ).toEqual([]);
  });

  it("still flags a real high-entropy provider-prefixed secret", () => {
    const findings = detect({
      id: 901,
      name: "real provider secret",
      path: "src/config.ts",
      content: `const stripe = "${token("sk_live_", 40)}";`,
    });
    expect(findings.length).toBeGreaterThan(0);
  });

  it("does not flag env-var name arguments to a presence check", () => {
    expect(
      detect({
        id: 903,
        name: "present(ENV_NAME) diagnostics",
        path: "src/app/api/health/route.ts",
        content: `const env = {
          DATABASE_URL: present("DATABASE_URL"),
          CLERK_SECRET_KEY: present("CLERK_SECRET_KEY"),
          GITHUB_APP_PRIVATE_KEY: present("GITHUB_APP_PRIVATE_KEY"),
        };`,
      }),
    ).toEqual([]);
  });

  it("does not flag a runtime value passed or returned by reference", () => {
    expect(
      detect({
        id: 904,
        name: "returns freshly minted key variable",
        path: "src/app/api/key/route.ts",
        content: `return Response.json({
          apiKey: result.apiKey,
          plainTextApiKey: result.plainTextApiKey,
        });`,
      }),
    ).toEqual([]);
    expect(
      detect({
        id: 905,
        name: "passes a github token variable",
        path: "src/app/api/scan/route.ts",
        content: `await runProcliEngineScan({ githubToken });`,
      }),
    ).toEqual([]);
  });

  it("does not flag self-labeled e2e/test fixture values in a test-runner config", () => {
    expect(
      detect({
        id: 902,
        name: "playwright webServer test env values",
        path: "playwright.config.ts",
        content: `export default { webServer: { env: {
          STRIPE_SECRET_KEY: "sk_test_e2e_secret_that_is_long_enough",
          BETA_KEY: "e2e_beta_key_that_is_long_enough_123",
        } } };`,
      }),
    ).toEqual([]);
  });

  it.each(manualReviewFixtures)("$id manual review: $name", (fixture) => {
    const findings = expectStructuredEvidence(fixture);
    expect(
      findings.some(
        (finding) =>
          finding.confidence === "low" ||
          (finding.confidence === "medium" && finding.severity !== "critical") ||
          finding.severity === "warning",
      ),
    ).toBe(true);
  });

  it("registers P01 while leaving the remaining detector build honest", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P01-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P01-V2");
  });
});
