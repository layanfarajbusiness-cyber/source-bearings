import {
  findAstNodes,
  nodeType,
  type AstLikeNode,
} from "../shared/ast-utils";
import type { PerformanceDetector } from "./performance-rule-helpers";
import {
  activeFiles,
  isReactRenderSurface,
  createFinding,
  pathOf,
  sourceOf,
} from "./performance-rule-helpers";

const MEMBEREXPRESSION_TEXT = "MemberExpression";
const CALLEXPRESSION_TEXT = "CallExpression";
const JSON_PARSE_TEXT = "json-parse";

type HeavyRenderSignal = {
  token: string;
  kind:
    | "sort"
    | "reduce"
    | "date"
    | "intl"
    | "json-parse"
    | "filter-map-chain"
    | "unknown";
};

export const p005HeavyComputationInsideRender: PerformanceDetector = {
  id: "P-005",
  name: "Heavy computation inside render",
  detect(context) {
    return activeFiles(context).flatMap((file) => {
      const source = sourceOf(file);

        if (!isReactRenderSurface(file, source)) {
          return [];
        }

      if (!source) {
        return [];
      }

      if (/\buseMemo\s*\(/.test(source)) {
        return [];
      }

      const fileWithAst = file as typeof file & { ast?: unknown };
      const signal = findHeavyRenderSignal(fileWithAst.ast, source);

      if (!signal) {
        return [];
      }

      return [
        createFinding({
          ruleId: p005HeavyComputationInsideRender.id,
          filePath: pathOf(file),
          source,
          token: signal.token,
          title: "Heavy computation runs during render",
          message:
            "Expensive calculations inside render can repeat on every render and slow down interaction.",
          recommendation:
            "Move expensive work outside render, precompute it, memoize it with useMemo, or perform it server-side.",
        }),
      ];
    });
  },
};

function findHeavyRenderSignal(ast: unknown, source: string): HeavyRenderSignal | undefined {
  const astSignal = findHeavyRenderAstSignal(ast);

  if (astSignal) {
    return astSignal;
  }

  return findHeavyRenderTextSignal(source);
}

function findHeavyRenderAstSignal(ast: unknown): HeavyRenderSignal | undefined {
  const calls = findAstNodes(ast, (node) => nodeType(node) === CALLEXPRESSION_TEXT);

  if (calls.length === 0) {
    return undefined;
  }

  for (const call of calls) {
    const callee = (call as { callee?: AstLikeNode }).callee;

    if (nodeType(callee) === MEMBEREXPRESSION_TEXT) {
      const property = (callee as { property?: AstLikeNode }).property;
      const propertyName = getAstName(property);

      if (propertyName === "sort") {
        return { token: ".sort", kind: "sort" };
      }

      if (propertyName === "reduce") {
        return { token: ".reduce", kind: "reduce" };
      }
    }

    if (isJsonParseCall(callee)) {
      return { token: "JSON.parse", kind: JSON_PARSE_TEXT };
    }
  }

  const newExpressions = findAstNodes(ast, (node) => nodeType(node) === "NewExpression");

  for (const node of newExpressions) {
    const callee = (node as { callee?: AstLikeNode }).callee;
    const calleeName = getMemberName(callee);

    if (calleeName === "Date") {
      return { token: "new Date", kind: "date" };
    }

    if (calleeName.startsWith("Intl.")) {
      return { token: "new Intl", kind: "intl" };
    }
  }

  if (hasFilterMapChain(ast)) {
    return { token: ".filter", kind: "filter-map-chain" };
  }

  return undefined;
}

function findHeavyRenderTextSignal(source: string): HeavyRenderSignal | undefined {
  if (/\.sort\s*\(/.test(source)) {
    return { token: ".sort", kind: "sort" };
  }

  if (/\.reduce\s*\(/.test(source)) {
    return { token: ".reduce", kind: "reduce" };
  }

  if (/new\s+Intl\./.test(source)) {
    return { token: "new Intl", kind: "intl" };
  }

  if (/new\s+Date\s*\(/.test(source)) {
    return { token: "new Date", kind: "date" };
  }

  if (/JSON\.parse\s*\(/.test(source)) {
    return { token: "JSON.parse", kind: JSON_PARSE_TEXT };
  }

  if (/\.filter\s*\([\s\S]*?\.map\s*\(/m.test(source)) {
    return { token: ".filter", kind: "filter-map-chain" };
  }

  return undefined;
}

function isJsonParseCall(callee: AstLikeNode | undefined): boolean {
  if (nodeType(callee) !== MEMBEREXPRESSION_TEXT) {
    return false;
  }

  const object = (callee as { object?: AstLikeNode }).object;
  const property = (callee as { property?: AstLikeNode }).property;

  return getAstName(object) === "JSON" && getAstName(property) === "parse";
}

function hasFilterMapChain(ast: unknown): boolean {
  const calls = findAstNodes(ast, (node) => nodeType(node) === CALLEXPRESSION_TEXT);

  return calls.some((call) => {
    const callee = (call as { callee?: AstLikeNode }).callee;

    if (nodeType(callee) !== MEMBEREXPRESSION_TEXT) {
      return false;
    }

    const property = (callee as { property?: AstLikeNode }).property;
    if (getAstName(property) !== "map") {
      return false;
    }

    const object = (callee as { object?: AstLikeNode }).object;
    if (nodeType(object) !== CALLEXPRESSION_TEXT) {
      return false;
    }

    const innerCallee = (object as { callee?: AstLikeNode }).callee;
    if (nodeType(innerCallee) !== MEMBEREXPRESSION_TEXT) {
      return false;
    }

    const innerProperty = (innerCallee as { property?: AstLikeNode }).property;
    return getAstName(innerProperty) === "filter";
  });
}

function getMemberName(node: AstLikeNode | undefined): string {
  if (!node) return "";

  if (nodeType(node) === "Identifier") {
    return getAstName(node);
  }

  if (nodeType(node) !== MEMBEREXPRESSION_TEXT) {
    return "";
  }

  const object = (node as { object?: AstLikeNode }).object;
  const property = (node as { property?: AstLikeNode }).property;
  const objectName = getMemberName(object) || getAstName(object);
  const propertyName = getAstName(property);

  if (!objectName) return propertyName;
  if (!propertyName) return objectName;

  return `${objectName}.${propertyName}`;
}

function getAstName(node: AstLikeNode | undefined): string {
  if (!node) return "";

  const name = (node as { name?: unknown }).name;
  if (typeof name === "string") return name;

  const value = (node as { value?: unknown }).value;
  if (typeof value === "string" || typeof value === "number") return String(value);

  return "";
}
