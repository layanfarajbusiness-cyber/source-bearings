import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { nextPublicLeakV2Detector } from "@procli/audit/patterns/next-public-leak-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

function makeFile(
  content: string,
  overrides: Partial<ClassifiedFile> = {},
): ClassifiedFile {
  return {
    absolutePath: "/repo/.env.local",
    path: ".env.local",
    fileName: ".env.local",
    content,
    extension: ".env.local",
    roles: [FileRole.CONFIG],
    ...overrides,
  };
}

describe("P02-V2 NEXT_PUBLIC secret leak", () => {
  it("detects a sensitive NEXT_PUBLIC secret name in env files", () => {
    const file = makeFile("NEXT_PUBLIC_OPENAI_KEY=sk-12345678901234567890");

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P02-V2",
      line: 1,
      confidence: "high",
    });
  });

  it("detects a sensitive NEXT_PUBLIC secret name in source usage", () => {
    const file = makeFile(
      "const key = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;",
      {
        absolutePath: "/repo/src/lib/payments.ts",
        path: "src/lib/payments.ts",
        fileName: "payments.ts",
        extension: ".ts",
        roles: [FileRole.SERVICE],
      },
    );

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P02-V2",
      confidence: "high",
    });
  });

  it("does not flag safe public env names", () => {
    const file = makeFile("NEXT_PUBLIC_APP_NAME=Procli");

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag known safe public publishable keys", () => {
    const file = makeFile("NEXT_PUBLIC_SUPABASE_ANON_KEY=public-anon-key");

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag a generic public key name without private evidence", () => {
    const file = makeFile("NEXT_PUBLIC_MAP_KEY=abc123");

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("redacts known secret-looking values in evidence", () => {
    const secret = "sk-123456789012345678901234";
    const file = makeFile(`NEXT_PUBLIC_OPENAI_KEY=${secret}`);

    const [finding] = nextPublicLeakV2Detector.detect(file);

    expect(finding.evidence).toBeDefined();
    expect(finding.evidence).not.toContain(secret);
    expect(finding.evidence).toContain("…");
  });
});

