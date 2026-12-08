import { describe, expect, test } from "vitest";
import {
  createParseFileError,
  createParseFileResult,
  getParseFileSummary,
  hasParseError,
  isParsedFileResult,
  normalizeParseFileInput,
  normalizeParseFileResult,
  parseFile,
  parseFiles,
  parseSourceFile,
} from "@procli/quality/parser/parse-file";

describe("parse-file", () => {
  test("parses a valid TypeScript file", () => {
    const result = parseFile({
      filePath: "src/lib/add.ts",
      source: `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("src/lib/add.ts");
    expect(result.relativePath).toBe("src/lib/add.ts");
    expect(result.source).toContain("export function add");
    expect(result.language).toBe("typescript");
    expect(result.ast).toBeDefined();
    expect(result.parseError).toBeUndefined();
    expect(result.imports).toEqual([]);
    expect(result.exports.length).toBeGreaterThanOrEqual(1);
    expect(result.functions.length).toBeGreaterThanOrEqual(1);
  });

  test("parses a valid TSX file", () => {
    const result = parseFile({
      filePath: "src/components/Hero.tsx",
      source: `
        type HeroProps = {
          title: string;
        };

        export function Hero({ title }: HeroProps) {
          return <section>{title}</section>;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.language).toBe("typescript-react");
    expect(result.ast).toBeDefined();
    expect(result.parseError).toBeUndefined();
    expect(result.jsxElements.length).toBeGreaterThanOrEqual(1);
    expect(result.functions.some((fn) => fn.name === "Hero")).toBe(true);
    expect(result.exports.length).toBeGreaterThanOrEqual(1);
  });

  test("parses a JavaScript file", () => {
    const result = parseFile({
      filePath: "src/lib/math.js",
      source: `
        export function add(left, right) {
          return left + right;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.language).toBe("javascript");
    expect(result.ast).toBeDefined();
    expect(result.parseError).toBeUndefined();
    expect(result.functions.some((fn) => fn.name === "add")).toBe(true);
  });

  test("parses a JSX file", () => {
    const result = parseFile({
      filePath: "src/components/Card.jsx",
      source: `
        export function Card({ title }) {
          return <article>{title}</article>;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.language).toBe("javascript-react");
    expect(result.ast).toBeDefined();
    expect(result.parseError).toBeUndefined();
    expect(result.jsxElements.length).toBeGreaterThanOrEqual(1);
  });

  test("parses JSON file safely", () => {
    const result = parseFile({
      filePath: "package.json",
      source: JSON.stringify(
        {
          name: "procli",
          private: true,
          scripts: {
            test: "vitest",
          },
        },
        null,
        2,
      ),
    });

    expect(result.ok).toBe(true);
    expect(result.language).toBe("json");
    expect(result.parseError).toBeUndefined();
    expect(result.source).toContain('"name"');
  });

  test("parses CSS file safely without AST crash", () => {
    const result = parseFile({
      filePath: "src/app/globals.css",
      source: `
        body {
          margin: 0;
          font-family: system-ui, sans-serif;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.language).toBe("css");
    expect(result.source).toContain("body");
    expect(result.parseError).toBeUndefined();
  });

  test("parses Markdown file safely without AST crash", () => {
    const result = parseFile({
      filePath: "README.md",
      source: `
        # Procli

        Quality scanner for vibe-coded projects.
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.language).toBe("markdown");
    expect(result.source).toContain("# Procli");
    expect(result.parseError).toBeUndefined();
  });

  test("returns parse error for broken TypeScript but keeps source", () => {
    const result = parseFile({
      filePath: "src/lib/broken.ts",
      source: `
        export function broken( {
          const value =
      `,
    });

    expect(result.ok).toBe(false);
    expect(result.filePath).toBe("src/lib/broken.ts");
    expect(result.source).toContain("export function broken");
    expect(result.parseError).toBeDefined();
    expect(result.ast).toBeUndefined();
    expect(hasParseError(result)).toBe(true);
  });

  test("returns parse error for broken TSX but does not throw", () => {
    const result = parseFile({
      filePath: "src/components/Broken.tsx",
      source: `
        export function Broken() {
          return <div>
        }
      `,
    });

    expect(result.ok).toBe(false);
    expect(result.parseError).toBeDefined();
    expect(result.source).toContain("return <div>");
  });

  test("parses imports", () => {
    const result = parseFile({
      filePath: "src/app/page.tsx",
      source: `
        import React from "react";
        import type { User } from "../types/user";
        import { Hero } from "../components/Hero";

        export default function Page() {
          return <Hero />;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.imports.length).toBeGreaterThanOrEqual(3);
    expect(result.imports.some((item) => item.source === "react")).toBe(true);
    expect(result.imports.some((item) => item.source === "../types/user")).toBe(true);
    expect(result.imports.some((item) => item.source === "../components/Hero")).toBe(
      true,
    );
  });

  test("parses dynamic imports", () => {
    const result = parseFile({
      filePath: "src/app/page.tsx",
      source: `
        export async function loadDashboard() {
          return import("../features/dashboard/Dashboard");
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(
      result.imports.some(
        (item) =>
          item.source === "../features/dashboard/Dashboard" ||
          item.kind === "dynamic-import",
      ),
    ).toBe(true);
  });

  test("parses require calls", () => {
    const result = parseFile({
      filePath: "src/lib/config.ts",
      source: `
        const path = require("node:path");
        const local = require("./local-config");
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.imports.some((item) => item.source === "node:path")).toBe(true);
    expect(result.imports.some((item) => item.source === "./local-config")).toBe(
      true,
    );
  });

  test("parses exports", () => {
    const result = parseFile({
      filePath: "src/index.ts",
      source: `
        export const version = "1.0.0";
        export function run() {
          return true;
        }
        export { Button } from "./Button";
        export default function main() {
          return run();
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.exports.length).toBeGreaterThanOrEqual(4);
    expect(result.exports.some((item) => item.name === "version")).toBe(true);
    expect(result.exports.some((item) => item.name === "run")).toBe(true);
  });

  test("parses functions", () => {
    const result = parseFile({
      filePath: "src/lib/functions.ts",
      source: `
        export function namedFunction() {
          return true;
        }

        const arrowFunction = () => false;

        async function asyncFunction() {
          return Promise.resolve(true);
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.functions.some((fn) => fn.name === "namedFunction")).toBe(true);
    expect(result.functions.some((fn) => fn.name === "arrowFunction")).toBe(true);
    expect(result.functions.some((fn) => fn.name === "asyncFunction")).toBe(true);
  });

  test("parses identifiers", () => {
    const result = parseFile({
      filePath: "src/lib/user.ts",
      source: `
        const userName = "Samir";

        export function getUserName() {
          return userName;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.identifiers).toEqual(
      expect.arrayContaining(["userName", "getUserName"]),
    );
  });

  test("parses call expressions", () => {
    const result = parseFile({
      filePath: "src/lib/api.ts",
      source: `
        export async function getUsers() {
          const response = await fetch("/api/users");
          return response.json();
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.callExpressions.length).toBeGreaterThanOrEqual(2);
    expect(result.callExpressions.some((call) => call.callee === "fetch")).toBe(
      true,
    );
  });

  test("parses comments", () => {
    const result = parseFile({
      filePath: "src/lib/legacy.ts",
      source: `
        // TODO: remove legacy helper
        // const oldHelper = createOldHelper();

        export const legacy = true;
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.comments.length).toBeGreaterThanOrEqual(2);
    expect(result.comments.some((comment) => comment.text.includes("TODO"))).toBe(
      true,
    );
  });

  test("computes basic metrics", () => {
    const result = parseFile({
      filePath: "src/components/Hero.tsx",
      source: `
        import { useMemo } from "react";

        type HeroProps = {
          title: string;
        };

        export function Hero({ title }: HeroProps) {
          const upperTitle = useMemo(() => title.toUpperCase(), [title]);

          return <section>{upperTitle}</section>;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.metrics.sizeBytes).toBeGreaterThan(0);
    expect(result.metrics.lineCount).toBeGreaterThan(0);
    expect(result.metrics.nonEmptyLineCount).toBeGreaterThan(0);
    expect(result.metrics.importCount).toBeGreaterThanOrEqual(1);
    expect(result.metrics.exportCount).toBeGreaterThanOrEqual(1);
    expect(result.metrics.functionCount).toBeGreaterThanOrEqual(1);
    expect(result.metrics.componentCount).toBeGreaterThanOrEqual(1);
    expect(result.metrics.hookCount).toBeGreaterThanOrEqual(1);
  });

  test("creates parse result", () => {
    const result = createParseFileResult({
      filePath: "./src/lib/add.ts",
      source: "export const add = (a: number, b: number) => a + b;",
      language: "typescript",
      ast: undefined,
      imports: [],
      exports: [],
      functions: [],
      identifiers: [],
      comments: [],
      callExpressions: [],
      jsxElements: [],
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("src/lib/add.ts");
    expect(result.relativePath).toBe("src/lib/add.ts");
    expect(result.language).toBe("typescript");
    expect(result.parseError).toBeUndefined();
    expect(result.metrics.sizeBytes).toBeGreaterThan(0);
  });

  test("creates parse error result", () => {
    const result = createParseFileError({
      filePath: "./src/lib/broken.ts",
      source: "export const value =",
      language: "typescript",
      error: "Unexpected end of input",
    });

    expect(result.ok).toBe(false);
    expect(result.filePath).toBe("src/lib/broken.ts");
    expect(result.source).toBe("export const value =");
    expect(result.language).toBe("typescript");
    expect(result.parseError).toContain("Unexpected end of input");
  });

  test("normalizes parse file input", () => {
    const input = normalizeParseFileInput({
      filePath: "./src\\components\\Hero.tsx",
      source: "\uFEFFexport function Hero() {\r\n  return <div />;\r\n}\r\n",
      rootPath: "./repo",
    });

    expect(input.filePath).toBe("src/components/Hero.tsx");
    expect(input.relativePath).toBe("src/components/Hero.tsx");
    expect(input.rootPath).toBe("repo");
    expect(input.source).toBe("export function Hero() {\n  return <div />;\n}\n");
  });

  test("normalizes parse file result", () => {
    const result = normalizeParseFileResult({
      ok: true,
      filePath: "./src\\app\\page.tsx",
      absolutePath: "/repo/src/app/page.tsx",
      relativePath: "./src/app/page.tsx",
      language: "typescript-react",
      source: "\uFEFFexport default function Page() {}\r\n",
      ast: undefined,
      imports: [],
      exports: [],
      functions: [],
      identifiers: [],
      comments: [],
      callExpressions: [],
      jsxElements: [],
      metrics: {
        sizeBytes: -1,
        lineCount: -1,
        nonEmptyLineCount: -1,
        importCount: -1,
        exportCount: -1,
        functionCount: -1,
        componentCount: -1,
        hookCount: -1,
        typeShapeCount: -1,
      },
    });

    expect(result.filePath).toBe("src/app/page.tsx");
    expect(result.relativePath).toBe("src/app/page.tsx");
    expect(result.source).toBe("export default function Page() {}\n");
    expect(result.metrics.sizeBytes).toBe(0);
    expect(result.metrics.lineCount).toBe(1);
    expect(result.metrics.nonEmptyLineCount).toBe(1);
  });

  test("isParsedFileResult returns true only for successful parsed results", () => {
    const parsed = parseFile({
      filePath: "src/lib/add.ts",
      source: "export const add = (a: number, b: number) => a + b;",
    });

    const broken = parseFile({
      filePath: "src/lib/broken.ts",
      source: "export const value =",
    });

    expect(isParsedFileResult(parsed)).toBe(true);
    expect(isParsedFileResult(broken)).toBe(false);
    expect(isParsedFileResult(null)).toBe(false);
  });

  test("hasParseError detects parse errors", () => {
    const broken = parseFile({
      filePath: "src/lib/broken.ts",
      source: "export const value =",
    });

    const valid = parseFile({
      filePath: "src/lib/add.ts",
      source: "export const add = 1;",
    });

    expect(hasParseError(broken)).toBe(true);
    expect(hasParseError(valid)).toBe(false);
  });

  test("parseSourceFile is an alias for parsing source input", () => {
    const result = parseSourceFile({
      filePath: "src/lib/add.ts",
      source: "export const add = (a: number, b: number) => a + b;",
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("src/lib/add.ts");
  });

  test("parseFiles parses many files and creates summary", () => {
    const result = parseFiles([
      {
        filePath: "src/lib/add.ts",
        source: "export const add = (a: number, b: number) => a + b;",
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/lib/broken.ts",
        source: "export const value =",
      },
    ]);

    expect(result.results).toHaveLength(3);
    expect(result.parsedFiles).toHaveLength(2);
    expect(result.erroredFiles).toHaveLength(1);
    expect(result.byPath.get("src/lib/add.ts")?.ok).toBe(true);
    expect(result.byPath.get("src/lib/broken.ts")?.ok).toBe(false);
    expect(result.summary.totalFiles).toBe(3);
    expect(result.summary.parsedFiles).toBe(2);
    expect(result.summary.erroredFiles).toBe(1);
    expect(result.summary.hasParseErrors).toBe(true);
  });

  test("parseFiles handles empty file list", () => {
    const result = parseFiles([]);

    expect(result.results).toEqual([]);
    expect(result.parsedFiles).toEqual([]);
    expect(result.erroredFiles).toEqual([]);
    expect(result.byPath.size).toBe(0);
    expect(result.summary.totalFiles).toBe(0);
    expect(result.summary.parsedFiles).toBe(0);
    expect(result.summary.erroredFiles).toBe(0);
    expect(result.summary.hasParseErrors).toBe(false);
  });

  test("summarizes parse file results", () => {
    const results = [
      parseFile({
        filePath: "src/lib/add.ts",
        source: "export const add = (a: number, b: number) => a + b;",
      }),
      parseFile({
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      }),
      parseFile({
        filePath: "src/lib/broken.ts",
        source: "export const value =",
      }),
    ];

    const summary = getParseFileSummary(results);

    expect(summary.totalFiles).toBe(3);
    expect(summary.parsedFiles).toBe(2);
    expect(summary.erroredFiles).toBe(1);
    expect(summary.totalImports).toBeGreaterThanOrEqual(0);
    expect(summary.totalExports).toBeGreaterThanOrEqual(2);
    expect(summary.totalFunctions).toBeGreaterThanOrEqual(1);
    expect(summary.hasParseErrors).toBe(true);
  });

  test("normalizes Windows paths during parsing", () => {
    const result = parseFile({
      filePath: "src\\components\\Hero.tsx",
      source: "export function Hero() { return <div />; }",
    });

    expect(result.filePath).toBe("src/components/Hero.tsx");
    expect(result.relativePath).toBe("src/components/Hero.tsx");
    expect(result.ok).toBe(true);
  });

  test("handles empty source safely", () => {
    const result = parseFile({
      filePath: "src/lib/empty.ts",
      source: "",
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe("");
    expect(result.metrics.lineCount).toBe(0);
    expect(result.metrics.nonEmptyLineCount).toBe(0);
  });

  test("handles unknown extension as text without crashing", () => {
    const result = parseFile({
      filePath: "notes/custom.file",
      source: "hello world",
    });

    expect(result.ok).toBe(true);
    expect(result.language).toBe("unknown");
    expect(result.source).toBe("hello world");
    expect(result.parseError).toBeUndefined();
  });
});