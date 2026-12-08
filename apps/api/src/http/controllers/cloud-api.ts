import type { IncomingMessage, ServerResponse } from "node:http";

import {
  PayloadTooLargeError,
  readRequestBodyWithLimit,
} from "../read-body-with-limit";

import { verifyApiKey } from "../../auth/verify-api-key";
import { verifyDashboardSecret } from "../../auth/verify-dashboard-secret";
import { checkoutRepository } from "@procli/analysis/cloud/checkout-repository";
import { runCloudAnalysisOnServer } from "@procli/analysis/cloud/run-cloud-analysis";
import { assertWithinUsageLimit, incrementUsage } from "@procli/application/limits/usage-limits";
import {
  assertDashboardUserWithinDailyLimit,
  incrementDashboardUserUsage,
} from "@procli/application/limits/dashboard-usage-limits";
import type {
  ProcliAnalysisRequest,
  ProcliAnalysisResponse,
  ProcliCommand,
  ProcliFinding,
} from "@procli/shared/types/analysis";
import {
  normalizeScanTarget,
  ScanTargetValidationError,
  type ScanTarget,
} from "@procli/shared/scan-target";
import {
  ProcliScanError,
  createCorrelationId,
  scanErrorResponse,
} from "@procli/shared/scan-errors";
import type { ProcliServerStore } from "@procli/persistence/store/server-store";
import type { SaasStore, VerifiedSaasApiKey } from "@procli/persistence/saas/saas-store";
import { hashApiKey } from "@procli/persistence/keys/api-key-hash";
const HTTP_BAD_REQUEST_STATUS = 400;

type Endpoint = {
  command: ProcliCommand;
  dashboard: boolean;
};

type DashboardRequestBody = {
  userId?: unknown;
  email?: unknown;
  repoUrl?: unknown;
  branch?: unknown;
  githubToken?: unknown;
  target?: unknown;
};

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

function toPublicText(value: string | undefined): string | undefined {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : undefined;
}

function toSafeFinding(finding: ProcliFinding): ProcliFinding {
  return {
    id: finding.id,
    engine: finding.engine,
    severity: finding.severity,
    title: toPublicText(finding.title) ?? finding.title,
    message: toPublicText(finding.message) ?? finding.message,
    file: finding.file,
    line: finding.line,
    recommendation: toPublicText(finding.recommendation),
    confidence: finding.confidence,
    launchBlocking: finding.launchBlocking,
    evidence: toPublicText(finding.evidence),
    fingerprint: finding.fingerprint,
    fingerprints: finding.fingerprints,
  };
}

function toPublicAnalysisResponse(result: ProcliAnalysisResponse): ProcliAnalysisResponse {
  return {
    summary: result.summary,
    findings: result.findings.map(toSafeFinding),
    ...(result.pagination ? { pagination: result.pagination } : {}),
    ...(result.scan ? { scan: result.scan } : {}),
    ...(result.contractCoverage
      ? { contractCoverage: result.contractCoverage }
      : {}),
    ...(result.scanLimitations
      ? { scanLimitations: result.scanLimitations }
      : {}),
    ...(result.metrics ? { metrics: result.metrics } : {}),
    ...(result.metadata ? { metadata: result.metadata } : {}),
  };
}

function toDashboardAnalysisResponse(result: ProcliAnalysisResponse): ProcliAnalysisResponse {
  return {
    ...toPublicAnalysisResponse(result),
    ...(typeof result.terminalReport === "string"
      ? { terminalReport: result.terminalReport }
      : {}),
  };
}

function parseEndpointFromUrl(url: string | undefined): Endpoint | undefined {
  if (!url) return undefined;

  const pathOnly = url.split("?")[0];

  if (pathOnly === "/v1/quality") return { command: "quality", dashboard: false };
  if (pathOnly === "/v1/audit") return { command: "audit", dashboard: false };

  if (pathOnly === "/v1/dashboard/quality") return { command: "quality", dashboard: true };
  if (pathOnly === "/v1/dashboard/audit") return { command: "audit", dashboard: true };

  return undefined;
}

function asPartialRequest(value: unknown): Partial<ProcliAnalysisRequest> {
  return typeof value === "object" && value !== null
    ? (value as Partial<ProcliAnalysisRequest>)
    : {};
}

function asDashboardRequestBody(value: unknown): DashboardRequestBody {
  return typeof value === "object" && value !== null
    ? (value as DashboardRequestBody)
    : {};
}

function hasUploadedFiles(parsed: Partial<ProcliAnalysisRequest>): boolean {
  return Array.isArray(parsed.files) && parsed.files.length > 0;
}

function isTestPlaceholderEngineMode(): boolean {
  return process.env.PROCLI_SERVER_ENGINE_MODE === "test-placeholder";
}

