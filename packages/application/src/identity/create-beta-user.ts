import { randomUUID } from "node:crypto";

import { getServerConfig } from "@procli/shared/config/server-config";
import { generateApiKey } from "@procli/persistence/keys/api-key-hash";
import type {
  ProcliApiKeyRecord,
  ProcliUserRecord,
} from "@procli/persistence/types/server-records";
import type { ProcliServerStore } from "@procli/persistence/store/server-store";

export type CreateBetaUserWithApiKeyInput = {
  email: string;
  name?: string;
  googleId?: string;
  store: ProcliServerStore;
};

export type CreateBetaUserWithApiKeyResult = {
  user: ProcliUserRecord;
  apiKey: ProcliApiKeyRecord;
  plainTextApiKey?: string;
  apiKeyAlreadyCreated: boolean;
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export async function createBetaUserWithApiKey(
  input: CreateBetaUserWithApiKeyInput,
): Promise<CreateBetaUserWithApiKeyResult> {
  const now = new Date().toISOString();
  const email = normalizeEmail(input.email);

  let user = await input.store.findUserByEmailOrGoogleId({
    email,
    googleId: input.googleId,
  });

  if (!user) {
    const candidateUser: ProcliUserRecord = {
      id: randomUUID(),
      email,
      name: input.name,
      googleId: input.googleId,
      status: "active",
      createdAt: now,
      updatedAt: now,
    };

    await input.store.createUser(candidateUser);

    const savedUser = await input.store.findUserByEmailOrGoogleId({
      email,
      googleId: input.googleId,
    });

    if (!savedUser) {
      throw new Error("Could not create or load Procli beta user.");
    }

    user = savedUser;
  }

  const existingApiKey = await input.store.findActiveApiKeyByUserId(user.id);

  if (existingApiKey) {
    return {
      user,
      apiKey: existingApiKey,
      apiKeyAlreadyCreated: true,
    };
  }

  const generated = generateApiKey({
    userId: user.id,
    pepper: getServerConfig().keyPepper,
  });

  const apiKey: ProcliApiKeyRecord = {
    id: randomUUID(),
    userId: user.id,
    keyHash: generated.keyHash,
    keyPrefix: generated.keyPrefix,
    keyLast4: generated.keyLast4,
    status: "active",
    createdAt: now,
    lastUsedAt: undefined,
    revokedAt: undefined,
  };

  await input.store.createApiKey(apiKey);

  return {
    user,
    apiKey,
    plainTextApiKey: generated.plainTextKey,
    apiKeyAlreadyCreated: false,
  };
}
