export type AstNode = {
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

export type AstParent = AstNode | undefined;

export type AstVisitResult =
  | void
  | false
  | "skip"
  | "stop";

export type AstVisitor = {
  enter?: (node: AstNode, context: AstTraversalContext) => AstVisitResult;
  leave?: (node: AstNode, context: AstTraversalContext) => AstVisitResult;
};

export type AstTraversalContext = {
  parent?: AstNode;
  key?: string;
  index?: number;
  depth: number;
  path: AstTraversalPathItem[];
  ancestors: AstNode[];
  stop: () => void;
  skip: () => void;
};

export type AstTraversalPathItem = {
  key: string;
  index?: number;
  nodeType?: string;
};

export type TraverseAstOptions = {
  maxDepth?: number;
  includeKeys?: string[];
  excludeKeys?: string[];
  visitArrays?: boolean;
};

export type TraverseAstResult = {
  visited: number;
  maxDepthReached: number;
  stopped: boolean;
};

const DEFAULT_MAX_DEPTH = 200;

const DEFAULT_EXCLUDED_KEYS = new Set([
  "parent",
  "comments",
  "tokens",
  "leadingComments",
  "trailingComments",
  "innerComments",
]);

export function traverseAst(
  root: unknown,
  visitor: AstVisitor | ((node: AstNode, context: AstTraversalContext) => AstVisitResult),
  options: TraverseAstOptions = {},
): TraverseAstResult {
  const state = {
    visited: 0,
    maxDepthReached: 0,
    stopped: false,
  };

  const normalizedVisitor =
    typeof visitor === "function"
      ? {
          enter: visitor,
        }
      : visitor;

  const visit = (
    value: unknown,
    input: {
      parent?: AstNode;
      key?: string;
      index?: number;
      depth: number;
      path: AstTraversalPathItem[];
      ancestors: AstNode[];
    },
  ): void => {
    if (state.stopped) {
      return;
    }

    if (!isAstNode(value)) {
      return;
    }

    if (input.depth > (options.maxDepth ?? DEFAULT_MAX_DEPTH)) {
      state.maxDepthReached = Math.max(state.maxDepthReached, input.depth);
      return;
    }

    state.visited += 1;
    state.maxDepthReached = Math.max(state.maxDepthReached, input.depth);

    let shouldSkipChildren = false;

    const context: AstTraversalContext = {
      parent: input.parent,
      key: input.key,
      index: input.index,
      depth: input.depth,
      path: input.path,
      ancestors: input.ancestors,
      stop: () => {
        state.stopped = true;
      },
      skip: () => {
        shouldSkipChildren = true;
      },
    };

    const enterResult = normalizedVisitor.enter?.(value, context);

    if (enterResult === "stop") {
      state.stopped = true;
      return;
    }

    if (enterResult === false || enterResult === "skip") {
      shouldSkipChildren = true;
    }

    if (!shouldSkipChildren) {
      for (const child of getAstChildren(value, options)) {
        if (state.stopped) {
          break;
        }

        visit(child.value, {
          parent: value,
          key: child.key,
          index: child.index,
          depth: input.depth + 1,
          path: [
            ...input.path,
            {
              key: child.key,
              index: child.index,
              nodeType: getNodeType(child.value),
            },
          ],
          ancestors: [...input.ancestors, value],
        });
      }
    }

    if (state.stopped) {
      return;
    }

    const leaveResult = normalizedVisitor.leave?.(value, context);

    if (leaveResult === "stop") {
      state.stopped = true;
    }
  };

  visit(root, {
    depth: 0,
    path: [],
    ancestors: [],
  });

  return state;
}

export function findAstNodes(
  root: unknown,
  predicate: (node: AstNode, context: AstTraversalContext) => boolean,
  options: TraverseAstOptions = {},
): AstNode[] {
  const matches: AstNode[] = [];

  traverseAst(
    root,
    (node, context) => {
      if (predicate(node, context)) {
        matches.push(node);
      }
    },
    options,
  );

  return matches;
}

export function findFirstAstNode(
  root: unknown,
  predicate: (node: AstNode, context: AstTraversalContext) => boolean,
  options: TraverseAstOptions = {},
): AstNode | undefined {
  let match: AstNode | undefined;

  traverseAst(
    root,
    (node, context) => {
      if (predicate(node, context)) {
        match = node;
        return "stop";
      }

      return undefined;
    },
    options,
  );

  return match;
}

export function findAstNodesByType(
  root: unknown,
  type: string | string[],
  options: TraverseAstOptions = {},
): AstNode[] {
  const types = new Set(Array.isArray(type) ? type : [type]);

  return findAstNodes(root, (node) => Boolean(node.type && types.has(node.type)), options);
}

export function findFirstAstNodeByType(
  root: unknown,
  type: string | string[],
  options: TraverseAstOptions = {},
): AstNode | undefined {
  const types = new Set(Array.isArray(type) ? type : [type]);

  return findFirstAstNode(
    root,
    (node) => Boolean(node.type && types.has(node.type)),
    options,
  );
}

export function getAstChildren(
  node: AstNode,
  options: TraverseAstOptions = {},
): Array<{
  key: string;
  index?: number;
  value: unknown;
}> {
  const children: Array<{
    key: string;
    index?: number;
    value: unknown;
  }> = [];

  const includeKeys = options.includeKeys
    ? new Set(options.includeKeys)
    : undefined;

  const excludeKeys = new Set([
    ...DEFAULT_EXCLUDED_KEYS,
    ...(options.excludeKeys ?? []),
  ]);

  for (const [key, value] of Object.entries(node)) {
    if (includeKeys && !includeKeys.has(key)) {
      continue;
    }

    if (excludeKeys.has(key)) {
      continue;
    }

    if (key === "type" || key === "start" || key === "end" || key === "loc") {
      continue;
    }

    if (Array.isArray(value)) {
      if (options.visitArrays === false) {
        continue;
      }

      value.forEach((item, index) => {
        if (isAstNode(item)) {
          children.push({
            key,
            index,
            value: item,
          });
        }
      });

      continue;
    }

    if (isAstNode(value)) {
      children.push({
        key,
        value,
      });
    }
  }

  return children;
}

export function getAstAncestorsByType(
  context: AstTraversalContext,
  type: string | string[],
): AstNode[] {
  const types = new Set(Array.isArray(type) ? type : [type]);

  return context.ancestors.filter((ancestor) =>
    Boolean(ancestor.type && types.has(ancestor.type)),
  );
}

export function hasAstAncestorType(
  context: AstTraversalContext,
  type: string | string[],
): boolean {
  return getAstAncestorsByType(context, type).length > 0;
}

export function getAstPathString(path: AstTraversalPathItem[]): string {
  if (path.length === 0) {
    return "$";
  }

  return [
    "$",
    ...path.map((item) =>
      item.index === undefined ? item.key : `${item.key}[${item.index}]`,
    ),
  ].join(".");
}

export function isAstNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

export function getNodeType(value: unknown): string | undefined {
  return isAstNode(value) ? value.type : undefined;
}

export function getNodeLocation(node: AstNode): {
  line: number;
  column: number;
} {
  return {
    line: normalizePositiveInteger(node.loc?.start?.line, 1),
    column: normalizeNonNegativeInteger(node.loc?.start?.column, 0) + 1,
  };
}

export function getNodeRange(node: AstNode): {
  start: number;
  end: number;
} {
  return {
    start: normalizeNonNegativeInteger(node.start, 0),
    end: normalizeNonNegativeInteger(node.end, 0),
  };
}

export function getNodeText(
  node: AstNode,
  source: string,
  fallback = "",
): string {
  const range = getNodeRange(node);

  if (range.end <= range.start || range.start < 0 || range.end > source.length) {
    return fallback;
  }

  return source.slice(range.start, range.end);
}

export function countAstNodes(
  root: unknown,
  options: TraverseAstOptions = {},
): number {
  return traverseAst(root, () => undefined, options).visited;
}

function normalizePositiveInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.floor(value));
}

function normalizeNonNegativeInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.floor(value));
}