describe("P02-V2 Phase 5 public-secret truth table", () => {
  function makeCodeFile(content: string): ClassifiedFile {
    return {
      absolutePath: "/repo/src/lib/public-config.ts",
      path: "src/lib/public-config.ts",
      fileName: "public-config.ts",
      content,
      extension: ".ts",
      roles: [FileRole.CONFIG],
    };
  }

  it.each([
    ["NEXT_PUBLIC_APP_URL=https://example.com"],
    ["NEXT_PUBLIC_API_URL=https://api.example.com"],
    ["NEXT_PUBLIC_ASSET_URL=https://cdn.example.com"],
    ["NEXT_PUBLIC_SITE_URL=https://example.com"],
    ["NEXT_PUBLIC_MAP_KEY=abc123"],
    ["NEXT_PUBLIC_GOOGLE_MAPS_KEY=browser-restricted-key"],
    ["NEXT_PUBLIC_MAPBOX_KEY=pk.public-mapbox-token"],
    ["NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_public"],
    ["NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_public"],
    ["NEXT_PUBLIC_SUPABASE_ANON_KEY=public-anon-key"],
    ["NEXT_PUBLIC_POSTHOG_KEY=phc_public_project_key"],
    ["NEXT_PUBLIC_ANALYTICS_KEY=analytics-project-id"],
    ["NEXT_PUBLIC_GA_MEASUREMENT_ID=G-XXXXXX"],
    ["NEXT_PUBLIC_GTM_ID=GTM-XXXXXX"],
    ["NEXT_PUBLIC_SENTRY_DSN=https://public@example.ingest.sentry.io/1"],
    ["NEXT_PUBLIC_RECAPTCHA_SITE_KEY=public-site-key"],
    ["NEXT_PUBLIC_FIREBASE_API_KEY=browser-restricted-firebase-key"],
    ["NEXT_PUBLIC_AUTH0_CLIENT_ID=public-client-id"],
    ["NEXT_PUBLIC_COGNITO_CLIENT_ID=public-client-id"],
    ["NEXT_PUBLIC_OPENAI_ORGANIZATION_ID="],
  ])("does not flag a safe browser-visible assignment: %s", (content) => {
    const file = makeFile(content);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it.each([
    ["NEXT_PUBLIC_OPENAI_API_KEY=sk-proj-secret-value"],
    ["NEXT_PUBLIC_ANTHROPIC_API_KEY=sk-ant-secret-value"],
    ["NEXT_PUBLIC_GROQ_API_KEY=gsk_secret_value"],
    ["NEXT_PUBLIC_STRIPE_SECRET_KEY=sk_live_secret_value"],
    ["NEXT_PUBLIC_DATABASE_PASSWORD=super-secret-password"],
    ["NEXT_PUBLIC_DATABASE_URL=postgres://user:password@host/database"],
    ["NEXT_PUBLIC_JWT_SECRET=private-jwt-signing-secret"],
    ["NEXT_PUBLIC_SESSION_SECRET=private-session-secret"],
    ["NEXT_PUBLIC_CLERK_SECRET_KEY=sk_test_secret"],
    ["NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=service-role-secret"],
    ["NEXT_PUBLIC_GITHUB_TOKEN=ghp_secret_token_value"],
    ["NEXT_PUBLIC_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----"],
  ])("flags a clearly private browser-visible assignment: %s", (content) => {
    const file = makeFile(content);
    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P02-V2",
      confidence: "high",
    });
  });

  it("does not flag a generic KEY name without secret evidence", () => {
    const file = makeFile("NEXT_PUBLIC_CUSTOM_KEY=ordinary-public-identifier");

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag empty public boolean signup flags in env examples", () => {
    const file = makeFile(
      [
        "# Source: documenso/documenso",
        "# Commit: db031e2865fe0ef474f1b2df72b34f6518a76d40",
        "# Minimized from .env.example public-config false positive.",
        "NEXT_PUBLIC_DISABLE_EMAIL_PASSWORD_SIGNUP=",
        "NEXT_PUBLIC_DISABLE_GOOGLE_SIGNUP=",
      ].join("\n"),
      {
        absolutePath: "/repo/.env.example",
        path: ".env.example",
        fileName: ".env.example",
        extension: ".env.example",
      },
    );

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag public boolean password flags in source comparisons", () => {
    const file = makeCodeFile(`
      export const disablePasswordSignup =
        process.env.NEXT_PUBLIC_DISABLE_EMAIL_PASSWORD_SIGNUP === "true";
    `);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("flags a generic public key name when its assigned value is a known private credential", () => {
    const file = makeFile(
      "NEXT_PUBLIC_CUSTOM_KEY=sk_live_123456789012345678901234",
    );

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P02-V2",
      confidence: "high",
    });
  });

  it("does not flag safe public environment access through process.env", () => {
    const file = makeCodeFile(`
      export const appUrl = process.env.NEXT_PUBLIC_APP_URL;
      export const mapKey = process.env.NEXT_PUBLIC_MAP_KEY;
      export const stripeKey =
        process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
      export const firebaseKey =
        process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
      export const openaiOrganizationId =
        process.env.NEXT_PUBLIC_OPENAI_ORGANIZATION_ID;
    `);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("flags real private environment access through process.env", () => {
    const file = makeCodeFile(`
      export const openaiKey =
        process.env.NEXT_PUBLIC_OPENAI_API_KEY;
      export const databasePassword =
        process.env.NEXT_PUBLIC_DATABASE_PASSWORD;
    `);

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(2);
    expect(findings.every((finding) => finding.confidence === "high")).toBe(
      true,
    );
  });

  it("does not flag safe public environment access through import.meta.env", () => {
    const file = makeCodeFile(`
      export const appUrl =
        import.meta.env.NEXT_PUBLIC_APP_URL;
      export const siteKey =
        import.meta.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
    `);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag an environment name used only as an object property", () => {
    const file = makeCodeFile(`
      export const documentedNames = {
        publicSecretExample: "NEXT_PUBLIC_OPENAI_API_KEY",
        safePublicKey: "NEXT_PUBLIC_MAP_KEY",
      };
    `);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag a computed environment access when the key cannot be resolved", () => {
    const file = makeCodeFile(`
      export function readPublicConfig(name: string) {
        return process.env[name];
      }
    `);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not classify a safe browser credential as a secret merely because its name ends in KEY", () => {
    const file = makeFile(
      "NEXT_PUBLIC_RECAPTCHA_SITE_KEY=browser-visible-site-key",
    );

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("keeps evidence redacted when value evidence proves the leak", () => {
    const secret = "sk_live_123456789012345678901234";
    const file = makeFile(`NEXT_PUBLIC_CUSTOM_KEY=${secret}`);

    const [finding] = nextPublicLeakV2Detector.detect(file);

    expect(finding).toBeDefined();
    expect(finding.evidence).not.toContain(secret);
  });

  it("registers P02 while leaving the remaining detector build honest", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P02-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P01-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P02-V2");
  });
  it("does not flag intentionally public analytics keys", () => {
    const file = {
      absolutePath: "/repo/src/lib/analytics/public-analytics.ts",
      path: "src/lib/analytics/public-analytics.ts",
      fileName: "public-analytics.ts",
      content: `
        export const analyticsKey = process.env.NEXT_PUBLIC_ANALYTICS_KEY ?? "public-ok";
        export const gaId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID ?? "G-XXXX";
        export const gtmId = process.env.NEXT_PUBLIC_GTM_ID ?? "GTM-XXXX";
      `,
      extension: ".ts",
      roles: [FileRole.CONFIG],
    };

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag public boolean auth and password-policy config flags", () => {
    const file = makeFile(`
      NEXT_PUBLIC_AUTH_ENABLED=true
      NEXT_PUBLIC_PASSWORD_POLICY_ENABLED=true
      NEXT_PUBLIC_REQUIRE_PASSWORD_RESET=false
      NEXT_PUBLIC_ENABLE_PERSONAL_ACCOUNT_DELETION=false
      NEXT_PUBLIC_DEFAULT_THEME_MODE=system
    `);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag public boolean config flags read from source", () => {
    const file = makeCodeFile(`
      export const authConfig = {
        password: process.env.NEXT_PUBLIC_AUTH_ENABLED === "true",
        requirePasswordReset:
          process.env.NEXT_PUBLIC_REQUIRE_PASSWORD_RESET === "true",
        passwordPolicy:
          process.env.NEXT_PUBLIC_PASSWORD_POLICY_ENABLED === "true",
      };
    `);

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("still flags public environment assignments with private-looking key values", () => {
    const file = makeFile(`
      NEXT_PUBLIC_STRIPE_SECRET_KEY=sk_live_secret_value
      NEXT_PUBLIC_OPENAI_API_KEY=sk-proj-secret-value
      NEXT_PUBLIC_CUSTOM_CONFIG=sk_live_123456789012345678901234
    `);

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(3);
    expect(findings.every((finding) => finding.patternId === "P02-V2")).toBe(
      true,
    );
  });

  it("does not flag detector metadata, regexes, or guidance strings", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/security-rules.ts",
      path: "src/lib/security-rules.ts",
      fileName: "security-rules.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export const dangerousSignals = [
          "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
          "NEXT_PUBLIC_OPENAI_SECRET",
        ];

        export const matcher =
          /NEXT_PUBLIC_[A-Z0-9_]*SECRET[A-Z0-9_]*/;

        export const guidance =
          "Never expose NEXT_PUBLIC_DATABASE_PASSWORD";

        export type ExampleEnvName =
          "NEXT_PUBLIC_ADMIN_TOKEN";
      `,
    };

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag environment access written inside a normal string", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/docs.ts",
      path: "src/lib/docs.ts",
      fileName: "docs.ts",
      extension: ".ts",
      roles: [FileRole.UNKNOWN],
      content: `
        export const example =
          "Use process.env.NEXT_PUBLIC_OPENAI_KEY in this example";
      `,
    };

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });

  it("detects bracket environment-variable access through AST", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/client-config.ts",
      path: "src/lib/client-config.ts",
      fileName: "client-config.ts",
      extension: ".ts",
      roles: [FileRole.CONFIG],
      content: `
        export const key =
          process.env["NEXT_PUBLIC_OPENAI_KEY"];
      `,
    };

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P02-V2",
      confidence: "high",
      line: 3,
    });
  });

  it("detects destructured sensitive public environment names", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/client-config.ts",
      path: "src/lib/client-config.ts",
      fileName: "client-config.ts",
      extension: ".ts",
      roles: [FileRole.CONFIG],
      content: `
        const {
          NEXT_PUBLIC_DATABASE_PASSWORD,
        } = process.env;
      `,
    };

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P02-V2",
      confidence: "high",
    });
  });

  it("detects import.meta.env public secret access", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/client-config.ts",
      path: "src/lib/client-config.ts",
      fileName: "client-config.ts",
      extension: ".ts",
      roles: [FileRole.CONFIG],
      content: `
        export const secret =
          import.meta.env.NEXT_PUBLIC_ADMIN_TOKEN;
      `,
    };

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P02-V2",
      confidence: "high",
    });
  });

  it("does not use broad source-text fallback for malformed examples", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/example.ts",
      path: "src/lib/example.ts",
      fileName: "example.ts",
      extension: ".ts",
      roles: [FileRole.UNKNOWN],
      content: `
        const guidance =
          "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY";
      `,
    };

    expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
  });
});

type Pack008ProjectFile = {
  path: string;
  content: string;
  roles?: FileRole[];
};

type Pack008Fixture = Pack008ProjectFile & {
  name: string;
  extraFiles?: Pack008ProjectFile[];
};

function fileNameForPack008Path(path: string): string {
  return path.split("/").at(-1) ?? path;
}

function extensionForPack008Path(path: string): string {
  const fileName = fileNameForPack008Path(path);

  if (fileName.startsWith(".env")) {
    return fileName;
  }

  const dotIndex = fileName.lastIndexOf(".");

  return dotIndex >= 0 ? fileName.slice(dotIndex) : "";
}

function defaultPack008Roles(path: string, content: string): FileRole[] {
  const fileName = fileNameForPack008Path(path);

  if (/(?:^|\/)(?:middleware|proxy)\.[cm]?[jt]s$/i.test(path)) {
    return [FileRole.MIDDLEWARE];
  }

  if (
    fileName.startsWith(".env") ||
    /(?:^|\/)(?:package\.json|next\.config\.[cm]?[jt]s|vite\.config\.[cm]?[jt]s|scripts?\/)/i.test(path)
  ) {
    return [FileRole.CONFIG];
  }

  if (/(?:^|\/)api\/|\/route\.[cm]?[jt]sx?$/i.test(path)) {
    return [FileRole.API_ROUTE];
  }

  if (/^\s*["']use client["'];?/m.test(content) || /\.(?:tsx|jsx)$/i.test(path)) {
    return [FileRole.COMPONENT];
  }

  return [FileRole.UNKNOWN];
}

function makePack008File(fixture: Pack008ProjectFile): ClassifiedFile {
  const fileName = fileNameForPack008Path(fixture.path);

  return {
    absolutePath: `/workspace/${fixture.path}`,
    path: fixture.path,
    fileName,
    content: fixture.content,
    extension: extensionForPack008Path(fixture.path),
    roles: fixture.roles ?? defaultPack008Roles(fixture.path, fixture.content),
  };
}

function detectPack008Fixture(fixture: Pack008Fixture) {
  const file = makePack008File(fixture);
  const projectFiles = [
    file,
    ...(fixture.extraFiles ?? []).map((extraFile) => makePack008File(extraFile)),
  ];

  return nextPublicLeakV2Detector.detect(file, projectFiles);
}

function expectPack008FindingShape(finding: { evidence?: string }) {
  expect(finding.evidence).toContain(
    "ruleId: SEC-DATA-PUBLIC-EXPOSURE-001",
  );
  expect(finding.evidence).toContain("title:");
  expect(finding.evidence).toContain("surface:");
  expect(finding.evidence).toContain("surfaceType:");
  expect(finding.evidence).toContain("exposureType:");
  expect(finding.evidence).toContain("sensitiveSignal:");
  expect(finding.evidence).toContain("problem:");
  expect(finding.evidence).toContain("evidence:");
  expect(finding.evidence).toContain("severity:");
  expect(finding.evidence).toContain("confidence:");
  expect(finding.evidence).toContain("recommendation:");
}

const pack008PositiveFixtures: Pack008Fixture[] = [
  {
    name: "001 public .env with database URL",
    path: "public/.env",
    content: "DATABASE_URL=postgres://app:password@db/internal",
  },
  {
    name: "002 public production env with payment secret",
    path: "public/.env.production",
    content: "STRIPE_SECRET_KEY=sk_live_pack008_secret_value",
  },
  {
    name: "003 public npmrc registry token",
    path: "apps/web/public/.npmrc",
    content: "//registry.example/:_authToken=ghp_pack008secretvalue",
  },
  {
    name: "004 public service account JSON",
    path: "public/service-account.json",
    content:
      '{"type":"service_account","private_key":"-----BEGIN PRIVATE KEY-----\\nredacted\\n-----END PRIVATE KEY-----"}',
  },
  {
    name: "005 public private key PEM",
    path: "public/private-key.pem",
    content:
      "-----BEGIN PRIVATE KEY-----\nredacted\n-----END PRIVATE KEY-----",
  },
  {
    name: "006 public SQL dump",
    path: "public/db/export.sql",
    content: "CREATE TABLE users (id text, password text);",
  },
  {
    name: "007 public users export",
    path: "public/data/users.json",
    content: '{"users":[{"userId":"placeholder","privateSettings":true}]}',
  },
  {
    name: "008 public scan findings report",
    path: "public/reports/scan-findings.json",
    content: '{"scan":"completed","finding":"private vulnerability detail"}',
  },
  {
    name: "009 public error log with headers",
    path: "public/logs/error.log",
    content: "Error: failed\n at handler (/srv/app)\nauthorization: Bearer token",
  },
  {
    name: "010 public backup archive with billing data",
    path: "public/backups/customer-data.zip",
    content: "customer billing records archive",
  },
  {
    name: "011 public secrets config file",
    path: "public/config/secrets.json",
    content: '{"api_key":"sk_live_pack008_secret_value"}',
  },
  {
    name: "012 static internal config",
    path: "static/internal-config.json",
    content: '{"internalApi":"/api/internal","provider":"payment"}',
  },
  {
    name: "013 assets sqlite database",
    path: "assets/export.sqlite",
    content: "",
  },
  {
    name: "014 public uploaded private report",
    path: "www/upload/private-report.json",
    content: '{"report":"private","ownerId":"placeholder"}',
  },
  {
    name: "015 dist server config",
    path: "dist/server-config.json",
    content: '{"serverConfig":{"adminEndpoint":"/api/admin"}}',
  },
  {
    name: "016 build private artifact report",
    path: "build/artifact-report.json",
    content: '{"report":"private","tenant":"placeholder"}',
  },
  {
    name: "017 out diagnostics with cookies",
    path: "out/diagnostics.json",
    content: '{"headers":{"cookie":"session=private"},"debug":true}',
  },
  {
    name: "018 app public kubeconfig",
    path: "apps/web/public/kubeconfig",
    content: "users:\n- token: private-token",
  },
  {
    name: "019 package public netrc",
    path: "packages/site/public/.netrc",
    content: "machine api.example login deploy password private-password",
  },
  {
    name: "020 public source map with server env source",
    path: "public/source/app.js.map",
    content:
      '{"version":3,"sources":["src/server/db.ts"],"sourcesContent":["const key = process.env.SECRET_KEY"]}',
  },
  {
    name: "021 dist source map with sourcesContent",
    path: "dist/assets/admin.js.map",
    content:
      '{"version":3,"sources":["src/server/admin.ts"],"sourcesContent":["export const adminRoutes = []"]}',
  },
  {
    name: "022 public source map with private key reference",
    path: "public/app.js.map",
    content: '{"version":3,"sources":[".env"],"mappings":"","x":"PRIVATE_KEY"}',
  },
  {
    name: "023 Next config enables production browser source maps",
    path: "next.config.js",
    content: "module.exports = { productionBrowserSourceMaps: true };",
  },
  {
    name: "024 Vite config enables production source maps",
    path: "vite.config.ts",
    content: "export default { build: { sourcemap: true } };",
  },
  {
    name: "025 package script copies env into public",
    path: "package.json",
    content: '{"scripts":{"build":"cp .env public/.env && next build"}}',
  },
  {
    name: "026 copy script moves secrets config into dist",
    path: "scripts/copy.js",
    content:
      'copyFileSync("config/secrets.json", "dist/secrets.json");',
  },
  {
    name: "027 deploy script moves npmrc into public",
    path: "scripts/deploy.ts",
    content: 'cpSync(".npmrc", "public/.npmrc");',
  },
  {
    name: "028 build script moves database dump into assets",
    path: "scripts/build.js",
    content: 'copy("backup.sql", "assets/backup.sql");',
  },
  {
    name: "029 public database URL env assignment",
    path: ".env.local",
    content: "NEXT_PUBLIC_DATABASE_URL=postgres://app:password@db/internal",
  },
  {
    name: "030 Vite payment secret env assignment",
    path: ".env",
    content: "VITE_STRIPE_SECRET_KEY=sk_live_pack008_secret_value",
  },
  {
    name: "031 React admin token env assignment",
    path: ".env",
    content: "REACT_APP_ADMIN_TOKEN=private-token",
  },
  {
    name: "032 public service role env assignment",
    path: ".env",
    content: "PUBLIC_SERVICE_ROLE_KEY=service-role-secret",
  },
  {
    name: "033 Nuxt public private key env assignment",
    path: ".env",
    content: "NUXT_PUBLIC_PRIVATE_KEY=-----BEGIN PRIVATE KEY-----",
  },
  {
    name: "034 Astro public JWT secret env assignment",
    path: ".env",
    content: "ASTRO_PUBLIC_JWT_SECRET=private-jwt-signing-secret",
  },
  {
    name: "035 Expo public provider token env assignment",
    path: ".env",
    content: "EXPO_PUBLIC_GITHUB_TOKEN=ghp_pack008secretvalue",
  },
  {
    name: "036 process env public OpenAI key access",
    path: "src/lib/client-config.ts",
    roles: [FileRole.CONFIG],
    content: "export const key = process.env.NEXT_PUBLIC_OPENAI_KEY;",
  },
  {
    name: "037 import meta public database URL access",
    path: "src/lib/client-config.ts",
    roles: [FileRole.CONFIG],
    content: "export const db = import.meta.env.VITE_DATABASE_URL;",
  },
  {
    name: "038 destructured public admin token",
    path: "src/lib/client-config.ts",
    roles: [FileRole.CONFIG],
    content: "const { PUBLIC_ADMIN_TOKEN } = process.env;",
  },
  {
    name: "039 bracket access to public client secret",
    path: "src/lib/client-config.ts",
    roles: [FileRole.CONFIG],
    content: 'export const secret = import.meta.env["PUBLIC_CLIENT_SECRET"];',
  },
  {
    name: "040 browser runtime config with payment secret",
    path: "src/app/layout.tsx",
    roles: [FileRole.PAGE],
    content:
      'window.__CONFIG__ = { STRIPE_SECRET: "sk_live_pack008_secret_value" };',
  },
  {
    name: "041 browser runtime config spreads process env",
    path: "src/app/layout.tsx",
    roles: [FileRole.PAGE],
    content: "window.__ENV__ = { ...process.env };",
  },
  {
    name: "042 inline browser script embeds process env",
    path: "public/index.html",
    content: "<script>window.__ENV__ = process.env;</script>",
  },
  {
    name: "043 public env API returns process env",
    path: "src/app/api/env/route.ts",
    content: "export function GET() { return Response.json(process.env); }",
  },
  {
    name: "044 public debug API returns headers and cookies",
    path: "src/app/api/debug/route.ts",
    content:
      "export function GET(request) { return Response.json({ headers: request.headers, cookies: cookies() }); }",
  },
  {
    name: "045 public config API returns server config",
    path: "src/app/api/config/route.ts",
    content:
      "export function GET() { return Response.json(serverConfig); }",
  },
  {
    name: "046 public status API returns stack trace",
    path: "src/app/api/status/route.ts",
    content:
      "export function GET() { return Response.json({ stack: err.stack }); }",
  },
  {
    name: "047 share API accepts token without verification",
    path: "src/app/api/share/report/route.ts",
    content:
      'export function GET(request) { const token = request.nextUrl.searchParams.get("token"); return Response.json(privateReport); }',
  },
  {
    name: "048 download API streams private report",
    path: "src/app/api/download/report/route.ts",
    content:
      'export function GET() { return createReadStream("reports/private-report.pdf"); }',
  },
  {
    name: "049 reports API returns scan findings",
    path: "src/app/api/reports/route.ts",
    content:
      "export function GET() { return Response.json({ scanFindings }); }",
  },
  {
    name: "050 debug API middleware matcher misses route",
    path: "src/app/api/debug/route.ts",
    content:
      "export function GET() { return Response.json(serverConfig); }",
    extraFiles: [
      {
        path: "src/middleware.ts",
        content:
          'export function middleware(request) { requireAuth(request); }\nexport const config = { matcher: ["/dashboard/:path*"] };',
        roles: [FileRole.MIDDLEWARE],
      },
    ],
  },
  {
    name: "051 client component imports server admin config",
    path: "src/components/PublicWidget.tsx",
    roles: [FileRole.COMPONENT],
    content: '"use client";\nimport { adminConfig } from "../server/admin-config";',
  },
  {
    name: "052 client component imports resolved server env module",
    path: "src/components/PublicWidget.tsx",
    roles: [FileRole.COMPONENT],
    content: '"use client";\nimport { serverConfig } from "../lib/server-config";',
    extraFiles: [
      {
        path: "src/lib/server-config.ts",
        content: "export const serverConfig = process.env.DATABASE_URL;",
        roles: [FileRole.CONFIG],
      },
    ],
  },
  {
    name: "053 public bundle contains server config",
    path: "public/assets/app.js",
    content: "const serverConfig = { adminRoutes: ['/api/admin'] };",
  },
  {
    name: "054 dist client bundle references secret env",
    path: "dist/client.js",
    content: "console.log(process.env.SECRET_KEY);",
  },
  {
    name: "055 public bundle source map comment with secret env",
    path: "public/app.js",
    content: "console.log(process.env.SECRET_KEY);\n//# sourceMappingURL=app.js.map",
  },
  {
    name: "056 internal diagnostics API returns private config",
    path: "src/app/api/internal/diagnostics/route.ts",
    content:
      "export function GET() { return Response.json({ config: privateConfig }); }",
  },
  {
    name: "057 settings API returns private settings",
    path: "src/app/api/settings/route.ts",
    content:
      "export function GET() { return Response.json({ privateSettings }); }",
  },
  {
    name: "058 public private settings YAML",
    path: "public/private/settings.yml",
    content: "api_key: sk_live_pack008_secret_value",
  },
  {
    name: "059 public billing export",
    path: "public/data/billing-export.json",
    content: '{"billing":[{"invoice":"private"}]}',
  },
  {
    name: "060 public artifact zip with findings",
    path: "out/artifact.zip",
    content: "scan finding report archive",
  },
];

const pack008NegativeFixtures: Pack008Fixture[] = [
  {
    name: "061 public image asset",
    path: "public/logo.png",
    content: "",
  },
  {
    name: "062 public stylesheet asset",
    path: "public/app.css",
    content: ":root { color-scheme: light; }",
  },
  {
    name: "063 robots file",
    path: "public/robots.txt",
    content: "User-agent: *\nAllow: /",
  },
  {
    name: "064 sitemap file",
    path: "public/sitemap.xml",
    content: "<urlset></urlset>",
  },
  {
    name: "065 manifest file",
    path: "public/manifest.json",
    content: '{"name":"App","start_url":"/"}',
  },
  {
    name: "066 env example placeholder",
    path: "public/.env.example",
    content: "DATABASE_URL=your_database_url",
  },
  {
    name: "067 env sample placeholder",
    path: "public/.env.sample",
    content: "API_KEY=placeholder",
  },
  {
    name: "068 env template placeholder",
    path: "public/.env.template",
    content: "STRIPE_SECRET_KEY=<stripe_secret_key>",
  },
  {
    name: "069 env schema placeholder",
    path: "public/.env.schema",
    content: "DATABASE_URL=${DATABASE_URL}",
  },
  {
    name: "070 docs mention public env secret",
    path: "docs/public-exposure.md",
    content: "Do not expose NEXT_PUBLIC_DATABASE_PASSWORD.",
  },
  {
    name: "071 test fixture mentions public env secret",
    path: "tests/public-exposure.test.ts",
    content: 'const example = "process.env.NEXT_PUBLIC_OPENAI_KEY";',
  },
  {
    name: "072 root examples tree stays quiet",
    path: "examples/public-env-example.ts",
    content: "export const key = process.env.NEXT_PUBLIC_OPENAI_KEY;",
  },
  {
    name: "073 generated file stays quiet",
    path: "src/generated/public-env.ts",
    content: "export const key = process.env.NEXT_PUBLIC_OPENAI_KEY;",
  },
  {
    name: "074 migration file stays quiet",
    path: "prisma/migrations/001_public_env.ts",
    content: "export const key = process.env.NEXT_PUBLIC_OPENAI_KEY;",
  },
  {
    name: "075 seed file stays quiet",
    path: "db/seeds/public-env.ts",
    content: "export const key = process.env.NEXT_PUBLIC_OPENAI_KEY;",
  },
  {
    name: "076 public site config with safe values",
    path: "public/site.json",
    content: '{"publicApiUrl":"https://api.example.test","version":"1.0.0"}',
  },
  {
    name: "077 public product catalog",
    path: "public/catalog/products.json",
    content: '{"products":[{"slug":"starter","description":"public"}]}',
  },
  {
    name: "078 safe next public app URL",
    path: ".env",
    content: "NEXT_PUBLIC_APP_URL=https://app.example.test",
  },
  {
    name: "079 safe Vite API URL",
    path: ".env",
    content: "VITE_API_URL=https://api.example.test",
  },
  {
    name: "080 safe publishable payment key",
    path: ".env",
    content: "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_public",
  },
  {
    name: "081 safe process env app URL",
    path: "src/lib/public-config.ts",
    roles: [FileRole.CONFIG],
    content: "export const appUrl = process.env.NEXT_PUBLIC_APP_URL;",
  },
  {
    name: "082 safe import meta site key",
    path: "src/lib/public-config.ts",
    roles: [FileRole.CONFIG],
    content: "export const siteKey = import.meta.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;",
  },
  {
    name: "083 dangerous text in string only",
    path: "src/lib/copy.ts",
    content: 'export const text = "NEXT_PUBLIC_DATABASE_PASSWORD";',
  },
  {
    name: "084 public health route",
    path: "src/app/api/health/route.ts",
    content: "export function GET() { return Response.json({ ok: true }); }",
  },
  {
    name: "085 public version route",
    path: "src/app/api/status/route.ts",
    content:
      'export function GET() { return Response.json({ version: "1.0.0" }); }',
  },
  {
    name: "086 config route with safe allowlist",
    path: "src/app/api/config/route.ts",
    content:
      "export function GET() { return Response.json({ publicApiUrl, version }); }",
  },
  {
    name: "087 debug route with requireAuth before config",
    path: "src/app/api/debug/route.ts",
    content:
      "export function GET() { requireAuth(); return Response.json(serverConfig); }",
  },
  {
    name: "088 env route with requireAdmin before process env",
    path: "src/app/api/env/route.ts",
    content:
      "export function GET() { requireAdmin(); return Response.json(process.env); }",
  },
  {
    name: "089 middleware matcher covers debug route",
    path: "src/app/api/debug/route.ts",
    content:
      "export function GET() { return Response.json(serverConfig); }",
    extraFiles: [
      {
        path: "src/middleware.ts",
        content:
          'export function middleware(request) { requireAuth(request); }\nexport const config = { matcher: ["/api/debug/:path*"] };',
        roles: [FileRole.MIDDLEWARE],
      },
    ],
  },
  {
    name: "090 share token verified before response",
    path: "src/app/api/share/report/route.ts",
    content:
      'export function GET(request) { const token = request.nextUrl.searchParams.get("token"); verifyShareToken(token); return Response.json(privateReport); }',
  },
  {
    name: "091 public report flag checked before response",
    path: "src/app/api/reports/route.ts",
    content:
      "export function GET() { const report = { isPublic: true }; return Response.json(privateReport); }",
  },
  {
    name: "092 source map without source content",
    path: "public/assets/app.js.map",
    content: '{"version":3,"sources":["src/client/app.ts"],"mappings":""}',
  },
  {
    name: "093 next config disables source maps",
    path: "next.config.js",
    content: "module.exports = { productionBrowserSourceMaps: false };",
  },
  {
    name: "094 Vite config disables source maps",
    path: "vite.config.ts",
    content: "export default { build: { sourcemap: false } };",
  },
  {
    name: "095 package script copies env example only",
    path: "package.json",
    content: '{"scripts":{"setup":"cp .env.example public/.env.example"}}',
  },
  {
    name: "096 public README stays documentation-only",
    path: "public/README.md",
    content: "Example only: STRIPE_SECRET_KEY=sk_live_documentation_value",
  },
  {
    name: "097 client imports public config module",
    path: "src/components/SafeWidget.tsx",
    roles: [FileRole.COMPONENT],
    content: '"use client";\nimport { publicConfig } from "../config/public-config";',
  },
  {
    name: "098 private API path outside public exposure route",
    path: "src/app/api/private/route.ts",
    content:
      "export function GET() { requireAuth(); return Response.json({ session }); }",
  },
  {
    name: "099 public build info without private data",
    path: "public/data/build-info.json",
    content: '{"build":"abc123","version":"1.0.0"}',
  },
  {
    name: "100 private source map outside public output",
    path: "server/sourcemaps/app.js.map",
    content: '{"version":3,"sources":["src/server/db.ts"],"mappings":""}',
  },
  {
    name: "100a server page imports server auth package",
    path: "src/app/dashboard/page.tsx",
    roles: [FileRole.PAGE],
    content:
      'import { auth } from "@clerk/nextjs/server";\nexport default async function Page() { const session = auth(); return <main />; }',
  },
];

const pack008ManualReviewFixtures: Pack008Fixture[] = [
  {
    name: "101 public source map references internal path only",
    path: "public/assets/app.js.map",
    content: '{"version":3,"sources":["src/server/db.ts"],"mappings":""}',
  },
  {
    name: "102 public internal placeholder file",
    path: "public/internal-placeholder.json",
    content: '{"placeholder":true}',
  },
  {
    name: "103 empty public backup archive",
    path: "public/backup.zip",
    content: "",
  },
  {
    name: "104 placeholder value in public database env",
    path: ".env.local",
    content: "NEXT_PUBLIC_DATABASE_URL=your_database_url",
  },
  {
    name: "105 unresolved build config directory copy",
    path: "scripts/build.js",
    content: 'copy("config", "public/config");',
  },
  {
    name: "106 unresolved debug guard before config response",
    path: "src/app/api/debug/route.ts",
    content:
      "export function GET(request) { checkDebugAccess(request); return Response.json(serverConfig); }",
  },
  {
    name: "107 unresolved share access helper before report response",
    path: "src/app/api/share/report/route.ts",
    content:
      'export function GET(request) { const token = request.nextUrl.searchParams.get("token"); checkShareAccess(token); return Response.json(privateReport); }',
  },
  {
    name: "108 public private-looking empty JSON",
    path: "public/private-empty.json",
    content: "{}",
  },
  {
    name: "109 public source map references auth path only",
    path: "public/app.js.map",
    content: '{"version":3,"sources":["server/auth.ts"],"mappings":""}',
  },
  {
    name: "110 public admin routes placeholder",
    path: "public/admin-routes.json",
    content: "[]",
  },
];

describe("P02-V2 Rule Accuracy Pack 008 public asset and client exposure contract", () => {
  it.each(pack008PositiveFixtures.map((fixture) => [fixture.name, fixture] as const))(
    "flags positive fixture %s",
    (_name, fixture) => {
      const findings = detectPack008Fixture(fixture);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings.some((finding) => finding.status === "found")).toBe(true);
      expectPack008FindingShape(findings[0]);
    },
  );

  it.each(pack008NegativeFixtures.map((fixture) => [fixture.name, fixture] as const))(
    "stays quiet for negative fixture %s",
    (_name, fixture) => {
      expect(detectPack008Fixture(fixture)).toEqual([]);
    },
  );

  it.each(
    pack008ManualReviewFixtures.map((fixture) => [fixture.name, fixture] as const),
  )("marks manual-review fixture %s as low confidence", (_name, fixture) => {
    const findings = detectPack008Fixture(fixture);

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.some((finding) => finding.status === "low_confidence")).toBe(
      true,
    );
    expectPack008FindingShape(findings[0]);
  });
});
