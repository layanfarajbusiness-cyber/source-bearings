import {
  findAstNodes,
  getNodeLocation,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";
import type {
  BoundaryFunction,
  SchemaSignal,
} from "./d007-schema-types";

const SCHEMA_OBJECT_EVIDENCE = "Schema/contract/validator object detected.";
const MEMBER_EXPRESSION_NODE = "MemberExpression";

export function findSchemaAstSignals(ast: unknown, source: string): SchemaSignal[] {
  const calls = findAstNodes(ast, (node) => nodeType(node) === "CallExpression");
  const declarations = findAstNodes(ast, (node) => {
    const type = nodeType(node);
    return type === "VariableDeclarator" || type === "PropertyDefinition";
  });

  const lines = source.split(/\r?\n/);
  const signals: SchemaSignal[] = [];

  for (const node of calls) {
    const signal = schemaSignalFromCallNode(node, lines);
    if (signal) signals.push(signal);
  }

  for (const node of declarations) {
    const signal = schemaSignalFromDeclarationNode(node, lines);
    if (signal) signals.push(signal);
  }

  return reduceAstSchemaSignals(signals);
}

export function findBoundaryAstFunctions(
  ast: unknown,
  source: string,
): BoundaryFunction[] {
  const functionNodes = findAstNodes(ast, (node) => {
    const type = nodeType(node);
    return (
      type === "FunctionDeclaration" ||
      type === "FunctionExpression" ||
      type === "ArrowFunctionExpression" ||
      type === "VariableDeclaration"
    );
  });

  const boundaries: BoundaryFunction[] = [];

  for (const node of functionNodes) {
    const boundary = boundaryFunctionFromAstNode(node, source);
    if (boundary) boundaries.push(boundary);
  }

  return reduceBoundaryFunctions(boundaries);
}

function collectAstStatement(lines: readonly string[], lineIndex: number): string {
  const current = lines[lineIndex] ?? "";
  const previous = lines[lineIndex - 1] ?? "";
  const next = lines[lineIndex + 1] ?? "";

  return [previous, current, next]
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");
}

function schemaSignalFromCallNode(
  node: AstLikeNode,
  lines: readonly string[],
): SchemaSignal | undefined {
  const callee = (node as { callee?: AstLikeNode }).callee;
  const location = getNodeLocation(node);
  const statement = collectAstStatement(lines, location.line - 1);

  if (callee && nodeType(callee) === MEMBER_EXPRESSION_NODE) {
    return schemaSignalFromMemberCall(callee, location.line);
  }

  return schemaSignalFromStatement(statement, location.line);
}

function schemaSignalFromMemberCall(
  callee: AstLikeNode,
  line: number,
): SchemaSignal | undefined {
  const objectName = getMemberObjectName(callee);
  const propertyName = getMemberPropertyName(callee);

  if (propertyName === "safeParse") {
    return {
      line,
      kind: "safe-parse",
      evidence: "safeParse validation call detected.",
    };
  }

  if (propertyName === "parse") {
    return {
      line,
      kind: "parse",
      evidence: "parse validation call detected.",
    };
  }

  return schemaSignalFromLibraryObject(objectName, line);
}

function schemaSignalFromLibraryObject(
  objectName: string,
  line: number,
): SchemaSignal | undefined {
  if (objectName === "z" || objectName === "zod") {
    return {
      line,
      kind: "zod",
      evidence: "Zod schema definition detected.",
    };
  }

  if (objectName.toLowerCase() === "yup") {
    return {
      line,
      kind: "yup",
      evidence: "Yup schema definition detected.",
    };
  }

  if (objectName.toLowerCase() === "joi") {
    return {
      line,
      kind: "joi",
      evidence: "Joi schema definition detected.",
    };
  }

  if (objectName === "v" || objectName.toLowerCase() === "valibot") {
    return {
      line,
      kind: "valibot",
      evidence: "Valibot schema definition detected.",
    };
  }

  return undefined;
}

function schemaSignalFromStatement(
  statement: string,
  line: number,
): SchemaSignal | undefined {
  if (/\b(Schema|Contract|Validator)\b/.test(statement)) {
    return {
      line,
      kind: "schema-object",
      evidence: SCHEMA_OBJECT_EVIDENCE,
    };
  }

  return undefined;
}

function schemaSignalFromDeclarationNode(
  node: AstLikeNode,
  lines: readonly string[],
): SchemaSignal | undefined {
  const location = getNodeLocation(node);
  const statement = collectAstStatement(lines, location.line - 1);

  if (/\b[a-zA-Z_$][\w$]*(Schema|Contract|Validator)\b/.test(statement)) {
    return {
      line: location.line,
      kind: "schema-object",
      evidence: SCHEMA_OBJECT_EVIDENCE,
    };
  }

  return undefined;
}

function boundaryFunctionFromAstNode(
  node: AstLikeNode,
  source: string,
): BoundaryFunction | undefined {
  const sourceBlock = sourceSliceForNode(node, source);
  if (!sourceBlock) return undefined;

  const name = inferBoundaryFunctionName(node, sourceBlock);
  if (!name) return undefined;

  const startLine = getNodeLocation(node).line;

  return {
    name,
    startLine,
    endLine: inferEndLine(node, sourceBlock, startLine),
    source: sourceBlock,
  };
}

function inferBoundaryFunctionName(node: AstLikeNode, sourceBlock: string): string {
  const directName = getAstName((node as { id?: AstLikeNode }).id);
  if (isBoundaryLikeName(directName)) return directName;

  const declarations = (node as { declarations?: Array<{ id?: AstLikeNode }> }).declarations;
  if (Array.isArray(declarations)) {
    for (const declaration of declarations) {
      const name = getAstName(declaration.id);
      if (isBoundaryLikeName(name)) return name;
    }
  }

  const textMatch = /(?:export\s+)?(?:async\s+)?function\s+([A-Z]+|[a-zA-Z_$][\w$]*)\s*\(|(?:export\s+)?const\s+([A-Z]+|[a-zA-Z_$][\w$]*)\s*=/.exec(
    sourceBlock,
  );
  const textName = textMatch?.[1] ?? textMatch?.[2] ?? "";
  return isBoundaryLikeName(textName) ? textName : "";
}

function isBoundaryLikeName(name: string): boolean {
  return /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/i.test(name) ||
    /action|handler|route|submit|create|update|delete|save|process/i.test(name);
}

function inferEndLine(
  node: AstLikeNode,
  sourceBlock: string,
  startLine: number,
): number {
  return startLine + sourceBlock.split(/\r?\n/).length - 1;
}

function sourceSliceForNode(node: AstLikeNode | undefined, source: string): string {
  const start = typeof node?.start === "number" ? node.start : undefined;
  const end = typeof node?.end === "number" ? node.end : undefined;

  if (start === undefined || end === undefined || start < 0 || end <= start || end > source.length) {
    return "";
  }

  return source.slice(start, end).trim();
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

function reduceAstSchemaSignals(signals: SchemaSignal[]): SchemaSignal[] {
  const seen = new Set<string>();
  const reduced: SchemaSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.line}`;
    if (seen.has(key)) continue;

    seen.add(key);
    reduced.push(signal);
  }

  return reduced;
}

function reduceBoundaryFunctions(boundaries: BoundaryFunction[]): BoundaryFunction[] {
  const seen = new Set<string>();
  const reduced: BoundaryFunction[] = [];

  for (const boundary of boundaries) {
    const key = `${boundary.name}:${boundary.startLine}:${boundary.endLine}`;
    if (seen.has(key)) continue;

    seen.add(key);
    reduced.push(boundary);
  }

  return reduced;
}
