import {
  Node,
  SyntaxKind,
  type ArrowFunction,
  type FunctionDeclaration,
  type FunctionExpression,
  type MethodDeclaration,
  type Node as TsMorphNode,
  type ParameterDeclaration,
  type SourceFile,
} from "ts-morph";

export type FunctionLikeNode =
  | FunctionDeclaration
  | FunctionExpression
  | ArrowFunction
  | MethodDeclaration;

export type FunctionBoundary = {
  name: string;
  parameterNames: string[];
  startLine: number;
  endLine: number;
  bodyText: string;
  fullText: string;
  isAsync: boolean;
  isExported: boolean;
};

export function getFunctionBoundaries(
  sourceFile: SourceFile,
): FunctionBoundary[] {
  const boundaries: FunctionBoundary[] = [];

  for (const fn of sourceFile.getFunctions()) {
    boundaries.push(getFunctionBoundary(fn));
  }

  for (const variable of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    const initializer = variable.getInitializer();

    if (!initializer) {
      continue;
    }

    if (
      !Node.isArrowFunction(initializer) &&
      !Node.isFunctionExpression(initializer)
    ) {
      continue;
    }

    boundaries.push({
      ...getFunctionBoundary(initializer),
      name: variable.getName(),
      isExported: isVariableDeclarationExported(variable),
    });
  }

  for (const method of sourceFile.getDescendantsOfKind(
    SyntaxKind.MethodDeclaration,
  )) {
    boundaries.push(getFunctionBoundary(method));
  }

  return dedupeBoundaries(boundaries).sort((a, b) => a.startLine - b.startLine);
}

export function getFunctionBoundary(node: FunctionLikeNode): FunctionBoundary {
  return {
    name: getFunctionName(node),
    parameterNames: getFunctionParameterNames(node),
    startLine: node.getStartLineNumber(),
    endLine: node.getEndLineNumber(),
    bodyText: getFunctionBodyText(node),
    fullText: node.getText(),
    isAsync: node.isAsync(),
    isExported: isFunctionExported(node),
  };
}

export function getFunctionParameterNames(node: FunctionLikeNode): string[] {
  return node.getParameters().map((parameter) => getParameterName(parameter));
}

export function getFunctionBodyText(node: FunctionLikeNode): string {
  const body = node.getBody();

  if (!body) {
    return "";
  }

  return body.getText();
}

export function getFunctionName(node: FunctionLikeNode): string {
  if (Node.isFunctionDeclaration(node) || Node.isMethodDeclaration(node)) {
    return node.getName() ?? "anonymous";
  }

  const parent = node.getParent();

  if (Node.isVariableDeclaration(parent)) {
    return parent.getName();
  }

  return "anonymous";
}

export function findFunctionContainingNode(
  sourceFile: SourceFile,
  targetNode: TsMorphNode,
): FunctionBoundary | null {
  return (
    getFunctionBoundaries(sourceFile).find(
      (boundary) =>
        targetNode.getStartLineNumber() >= boundary.startLine &&
        targetNode.getEndLineNumber() <= boundary.endLine,
    ) ?? null
  );
}

export function findFunctionByName(
  sourceFile: SourceFile,
  functionName: string,
): FunctionBoundary | null {
  return (
    getFunctionBoundaries(sourceFile).find(
      (boundary) => boundary.name === functionName,
    ) ?? null
  );
}

export function isFunctionLikeNode(
  node: TsMorphNode,
): node is FunctionLikeNode {
  return (
    Node.isFunctionDeclaration(node) ||
    Node.isFunctionExpression(node) ||
    Node.isArrowFunction(node) ||
    Node.isMethodDeclaration(node)
  );
}

export function getFunctionLikeAncestor(
  node: TsMorphNode,
): FunctionLikeNode | null {
  return (
    node.getFirstAncestor((ancestor): ancestor is FunctionLikeNode =>
      isFunctionLikeNode(ancestor),
    ) ?? null
  );
}

export function getFunctionTextBeforeNode(node: TsMorphNode): string {
  const functionLike = getFunctionLikeAncestor(node);

  if (!functionLike) {
    return "";
  }

  const body = functionLike.getBody();

  if (!body) {
    return "";
  }

  const fullText = node.getSourceFile().getFullText();

  return fullText.slice(body.getStart(), node.getStart());
}

export function getFunctionTextAfterNode(node: TsMorphNode): string {
  const functionLike = getFunctionLikeAncestor(node);

  if (!functionLike) {
    return "";
  }

  const body = functionLike.getBody();

  if (!body) {
    return "";
  }

  const fullText = node.getSourceFile().getFullText();

  return fullText.slice(node.getEnd(), body.getEnd());
}

export function getParameterName(parameter: ParameterDeclaration): string {
  const nameNode = parameter.getNameNode();

  if (Node.isIdentifier(nameNode)) {
    return nameNode.getText();
  }

  if (Node.isObjectBindingPattern(nameNode)) {
    return nameNode.getText();
  }

  if (Node.isArrayBindingPattern(nameNode)) {
    return nameNode.getText();
  }

  return parameter.getName();
}

export function functionHasParameter(
  node: FunctionLikeNode,
  parameterName: string,
): boolean {
  return getFunctionParameterNames(node).includes(parameterName);
}

export function getParameterIndex(
  node: FunctionLikeNode,
  parameterName: string,
): number {
  return getFunctionParameterNames(node).findIndex(
    (name) => name === parameterName,
  );
}

export function getParameterAtIndex(
  node: FunctionLikeNode,
  index: number,
): string | null {
  return getFunctionParameterNames(node)[index] ?? null;
}

export function isFunctionExported(node: FunctionLikeNode): boolean {
  if (Node.isFunctionDeclaration(node)) {
    return node.isExported();
  }

  if (Node.isMethodDeclaration(node)) {
    return false;
  }

  const parent = node.getParent();

  if (Node.isVariableDeclaration(parent)) {
    return isVariableDeclarationExported(parent);
  }

  return false;
}

function isVariableDeclarationExported(node: TsMorphNode): boolean {
  const variableStatement = node.getFirstAncestorByKind(
    SyntaxKind.VariableStatement,
  );

  return variableStatement?.isExported() ?? false;
}

function dedupeBoundaries(boundaries: FunctionBoundary[]): FunctionBoundary[] {
  const seen = new Set<string>();
  const deduped: FunctionBoundary[] = [];

  for (const boundary of boundaries) {
    const key = `${boundary.name}:${boundary.startLine}:${boundary.endLine}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(boundary);
  }

  return deduped;
}

function hasIsExported(node: unknown): node is { isExported: () => boolean } {
  return (
    node !== null &&
    typeof node === "object" &&
    "isExported" in node &&
    typeof (node as { isExported?: unknown }).isExported === "function"
  );
}
