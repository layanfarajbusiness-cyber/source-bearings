export type AstLikeNode = {
  type?: string;
  start?: number;
  end?: number;
  loc?: {
    start?: {
      line?: number;
      column?: number;
    };
    end?: {
      line?: number;
      column?: number;
    };
  };
  [key: string]: unknown;
};

export type AstVisitor = (node: AstLikeNode, parent: AstLikeNode | undefined) => void;

export function isAstNode(value: unknown): value is AstLikeNode {
  return typeof value === "object" && value !== null && typeof (value as AstLikeNode).type === "string";
}

export function walkAst(
  node: unknown,
  visitor: AstVisitor,
  parent?: AstLikeNode,
  seen: WeakSet<object> = new WeakSet(),
): void {
  if (!isAstNode(node)) return;

  if (seen.has(node)) return;
  seen.add(node);

  visitor(node, parent);

  for (const value of Object.values(node)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        walkAst(item, visitor, node, seen);
      }
      continue;
    }

    if (isAstNode(value)) {
      walkAst(value, visitor, node, seen);
    }
  }
}

export function findAstNodes(
  ast: unknown,
  predicate: (node: AstLikeNode, parent: AstLikeNode | undefined) => boolean,
): AstLikeNode[] {
  const matches: AstLikeNode[] = [];

  walkAst(ast, (node, parent) => {
    if (predicate(node, parent)) {
      matches.push(node);
    }
  });

  return matches;
}

export function hasAstNode(
  ast: unknown,
  predicate: (node: AstLikeNode, parent: AstLikeNode | undefined) => boolean,
): boolean {
  let found = false;

  walkAst(ast, (node, parent) => {
    if (!found && predicate(node, parent)) {
      found = true;
    }
  });

  return found;
}

export function nodeType(node: unknown): string {
  return isAstNode(node) ? node.type ?? "" : "";
}

export function getNodeLocation(node: AstLikeNode): { line: number; column: number } {
  const line = node.loc?.start?.line;
  const column = node.loc?.start?.column;

  return {
    line: typeof line === "number" && line > 0 ? line : 1,
    column: typeof column === "number" && column >= 0 ? column + 1 : 1,
  };
}

export function getPropertyName(node: unknown): string {
  if (!isAstNode(node)) return "";

  const name = (node as { name?: unknown }).name;
  if (typeof name === "string") return name;

  const value = (node as { value?: unknown }).value;
  if (typeof value === "string" || typeof value === "number") return String(value);

  return "";
}

export function isIdentifierNamed(node: unknown, name: string): boolean {
  return isAstNode(node) && node.type === "Identifier" && getPropertyName(node) === name;
}

export function isCallExpression(node: unknown): boolean {
  return isAstNode(node) && node.type === "CallExpression";
}

export function isMemberExpression(node: unknown): boolean {
  return isAstNode(node) && node.type === "MemberExpression";
}

export function getCallCalleeName(node: unknown): string {
  if (!isAstNode(node) || node.type !== "CallExpression") return "";

  const callee = (node as { callee?: unknown }).callee;

  if (isAstNode(callee) && callee.type === "Identifier") {
    return getPropertyName(callee);
  }

  if (isAstNode(callee) && callee.type === "MemberExpression") {
    const property = (callee as { property?: unknown }).property;
    return getPropertyName(property);
  }

  return "";
}
