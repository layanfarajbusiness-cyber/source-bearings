import type { IncomingMessage, ServerResponse } from "node:http";

import { checkServerReadiness } from "../../bootstrap/env/readiness";
const PROCLI_API_TEXT = "procli-api";

function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  response.statusCode = statusCode;
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.end(JSON.stringify(body, null, 2));
}

function methodNotAllowed(response: ServerResponse): void {
  sendJson(response, 405, {
    ok: false,
    error: {
      message: "Method not allowed. Use GET.",
      statusCode: 405,
    },
  });
}

export function handleHealthRequest(input: {
  request: IncomingMessage;
  response: ServerResponse;
}): void {
  const { request, response } = input;

  if (request.method !== "GET") {
    methodNotAllowed(response);
    return;
  }

  sendJson(response, 200, {
    ok: true,
    service: PROCLI_API_TEXT,
    status: "healthy",
  });
}

export function handleReadyRequest(input: {
  request: IncomingMessage;
  response: ServerResponse;
}): void {
  const { request, response } = input;

  if (request.method !== "GET") {
    methodNotAllowed(response);
    return;
  }

  const readiness = checkServerReadiness();

  if (!readiness.ok) {
    sendJson(response, 503, {
      ok: false,
      service: PROCLI_API_TEXT,
      status: "not_ready",
      issues: readiness.issues,
    });
    return;
  }

  sendJson(response, 200, {
    ok: true,
    service: PROCLI_API_TEXT,
    status: "ready",
  });
}
