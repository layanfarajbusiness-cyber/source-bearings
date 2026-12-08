import { readProcliLocalConfig } from "./local-config";

import type {
  ProcliAnalysisRequest,
  ProcliAnalysisResponse,
} from "@procli/shared/types/analysis";

const WHAT_YOU_CAN_DO_TEXT = "What you can do:";

type CloudErrorBody = {
  error?: {
    message?: string;
    statusCode?: number;
  };
  message?: string;
};

export function getCloudApiOrigin(): string {
  const value = process.env.PROCLI_API_URL?.trim();
  if (!value) {
    throw new Error("Set PROCLI_API_URL to the origin of your Source Bearings API before scanning.");
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("PROCLI_API_URL must be an HTTPS origin or a loopback HTTP origin.");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.href !== `${url.origin}/`) {
    throw new Error("PROCLI_API_URL must be an HTTPS origin or a loopback HTTP origin.");
  }
  return url.origin;
}

function getApiKey(): string | undefined {
  const value = process.env.PROCLI_API_KEY;

  if (value && value.trim().length > 0) {
    return value.trim();
  }

  const saved = readProcliLocalConfig();
  if (!saved.apiKey || !saved.apiUrl || !process.env.PROCLI_API_URL?.trim()) {
    return undefined;
  }

  return saved.apiUrl === getCloudApiOrigin() ? saved.apiKey : undefined;
}

/**
 * Whether a key is available for the configured Source Bearings API.
 * Lets the CLI show first-run onboarding before doing any work.
 */
export function hasCloudApiKey(): boolean {
  return Boolean(getApiKey());
}

export function cloudNotConnectedMessage(command: string): string {
  return missingApiKeyMessage(command);
}

function commandLabel(command: string): string {
  return command === "audit" ? "audit" : "quality";
}

function missingApiKeyMessage(command: string): string {
  return [
    "Source Bearings API is not connected yet.",
    "",
    `To run procli ${commandLabel(command)}, connect your beta API key first:`,
    "",
    "  procli login",
    "",
    "Paste your API key once. The CLI will save it locally for future scans.",
    "",
    "You can get your API key from the Source Bearings workspace.",
    "",
    "Beta limits:",
    "  10 cloud scans per day",
    "  200 cloud scans per month",
  ].join("\n");
}

function invalidApiKeyMessage(): string {
  return [
    "Your Source Bearings API API key was not accepted.",
    "",
    "Please check that your saved API key is correct and active.",
    "",
    "Try:",
    "  procli login",
    "",
    "If the key was revoked or regenerated, copy the newest key from the Source Bearings workspace and run procli login again.",
  ].join("\n");
}

function dailyLimitMessage(command: string, rawMessage: string): string {
  return [
    `You reached today’s Source Bearings API beta limit for ${commandLabel(command)} scans.`,
    "",
    "Limit:",
    "  10 cloud scans per day",
    "",
    WHAT_YOU_CAN_DO_TEXT,
    "  - Try again tomorrow.",
    "  - Avoid repeated scans during beta.",
    "  - Request a higher beta limit when available.",
    "",
    `Details: ${rawMessage}`,
  ].join("\n");
}

function monthlyLimitMessage(command: string, rawMessage: string): string {
  return [
    `You reached this month’s Source Bearings API beta limit for ${commandLabel(command)} scans.`,
    "",
    "Limit:",
    "  200 cloud scans per month",
    "",
    WHAT_YOU_CAN_DO_TEXT,
    "  - Wait until next month’s quota resets.",
    "  - Request a higher beta limit when available.",
    "",
    `Details: ${rawMessage}`,
  ].join("\n");
}

function payloadTooLargeMessage(rawMessage: string): string {
  return [
    "This project is too large for the current Source Bearings API beta payload limit.",
    "",
    WHAT_YOU_CAN_DO_TEXT,
    "  - Exclude generated folders such as node_modules, dist, build, .next, and coverage.",
    "  - Reduce the scan scope.",
    "  - Try again with a smaller project payload.",
    "",
    `Details: ${rawMessage}`,
  ].join("\n");
}

function cloudUnavailableMessage(command: string, rawMessage: string): string {
  return [
    "Source Bearings API could not complete the request.",
    "",
    `Command: procli ${commandLabel(command)}`,
    "",
    "This usually means the Source Bearings API endpoint was unreachable.",
    "",
    WHAT_YOU_CAN_DO_TEXT,
    "  - Check your internet connection and try again.",
    "  - Confirm the Source Bearings API service is online.",
    "  - If you use a custom endpoint, verify PROCLI_API_URL is correct.",
    "",
    `Details: ${rawMessage}`,
  ].join("\n");
}

