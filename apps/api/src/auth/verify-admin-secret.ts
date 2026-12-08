import { createHash, timingSafeEqual } from "node:crypto";

export function getSingleHeaderValue(
  headerValue: string | string[] | undefined,
): string | undefined {
  return Array.isArray(headerValue) ? headerValue[0] : headerValue;
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftDigest = createHash("sha256").update(left, "utf8").digest();
  const rightDigest = createHash("sha256").update(right, "utf8").digest();

  return timingSafeEqual(leftDigest, rightDigest);
}

function verifySharedSecret(input: {
  received: string | string[] | undefined;
  expected: string | undefined;
  missingMessage: string;
  invalidMessage: string;
}): void {
  const expected = input.expected?.trim();

  if (!expected) {
    throw new Error(input.missingMessage);
  }

  const received = getSingleHeaderValue(input.received);

  if (!received || !constantTimeStringEqual(received, expected)) {
    throw new Error(input.invalidMessage);
  }
}

export function verifyAdminSecret(
  headerValue: string | string[] | undefined,
): void {
  verifySharedSecret({
    received: headerValue,
    expected: process.env.PROCLI_ADMIN_SECRET,
    missingMessage: "Admin secret is not configured.",
    invalidMessage: "Invalid admin secret.",
  });
}

export function verifyOnboardingAdminSecret(
  headerValue: string | string[] | undefined,
): void {
  verifySharedSecret({
    received: headerValue,
    expected: process.env.PROCLI_ONBOARDING_SECRET || process.env.PROCLI_ADMIN_SECRET,
    missingMessage: "Onboarding admin secret is not configured.",
    invalidMessage: "Invalid onboarding admin secret.",
  });
}
