import {
  traverseAst,
  type AstNode,
  type AstTraversalContext,
  type TraverseAstOptions,
} from "./traverse-ast";
const ARROWFUNCTIONEXPRESSION_TEXT = "ArrowFunctionExpression";
const FUNCTION_DECLARATION_TEXT = "function-declaration";
const FUNCTION_EXPRESSION_TEXT = "function-expression";
const FUNCTIONEXPRESSION_TEXT = "FunctionExpression";
const CLASSPRIVATEMETHOD_TEXT = "ClassPrivateMethod";
const ARROW_FUNCTION_TEXT = "arrow-function";
const OBJECT_METHOD_TEXT = "object-method";
const PRIVATEMETHOD_TEXT = "PrivateMethod";
const CLASS_METHOD_TEXT = "class-method";
const NAMED_EXPORT_TEXT = "named-export";
const OBJECTMETHOD_TEXT = "ObjectMethod";
const CONSTRUCTOR_TEXT = "constructor";
const CLASSMETHOD_TEXT = "ClassMethod";

const NOT_EXPORTED = "not-exported";

export type FunctionKind =
  | "function-declaration"
  | "function-expression"
  | "arrow-function"
  | "object-method"
  | "class-method"
  | "constructor"
  | "getter"
  | "setter"
  | "unknown";

export type FunctionAsyncKind =
  | "async"
  | "sync";

export type FunctionExportKind =
  | "default-export"
  | "named-export"
  | "not-exported";

export type FunctionInfo = {
  kind: FunctionKind;
  name: string;
  filePath?: string;
  line: number;
  column: number;
  startOffset: number;
  endOffset: number;
  lineCount: number;
  parameterCount: number;
  parameters: string[];
  asyncKind: FunctionAsyncKind;
  exportKind: FunctionExportKind;
  isGenerator: boolean;
  isAnonymous: boolean;
  isCallback: boolean;
  isReactComponentLike: boolean;
  isHookLike: boolean;
  parentType?: string;
  evidence: string;
};

export type FindFunctionsResult = {
  functions: FunctionInfo[];
  totalFunctions: number;
  declarations: number;
  expressions: number;
  arrowFunctions: number;
  objectMethods: number;
  classMethods: number;
  constructors: number;
  asyncFunctions: number;
  exportedFunctions: number;
  anonymousFunctions: number;
  callbackFunctions: number;
  reactComponentLikeFunctions: number;
  hookLikeFunctions: number;
  maxLineCount: number;
  maxParameterCount: number;
  uniqueNames: string[];
  hasFunctions: boolean;
};

export type FindFunctionsOptions = TraverseAstOptions & {
  filePath?: string;
  includeAnonymousFunctions?: boolean;
  includeCallbacks?: boolean;
  includeMethods?: boolean;
  includeArrowFunctions?: boolean;
};

const FUNCTION_NODE_TYPES = new Set([
  "FunctionDeclaration",
  FUNCTIONEXPRESSION_TEXT,
  ARROWFUNCTIONEXPRESSION_TEXT,
  OBJECTMETHOD_TEXT,
  CLASSMETHOD_TEXT,
  CLASSPRIVATEMETHOD_TEXT,
  PRIVATEMETHOD_TEXT,
]);

