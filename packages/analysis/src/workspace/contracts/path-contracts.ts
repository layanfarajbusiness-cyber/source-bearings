import type { HttpMethod } from "../engines/connection-verification.types";
import type { Provenance, ElementConfidence } from "../substrate/provenance.types";

export type WorkspaceProtocol = "http" | "server-action" | "rpc" | "graphql";

export type ContractTargetKind = "local" | "external" | "dynamic" | "unknown";

export type ContractShapeKind =
  | "object"
  | "array"
  | "primitive"
  | "expression"
  | "none"
  | "unknown";

export interface ContractShapeField {
  name: string;
  required: boolean;
  type: string | null;
  sourceRange: Provenance | null;
}

export interface ContractShape {
  kind: ContractShapeKind;
  expression: string | null;
  fields: ContractShapeField[];
  sourceRange: Provenance | null;
  confidence: ElementConfidence;
  reason: string;
}

export interface HeaderContract {
  name: string;
  valueExpression: string | null;
  sourceRange: Provenance | null;
  confidence: ElementConfidence;
}

export interface WorkspaceRequestContract {
  id: string;
  protocol: WorkspaceProtocol;
  callerBlockId: string;
  method: HttpMethod | null;
  rawTarget: string;
  canonicalTarget: string | null;
  targetKind: ContractTargetKind;
  pathParameters: ContractShape | null;
  queryParameters: ContractShape | null;
  headers: ContractShape | null;
  body: ContractShape | null;
  expectedResponse: ContractShape | null;
  declarationRange: Provenance;
  confidence: ElementConfidence;
  evidenceIds: string[];
  limitations: string[];
}

export interface WorkspaceEndpointContract {
  id: string;
  endpointBlockId: string;
  protocol: WorkspaceProtocol;
  methods: HttpMethod[];
  canonicalPath: string | null;
  pathParameters: ContractShape | null;
  queryParameters: ContractShape | null;
  headers: ContractShape | null;
  input: ContractShape | null;
  output: ContractShape | null;
  validationBlockIds: string[];
  sourceRange: Provenance;
  confidence: ElementConfidence;
}

export type ContractCheckResult = "pass" | "fail" | "unknown" | "unsupported";

export interface ContractCheck {
  field:
    | "protocol"
    | "method"
    | "path"
    | "path-parameters"
    | "query-parameters"
    | "headers"
    | "body"
    | "validation"
    | "response"
    | "error-handling";
  result: ContractCheckResult;
  callerEvidence: string | null;
  endpointEvidence: string | null;
  reason: string;
  confidence: ElementConfidence;
}

export function unknownShape(reason: string, sourceRange: Provenance | null = null): ContractShape {
  return {
    kind: "unknown",
    expression: null,
    fields: [],
    sourceRange,
    confidence: "inferred",
    reason,
  };
}

export function expressionShape(input: {
  expression: string | null;
  sourceRange: Provenance | null;
  reason: string;
  confidence?: ElementConfidence;
}): ContractShape {
  return {
    kind: input.expression ? "expression" : "none",
    expression: input.expression,
    fields: [],
    sourceRange: input.sourceRange,
    confidence: input.confidence ?? (input.expression ? "certain" : "inferred"),
    reason: input.reason,
  };
}

function check(input: Omit<ContractCheck, "confidence"> & { confidence?: ElementConfidence }): ContractCheck {
  return {
    ...input,
    confidence: input.confidence ?? (input.result === "unknown" || input.result === "unsupported" ? "inferred" : "certain"),
  };
}