function requiredString(value: unknown, fieldName: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${fieldName} is required.`);
  }

  return value.trim();
}

function buildAnalysisRequest(input: {
  command: ProcliCommand;
  parsed: Partial<ProcliAnalysisRequest>;
  rootPath: string;
  target?: ScanTarget;
}): ProcliAnalysisRequest {
  return {
    command: input.command,
    cliVersion:
      typeof input.parsed.cliVersion === "string"
        ? input.parsed.cliVersion
        : "dashboard",
    payloadVersion: "1",
    project: {
      name:
        typeof input.parsed.project?.name === "string"
          ? input.parsed.project.name
          : undefined,
      rootPath: input.rootPath,
      framework:
        typeof input.parsed.project?.framework === "string"
          ? input.parsed.project.framework
          : undefined,
      packageManager:
        typeof input.parsed.project?.packageManager === "string"
          ? input.parsed.project.packageManager
          : undefined,
    },
    files: Array.isArray(input.parsed.files) ? input.parsed.files : [],
    options:
      typeof input.parsed.options === "object" && input.parsed.options !== null
        ? {
            ...input.parsed.options,
            ...(input.target ? { target: input.target } : {}),
          }
        : input.target
          ? { target: input.target }
          : {},
  };
}

async function handleDashboardScan(input: {
  request: IncomingMessage;
  response: ServerResponse;
  command: ProcliCommand;
}): Promise<void> {
  const { request, response, command } = input;

  verifyDashboardSecret(request.headers["x-procli-dashboard-secret"]);

  const rawBody = await readRequestBodyWithLimit(request);
  const parsed = rawBody.trim().length > 0
    ? asDashboardRequestBody(JSON.parse(rawBody))
    : {};

  const userId = requiredString(parsed.userId, "userId");
  const repoUrl = requiredString(parsed.repoUrl, "repoUrl");
  const targetInput =
    typeof parsed.target === "object" && parsed.target !== null
      ? (parsed.target as Record<string, unknown>)
      : {};
  const target = normalizeScanTarget({
    ...targetInput,
    branch: targetInput.branch ?? parsed.branch,
    defaultBranch: "main",
  });
  const correlationId = createCorrelationId();

  await assertDashboardUserWithinDailyLimit({ userId, dailyLimit: 10 });

  const checkout = await checkoutRepository({
    repoUrl,
    branch: target.branch,
    target,
    product: command === "quality" ? "quality" : "audit",
    correlationId,
    githubToken:
      typeof parsed.githubToken === "string" && parsed.githubToken.trim().length > 0
        ? parsed.githubToken.trim()
        : undefined,
  });

  try {
    const requestPayload = buildAnalysisRequest({
      command,
      parsed: {
        command,
        cliVersion: "dashboard",
        payloadVersion: "1",
        project: {
          name: typeof parsed.email === "string" ? parsed.email : undefined,
          rootPath: checkout.rootPath,
        },
        files: [],
        options: {
          target: checkout.target,
        },
      },
      rootPath: checkout.rootPath,
      target: checkout.target,
    });

    const result = await runCloudAnalysisOnServer({
      command,
      request: requestPayload,
    });

    await incrementDashboardUserUsage({ userId, dailyLimit: 10 });

    sendJson(response, 200, toDashboardAnalysisResponse(result));
  } finally {
    await checkout.cleanup();
  }
}

async function handleApiKeyScan(input: {
  request: IncomingMessage;
  response: ServerResponse;
  store: ProcliServerStore;
  command: ProcliCommand;
  saasStore?: SaasStore;
  keyPepper?: string;
  dailyLimit?: number;
  monthlyLimit?: number;
}): Promise<void> {
  const { request, response, store, command } = input;
  const saasStore = input.saasStore;

  let verifiedSaas: VerifiedSaasApiKey | null = null;
  const verified = saasStore
    ? await (async () => {
        const authorization = request.headers.authorization;
        if (!authorization?.startsWith('Bearer ')) throw new Error('Missing API key.');
        const plainTextKey = authorization.slice('Bearer '.length).trim();
        if (!plainTextKey.startsWith('procli_beta_sk_')) throw new Error('Invalid Procli API key format.');
        verifiedSaas = await saasStore.authenticateApiKey(hashApiKey(plainTextKey, input.keyPepper ?? ''));
        if (!verifiedSaas) throw new Error('Invalid or revoked Procli API key.');
        if (!(await saasStore.consumeRateLimit({
          tenantId: verifiedSaas.tenantId,
          subjectType: 'api_key',
          subject: verifiedSaas.apiKeyId,
          routeGroup: `cli-${command}`,
          limit: 30,
          windowSeconds: 60,
        }))) throw new Error('rate limit reached');
        await saasStore.touchApiKey({ tenantId: verifiedSaas.tenantId, apiKeyId: verifiedSaas.apiKeyId });
        return null;
      })()
    : await verifyApiKey({ authorizationHeader: request.headers.authorization, store });

  if (verified) {
    await assertWithinUsageLimit({ command, user: verified.user, apiKey: verified.apiKey, store });
  }

  const rawBody = await readRequestBodyWithLimit(request);
  const parsed = rawBody.trim().length > 0
    ? asPartialRequest(JSON.parse(rawBody))
    : {};

  if (verifiedSaas && input.saasStore) {
    await input.saasStore.consumeQuota({
      actor: verifiedSaas,
      command,
      dailyLimit: input.dailyLimit ?? 10,
      monthlyLimit: input.monthlyLimit ?? 200,
      payloadSizeBytes: Buffer.byteLength(rawBody, 'utf8'),
    });
  }

  if (!hasUploadedFiles(parsed) && !isTestPlaceholderEngineMode()) {
    sendError(
      response,
      HTTP_BAD_REQUEST_STATUS,
      "Cloud scans require uploaded file content. Server filesystem paths are not accepted.",
    );
    return;
  }

  if (parsed.command && parsed.command !== command) {
    sendError(
      response,
      HTTP_BAD_REQUEST_STATUS,
      `Request command mismatch. Endpoint is ${command}, body command is ${parsed.command}.`,
    );
    return;
  }

  const requestPayload = buildAnalysisRequest({
    command,
    parsed,
    rootPath: process.cwd(),
  });

  const result = await runCloudAnalysisOnServer({
    command,
    request: requestPayload,
  });

  if (verified) {
    await incrementUsage({ command, user: verified.user, apiKey: verified.apiKey, store });
  }

  sendJson(response, 200, toPublicAnalysisResponse(result));
}

export async function handleCloudApiRequest(input: {
  request: IncomingMessage;
  response: ServerResponse;
  store: ProcliServerStore;
  saasStore?: SaasStore;
  keyPepper?: string;
  dailyLimit?: number;
  monthlyLimit?: number;
}): Promise<void> {
  const { request, response, store } = input;

  if (request.method !== "POST") {
    sendError(response, 405, "Method not allowed. Use POST.");
    return;
  }

  const endpoint = parseEndpointFromUrl(request.url);

  if (!endpoint) {
    sendError(
      response,
      404,
      "Unknown endpoint. Use /v1/quality, /v1/audit, /v1/dashboard/quality or /v1/dashboard/audit.",
    );
    return;
  }

  try {
    if (endpoint.dashboard) {
      await handleDashboardScan({
        request,
        response,
        command: endpoint.command,
      });
      return;
    }

    await handleApiKeyScan({
      request,
      response,
      store,
      command: endpoint.command,
      saasStore: input.saasStore,
      keyPepper: input.keyPepper,
      dailyLimit: input.dailyLimit,
      monthlyLimit: input.monthlyLimit,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (error instanceof ProcliScanError) {
      console.error(JSON.stringify({
        level: "error",
        service: "procli-api",
        event: "scan_failed",
        correlationId: error.scanError.correlationId,
        code: error.scanError.code,
        stage: error.scanError.stage,
      }));
      sendJson(response, error.statusCode, scanErrorResponse(error.scanError));
      return;
    }

    if (error instanceof ScanTargetValidationError) {
      const correlationId = createCorrelationId();
      sendJson(response, HTTP_BAD_REQUEST_STATUS, {
        error: {
          code: error.code,
          message: error.message,
          retryable: error.retryable,
          correlationId,
          details: error.safeDetails,
        },
      });
      return;
    }

    if (message.includes("Missing API key")) {
      sendError(response, 401, "Missing API key. Use Authorization: Bearer <PROCLI_API_KEY>.");
      return;
    }

    if (
      message.includes("dashboard secret") ||
      message.includes("PROCLI_DASHBOARD_SECRET")
    ) {
      sendError(response, 401, "Unauthorized dashboard request.");
      return;
    }

    if (
      message.includes("Invalid") ||
      message.includes("revoked") ||
      message.includes("disabled")
    ) {
      sendError(response, 403, "Invalid or unauthorized credentials.");
      return;
    }

    if (message.includes("limit reached")) {
      sendError(response, 429, message);
      return;
    }

    if (error instanceof PayloadTooLargeError) {
      sendError(response, 413, error.message);
      return;
    }

    if (message.includes("JSON")) {
      sendError(response, HTTP_BAD_REQUEST_STATUS, "Invalid JSON request body.");
      return;
    }

    if (message.includes("Unsafe uploaded file")) {
      sendError(response, HTTP_BAD_REQUEST_STATUS, "Invalid uploaded file path.");
      return;
    }

    sendError(response, 500, "Internal server error.");
  }
}