export function findFunctions(
  ast: unknown,
  options: FindFunctionsOptions = {},
): FindFunctionsResult {
  const functions: FunctionInfo[] = [];

  traverseAst(
    ast,
    (node, context) => {
      if (!isFunctionNode(node)) {
        return undefined;
      }

      if (
        node.type === ARROWFUNCTIONEXPRESSION_TEXT &&
        options.includeArrowFunctions === false
      ) {
        return undefined;
      }

      if (isMethodNode(node) && options.includeMethods === false) {
        return undefined;
      }

      const info = createFunctionInfo(node, context, {
        filePath: options.filePath,
      });

      if (info.isAnonymous && options.includeAnonymousFunctions === false) {
        return undefined;
      }

      if (info.isCallback && options.includeCallbacks === false) {
        return undefined;
      }

      functions.push(info);
      return undefined;
    },
    options,
  );

  const sortedFunctions = dedupeFunctions(functions).sort(compareFunctions);

  return {
    functions: sortedFunctions,
    totalFunctions: sortedFunctions.length,
    declarations: countFunctionKind(sortedFunctions, FUNCTION_DECLARATION_TEXT),
    expressions: countFunctionKind(sortedFunctions, FUNCTION_EXPRESSION_TEXT),
    arrowFunctions: countFunctionKind(sortedFunctions, ARROW_FUNCTION_TEXT),
    objectMethods: countFunctionKind(sortedFunctions, OBJECT_METHOD_TEXT),
    classMethods: countFunctionKind(sortedFunctions, CLASS_METHOD_TEXT),
    constructors: countFunctionKind(sortedFunctions, CONSTRUCTOR_TEXT),
    asyncFunctions: sortedFunctions.filter((fn) => fn.asyncKind === "async").length,
    exportedFunctions: sortedFunctions.filter((fn) => fn.exportKind !== NOT_EXPORTED)
      .length,
    anonymousFunctions: sortedFunctions.filter((fn) => fn.isAnonymous).length,
    callbackFunctions: sortedFunctions.filter((fn) => fn.isCallback).length,
    reactComponentLikeFunctions: sortedFunctions.filter((fn) => fn.isReactComponentLike)
      .length,
    hookLikeFunctions: sortedFunctions.filter((fn) => fn.isHookLike).length,
    maxLineCount: maxNumber(sortedFunctions.map((fn) => fn.lineCount)),
    maxParameterCount: maxNumber(sortedFunctions.map((fn) => fn.parameterCount)),
    uniqueNames: uniqueSorted(
      sortedFunctions
        .map((fn) => fn.name)
        .filter((name) => name && name !== "(anonymous)"),
    ),
    hasFunctions: sortedFunctions.length > 0,
  };
}

export function findFunctionsByName(
  ast: unknown,
  name: string,
  options: FindFunctionsOptions = {},
): FunctionInfo[] {
  const targetName = name.trim();

  if (!targetName) {
    return [];
  }

  return findFunctions(ast, options).functions.filter(
    (fn) => fn.name === targetName,
  );
}

export function findExportedFunctions(
  ast: unknown,
  options: FindFunctionsOptions = {},
): FunctionInfo[] {
  return findFunctions(ast, options).functions.filter(
    (fn) => fn.exportKind !== NOT_EXPORTED,
  );
}

export function findReactComponentFunctions(
  ast: unknown,
  options: FindFunctionsOptions = {},
): FunctionInfo[] {
  return findFunctions(ast, options).functions.filter(
    (fn) => fn.isReactComponentLike,
  );
}

export function findHookFunctions(
  ast: unknown,
  options: FindFunctionsOptions = {},
): FunctionInfo[] {
  return findFunctions(ast, options).functions.filter((fn) => fn.isHookLike);
}

export function findCallbackFunctions(
  ast: unknown,
  options: FindFunctionsOptions = {},
): FunctionInfo[] {
  return findFunctions(ast, {
    ...options,
    includeCallbacks: true,
  }).functions.filter((fn) => fn.isCallback);
}

export function countFunctions(
  ast: unknown,
  options: FindFunctionsOptions = {},
): number {
  return findFunctions(ast, options).totalFunctions;
}

export function hasFunctions(
  ast: unknown,
  options: FindFunctionsOptions = {},
): boolean {
  return findFunctions(ast, options).hasFunctions;
}

export function getFunctionNames(
  ast: unknown,
  options: FindFunctionsOptions = {},
): string[] {
  return findFunctions(ast, options).uniqueNames;
}

export function createFunctionInfo(
  node: AstNode,
  context: AstTraversalContext,
  options: {
    filePath?: string;
  } = {},
): FunctionInfo {
  const name = getFunctionName(node, context);
  const location = getNodeLocation(node);
  const range = getNodeRange(node);
  const kind = getFunctionKind(node);
  const parameters = getFunctionParameters(node);
  const exportKind = inferFunctionExportKind(node, context);
  const isCallback = inferIsCallbackFunction(node, context);
  const finalName = name || "(anonymous)";

  return {
    kind,
    name: finalName,
    filePath: options.filePath ? normalizePath(options.filePath) : undefined,
    line: location.line,
    column: location.column,
    startOffset: range.start,
    endOffset: range.end,
    lineCount: getFunctionLineCount(node),
    parameterCount: parameters.length,
    parameters,
    asyncKind: node.async === true ? "async" : "sync",
    exportKind,
    isGenerator: node.generator === true,
    isAnonymous: !name,
    isCallback,
    isReactComponentLike: isReactComponentLikeName(finalName) || returnsJsxLike(node),
    isHookLike: isHookLikeName(finalName),
    parentType: context.parent?.type,
    evidence: `${kind} "${finalName}" found at ${location.line}:${location.column}.`,
  };
}

