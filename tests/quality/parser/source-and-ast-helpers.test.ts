import { describe, expect, test } from "vitest";
import {
  countBlankLines,
  countCodeLines,
  countLines,
  countNonEmptyLines,
  getLineAt,
  getLineCount,
  getLineLengthStats,
  getLineRange,
  getSourceLines,
  hasOnlyWhitespace,
  hasTrailingNewline,
  normalizeSourceText,
} from "@procli/quality/discovery/count-lines";
import {
  buildSourceLines,
  buildSourceLocation,
  compareSourceLocations,
  createSourceLocationLookup,
  findAllSourceLocations,
  findFirstSourceLocation,
  formatSourceLocation,
  getSourceOffset,
  getSourcePosition,
  getSourceSnippet,
  normalizeSourceLocation,
} from "@procli/quality/parser/source-location";
import {
  countImports,
  findImports,
  findImportsBySource,
  findPackageImports,
  findRelativeImports,
  findTypeImports,
  getImportedSources,
  getImportSpecifiersBySource,
  getPackageNameFromImportSource,
  hasImports,
  isPackageImportSource,
  isRelativeImportSource,
} from "@procli/quality/parser/ast/find-imports";
import {
  countFunctions,
  findCallbackFunctions,
  findExportedFunctions,
  findFunctions,
  findFunctionsByName,
  findHookFunctions,
  findReactComponentFunctions,
  getFunctionKind,
  getFunctionName,
  getFunctionNames,
  getFunctionParameters,
  hasFunctions,
  isFunctionNode,
  isHookLikeName,
  isReactComponentLikeName,
} from "@procli/quality/parser/ast/find-functions";
import type { AstNode } from "@procli/quality/parser/ast/traverse-ast";

function loc(line: number, column = 0, endLine = line, endColumn = column + 1) {
  return {
    start: { line, column },
    end: { line: endLine, column: endColumn },
  };
}

function identifier(name: string, line: number, column = 0): AstNode {
  return {
    type: "Identifier",
    name,
    start: line * 10 + column,
    end: line * 10 + column + name.length,
    loc: loc(line, column, line, column + name.length),
  };
}

function stringLiteral(value: string, line: number, column = 0): AstNode {
  return {
    type: "StringLiteral",
    value,
    start: line * 10 + column,
    end: line * 10 + column + value.length + 2,
    loc: loc(line, column, line, column + value.length + 2),
  };
}

function program(body: AstNode[]): AstNode {
  return {
    type: "Program",
    start: 0,
    end: 999,
    loc: loc(1, 0, 99, 0),
    body,
  };
}