function rateLimitedMessage(command: string, rawMessage: string): string {
  return [
    `Source Bearings API is temporarily rate limiting ${commandLabel(command)} requests.`,
    "",
    "This is not your daily or monthly beta quota. The service asked you to",
    "slow down for a moment.",
    "",
    WHAT_YOU_CAN_DO_TEXT,
    "  - Wait a few seconds and run the command again.",
    "  - Avoid running scans in a tight loop.",
    "",
    `Details: ${rawMessage}`,
  ].join("\n");
}

function messageIndicatesQuota(rawMessage: string): boolean {
  const normalized = rawMessage.toLowerCase();

  return (
    normalized.includes("limit reached") ||
    normalized.includes("daily") ||
    normalized.includes("monthly")
  );
}

async function parseErrorBody(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as CloudErrorBody;
    return body.error?.message || body.message || response.statusText;
  } catch {
    return response.statusText || `HTTP ${response.status}`;
  }
}

function formatCloudHttpError(input: {
  command: string;
  status: number;
  message: string;
}): string {
  const normalized = input.message.toLowerCase();

  if (input.status === 401 || input.status === 403) {
    return invalidApiKeyMessage();
  }

  if (input.status === 413 || normalized.includes("payload is too large")) {
    return payloadTooLargeMessage(input.message);
  }

  if (normalized.includes("monthly")) {
    return monthlyLimitMessage(input.command, input.message);
  }

  if (normalized.includes("daily")) {
    return dailyLimitMessage(input.command, input.message);
  }

  // A 429 without an explicit daily/monthly quota body is a transient rate
  // limit, not the beta quota. Do not mislabel it as "daily limit reached".
  if (input.status === 429) {
    return messageIndicatesQuota(input.message)
      ? dailyLimitMessage(input.command, input.message)
      : rateLimitedMessage(input.command, input.message);
  }

  return cloudUnavailableMessage(input.command, input.message);
}

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_BACKOFF_MS = 500;
const HTTP_REQUEST_TIMEOUT = 408;
const HTTP_TOO_EARLY = 425;
const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR_MIN = 500;

export type RunCloudAnalysisOptions = {
  maxAttempts?: number;
  baseBackoffMs?: number;
  sleep?: (ms: number) => Promise<void>;
  fetchImpl?: typeof fetch;
};

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A response is worth retrying only when the failure is plausibly transient:
 * server errors, request timeouts, or a rate limit that is NOT the beta quota.
 * Quota exhaustion, auth failures, and payload-too-large are terminal.
 */
function isRetryableResponse(status: number, message: string): boolean {
  if (status === HTTP_REQUEST_TIMEOUT || status === HTTP_TOO_EARLY) return true;
  if (status >= HTTP_SERVER_ERROR_MIN) return true;
  if (status === HTTP_TOO_MANY_REQUESTS) return !messageIndicatesQuota(message);
  return false;
}

export async function runCloudAnalysis(
  request: ProcliAnalysisRequest,
  options: RunCloudAnalysisOptions = {},
): Promise<ProcliAnalysisResponse> {
  const apiKey = getApiKey();

  if (!apiKey) {
    throw new Error(missingApiKeyMessage(request.command));
  }

  const endpoint = `${getCloudApiOrigin()}/v1/${request.command}`;
  const maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const baseBackoffMs = options.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  const sleep = options.sleep ?? defaultSleep;
  const doFetch = options.fetchImpl ?? fetch;

  let lastErrorMessage: string | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const isLastAttempt = attempt === maxAttempts;
    const backoffMs = baseBackoffMs * 2 ** (attempt - 1);

    let response: Response;

    try {
      response = await doFetch(endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(request),
      });
    } catch (error) {
      // Network-level failure (endpoint unreachable) — always retryable.
      lastErrorMessage = error instanceof Error ? error.message : String(error);
      if (isLastAttempt) {
        throw new Error(
          cloudUnavailableMessage(request.command, lastErrorMessage),
        );
      }
      await sleep(backoffMs);
      continue;
    }

    if (response.ok) {
      return (await response.json()) as ProcliAnalysisResponse;
    }

    const message = await parseErrorBody(response);

    if (!isLastAttempt && isRetryableResponse(response.status, message)) {
      lastErrorMessage = message;
      await sleep(backoffMs);
      continue;
    }

    throw new Error(
      formatCloudHttpError({
        command: request.command,
        status: response.status,
        message,
      }),
    );
  }

  // Unreachable in practice: the loop always returns or throws on the last
  // attempt. Kept as a defensive fallback.
  throw new Error(
    cloudUnavailableMessage(
      request.command,
      lastErrorMessage ?? "Unknown Source Bearings API error.",
    ),
  );
}
