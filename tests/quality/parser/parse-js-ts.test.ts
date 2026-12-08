import { describe, expect, test } from "vitest";
import {
  createJsTsParseError,
  createJsTsParseResult,
  getJsTsParseSummary,
  hasJsTsParseError,
  isJsTsSupportedExtension,
  normalizeJsTsParseInput,
  normalizeJsTsParseResult,
  parseJavaScriptSource,
  parseJsTs,
  parseJsTsFiles,
  parseTypeScriptSource,
} from "@procli/quality/parser/parse-js-ts";

describe("parse-js-ts", () => {
  test("parses TypeScript source", () => {
    const result = parseTypeScriptSource({
      filePath: "src/lib/add.ts",
      source: `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("src/lib/add.ts");
    expect(result.language).toBe("typescript");
    expect(result.ast).toBeDefined();
    expect(result.error).toBeUndefined();
  });

  test("parses TSX source", () => {
    const result = parseTypeScriptSource({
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
    expect(result.error).toBeUndefined();
  });

  test("parses JavaScript source", () => {
    const result = parseJavaScriptSource({
      filePath: "src/lib/math.js",
      source: `
        export function add(left, right) {
          return left + right;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("src/lib/math.js");
    expect(result.language).toBe("javascript");
    expect(result.ast).toBeDefined();
    expect(result.error).toBeUndefined();
  });

  test("parses JSX source", () => {
    const result = parseJavaScriptSource({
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
    expect(result.error).toBeUndefined();
  });

  test("parseJsTs routes TypeScript extensions correctly", () => {
    const ts = parseJsTs({
      filePath: "src/lib/add.ts",
      source: "export const add = (a: number, b: number) => a + b;",
    });

    const tsx = parseJsTs({
      filePath: "src/components/Hero.tsx",
      source: "export function Hero() { return <div />; }",
    });

    expect(ts.ok).toBe(true);
    expect(ts.language).toBe("typescript");
    expect(tsx.ok).toBe(true);
    expect(tsx.language).toBe("typescript-react");
  });

  test("parseJsTs routes JavaScript extensions correctly", () => {
    const js = parseJsTs({
      filePath: "src/lib/add.js",
      source: "export const add = (a, b) => a + b;",
    });

    const jsx = parseJsTs({
      filePath: "src/components/Hero.jsx",
      source: "export function Hero() { return <div />; }",
    });

    expect(js.ok).toBe(true);
    expect(js.language).toBe("javascript");
    expect(jsx.ok).toBe(true);
    expect(jsx.language).toBe("javascript-react");
  });

  test("returns unsupported result for non JS/TS extension", () => {
    const result = parseJsTs({
      filePath: "README.md",
      source: "# Project",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("unsupported");
    expect(result.ast).toBeUndefined();
    expect(result.error).toContain("Unsupported");
  });

  test("returns parse error for broken TypeScript", () => {
    const result = parseJsTs({
      filePath: "src/lib/broken.ts",
      source: `
        export function broken( {
          const value =
      `,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toBeDefined();
    expect(result.ast).toBeUndefined();
    expect(hasJsTsParseError(result)).toBe(true);
  });

  test("returns parse error for broken TSX", () => {
    const result = parseJsTs({
      filePath: "src/components/Broken.tsx",
      source: `
        export function Broken() {
          return <div>
        }
      `,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toBeDefined();
    expect(result.source).toContain("return <div>");
  });

  test("returns parse error for broken JavaScript", () => {
    const result = parseJsTs({
      filePath: "src/lib/broken.js",
      source: `
        export function broken( {
          const value =
      `,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toBeDefined();
  });

  test("returns parse error for broken JSX", () => {
    const result = parseJsTs({
      filePath: "src/components/Broken.jsx",
      source: `
        export function Broken() {
          return <section>
        }
      `,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toBeDefined();
  });

  test("supports type-only imports", () => {
    const result = parseJsTs({
      filePath: "src/components/Hero.tsx",
      source: `
        import type { User } from "../types/user";

        export function Hero({ user }: { user: User }) {
          return <section>{user.id}</section>;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.ast).toBeDefined();
  });

  test("supports decorators in TypeScript source", () => {
    const result = parseJsTs({
      filePath: "src/dto/create-user.dto.ts",
      source: `
        function Required() {
          return function decorator() {};
        }

        export class CreateUserDto {
          @Required()
          name!: string;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.ast).toBeDefined();
  });

  test("supports dynamic import syntax", () => {
    const result = parseJsTs({
      filePath: "src/lib/load.ts",
      source: `
        export async function loadFeature() {
          return import("../features/dashboard");
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.ast).toBeDefined();
  });

  test("supports top-level await", () => {
    const result = parseJsTs({
      filePath: "src/lib/config.ts",
      source: `
        const config = await Promise.resolve({ ok: true });

        export { config };
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.ast).toBeDefined();
  });

  test("supports server and client directives", () => {
    const client = parseJsTs({
      filePath: "src/components/Button.tsx",
      source: `
        "use client";

        export function Button() {
          return <button>Click</button>;
        }
      `,
    });

    const server = parseJsTs({
      filePath: "src/lib/actions.ts",
      source: `
        "use server";

        export async function save() {
          return true;
        }
      `,
    });

    expect(client.ok).toBe(true);
    expect(server.ok).toBe(true);
  });

  test("supports modern TypeScript syntax", () => {
    const result = parseJsTs({
      filePath: "src/lib/types.ts",
      source: `
        type Status = "open" | "closed";

        type User<TMeta extends Record<string, unknown> = Record<string, never>> = {
          readonly id: string;
          status?: Status;
          meta: TMeta;
        };

        export function createUser<TMeta extends Record<string, unknown>>(
          input: User<TMeta>,
        ): User<TMeta> {
          return {
            ...input,
            status: input.status ?? "open",
          } satisfies User<TMeta>;
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.ast).toBeDefined();
  });

  test("supports modern JavaScript syntax", () => {
    const result = parseJsTs({
      filePath: "src/lib/object.js",
      source: `
        export function readValue(input) {
          return input?.deep?.value ?? "fallback";
        }
      `,
    });

    expect(result.ok).toBe(true);
    expect(result.ast).toBeDefined();
  });

  test("normalizes parse input", () => {
    const input = normalizeJsTsParseInput({
      filePath: "./src\\components\\Hero.tsx",
      source: "\uFEFFexport function Hero() {\r\n  return <div />;\r\n}\r\n",
      rootPath: "./repo",
    });

    expect(input.filePath).toBe("src/components/Hero.tsx");
    expect(input.rootPath).toBe("repo");
    expect(input.source).toBe("export function Hero() {\n  return <div />;\n}\n");
    expect(input.language).toBe("typescript-react");
  });

  test("normalizes parse result", () => {
    const result = normalizeJsTsParseResult({
      ok: true,
      status: "parsed",
      filePath: "./src\\app\\page.tsx",
      relativePath: "./src/app/page.tsx",
      source: "\uFEFFexport default function Page() {}\r\n",
      language: "typescript-react",
      ast: undefined,
      error: " ",
    });

    expect(result.filePath).toBe("src/app/page.tsx");
    expect(result.relativePath).toBe("src/app/page.tsx");
    expect(result.source).toBe("export default function Page() {}\n");
    expect(result.language).toBe("typescript-react");
    expect(result.error).toBeUndefined();
  });

  test("creates successful parse result", () => {
    const result = createJsTsParseResult({
      filePath: "./src/lib/add.ts",
      source: "export const add = (a: number, b: number) => a + b;",
      language: "typescript",
      ast: undefined,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("parsed");
    expect(result.filePath).toBe("src/lib/add.ts");
    expect(result.relativePath).toBe("src/lib/add.ts");
    expect(result.error).toBeUndefined();
  });

  test("creates parse error result", () => {
    const result = createJsTsParseError({
      filePath: "./src/lib/broken.ts",
      source: "export const value =",
      language: "typescript",
      error: "Unexpected end of input",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.filePath).toBe("src/lib/broken.ts");
    expect(result.source).toBe("export const value =");
    expect(result.error).toContain("Unexpected end of input");
    expect(result.ast).toBeUndefined();
  });

  test("checks supported extensions", () => {
    expect(isJsTsSupportedExtension("src/lib/add.ts")).toBe(true);
    expect(isJsTsSupportedExtension("src/components/Hero.tsx")).toBe(true);
    expect(isJsTsSupportedExtension("src/lib/add.js")).toBe(true);
    expect(isJsTsSupportedExtension("src/components/Hero.jsx")).toBe(true);
    expect(isJsTsSupportedExtension("src/types/env.d.ts")).toBe(true);

    expect(isJsTsSupportedExtension("README.md")).toBe(false);
    expect(isJsTsSupportedExtension("package.json")).toBe(false);
    expect(isJsTsSupportedExtension("src/app/globals.css")).toBe(false);
  });

  test("hasJsTsParseError returns true only for parse errors", () => {
    const valid = parseJsTs({
      filePath: "src/lib/add.ts",
      source: "export const add = 1;",
    });

    const broken = parseJsTs({
      filePath: "src/lib/broken.ts",
      source: "export const value =",
    });

    const unsupported = parseJsTs({
      filePath: "README.md",
      source: "# Project",
    });

    expect(hasJsTsParseError(valid)).toBe(false);
    expect(hasJsTsParseError(broken)).toBe(true);
    expect(hasJsTsParseError(unsupported)).toBe(false);
  });

  test("parses many JS/TS files", () => {
    const result = parseJsTsFiles([
      {
        filePath: "src/lib/add.ts",
        source: "export const add = (a: number, b: number) => a + b;",
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/lib/legacy.js",
        source: "export const legacy = true;",
      },
      {
        filePath: "src/components/Card.jsx",
        source: "export function Card() { return <article />; }",
      },
      {
        filePath: "src/lib/broken.ts",
        source: "export const value =",
      },
      {
        filePath: "README.md",
        source: "# Project",
      },
    ]);

    expect(result.results).toHaveLength(6);
    expect(result.parsedFiles).toHaveLength(4);
    expect(result.erroredFiles).toHaveLength(1);
    expect(result.unsupportedFiles).toHaveLength(1);
    expect(result.byPath.get("src/lib/add.ts")?.ok).toBe(true);
    expect(result.byPath.get("src/lib/broken.ts")?.status).toBe("parse-error");
    expect(result.byPath.get("README.md")?.status).toBe("unsupported");
    expect(result.summary.totalFiles).toBe(6);
    expect(result.summary.parsedFiles).toBe(4);
    expect(result.summary.erroredFiles).toBe(1);
    expect(result.summary.unsupportedFiles).toBe(1);
  });

  test("parseJsTsFiles handles empty list", () => {
    const result = parseJsTsFiles([]);

    expect(result.results).toEqual([]);
    expect(result.parsedFiles).toEqual([]);
    expect(result.erroredFiles).toEqual([]);
    expect(result.unsupportedFiles).toEqual([]);
    expect(result.byPath.size).toBe(0);
    expect(result.summary.totalFiles).toBe(0);
    expect(result.summary.parsedFiles).toBe(0);
    expect(result.summary.erroredFiles).toBe(0);
    expect(result.summary.unsupportedFiles).toBe(0);
    expect(result.summary.hasParseErrors).toBe(false);
  });

  test("summarizes JS/TS parse results", () => {
    const results = [
      parseJsTs({
        filePath: "src/lib/add.ts",
        source: "export const add = (a: number, b: number) => a + b;",
      }),
      parseJsTs({
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      }),
      parseJsTs({
        filePath: "src/lib/broken.ts",
        source: "export const value =",
      }),
      parseJsTs({
        filePath: "README.md",
        source: "# Project",
      }),
    ];

    const summary = getJsTsParseSummary(results);

    expect(summary.totalFiles).toBe(4);
    expect(summary.parsedFiles).toBe(2);
    expect(summary.erroredFiles).toBe(1);
    expect(summary.unsupportedFiles).toBe(1);
    expect(summary.typescriptFiles).toBe(1);
    expect(summary.tsxFiles).toBe(1);
    expect(summary.hasParseErrors).toBe(true);
  });

  test("normalizes Windows paths during parsing", () => {
    const result = parseJsTs({
      filePath: "src\\components\\Hero.tsx",
      source: "export function Hero() { return <div />; }",
    });

    expect(result.filePath).toBe("src/components/Hero.tsx");
    expect(result.relativePath).toBe("src/components/Hero.tsx");
    expect(result.ok).toBe(true);
  });

  test("handles empty JS/TS source safely", () => {
    const result = parseJsTs({
      filePath: "src/lib/empty.ts",
      source: "",
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("parsed");
    expect(result.source).toBe("");
    expect(result.error).toBeUndefined();
  });

  test("keeps source text even when parse fails", () => {
    const source = `
      export function broken( {
        const value =
    `;

    const result = parseJsTs({
      filePath: "src/lib/broken.ts",
      source,
    });

    expect(result.ok).toBe(false);
    expect(result.source).toBe(source);
    expect(result.error).toBeDefined();
  });
});