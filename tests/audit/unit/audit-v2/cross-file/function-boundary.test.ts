import { SyntaxKind, Project, ScriptKind } from "ts-morph";
import { describe, expect, test } from "vitest";
import {
  findFunctionByName,
  findFunctionContainingNode,
  functionHasParameter,
  getFunctionBoundaries,
  getFunctionBodyText,
  getFunctionBoundary,
  getFunctionLikeAncestor,
  getFunctionParameterNames,
  getFunctionTextAfterNode,
  getFunctionTextBeforeNode,
  getParameterAtIndex,
  getParameterIndex,
  getParameterName,
  isFunctionLikeNode,
} from "@procli/audit/flow/cross-file/function-boundary";

describe("audit-v2 function boundary", () => {
  test("collects exported function declaration boundary", () => {
    const sourceFile = makeSourceFile(`
      export async function updateUserRole(input: any) {
        if (input.role === "admin") {
          await deleteUser(input.userId);
        }

        return true;
      }
    `);

    const boundaries = getFunctionBoundaries(sourceFile);

    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toMatchObject({
      name: "updateUserRole",
      parameterNames: ["input"],
      startLine: 1,
      endLine: 7,
      isAsync: true,
      isExported: true,
    });

    expect(boundaries[0]?.bodyText).toContain("input.role");
    expect(boundaries[0]?.fullText).toContain(
      "export async function updateUserRole",
    );
  });

  test("collects arrow function assigned to exported const", () => {
    const sourceFile = makeSourceFile(`
      export const createPost = async (input: any) => {
        return db.post.create({
          data: input,
        });
      };
    `);

    const boundaries = getFunctionBoundaries(sourceFile);

    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toMatchObject({
      name: "createPost",
      parameterNames: ["input"],
      isAsync: true,
      isExported: true,
    });

    expect(boundaries[0]?.bodyText).toContain("db.post.create");
  });

  test("collects function expression assigned to exported const", () => {
    const sourceFile = makeSourceFile(`
      export const normalizeUser = function (input: any) {
        return {
          name: String(input.name ?? ""),
        };
      };
    `);

    const boundaries = getFunctionBoundaries(sourceFile);

    expect(boundaries).toHaveLength(1);
    expect(boundaries[0]).toMatchObject({
      name: "normalizeUser",
      parameterNames: ["input"],
      isAsync: false,
      isExported: true,
    });
  });

  test("collects class method boundaries", () => {
    const sourceFile = makeSourceFile(`
      export class UserService {
        async updateRole(input: any) {
          if (input.role === "admin") {
            await deleteUser(input.userId);
          }
        }
      }
    `);

    const boundaries = getFunctionBoundaries(sourceFile);

    expect(boundaries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "updateRole",
          parameterNames: ["input"],
          isAsync: true,
        }),
      ]),
    );
  });

  test("dedupes boundaries by name and line range", () => {
    const sourceFile = makeSourceFile(`
      export function a(input: any) {
        return input;
      }

      export function b(input: any) {
        return input;
      }
    `);

    const boundaries = getFunctionBoundaries(sourceFile);

    expect(boundaries.map((boundary) => boundary.name)).toEqual(["a", "b"]);
  });

  test("gets function boundary from function declaration", () => {
    const sourceFile = makeSourceFile(`
      export function handle(input: any) {
        return input.id;
      }
    `);

    const fn = sourceFile.getFunctionOrThrow("handle");
    const boundary = getFunctionBoundary(fn);

    expect(boundary).toMatchObject({
      name: "handle",
      parameterNames: ["input"],
      startLine: 1,
      endLine: 3,
      isAsync: false,
      isExported: true,
    });

    expect(boundary.bodyText).toContain("return input.id");
  });

  test("gets function parameter names", () => {
    const sourceFile = makeSourceFile(`
      export async function handler(request: Request, context: { params: { id: string } }) {
        return Response.json(context.params.id);
      }
    `);

    const fn = sourceFile.getFunctionOrThrow("handler");

    expect(getFunctionParameterNames(fn)).toEqual(["request", "context"]);
    expect(functionHasParameter(fn, "request")).toBe(true);
    expect(functionHasParameter(fn, "missing")).toBe(false);
    expect(getParameterIndex(fn, "context")).toBe(1);
    expect(getParameterIndex(fn, "missing")).toBe(-1);
    expect(getParameterAtIndex(fn, 0)).toBe("request");
    expect(getParameterAtIndex(fn, 99)).toBeNull();
  });

  test("supports object binding parameters", () => {
    const sourceFile = makeSourceFile(`
      export async function GET(
        request: Request,
        { params }: { params: { id: string } }
      ) {
        return Response.json(params.id);
      }
    `);

    const fn = sourceFile.getFunctionOrThrow("GET");
    const parameters = fn.getParameters();

    expect(getParameterName(parameters[0]!)).toBe("request");
    expect(getParameterName(parameters[1]!)).toBe("{ params }");
    expect(getFunctionParameterNames(fn)).toEqual(["request", "{ params }"]);
  });

  test("finds function by name", () => {
    const sourceFile = makeSourceFile(`
      export function first() {
        return true;
      }

      export function second() {
        return false;
      }
    `);

    expect(findFunctionByName(sourceFile, "second")).toMatchObject({
      name: "second",
    });

    expect(findFunctionByName(sourceFile, "missing")).toBeNull();
  });

  test("finds function containing a node", () => {
    const sourceFile = makeSourceFile(`
      export function outer(input: any) {
        const role = input.role;

        if (role === "admin") {
          return true;
        }

        return false;
      }
    `);

    const ifStatement = sourceFile
      .getDescendants()
      .find((node) => node.getText().startsWith('if (role === "admin")'));

    expect(ifStatement).toBeDefined();

    const boundary = findFunctionContainingNode(sourceFile, ifStatement!);

    expect(boundary).toMatchObject({
      name: "outer",
    });
  });

  test("returns null when no function contains node", () => {
    const sourceFile = makeSourceFile(`
      const value = 1;

      export function run() {
        return value;
      }
    `);

    const variable = sourceFile.getVariableDeclarationOrThrow("value");

    expect(findFunctionContainingNode(sourceFile, variable)).toBeNull();
  });

  test("identifies function-like nodes", () => {
    const sourceFile = makeSourceFile(`
      export function declared() {
        return true;
      }

      export const arrow = () => true;
    `);

    const declared = sourceFile.getFunctionOrThrow("declared");
    const arrowInitializer = sourceFile
      .getVariableDeclarationOrThrow("arrow")
      .getInitializerOrThrow();

    expect(isFunctionLikeNode(declared)).toBe(true);
    expect(isFunctionLikeNode(arrowInitializer)).toBe(true);
    expect(isFunctionLikeNode(sourceFile)).toBe(false);
  });

  test("gets function-like ancestor", () => {
    const sourceFile = makeSourceFile(`
      export function run(input: any) {
        const role = input.role;
        return role;
      }
    `);
    const variable = sourceFile
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((declaration) => declaration.getName() === "role");

    expect(variable).toBeDefined();

    const ancestor = getFunctionLikeAncestor(variable!);

    expect(ancestor).not.toBeNull();
    expect(ancestor?.getText()).toContain("function run");
  });

  test("returns null function-like ancestor for top-level node", () => {
    const sourceFile = makeSourceFile(`
      const topLevel = 1;

      export function run() {
        return topLevel;
      }
    `);

    const variable = sourceFile.getVariableDeclarationOrThrow("topLevel");

    expect(getFunctionLikeAncestor(variable)).toBeNull();
  });

  test("gets text before and after node in function body", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const body = await request.json();

        await rateLimiter.check(request);

        const result = await openai.chat.completions.create({
          messages: [{ role: "user", content: body.message }],
        });

        return Response.json(result);
      }
    `);

    const expensiveCall = sourceFile
      .getDescendants()
      .find((node) =>
        node.getText().startsWith("openai.chat.completions.create"),
      );

    expect(expensiveCall).toBeDefined();

    const before = getFunctionTextBeforeNode(expensiveCall!);
    const after = getFunctionTextAfterNode(expensiveCall!);

    expect(before).toContain("rateLimiter.check");
    expect(before).toContain("request.json");
    expect(after).toContain("return Response.json");
  });

  test("returns empty text before/after when node is outside a function", () => {
    const sourceFile = makeSourceFile(`
      const value = expensiveCall();

      export function run() {
        return value;
      }
    `);

    const call = sourceFile
      .getDescendants()
      .find((node) => node.getText().startsWith("expensiveCall"));

    expect(call).toBeDefined();
    expect(getFunctionTextBeforeNode(call!)).toBe("");
    expect(getFunctionTextAfterNode(call!)).toBe("");
  });

  test("gets function body text", () => {
    const sourceFile = makeSourceFile(`
      export function run(input: any) {
        return input.value;
      }
    `);

    const fn = sourceFile.getFunctionOrThrow("run");

    expect(getFunctionBodyText(fn)).toContain("return input.value");
  });
});

function makeSourceFile(content: string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      jsx: 4,
    },
  });

  return project.createSourceFile(
    "/virtual/project/src/test.ts",
    content.trim(),
    {
      overwrite: true,
      scriptKind: ScriptKind.TS,
    },
  );
}
