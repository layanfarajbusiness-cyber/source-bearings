import { describe, expect, test } from "vitest";

import { secretInSourceV2Detector } from "@procli/audit/patterns/secret-in-source-v2";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

function makeFile(
  content: string,
  path = "src/app/api/example/route.ts",
  roles: FileRole[] = [FileRole.API_ROUTE],
): ClassifiedFile {
  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName: path.split("/").at(-1) ?? "route.ts",
    content,
    extension: path.endsWith(".tsx") ? ".tsx" : ".ts",
    roles,
  };
}

function findingsFor(content: string, path?: string, roles?: FileRole[]) {
  return secretInSourceV2Detector.detect(makeFile(content, path, roles));
}

describe("P01-V2 public-name and confidentiality regressions", () => {
  test("ignores a generic value assigned to camelCase publicApiKey", () => {
    const findings = findingsFor(
      `
const publicApiKey =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";
`,
      "src/app/api/public-values/route.ts",
    );

    expect(findings).toHaveLength(0);
  });

  test("ignores generic values assigned to supported public naming styles", () => {
    const cases = [
      'const publishableKey = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";',
      'const public_api_key = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";',
      'const PUBLIC_API_KEY = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";',
      'const anonKey = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";',
      'const clientId = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";',
    ];

    for (const source of cases) {
      expect(findingsFor(source)).toHaveLength(0);
    }
  });

  test("still detects a recognized private credential under a public name", () => {
    const findings = findingsFor(
      'const publicApiKey = "sk_live_123456789012345678901234567890";',
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.confidence).toBe("high");
  });

  test("never exposes a generic detected secret through detector evidence", () => {
    const secret = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";

    const findings = findingsFor(`const internalApiKey = "${secret}";`);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).not.toContain(secret);
    expect(findings[0]?.evidence).toContain("…");
  });
});

