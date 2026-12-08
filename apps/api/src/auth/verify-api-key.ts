import { getServerConfig } from "@procli/shared/config/server-config";
import { hashApiKey } from "@procli/persistence/keys/api-key-hash";
import type {
  ProcliApiKeyRecord,
  ProcliUserRecord,
} from "@procli/persistence/types/server-records";
import type { ProcliServerStore } from "@procli/persistence/store/server-store";

export type VerifiedApiKey = {
  user: ProcliUserRecord;
  apiKey: ProcliApiKeyRecord;
};

export async function verifyApiKey(input: {
  authorizationHeader?: string;
  store: ProcliServerStore;
}): Promise<VerifiedApiKey> {
  const header = input.authorizationHeader;

  if (!header?.startsWith("Bearer ")) {
    throw new Error("Missing API key. Use Authorization: Bearer <PROCLI_API_KEY>.");
  }

  const plainTextKey = header.slice("Bearer ".length).trim();

  if (!plainTextKey.startsWith("procli_beta_sk_")) {
    throw new Error("Invalid Procli API key format.");
  }

  const { keyPepper } = getServerConfig();
  const keyHash = hashApiKey(plainTextKey, keyPepper);

  const apiKey = await input.store.findActiveApiKeyByHash(keyHash);

  if (!apiKey) {
    throw new Error("Invalid or revoked Procli API key.");
  }

  const user = await input.store.findUserById(apiKey.userId);

  if (!user || user.status !== "active") {
    throw new Error("User is disabled or does not exist.");
  }

  const lastUsedAt = new Date().toISOString();

  await input.store.touchApiKeyLastUsedAt({
    apiKeyId: apiKey.id,
    lastUsedAt,
  });

  return {
    user,
    apiKey: {
      ...apiKey,
      lastUsedAt,
    },
  };
}
