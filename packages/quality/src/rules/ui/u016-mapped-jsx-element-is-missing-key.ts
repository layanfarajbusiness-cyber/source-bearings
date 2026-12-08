import {
  findAstNodes,
  getNodeLocation,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";
import type { UiDetector } from "./u-rule-helpers";
import { activeFiles, createFinding, pathOf, sourceOf } from "./u-rule-helpers";

export const u016MappedJSXElementIsMissingKey: UiDetector = {
  id: "U-016",
  name: "Mapped JSX element is missing key",
  detect(context) {
    const findings = [];

    for (const file of activeFiles(context)) {
        const source = sourceOf(file);
        const filePath = pathOf(file);

      if (!source || !filePath) {
        continue;
      }

      const fileWithAst = file as typeof file & { ast?: unknown };
      const signals = findMappedJsxMissingKeySignals(fileWithAst.ast, source);

      for (const signal of signals) {
        findings.push(
          createFinding({
            ruleId: u016MappedJSXElementIsMissingKey.id,
            filePath,
            source,
            token: signal.token,
            title: "Mapped JSX list item is missing key",
            message:
              "A JSX element returned from a map() call does not appear to include a key prop.",
            recommendation:
              "Add a stable key prop to the top-level JSX element returned by map(). Prefer a stable ID over the array index.",
          }),
        );
      }
    }

    return findings;
  },
};

type MissingKeySignal = {
  line: number;
  column: number;
  token: string;
};

function findMappedJsxMissingKeySignals(ast: unknown, source: string): MissingKeySignal[] {
  const astSignals = findMappedJsxMissingKeyAstSignals(ast, source);

  if (astSignals.length > 0) {
    return astSignals;
  }

  return findMappedJsxMissingKeyTextSignals(source);
}

function findMappedJsxMissingKeyAstSignals(ast: unknown, source: string): MissingKeySignal[] {
  const mapCalls = findAstNodes(ast, (node) => {
    if (nodeType(node) !== "CallExpression") return false;

    const callee = (node as { callee?: AstLikeNode }).callee;
    if (nodeType(callee) !== "MemberExpression") return false;

    const property = (callee as { property?: AstLikeNode }).property;
    return getAstName(property) === "map";
  });

  if (mapCalls.length === 0) {
    return [];
  }

  const signals: MissingKeySignal[] = [];

  for (const call of mapCalls) {
    const returnedJsx = getMapReturnedJsx(call);

    if (!returnedJsx) {
      continue;
    }

    if (jsxHasKeyProp(returnedJsx)) {
      continue;
    }

    const location = getNodeLocation(returnedJsx);
    signals.push({
      line: location.line,
      column: location.column,
      token: getSourceSlice(returnedJsx, source) || ".map",
    });
  }

  return dedupeSignals(signals);
}

function getMapReturnedJsx(call: AstLikeNode): AstLikeNode | undefined {
  const args = (call as { arguments?: unknown[] }).arguments;

  if (!Array.isArray(args) || args.length === 0) {
    return undefined;
  }

  const callback = args[0];

  if (!isAstNode(callback)) {
    return undefined;
  }

  if (nodeType(callback) === "ArrowFunctionExpression") {
    const body = (callback as { body?: AstLikeNode }).body;

    if (isJsxNode(body)) {
      return body;
    }

    return findReturnJsx(body);
  }

  if (nodeType(callback) === "FunctionExpression") {
    return findReturnJsx(callback);
  }

  return undefined;
}

function findReturnJsx(node: AstLikeNode | undefined): AstLikeNode | undefined {
  if (!node) return undefined;

  const returns = findAstNodes(node, (candidate) => nodeType(candidate) === "ReturnStatement");

  for (const returnNode of returns) {
    const argument = (returnNode as { argument?: AstLikeNode }).argument;
    if (isJsxNode(argument)) {
      return argument;
    }
  }

  return undefined;
}

function jsxHasKeyProp(node: AstLikeNode): boolean {
  if (nodeType(node) === "JSXFragment") {
    return false;
  }

  if (nodeType(node) !== "JSXElement") {
    return false;
  }

  const openingElement = (node as { openingElement?: AstLikeNode }).openingElement;
  const attributes = (openingElement as { attributes?: unknown[] } | undefined)?.attributes;

  if (!Array.isArray(attributes)) {
    return false;
  }

  return attributes.some((attribute) => {
    if (!isAstNode(attribute)) return false;
    if (nodeType(attribute) !== "JSXAttribute") return false;

    const name = (attribute as { name?: AstLikeNode }).name;
    return getAstName(name) === "key";
  });
}

function findMappedJsxMissingKeyTextSignals(source: string): MissingKeySignal[] {
  if (!/\.map\s*\(/.test(source)) {
    return [];
  }

  if (/\bkey\s*=/.test(source)) {
    return [];
  }

  const lines = source.split(/\r?\n/);
  const lineIndex = lines.findIndex((line) => /\.map\s*\(/.test(line));
  const line = lines[lineIndex] ?? "";

  return [
    {
      line: Math.max(1, lineIndex + 1),
      column: Math.max(1, line.indexOf(".map") + 1),
      token: ".map",
    },
  ];
}

function isJsxNode(node: unknown): node is AstLikeNode {
  return isAstNode(node) && (nodeType(node) === "JSXElement" || nodeType(node) === "JSXFragment");
}

function isAstNode(node: unknown): node is AstLikeNode {
  return typeof node === "object" && node !== null && typeof (node as AstLikeNode).type === "string";
}

function getAstName(node: AstLikeNode | undefined): string {
  if (!node) return "";

  const name = (node as { name?: unknown }).name;
  if (typeof name === "string") return name;

  const value = (node as { value?: unknown }).value;
  if (typeof value === "string" || typeof value === "number") return String(value);

  return "";
}

function getSourceSlice(node: AstLikeNode, source: string): string {
  const start = typeof node.start === "number" ? node.start : undefined;
  const end = typeof node.end === "number" ? node.end : undefined;

  if (start === undefined || end === undefined || start < 0 || end <= start || end > source.length) {
    return "";
  }

  return source.slice(start, end).trim();
}

function dedupeSignals(signals: MissingKeySignal[]): MissingKeySignal[] {
  const seen = new Set<string>();
  const deduped: MissingKeySignal[] = [];

  for (const signal of signals) {
    const key = `${signal.line}:${signal.column}:${signal.token}`;
    if (seen.has(key)) continue;

    seen.add(key);
    deduped.push(signal);
  }

  return deduped;
}
