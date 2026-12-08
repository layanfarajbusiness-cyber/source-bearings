import type { IncomingMessage, ServerResponse } from "node:http";

import {
  PayloadTooLargeError,
  readRequestBodyWithLimit,
} from "../read-body-with-limit";

import { createBetaUserWithApiKey } from "@procli/application/identity/create-beta-user";
import type { ProcliServerStore } from "@procli/persistence/store/server-store";
import {
  getSingleHeaderValue,
  verifyOnboardingAdminSecret,
} from "../../auth/verify-admin-secret";

function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body, null, 2));
}

function sendError(
  response: ServerResponse,
  statusCode: number,
  message: string,
): void {
  sendJson(response, statusCode, {
    error: {
      message,
      statusCode,
    },
  });
}

function isValidEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 3 &&
    value.includes("@")
  );
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : {};
}

export async function handleBetaUserRequest(input: {
  request: IncomingMessage;
  response: ServerResponse;
  store: ProcliServerStore;
}): Promise<void> {
  const { request, response, store } = input;

  if (request.method !== "POST") {
    sendError(response, 405, "Method not allowed. Use POST.");
    return;
  }

  try {
    const rawBody = await readRequestBodyWithLimit(request);

    try {
      verifyOnboardingAdminSecret(
        getSingleHeaderValue(request.headers["x-procli-onboarding-secret"]) ||
          getSingleHeaderValue(request.headers["x-procli-admin-secret"]),
      );
    } catch {
      sendError(response, 401, "Unauthorized beta onboarding request.");
      return;
    }
    const parsed = rawBody.trim().length > 0
      ? asRecord(JSON.parse(rawBody))
      : {};

    if (!isValidEmail(parsed.email)) {
      sendError(response, 400, "A valid email is required.");
      return;
    }

    const created = await createBetaUserWithApiKey({
      email: parsed.email.trim().toLowerCase(),
      name: typeof parsed.name === "string" ? parsed.name : undefined,
      googleId:
        typeof parsed.googleId === "string" ? parsed.googleId : undefined,
      store,
    });

      sendJson(response, created.apiKeyAlreadyCreated ? 200 : 201, {
        user: {
          id: created.user.id,
          email: created.user.email,
          name: created.user.name,
          status: created.user.status,
        },
        apiKey: {
          id: created.apiKey.id,
          keyPrefix: created.apiKey.keyPrefix,
          keyLast4: created.apiKey.keyLast4,
          status: created.apiKey.status,
        },
        apiKeyAlreadyCreated: created.apiKeyAlreadyCreated,
        plainTextApiKey: created.plainTextApiKey ?? null,
        instructions: created.plainTextApiKey
          ? {
              loginCommand: "procli login",
              message:
                "Copy this key now. Procli can show it only once.",
            }
          : {
              loginCommand: "procli login",
              message:
                "Your Procli API key was already generated. For security, Procli cannot show it again.",
            },
      });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (error instanceof PayloadTooLargeError) {
      sendError(response, 413, error.message);
      return;
    }

    if (message.includes("JSON")) {
      sendError(response, 400, "Invalid JSON request body.");
      return;
    }

    sendError(response, 500, "Internal server error.");
  }
}