export function isFunctionNode(node: AstNode): boolean {
  return Boolean(node.type && FUNCTION_NODE_TYPES.has(node.type));
}

export function getFunctionKind(node: AstNode): FunctionKind {
  if (node.type === "FunctionDeclaration") {
    return FUNCTION_DECLARATION_TEXT;
  }

  if (node.type === FUNCTIONEXPRESSION_TEXT) {
    return FUNCTION_EXPRESSION_TEXT;
  }

  if (node.type === ARROWFUNCTIONEXPRESSION_TEXT) {
    return ARROW_FUNCTION_TEXT;
  }

  if (node.type === OBJECTMETHOD_TEXT) {
    return getMethodSpecialKind(node) ?? OBJECT_METHOD_TEXT;
  }

  if (
    node.type === CLASSMETHOD_TEXT ||
    node.type === CLASSPRIVATEMETHOD_TEXT ||
    node.type === PRIVATEMETHOD_TEXT
  ) {
    return getMethodSpecialKind(node) ?? CLASS_METHOD_TEXT;
  }

  return "unknown";
}

export function getFunctionName(
  node: AstNode,
  context?: AstTraversalContext,
): string {
  const id = getRecord(node.id);
  const directName = getString(id?.name);

  if (directName) {
    return directName;
  }

  const key = getRecord(node.key);
  const keyName = getString(key?.name) || getString(key?.value);

  if (keyName) {
    return keyName;
  }

  const parent = context?.parent;

  if (!parent) {
    return "";
  }

  if (parent.type === "VariableDeclarator") {
    const parentId = getRecord(parent.id);
    return getString(parentId?.name);
  }

  if (parent.type === "AssignmentExpression") {
    return getMemberOrIdentifierName(parent.left);
  }

  if (parent.type === "ObjectProperty" || parent.type === "Property") {
    const parentKey = getRecord(parent.key);
    return getString(parentKey?.name) || getString(parentKey?.value);
  }

  if (parent.type === "ExportDefaultDeclaration") {
    return "default";
  }

  return "";
}

export function getFunctionParameters(node: AstNode): string[] {
  const params = Array.isArray(node.params) ? node.params : [];

  return params.map(getParameterName).filter(Boolean);
}

export function getFunctionLineCount(node: AstNode): number {
  const startLine = normalizePositiveInteger(node.loc?.start?.line, 1);
  const endLine = normalizePositiveInteger(node.loc?.end?.line, startLine);

  return Math.max(1, endLine - startLine + 1);
}

export function isReactComponentLikeName(name: string): boolean {
  return /^[A-Z][A-Za-z0-9_]*$/.test(name) && name !== "Fragment";
}

export function isHookLikeName(name: string): boolean {
  return /^use[A-Z0-9][A-Za-z0-9_]*$/.test(name);
}

function getMethodSpecialKind(node: AstNode): FunctionKind | undefined {
  const kind = getString(node.kind);

  if (kind === CONSTRUCTOR_TEXT) {
    return CONSTRUCTOR_TEXT;
  }

  if (kind === "get") {
    return "getter";
  }

  if (kind === "set") {
    return "setter";
  }

  return undefined;
}

function inferFunctionExportKind(
  node: AstNode,
  context: AstTraversalContext,
): FunctionExportKind {
  const parent = context.parent;

  if (!parent) {
    return NOT_EXPORTED;
  }

  if (parent.type === "ExportDefaultDeclaration") {
    return "default-export";
  }

  if (parent.type === "ExportNamedDeclaration") {
    return NAMED_EXPORT_TEXT;
  }

  if (
    parent.type === "VariableDeclarator" &&
    context.ancestors.some((ancestor) => ancestor.type === "ExportNamedDeclaration")
  ) {
    return NAMED_EXPORT_TEXT;
  }

  return NOT_EXPORTED;
}