describe("source and AST helper contracts", () => {
  test("counts normalized source lines and comment lines", () => {
    const source = "\uFEFF// comment\r\nconst value = 1;\r\n\r\n# yaml comment\r\n";
    const result = countLines(source, { language: "yaml" });

    expect(result).toMatchObject({
      lineCount: 4,
      nonEmptyLineCount: 3,
      blankLineCount: 1,
      commentLineCount: 2,
      codeLineCount: 1,
      hasTrailingNewline: true,
    });
    expect(countNonEmptyLines(source)).toBe(3);
    expect(countCodeLines(source, { language: "yaml" })).toBe(1);
    expect(countBlankLines(source)).toBe(1);
    expect(getLineCount(source)).toBe(4);
    expect(getSourceLines(source)).toEqual([
      "// comment",
      "const value = 1;",
      "",
      "# yaml comment",
    ]);
    expect(getLineAt(source, 2)).toBe("const value = 1;");
    expect(getLineRange(source, 2, 4)).toEqual([
      "const value = 1;",
      "",
      "# yaml comment",
    ]);
    expect(getLineLengthStats(`${"x".repeat(121)}\nshort`).longLineCount).toBe(1);
    expect(hasOnlyWhitespace(" \n\t")).toBe(true);
    expect(hasTrailingNewline(source)).toBe(true);
    expect(normalizeSourceText("\uFEFFa\r\nb\rc")).toBe("a\nb\nc");
  });

  test("maps source offsets, locations, and snippets", () => {
    const source = "first\nsecond line\nthird";
    const lines = buildSourceLines(source);
    const lookup = createSourceLocationLookup(".\\src\\demo.ts", source);
    const secondOffset = source.indexOf("second");
    const firstLocation = findFirstSourceLocation(".\\src\\demo.ts", source, "second");
    const allLocations = findAllSourceLocations("src/demo.ts", source, /i/g);

    expect(lines).toHaveLength(3);
    expect(getSourcePosition(source, secondOffset, lines)).toMatchObject({
      line: 2,
      column: 1,
    });
    expect(getSourceOffset(lines, 2, 8)).toBe(secondOffset + 7);
    expect(lookup.filePath).toBe("src/demo.ts");
    expect(lookup.getPosition(secondOffset)).toMatchObject({ line: 2, column: 1 });
    expect(lookup.getOffset(3, 3)).toBe(source.indexOf("third") + 2);
    expect(lookup.getLine(2)?.text).toBe("second line");
    expect(firstLocation).toMatchObject({ line: 2, column: 1, endLine: 2 });
    expect(allLocations).toHaveLength(3);
    expect(formatSourceLocation({
      filePath: "src/demo.ts",
      line: 2,
      column: 1,
      endLine: 2,
      endColumn: 7,
    })).toBe("src/demo.ts:2:1-2:7");
    expect(normalizeSourceLocation({
      filePath: ".\\src\\demo.ts",
      line: 0,
      column: Number.NaN,
    })).toMatchObject({ filePath: "src/demo.ts", line: 1, column: 1 });
    expect(compareSourceLocations(
      { filePath: "a.ts", line: 1, column: 1 },
      { filePath: "b.ts", line: 1, column: 1 },
    )).toBeLessThan(0);

    const location = buildSourceLocation({
      filePath: "src/demo.ts",
      lines,
      line: 2,
      column: 1,
      endLine: 2,
      endColumn: 7,
    });
    const snippet = getSourceSnippet(source, location, {
      contextLines: 1,
      includeLineNumbers: true,
    });

    expect(snippet.text).toContain("> 2 | second line");
    expect(lookup.getSnippet(location).lines.some((line) => line.highlighted)).toBe(true);
  });

  test("finds import sources and specifiers in Babel-shaped AST nodes", () => {
    const ast = program([
      {
        type: "ImportDeclaration",
        source: stringLiteral("react", 1, 28),
        specifiers: [
          { type: "ImportDefaultSpecifier", local: identifier("React", 1, 7), loc: loc(1, 7), start: 7, end: 12 },
          {
            type: "ImportSpecifier",
            imported: identifier("useMemo", 1, 16),
            local: identifier("memo", 1, 27),
            loc: loc(1, 16),
            start: 16,
            end: 31,
          },
        ],
        start: 0,
        end: 36,
        loc: loc(1, 0),
      },
      {
        type: "ImportDeclaration",
        importKind: "type",
        source: stringLiteral("./types", 2, 26),
        specifiers: [{
          type: "ImportSpecifier",
          imported: identifier("User", 2, 14),
          local: identifier("User", 2, 14),
          importKind: "type",
          loc: loc(2, 14),
          start: 14,
          end: 18,
        }],
        start: 40,
        end: 72,
        loc: loc(2, 0),
      },
      {
        type: "ExportNamedDeclaration",
        source: stringLiteral("./more", 3, 25),
        specifiers: [],
        start: 80,
        end: 105,
        loc: loc(3, 0),
      },
      {
        type: "CallExpression",
        callee: { type: "Import", loc: loc(4, 6), start: 110, end: 116 },
        arguments: [stringLiteral("./lazy", 4, 13)],
        start: 110,
        end: 128,
        loc: loc(4, 0),
      },
      {
        type: "VariableDeclarator",
        id: identifier("fs", 5, 6),
        init: {
          type: "CallExpression",
          callee: identifier("require", 5, 11),
          arguments: [stringLiteral("node:fs", 5, 19)],
          start: 140,
          end: 158,
          loc: loc(5, 11),
        },
        start: 134,
        end: 158,
        loc: loc(5, 6),
      },
    ]);

    const result = findImports(ast, { filePath: ".\\src\\imports.ts" });

    expect(result).toMatchObject({
      totalImports: 5,
      staticImports: 1,
      typeImports: 1,
      exportFroms: 1,
      dynamicImports: 1,
      requireCalls: 1,
      relativeImports: 3,
      packageImports: 2,
      hasImports: true,
    });
    expect(findImportsBySource(ast, "react")).toHaveLength(1);
    expect(findRelativeImports(ast).map((item) => item.source)).toEqual([
      "./types",
      "./more",
      "./lazy",
    ]);
    expect(findPackageImports(ast).map((item) => item.source)).toEqual([
      "react",
      "node:fs",
    ]);
    expect(findTypeImports(ast)).toHaveLength(1);
    expect(countImports(ast)).toBe(5);
    expect(hasImports(ast)).toBe(true);
    expect(getImportedSources(ast)).toEqual([
      "./lazy",
      "./more",
      "./types",
      "node:fs",
      "react",
    ]);
    expect(getImportSpecifiersBySource(ast, "react").map((item) => item.localName)).toEqual([
      "React",
      "memo",
    ]);
    expect(isRelativeImportSource("../shared")).toBe(true);
    expect(isPackageImportSource("@scope/pkg/path")).toBe(true);
    expect(getPackageNameFromImportSource("@scope/pkg/path")).toBe("@scope/pkg");
  });

  test("finds functions and classifies component, hook, callback, and export roles", () => {
    const dashboardFunction: AstNode = {
      type: "FunctionDeclaration",
      id: identifier("DashboardPage", 1, 16),
      params: [identifier("props", 1, 30)],
      body: {
        type: "BlockStatement",
        body: [{
          type: "ReturnStatement",
          argument: { type: "JSXElement", start: 40, end: 52, loc: loc(2, 9) },
          start: 35,
          end: 52,
          loc: loc(2, 2),
        }],
        start: 32,
        end: 55,
        loc: loc(1, 32, 3, 1),
      },
      start: 0,
      end: 55,
      loc: loc(1, 0, 3, 1),
    };
    const ast = program([
      {
        type: "ExportNamedDeclaration",
        declaration: dashboardFunction,
        specifiers: [],
        start: 0,
        end: 55,
        loc: loc(1, 0, 3, 1),
      },
      {
        type: "FunctionDeclaration",
        id: identifier("useUser", 5, 9),
        params: [],
        body: { type: "BlockStatement", body: [], loc: loc(5, 19, 7, 1), start: 80, end: 96 },
        start: 70,
        end: 96,
        loc: loc(5, 0, 7, 1),
      },
      {
        type: "CallExpression",
        callee: identifier("items", 9, 0),
        arguments: [{
          type: "ArrowFunctionExpression",
          params: [identifier("item", 9, 11)],
          body: identifier("item", 9, 20),
          start: 101,
          end: 125,
          loc: loc(9, 10),
        }],
        start: 98,
        end: 126,
        loc: loc(9, 0),
      },
    ]);

    const result = findFunctions(ast, { filePath: "src/app/page.tsx" });

    expect(result).toMatchObject({
      totalFunctions: 3,
      declarations: 2,
      arrowFunctions: 1,
      exportedFunctions: 1,
      callbackFunctions: 1,
      reactComponentLikeFunctions: 1,
      hookLikeFunctions: 1,
      hasFunctions: true,
    });
    expect(findFunctionsByName(ast, "DashboardPage")).toHaveLength(1);
    expect(findExportedFunctions(ast).map((fn) => fn.name)).toEqual(["DashboardPage"]);
    expect(findReactComponentFunctions(ast).map((fn) => fn.name)).toEqual([
      "DashboardPage",
    ]);
    expect(findHookFunctions(ast).map((fn) => fn.name)).toEqual(["useUser"]);
    expect(findCallbackFunctions(ast)).toHaveLength(1);
    expect(countFunctions(ast)).toBe(3);
    expect(hasFunctions(ast)).toBe(true);
    expect(getFunctionNames(ast)).toEqual(["DashboardPage", "useUser"]);
    expect(isFunctionNode(dashboardFunction)).toBe(true);
    expect(getFunctionKind(dashboardFunction)).toBe("function-declaration");
    expect(getFunctionName(dashboardFunction)).toBe("DashboardPage");
    expect(getFunctionParameters(dashboardFunction)).toEqual(["props"]);
    expect(isReactComponentLikeName("DashboardPage")).toBe(true);
    expect(isHookLikeName("useUser")).toBe(true);
  });
});