export function compareRequestToEndpoint(input: {
  request: WorkspaceRequestContract;
  endpoint: WorkspaceEndpointContract | null;
  errorHandled: boolean | null;
}): ContractCheck[] {
  const { request, endpoint } = input;

  if (request.targetKind === "external") {
    return [
      check({
        field: "path",
        result: "unsupported",
        callerEvidence: request.rawTarget,
        endpointEvidence: null,
        reason: "Request targets an external provider outside the analyzed repository.",
      }),
    ];
  }

  if (request.targetKind === "dynamic") {
    return [
      check({
        field: "path",
        result: "unknown",
        callerEvidence: request.rawTarget,
        endpointEvidence: null,
        reason: "Request target is dynamic and cannot be compared to a local endpoint.",
      }),
    ];
  }

  if (!endpoint) {
    return [
      check({
        field: "path",
        result: request.targetKind === "local" ? "fail" : "unknown",
        callerEvidence: request.canonicalTarget ?? request.rawTarget,
        endpointEvidence: null,
        reason:
          request.targetKind === "local"
            ? "No local endpoint implements the canonical request target."
            : "No endpoint candidate was available for comparison.",
      }),
    ];
  }

  const checks: ContractCheck[] = [
    check({
      field: "protocol",
      result: request.protocol === endpoint.protocol ? "pass" : "fail",
      callerEvidence: request.protocol,
      endpointEvidence: endpoint.protocol,
      reason:
        request.protocol === endpoint.protocol
          ? "Caller and endpoint use the same protocol."
          : "Caller and endpoint protocols differ.",
    }),
    check({
      field: "method",
      result:
        request.method === null
          ? "unknown"
          : endpoint.methods.includes(request.method)
            ? "pass"
            : "fail",
      callerEvidence: request.method,
      endpointEvidence: endpoint.methods.join(","),
      reason:
        request.method === null
          ? "Caller HTTP method could not be proven."
          : endpoint.methods.includes(request.method)
            ? "Caller HTTP method is implemented by the endpoint."
            : "Caller HTTP method is not implemented by the endpoint.",
    }),
    check({
      field: "path",
      result:
        request.canonicalTarget && endpoint.canonicalPath
          ? request.canonicalTarget === endpoint.canonicalPath
            ? "pass"
            : "unknown"
          : "unknown",
      callerEvidence: request.canonicalTarget,
      endpointEvidence: endpoint.canonicalPath,
      reason:
        request.canonicalTarget && endpoint.canonicalPath && request.canonicalTarget === endpoint.canonicalPath
          ? "Canonical request path matched the endpoint route pattern."
          : "Canonical path equality could not be proven directly; route pattern matching supplied the endpoint candidate.",
    }),
    check({
      field: "body",
      result: request.body === null || request.body.kind === "unknown" ? "unknown" : "pass",
      callerEvidence: request.body?.expression ?? null,
      endpointEvidence: endpoint.input?.expression ?? null,
      reason:
        request.body === null || request.body.kind === "unknown"
          ? "Request body shape is unknown or absent."
          : "Request body expression was captured for endpoint validation comparison.",
    }),
    check({
      // Validation passes only on real evidence: a validation block, or an input
      // shape that was actually resolved. An `unknown`/`none` input shape (the
      // default when nothing was proven) is NOT evidence and must not pass.
      field: "validation",
      result:
        endpoint.validationBlockIds.length > 0 ||
        (endpoint.input !== null &&
          endpoint.input.kind !== "unknown" &&
          endpoint.input.kind !== "none")
          ? "pass"
          : "unknown",
      callerEvidence: request.body?.expression ?? null,
      endpointEvidence: endpoint.validationBlockIds.join(",") || endpoint.input?.expression || null,
      reason:
        endpoint.validationBlockIds.length > 0
          ? "Endpoint has validation or input-parsing evidence."
          : endpoint.input !== null &&
              endpoint.input.kind !== "unknown" &&
              endpoint.input.kind !== "none"
            ? "Endpoint resolves a concrete request input shape."
            : "Endpoint validation evidence was not found.",
    }),
    check({
      field: "response",
      result: request.expectedResponse === null || endpoint.output === null ? "unknown" : "pass",
      callerEvidence: request.expectedResponse?.expression ?? null,
      endpointEvidence: endpoint.output?.expression ?? null,
      reason:
        request.expectedResponse === null || endpoint.output === null
          ? "Response contract is not fully known."
          : "Response evidence exists on both caller and endpoint.",
    }),
    check({
      field: "error-handling",
      result: input.errorHandled === null ? "unknown" : input.errorHandled ? "pass" : "fail",
      callerEvidence: input.errorHandled === null ? null : String(input.errorHandled),
      endpointEvidence: null,
      reason:
        input.errorHandled === null
          ? "Caller error handling could not be determined."
          : input.errorHandled
            ? "Caller includes error handling around the request."
            : "Caller does not show error handling around the request.",
    }),
  ];

  return checks;
}
