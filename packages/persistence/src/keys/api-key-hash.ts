import { createHash, randomBytes } from "node:crypto";

export type GeneratedApiKey = {
  plainTextKey: string;
  keyHash: string;
  keyPrefix: string;
  keyLast4: string;
};

export function hashApiKey(plainTextKey: string, pepper: string): string {
  return createHash("sha256")
    .update(`${plainTextKey}:${pepper}`)
    .digest("hex");
}

export function generateApiKey(input: {
  userId: string;
  pepper: string;
}): GeneratedApiKey {
  const randomPart = randomBytes(32).toString("base64url");
  const plainTextKey = `procli_beta_sk_${randomPart}`;
  const keyHash = hashApiKey(plainTextKey, input.pepper);

  return {
    plainTextKey,
    keyHash,
    keyPrefix: "procli_beta_sk",
    keyLast4: plainTextKey.slice(-4),
  };
}
