import { describe, expect, test } from "vitest";
import {
  createAstProjectFromFiles,
  getAstFile,
  getSourceFile,
  getSourceFiles,
  isAstSupportedFile,
  normalizeProjectPath,
  toVirtualSourcePath,
} from "@procli/audit/ast/ast-project";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

describe("audit-v2 ast project", () => {
  test("creates an in-memory AST project from classified TypeScript files", () => {
    const files = [
      makeFile({
        path: "src/app/api/users/route.ts",
        content: `
          export async function POST(request: Request) {
            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),
      makeFile({
        path: "src/components/Button.tsx",
        fileName: "Button.tsx",
        extension: ".tsx",
        content: `
          export function Button() {
            return <button>Click</button>;
          }
        `,
        roles: [FileRole.COMPONENT],
      }),
    ];

    const astProject = createAstProjectFromFiles(files);

    expect(astProject.files).toHaveLength(2);
    expect(astProject.fileMap.has("src/app/api/users/route.ts")).toBe(true);
    expect(astProject.fileMap.has("src/components/Button.tsx")).toBe(true);

    const routeFile = getSourceFile(astProject, "src/app/api/users/route.ts");

    expect(routeFile).not.toBeNull();
    expect(routeFile?.getFunctions().map((fn) => fn.getName())).toContain(
      "POST",
    );
  });

  test("skips non-code files by default", () => {
    const files = [
      makeFile({
        path: "README.md",
        fileName: "README.md",
        extension: ".md",
        content: "# Hello",
        roles: [FileRole.UNKNOWN],
      }),
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: `
          export default function Page() {
            return <main>Hello</main>;
          }
        `,
        roles: [FileRole.PAGE],
      }),
    ];

    const astProject = createAstProjectFromFiles(files);

    expect(astProject.files).toHaveLength(1);
    expect(astProject.fileMap.has("README.md")).toBe(false);
    expect(astProject.fileMap.has("src/app/page.tsx")).toBe(true);
  });

  test("can include non-code files when skipNonCodeFiles is false", () => {
    const files = [
      makeFile({
        path: "README.md",
        fileName: "README.md",
        extension: ".md",
        content: "const value = 1;",
        roles: [FileRole.UNKNOWN],
      }),
    ];

    const astProject = createAstProjectFromFiles(files, {
      skipNonCodeFiles: false,
    });

    expect(astProject.files).toHaveLength(1);
    expect(astProject.fileMap.has("README.md")).toBe(true);
  });

  test("normalizes file paths before storing files", () => {
    const files = [
      makeFile({
        path: "./src\\app\\api\\users\\route.ts",
        content: "export async function GET() {}",
        roles: [FileRole.API_ROUTE],
      }),
    ];

    const astProject = createAstProjectFromFiles(files);

    expect(astProject.files[0]?.path).toBe("src/app/api/users/route.ts");
    expect(
      getAstFile(astProject, "/src/app/api/users/route.ts"),
    ).not.toBeNull();
    expect(
      getAstFile(astProject, "./src\\app\\api\\users\\route.ts"),
    ).not.toBeNull();
  });

  test("returns null when source file is missing", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/app/page.tsx",
        fileName: "page.tsx",
        extension: ".tsx",
        content: "export default function Page() { return null; }",
      }),
    ]);

    expect(getAstFile(astProject, "missing.ts")).toBeNull();
    expect(getSourceFile(astProject, "missing.ts")).toBeNull();
  });

  test("returns all source files", () => {
    const files = [
      makeFile({
        path: "src/a.ts",
        fileName: "a.ts",
        extension: ".ts",
        content: "export const a = 1;",
      }),
      makeFile({
        path: "src/b.ts",
        fileName: "b.ts",
        extension: ".ts",
        content: "export const b = 2;",
      }),
    ];

    const astProject = createAstProjectFromFiles(files);

    expect(getSourceFiles(astProject)).toHaveLength(2);
    expect(
      getSourceFiles(astProject)
        .map((file) => file.getBaseName())
        .sort(),
    ).toEqual(["a.ts", "b.ts"]);
  });

  test("sorts AST files by normalized project path", () => {
    const files = [
      makeFile({
        path: "src/z.ts",
        fileName: "z.ts",
        extension: ".ts",
        content: "export const z = 1;",
      }),
      makeFile({
        path: "src/a.ts",
        fileName: "a.ts",
        extension: ".ts",
        content: "export const a = 1;",
      }),
    ];

    const astProject = createAstProjectFromFiles(files);

    expect(astProject.files.map((file) => file.path)).toEqual([
      "src/a.ts",
      "src/z.ts",
    ]);
  });

  test("detects AST-supported files", () => {
    expect(
      isAstSupportedFile(
        makeFile({
          path: "src/app/page.tsx",
          fileName: "page.tsx",
          extension: ".tsx",
          content: "export default function Page() { return null; }",
        }),
      ),
    ).toBe(true);

    expect(
      isAstSupportedFile(
        makeFile({
          path: "next.config.ts",
          fileName: "next.config.ts",
          extension: ".ts",
          content: "export default {};",
          roles: [FileRole.CONFIG],
        }),
      ),
    ).toBe(true);

    expect(
      isAstSupportedFile(
        makeFile({
          path: "middleware.ts",
          fileName: "middleware.ts",
          extension: ".ts",
          content: "export function middleware() {}",
          roles: [FileRole.MIDDLEWARE],
        }),
      ),
    ).toBe(true);

    expect(
      isAstSupportedFile(
        makeFile({
          path: "README.md",
          fileName: "README.md",
          extension: ".md",
          content: "# Docs",
        }),
      ),
    ).toBe(false);
  });

  test("does not treat empty code files as supported", () => {
    expect(
      isAstSupportedFile(
        makeFile({
          path: "src/empty.ts",
          fileName: "empty.ts",
          extension: ".ts",
          content: "   ",
        }),
      ),
    ).toBe(false);
  });

  test("normalizes project paths", () => {
    expect(normalizeProjectPath("./src\\app\\page.tsx")).toBe(
      "src/app/page.tsx",
    );
    expect(normalizeProjectPath("/src/app/page.tsx")).toBe("src/app/page.tsx");
    expect(normalizeProjectPath("src/app/page.tsx")).toBe("src/app/page.tsx");
  });

  test("creates virtual source paths", () => {
    expect(toVirtualSourcePath("src/app/page.tsx")).toBe(
      "/virtual/project/src/app/page.tsx",
    );

    expect(toVirtualSourcePath("./src\\app\\page.tsx", "/repo")).toBe(
      "/repo/src/app/page.tsx",
    );

    expect(toVirtualSourcePath("src/app/page.tsx", "/repo/")).toBe(
      "/repo/src/app/page.tsx",
    );
  });

  test("parses JSX files using TSX script kind", () => {
    const astProject = createAstProjectFromFiles([
      makeFile({
        path: "src/components/Card.tsx",
        fileName: "Card.tsx",
        extension: ".tsx",
        content: `
          export function Card() {
            return <section>Card</section>;
          }
        `,
        roles: [FileRole.COMPONENT],
      }),
    ]);

    const sourceFile = getSourceFile(astProject, "src/components/Card.tsx");

    expect(sourceFile).not.toBeNull();
    expect(sourceFile?.getFullText()).toContain("<section>Card</section>");
  });
});

function makeFile(overrides: Partial<ClassifiedFile> = {}): ClassifiedFile {
  const filePath = overrides.path ?? "src/app/api/users/route.ts";
  const fileName =
    overrides.fileName ?? filePath.split(/[\\/]/).at(-1) ?? "route.ts";

  return {
    absolutePath: overrides.absolutePath ?? `/fake/project/${filePath}`,
    path: filePath,
    fileName,
    extension: overrides.extension ?? getExtension(fileName),
    content: overrides.content ?? "",
    roles: overrides.roles ?? [FileRole.UNKNOWN],
  };
}

function getExtension(fileName: string): string {
  if (fileName === ".gitignore") {
    return ".gitignore";
  }

  if (fileName === ".env" || fileName.startsWith(".env.")) {
    return fileName;
  }

  const dotIndex = fileName.lastIndexOf(".");

  return dotIndex === -1 ? "" : fileName.slice(dotIndex);
}
