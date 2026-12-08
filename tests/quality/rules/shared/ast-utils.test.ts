import { describe, expect, test } from "vitest";
import {
  findAstNodes,
  getCallCalleeName,
  getNodeLocation,
  getPropertyName,
  hasAstNode,
  isAstNode,
  isIdentifierNamed,
  walkAst,
} from "@procli/quality/rules/shared/ast-utils";

describe("shared AST utilities", () => {
  test("recognizes AST-like nodes safely", () => {
    expect(isAstNode({ type: "Identifier", name: "value" })).toBe(true);
    expect(isAstNode({ name: "value" })).toBe(false);
    expect(isAstNode(undefined)).toBe(false);
  });

  test("walks nested AST nodes", () => {
    const visited: string[] = [];
    const ast = {
      type: "Program",
      body: [{ type: "Identifier", name: "x" }],
    };

    walkAst(ast, (node) => {
      visited.push(node.type ?? "");
    });

    expect(visited).toEqual(["Program", "Identifier"]);
  });

  test("finds AST nodes by predicate", () => {
    const ast = {
      type: "Program",
      body: [
        { type: "Identifier", name: "a" },
        { type: "Identifier", name: "b" },
      ],
    };

    expect(findAstNodes(ast, (node) => node.type === "Identifier")).toHaveLength(2);
    expect(hasAstNode(ast, (node) => isIdentifierNamed(node, "b"))).toBe(true);
  });

  test("reads node location safely", () => {
    expect(getNodeLocation({ type: "Identifier", loc: { start: { line: 3, column: 4 } } })).toEqual({
      line: 3,
      column: 5,
    });

    expect(getNodeLocation({ type: "Identifier" })).toEqual({ line: 1, column: 1 });
  });

  test("reads property names from identifiers and literals", () => {
    expect(getPropertyName({ type: "Identifier", name: "fetch" })).toBe("fetch");
    expect(getPropertyName({ type: "Literal", value: "then" })).toBe("then");
  });

  test("gets call callee names", () => {
    expect(getCallCalleeName({ type: "CallExpression", callee: { type: "Identifier", name: "fetch" } })).toBe(
      "fetch",
    );

    expect(
      getCallCalleeName({
        type: "CallExpression",
        callee: {
          type: "MemberExpression",
          property: { type: "Identifier", name: "map" },
        },
      }),
    ).toBe("map");
  });
});