describe("P01-V2 adversarial certification contract", () => {
  test("scans a runtime API feature folder named example", () => {
    const findings = findingsFor(
      'const secret = "sk_live_123456789012345678901234567890";',
      "src/app/api/example/route.ts",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.confidence).toBe("high");
  });

  test("scans a nested runtime feature folder named examples", () => {
    const findings = findingsFor(
      'const secret = "sk_live_123456789012345678901234567890";',
      "src/features/examples/payment-service.ts",
      [FileRole.SERVICE],
    );

    expect(findings).toHaveLength(1);
  });

  test("ignores a project-root examples fixture", () => {
    const findings = findingsFor(
      'const secret = "sk_live_123456789012345678901234567890";',
      "examples/provider-demo.ts",
      [FileRole.SERVICE],
    );

    expect(findings).toHaveLength(0);
  });

  test("ignores a project-root documentation source example", () => {
    const findings = findingsFor(
      'const secret = "sk_live_123456789012345678901234567890";',
      "docs/snippets/provider-example.ts",
      [FileRole.SERVICE],
    );

    expect(findings).toHaveLength(0);
  });

  test("detects known provider secrets", () => {
    const cases = [
      'const value = "sk_live_123456789012345678901234567890";',
      'const value = "sk-abcdefghijklmnopqrstuvwxyz1234567890ABCD";',
      'const value = "gsk_abcdefghijklmnopqrstuvwxyz1234567890ABCD";',
      'const value = "ghp_123456789012345678901234567890123456";',
      'const value = "AKIA1234567890123456";',
    ];

    for (const source of cases) {
      const findings = findingsFor(source);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]?.confidence).toBe("high");
    }
  });

  test("detects credential-bearing database URLs", () => {
    const findings = findingsFor(`
const postgresUrl =
  "postgres://admin:SuperSecretPassword@db.example.com:5432/app";

const mongoUrl =
  "mongodb+srv://admin:SuperSecretPassword@cluster.example.net/app";
`);

    expect(findings).toHaveLength(2);
  });

  test("detects multiline generic secret assignments", () => {
    const findings = findingsFor(`
const internalApiKey =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";

const serviceCredential =
  "ZYXWVUTSRQPONMLKJIHGFEDCBA9876543210abcd";
`);

    expect(findings).toHaveLength(2);
    expect(findings.every((finding) => finding.confidence === "medium")).toBe(
      true,
    );
  });

  test("detects generic secret assignments in ordinary source files", () => {
    const findings = findingsFor(
      `
export const secret =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMN123456";
`,
      "src/lib/config.ts",
      [FileRole.UNKNOWN],
    );

    expect(findings.length).toBeGreaterThan(0);
  });

  test("ignores comment and documentation examples", () => {
    const findings = findingsFor(`
/**
 * Example only:
 * const stripeSecret =
 *   "sk_live_123456789012345678901234567890";
 */

// Example token:
// sk-abcdefghijklmnopqrstuvwxyz1234567890ABCD

export function healthy(): boolean {
  return true;
}
`);

    expect(findings).toHaveLength(0);
  });

  test("ignores environment-variable references", () => {
    const findings = findingsFor(`
const stripeSecret = process.env.STRIPE_SECRET_KEY;
const openAiSecret = import.meta.env.OPENAI_API_KEY;
`);

    expect(findings).toHaveLength(0);
  });

  test("does not let an environment reference suppress a separate secret", () => {
    const findings = findingsFor(`
const safeValue = process.env.PUBLIC_BASE_URL;

const hardcodedSecret =
  "sk_live_123456789012345678901234567890";
`);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.confidence).toBe("high");
  });

  test("ignores obvious placeholders", () => {
    const findings = findingsFor(`
const stripeSecret = "sk_live_your_key_here";
const apiKey = "replace_me_with_real_api_key";
const password = "change-me";
`);

    expect(findings).toHaveLength(0);
  });

  test("ignores explicitly publishable values", () => {
    const findings = findingsFor(`
const publishableKey =
  "pk_live_123456789012345678901234567890";
`);

    expect(findings).toHaveLength(0);
  });

  test("detects common provider token formats", () => {
    const cases = [
      'const sendgridApiKey = "SG.1234567890123456789012.abcdefghijklmnopqrstuvwxyz1234567890123456789";',
      'const slackToken = "xoxb-123456789012-123456789012-abcdefghijklmnopqrstuvwxyz";',
      'const npmToken = "npm_123456789012345678901234567890123456";',
      'const gitlabToken = "glpat-12345678901234567890";',
    ];

    for (const source of cases) {
      expect(findingsFor(source).length).toBeGreaterThan(0);
    }
  });

  test("detects private key material", () => {
    const findings = findingsFor(`
const privateKey = \`
-----BEGIN PRIVATE KEY-----
MIIEvQIBADANBgkqhkiG9w0BAQEFAASC
-----END PRIVATE KEY-----
\`;
`);

    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.confidence).toBe("high");
  });

  test("keeps useful source context after redacting a known secret", () => {
    const secret = "sk_live_123456789012345678901234567890";

    const findings = findingsFor(
      `export const stripeSecret = "${secret}";`,
      "src/lib/secrets.ts",
      [FileRole.SERVICE],
    );

    expect(findings).toHaveLength(1);

    const evidence = findings[0]?.evidence ?? "";

    expect(evidence).not.toContain(secret);
    expect(evidence.length).toBeGreaterThan(20);
    expect(evidence).toContain("stripeSecret");
    expect(evidence).toContain("…");
  });

  test("redacts detected values from evidence", () => {
    const secret = "sk_live_123456789012345678901234567890";

    const findings = findingsFor(`const secret = "${secret}";`);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).not.toContain(secret);
  });

  test("documents adjacent literal concatenation as current boundary", () => {
    const findings = findingsFor(`
const internalApiKey =
  "abcdefghijklmnopqrstuvwxyz" +
  "ABCDEFGHIJKLMN123456";
`);

    // This assertion intentionally defines the desired static-analysis
    // capability. It should fail until adjacent literal folding is added.
    expect(findings.length).toBeGreaterThan(0);
  });

  test("does not claim to resolve arbitrary variable construction", () => {
    const findings = findingsFor(`
const prefix = "sk_live_";
const suffix = getSecretSuffix();
const stripeSecret = prefix + suffix;
`);

    expect(findings).toHaveLength(0);
  });
});
