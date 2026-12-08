/**
 * Excerpt safety.
 *
 * `safeExcerpt` sits between a repository and every place source text is shown:
 * a finding, a system-model claim, an export a buyer downloads. Its failure mode
 * is a credential in a report, so these tests are written from the attacker's
 * side — each case is a shape a secret is actually written in.
 */
import { describe, expect, test } from "vitest";

import { redactKnownSecrets, redactSecret, safeExcerpt } from "@procli/shared/redaction";

describe("safeExcerpt", () => {
  test("masks a provider key whose shape identifies the issuer", () => {
    const result = safeExcerpt(
      "const key = 'sk_live_51H8xQ2AbCdEfGhIjKlMnOpQrStUvWxYz';",
    );

    expect(result.text).not.toContain("sk_live_51H8xQ2AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(result.limitationCodes).toContain("EXCERPT_REDACTED_CREDENTIAL");
  });

  test("masks a value assigned to a sensitive-looking name", () => {
    const result = safeExcerpt("const apiKey = 'not-a-known-provider-shape';");

    expect(result.text).toContain("[REDACTED]");
    expect(result.text).not.toContain("not-a-known-provider-shape");
  });

  test("masks the same shape in object and env styles", () => {
    for (const source of [
      "{ clientSecret: 'abcdefghijklmnop' }",
      'DATABASE_PASSWORD="hunter2hunter2"',
      "const token = `ghs_someopaquevalue`",
    ]) {
      const result = safeExcerpt(source);
      expect(result.text).toContain("[REDACTED]");
    }
  });

  test("withholds a private key block entirely", () => {
    const result = safeExcerpt("-----BEGIN RSA PRIVATE KEY-----\nMIIEow==\n");

    // No prefix of key material is safer than another, so there is no excerpt
    // at all rather than a truncated one.
    expect(result.text).toBeUndefined();
    expect(result.limitationCodes).toContain("EXCERPT_WITHHELD_KEY_MATERIAL");
  });

  test("masks a JWT", () => {
    const result = safeExcerpt(
      "res.setHeader('x', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NX0.dBjftJeZ4CVPmB92K27u')",
    );

    expect(result.text).not.toContain("eyJhbGciOiJIUzI1NiJ9");
  });

  test("masks a long high-entropy run", () => {
    const result = safeExcerpt(`const v = "${"A1b2C3d4".repeat(6)}";`);

    expect(result.limitationCodes).toContain("EXCERPT_REDACTED_HIGH_ENTROPY");
  });

  test("leaves ordinary code readable", () => {
    const result = safeExcerpt("export async function createOrder(input: OrderInput) {");

    expect(result.text).toBe("export async function createOrder(input: OrderInput) {");
    expect(result.limitationCodes).toEqual([]);
  });

  test("strips angle brackets so an excerpt cannot become markup", () => {
    const result = safeExcerpt("return <img src=x onerror=alert(1) />;");

    expect(result.text).not.toContain("<");
    expect(result.text).not.toContain(">");
  });

  test("truncates and says so", () => {
    // Ordinary prose rather than a repeated character: a long unbroken run is
    // masked as high-entropy first, and would never reach the length cap.
    const result = safeExcerpt("const total = subtotal + tax; ".repeat(20));

    expect(result.text?.length).toBeLessThanOrEqual(301);
    expect(result.limitationCodes).toContain("EXCERPT_TRUNCATED");
  });
});

describe("redactSecret", () => {
  test("keeps enough of a long value to match against a rotation", () => {
    expect(redactSecret("sk_live_abcdefghijklmnop")).toBe("sk_liv…mnop");
  });

  test("reveals nothing of a short value", () => {
    expect(redactSecret("short")).toBe("[REDACTED]");
  });
});

describe("redactKnownSecrets", () => {
  test("masks an AWS access key id", () => {
    expect(redactKnownSecrets("AKIAIOSFODNN7EXAMPLE")).not.toContain("AKIAIOSFODNN7EXAMPLE");
  });

  test("masks a database connection string", () => {
    const result = redactKnownSecrets("postgres://user:pass@host:5432/db");
    expect(result).not.toContain("user:pass");
  });
});
