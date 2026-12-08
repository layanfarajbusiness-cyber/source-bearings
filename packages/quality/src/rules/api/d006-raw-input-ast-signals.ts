import {
  findAstNodes,
  getNodeLocation,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";
import type { RawInputSignal } from "./d006-raw-input-types";

type AstLocation = {
  line: number;
  column: number;
};

const VARIABLE_ASSIGNMENT_RE =
  /\b(?:const|let|var)\s+([a-zA-Z_$][\w$]*)\s*=\s*(?:await\s+)?(.+)/;
const HEADER_EVIDENCE = "Request headers are read directly.";
const COOKIE_EVIDENCE = "Request cookies are read directly.";
const SEARCH_PARAMS_EVIDENCE = "URL search parameters are read directly.";
const MEMBER_EXPRESSION_NODE = "MemberExpression";
const SEARCH_PARAMS_PROPERTY = "searchParams";
const SEARCH_PARAMS_KIND: RawInputSignal["kind"] = "search-params";

export function findRawInputAstSignals(ast: unknown, source: string): RawInputSignal[] {
  const lines = source.split(/\r?\n/);
  const signals: RawInputSignal[] = [];

  const callNodes = findAstNodes(ast, (node) => nodeType(node) === "CallExpression");
  const memberNodes = findAstNodes(ast, (node) => nodeType(node) === MEMBER_EXPRESSION_NODE);
  const identifierNodes = findAstNodes(ast, (node) => nodeType(node) === "Identifier");

  for (const node of callNodes) {
    const signal = rawInputSignalFromCallNode(node, lines);
    if (signal) signals.push(signal);
  }

  for (const node of memberNodes) {
    const signal = rawInputSignalFromMemberNode(node, lines);
    if (signal) signals.push(signal);
  }

  for (const node of identifierNodes) {
    const signal = rawInputSignalFromIdentifierNode(node, lines);
    if (signal) signals.push(signal);
  }

  return reduceRawInputAstSignals(signals);
}

function rawInputSignalFromCallNode(
  node: AstLikeNode,
  lines: readonly string[],
): RawInputSignal | undefined {
  const callee = (node as { callee?: AstLikeNode }).callee;
  const location = getNodeLocation(node);
  const statement = collectStatement(lines, location.line - 1);

  if (callee && nodeType(callee) === MEMBER_EXPRESSION_NODE) {
    return rawInputSignalFromMemberCall(callee, location, statement);
  }

  if (callee && nodeType(callee) === "Identifier") {
    return rawInputSignalFromIdentifierCall(getAstName(callee), location, statement);
  }

  return undefined;
}

function rawInputSignalFromMemberCall(
  callee: AstLikeNode,
  location: AstLocation,
  statement: string,
): RawInputSignal | undefined {
  const objectName = getMemberObjectName(callee);
  const propertyName = getMemberPropertyName(callee);

  return (
    rawBodyInputSignal(objectName, propertyName, location, statement) ??
    rawRequestMetadataSignal(objectName, propertyName, location, statement) ??
    rawSearchParamsSignal(objectName, propertyName, location, statement)
  );
}

function rawBodyInputSignal(
  objectName: string,
  propertyName: string,
  location: AstLocation,
  statement: string,
): RawInputSignal | undefined {
  if ((objectName === "request" || objectName === "req") && propertyName === "json") {
    return createAstRawInputSignal({
      kind: "request-json",
      evidence: "Request JSON body is read directly.",
      location,
      statement,
    });
  }

  if ((objectName === "request" || objectName === "req") && propertyName === "formData") {
    return createAstRawInputSignal({
      kind: "request-form-data",
      evidence: "Request form data is read directly.",
      location,
      statement,
    });
  }

  if (
    (objectName === "request" || objectName === "req") &&
    ["text", "arrayBuffer", "blob"].includes(propertyName)
  ) {
    return createAstRawInputSignal({
      kind: "body",
      evidence: "Raw request body is read directly.",
      location,
      statement,
    });
  }

  return undefined;
}

function rawRequestMetadataSignal(
  objectName: string,
  propertyName: string,
  location: AstLocation,
  statement: string,
): RawInputSignal | undefined {
  if ((objectName === "headers" || objectName.endsWith(".headers")) && ["get", "has"].includes(propertyName)) {
    return createAstRawInputSignal({
      kind: "headers",
      evidence: HEADER_EVIDENCE,
      location,
      statement,
    });
  }

  if ((objectName === "cookies" || objectName.endsWith(".cookies")) && ["get", "has"].includes(propertyName)) {
    return createAstRawInputSignal({
      kind: "cookies",
      evidence: COOKIE_EVIDENCE,
      location,
      statement,
    });
  }

  return undefined;
}

function rawSearchParamsSignal(
  objectName: string,
  propertyName: string,
  location: AstLocation,
  statement: string,
): RawInputSignal | undefined {
  if (objectName.endsWith(SEARCH_PARAMS_PROPERTY) || propertyName === SEARCH_PARAMS_PROPERTY) {
    return createAstRawInputSignal({
      kind: SEARCH_PARAMS_KIND,
      evidence: SEARCH_PARAMS_EVIDENCE,
      location,
      statement,
    });
  }

  return undefined;
}

function rawInputSignalFromIdentifierCall(
  calleeName: string,
  location: AstLocation,
  statement: string,
): RawInputSignal | undefined {
  if (calleeName === "headers") {
    return createAstRawInputSignal({
      kind: "headers",
      evidence: HEADER_EVIDENCE,
      location,
      statement,
    });
  }

  if (calleeName === "cookies") {
    return createAstRawInputSignal({
      kind: "cookies",
      evidence: COOKIE_EVIDENCE,
      location,
      statement,
    });
  }

  return undefined;
}

function rawInputSignalFromMemberNode(
  node: AstLikeNode,
  lines: readonly string[],
): RawInputSignal | undefined {
  const objectName = getMemberObjectName(node);
  const propertyName = getMemberPropertyName(node);
  const location = getNodeLocation(node);
  const statement = collectStatement(lines, location.line - 1);

  return (
    rawRequestMemberSignal(objectName, propertyName, location, statement) ??
    rawRouteOrSearchMemberSignal(objectName, propertyName, location, statement)
  );
}

function rawRequestMemberSignal(
  objectName: string,
  propertyName: string,
  location: AstLocation,
  statement: string,
): RawInputSignal | undefined {
  if ((objectName === "request" || objectName === "req") && propertyName === "body") {
    return createAstRawInputSignal({
      kind: "body",
      evidence: "Raw request body is read directly.",
      location,
      statement,
    });
  }

  if ((objectName === "request" || objectName === "req") && propertyName === "headers") {
    return createAstRawInputSignal({
      kind: "headers",
      evidence: HEADER_EVIDENCE,
      location,
      statement,
    });
  }

  if ((objectName === "request" || objectName === "req") && propertyName === "cookies") {
    return createAstRawInputSignal({
      kind: "cookies",
      evidence: COOKIE_EVIDENCE,
      location,
      statement,
    });
  }

  return undefined;
}

function rawRouteOrSearchMemberSignal(
  objectName: string,
  propertyName: string,
  location: AstLocation,
  statement: string,
): RawInputSignal | undefined {
  if (objectName === "params" || propertyName === "params") {
    return createAstRawInputSignal({
      kind: "route-params",
      evidence: "Route parameters are read directly.",
      location,
      statement,
    });
  }

  if (objectName.endsWith(SEARCH_PARAMS_PROPERTY) || propertyName === SEARCH_PARAMS_PROPERTY) {
    return createAstRawInputSignal({
      kind: SEARCH_PARAMS_KIND,
      evidence: SEARCH_PARAMS_EVIDENCE,
      location,
      statement,
    });
  }

  return undefined;
}

function rawInputSignalFromIdentifierNode(
  node: AstLikeNode,
  lines: readonly string[],
): RawInputSignal | undefined {
  const name = getAstName(node);

  if (name !== "params" && name !== SEARCH_PARAMS_PROPERTY) {
    return undefined;
  }

  const location = getNodeLocation(node);
  const statement = collectStatement(lines, location.line - 1);

  if (name === "params") {
    return createAstRawInputSignal({
      kind: "route-params",
      evidence: "Route parameters are read directly.",
      location,
      statement,
    });
  }

  return createAstRawInputSignal({
    kind: SEARCH_PARAMS_KIND,
    evidence: SEARCH_PARAMS_EVIDENCE,
    location,
    statement,
  });
}

function createAstRawInputSignal(input: {
  kind: RawInputSignal["kind"];
  evidence: string;
  location: AstLocation;
  statement: string;
}): RawInputSignal {
  return {
    line: input.location.line,
    column: input.location.column,
    kind: input.kind,
    statement: input.statement,
    variableName: findAssignedVariable(input.statement),
    evidence: input.evidence,
  };
}

function getMemberObjectName(node: AstLikeNode | undefined): string {
  if (!node || nodeType(node) !== MEMBER_EXPRESSION_NODE) return "";

  const object = (node as { object?: AstLikeNode }).object;

  if (nodeType(object) === MEMBER_EXPRESSION_NODE) {
    const left = getMemberObjectName(object);
    const right = getMemberPropertyName(object);
    return [left, right].filter(Boolean).join(".");
  }

  return getAstName(object);
}

function getMemberPropertyName(node: AstLikeNode | undefined): string {
  if (!node || nodeType(node) !== MEMBER_EXPRESSION_NODE) return "";

  const property = (node as { property?: AstLikeNode }).property;
  return getAstName(property);
}

function getAstName(node: AstLikeNode | undefined): string {
  if (!node) return "";

  const name = (node as { name?: unknown }).name;
  if (typeof name === "string") return name;

  const value = (node as { value?: unknown }).value;
  if (typeof value === "string" || typeof value === "number") return String(value);

  return "";
}

function reduceRawInputAstSignals(signals: RawInputSignal[]): RawInputSignal[] {
  const seen = new Set<string>();
  const reduced: RawInputSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}:${signal.column}:${signal.statement}`;
    if (seen.has(key)) continue;

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function collectStatement(lines: readonly string[], startIndex: number): string {
  const collected: string[] = [];
  let parenDepth = 0;

  for (let index = startIndex; index < Math.min(lines.length, startIndex + 8); index += 1) {
    const line = lines[index] ?? "";
    collected.push(line.trim());

    for (const char of line) {
      if (char === "(" || char === "{" || char === "[") parenDepth += 1;
      if (char === ")" || char === "}" || char === "]") parenDepth -= 1;
    }

    if (line.includes(";") && parenDepth <= 0) {
      break;
    }
  }

  return collected.join(" ").replace(/\s+/g, " ").trim();
}

function findAssignedVariable(line: string): string | undefined {
  const match = VARIABLE_ASSIGNMENT_RE.exec(line.trim());
  return match?.[1];
}