function inferIsCallbackFunction(
  node: AstNode,
  context: AstTraversalContext,
): boolean {
  const parent = context.parent;

  if (!parent) {
    return false;
  }

  if (
    parent.type === "CallExpression" ||
    parent.type === "OptionalCallExpression" ||
    parent.type === "NewExpression"
  ) {
    return true;
  }

  if (
    context.ancestors.some((ancestor) =>
      ["CallExpression", "OptionalCallExpression"].includes(ancestor.type ?? ""),
    ) &&
    (node.type === ARROWFUNCTIONEXPRESSION_TEXT || node.type === FUNCTIONEXPRESSION_TEXT)
  ) {
    return true;
  }

  return false;
}

function returnsJsxLike(node: AstNode): boolean {
  const body = getRecord(node.body);

  if (!body) {
    return false;
  }

  if (body.type === "JSXElement" || body.type === "JSXFragment") {
    return true;
  }

  let found = false;

  traverseAst(
    body,
    (child) => {
      if (child.type === "JSXElement" || child.type === "JSXFragment") {
        found = true;
        return "stop";
      }

      return undefined;
    },
    {
      maxDepth: 20,
    },
  );

  return found;
}

function getParameterName(value: unknown): string {
  const param = getRecord(value);

  if (!param) {
    return "";
  }

  if (param.type === "Identifier") {
    return getString(param.name);
  }

  if (param.type === "RestElement") {
    return `...${getParameterName(param.argument)}`;
  }

  if (param.type === "AssignmentPattern") {
    return getParameterName(param.left);
  }

  if (param.type === "ObjectPattern") {
    return "{...}";
  }

  if (param.type === "ArrayPattern") {
    return "[...]";
  }

  return "";
}

function getMemberOrIdentifierName(value: unknown): string {
  const record = getRecord(value);

  if (!record) {
    return "";
  }

  if (record.type === "Identifier") {
    return getString(record.name);
  }

  if (record.type === "MemberExpression" || record.type === "OptionalMemberExpression") {
    const property = getRecord(record.property);
    return getString(property?.name) || getString(property?.value);
  }

  return "";
}

function isMethodNode(node: AstNode): boolean {
  return (
    node.type === OBJECTMETHOD_TEXT ||
    node.type === CLASSMETHOD_TEXT ||
    node.type === CLASSPRIVATEMETHOD_TEXT ||
    node.type === PRIVATEMETHOD_TEXT
  );
}

function dedupeFunctions(functions: FunctionInfo[]): FunctionInfo[] {
  const seen = new Set<string>();
  const output: FunctionInfo[] = [];

  for (const fn of functions) {
    const key = [
      fn.kind,
      fn.name,
      fn.filePath ?? "",
      fn.line,
      fn.column,
      fn.startOffset,
      fn.endOffset,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(fn);
  }

  return output;
}

function compareFunctions(left: FunctionInfo, right: FunctionInfo): number {
  return (
    left.line - right.line ||
    left.column - right.column ||
    functionKindRank(right.kind) - functionKindRank(left.kind) ||
    left.name.localeCompare(right.name)
  );
}

function countFunctionKind(functions: FunctionInfo[], kind: FunctionKind): number {
  return functions.filter((fn) => fn.kind === kind).length;
}

function functionKindRank(kind: FunctionKind): number {
  const rank: Record<FunctionKind, number> = {
    [FUNCTION_DECLARATION_TEXT]: 9,
    [CLASS_METHOD_TEXT]: 8,
    [OBJECT_METHOD_TEXT]: 7,
    constructor: 6,
    getter: 5,
    setter: 4,
    [ARROW_FUNCTION_TEXT]: 3,
    [FUNCTION_EXPRESSION_TEXT]: 2,
    unknown: 0,
  };

  return rank[kind];
}

function getNodeLocation(node: AstNode | Record<string, unknown>): {
  line: number;
  column: number;
} {
  const loc = getRecord(node.loc);
  const start = getRecord(loc?.start);

  return {
    line: normalizePositiveInteger(start?.line, 1),
    column: normalizeNonNegativeInteger(start?.column, 0) + 1,
  };
}

function getNodeRange(node: AstNode | Record<string, unknown>): {
  start: number;
  end: number;
} {
  return {
    start: normalizeNonNegativeInteger(node.start, 0),
    end: normalizeNonNegativeInteger(node.end, 0),
  };
}

function maxNumber(values: number[]): number {
  return values.length > 0 ? Math.max(...values) : 0;
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function getRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function getString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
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

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}