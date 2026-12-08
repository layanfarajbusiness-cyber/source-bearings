import {
  Node,
  Project,
  ScriptKind,
  SyntaxKind,
  type BinaryExpression,
  type BindingElement,
  type CallExpression,
  type ReturnStatement,
  type VariableDeclaration,
} from "ts-morph";
import { describe, expect, it } from "vitest";

function parse(content: string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
    },
  });

  return project.createSourceFile("src/probe.ts", content, {
    overwrite: true,
    scriptKind: ScriptKind.TS,
  });
}

describe("Phase 12 AST propagation diagnosis", () => {
  it("exposes assignment expressions after declaration", () => {
    const sourceFile = parse(`
      async function handler(request: Request) {
        const body = await request.json();

        let payload;
        payload = body;

        return payload;
      }
    `);

    const assignment = sourceFile
      .getDescendantsOfKind(SyntaxKind.BinaryExpression)
      .find(
        (node: BinaryExpression) =>
          node.getOperatorToken().getKind() === SyntaxKind.EqualsToken,
      );

    expect(assignment).toBeDefined();
    expect(assignment?.getLeft().getText()).toBe("payload");
    expect(assignment?.getRight().getText()).toBe("body");
  });

  it("exposes array binding elements and source property", () => {
    const sourceFile = parse(`
      async function handler(request: Request) {
        const body = await request.json();
        const [firstProject] = body.projects;
        return firstProject;
      }
    `);

    const declaration = sourceFile
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find(
        (node: VariableDeclaration) =>
          node.getNameNode().getKind() === SyntaxKind.ArrayBindingPattern,
      );

    expect(declaration).toBeDefined();
    expect(declaration?.getInitializer()?.getText()).toBe("body.projects");

    const bindingElements =
      declaration
        ?.getNameNode()
        .getDescendantsOfKind(SyntaxKind.BindingElement) ?? [];

    expect(
      bindingElements.map((element: BindingElement) =>
        element.getNameNode().getText(),
      ),
    ).toContain("firstProject");
  });

  it("exposes nested renamed object-binding paths", () => {
    const sourceFile = parse(`
      async function handler(request: Request) {
        const body = await request.json();

        const {
          account: {
            role: requestedRole,
          },
        } = body;

        return requestedRole;
      }
    `);

    const declaration = sourceFile
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find(
        (node: VariableDeclaration) =>
          node.getNameNode().getKind() === SyntaxKind.ObjectBindingPattern,
      );

    expect(declaration).toBeDefined();
    expect(declaration?.getInitializer()?.getText()).toBe("body");

    const requestedRole = declaration
      ?.getNameNode()
      .getDescendantsOfKind(SyntaxKind.BindingElement)
      .find(
        (element: BindingElement) =>
          element.getNameNode().getText() === "requestedRole",
      );

    expect(requestedRole).toBeDefined();
    expect(requestedRole?.getPropertyNameNode()?.getText()).toBe("role");

    const parentBinding = requestedRole
      ?.getParentIfKind(SyntaxKind.ObjectBindingPattern)
      ?.getParentIfKind(SyntaxKind.BindingElement);

    expect(parentBinding?.getPropertyNameNode()?.getText()).toBe("account");
  });

  it("distinguishes helpers that return their parameter from helpers that ignore it", () => {
    const sourceFile = parse(`
      function passthrough(input: any) {
        return input;
      }

      function trusted(_input: any) {
        return {
          source: "server",
          approved: true,
        };
      }

      const a = passthrough(body);
      const b = trusted(body);
    `);

    const calls = sourceFile.getDescendantsOfKind(
      SyntaxKind.CallExpression,
    ) as CallExpression[];

    const passthroughCall = calls.find(
      (call) => call.getExpression().getText() === "passthrough",
    );

    const trustedCall = calls.find(
      (call) => call.getExpression().getText() === "trusted",
    );

    expect(passthroughCall).toBeDefined();
    expect(trustedCall).toBeDefined();

    const functions = sourceFile.getFunctions();

    const passthrough = functions.find((fn) => fn.getName() === "passthrough");

    const trusted = functions.find((fn) => fn.getName() === "trusted");

    const passthroughReturns =
      passthrough?.getDescendantsOfKind(SyntaxKind.ReturnStatement) ?? [];

    const trustedReturns =
      trusted?.getDescendantsOfKind(SyntaxKind.ReturnStatement) ?? [];

    expect(
      passthroughReturns.some(
        (statement: ReturnStatement) =>
          statement.getExpression()?.getText() === "input",
      ),
    ).toBe(true);

    expect(
      trustedReturns.some((statement: ReturnStatement) => {
        const expression = statement.getExpression();

        return (
          expression !== undefined && /\b_input\b/.test(expression.getText())
        );
      }),
    ).toBe(false);
  });

  it("shows that identifier references can be resolved structurally", () => {
    const sourceFile = parse(`
      function trusted(_input: any) {
        return {
          source: "server",
          approved: true,
        };
      }
    `);

    const fn = sourceFile.getFunctionOrThrow("trusted");
    const parameter = fn.getParameters()[0];

    expect(parameter?.getName()).toBe("_input");

    const returnedExpression = fn
      .getDescendantsOfKind(SyntaxKind.ReturnStatement)[0]
      ?.getExpression();

    expect(returnedExpression).toBeDefined();

    const identifiers =
      returnedExpression
        ?.getDescendants()
        .filter((node) => Node.isIdentifier(node))
        .map((node) => node.getText()) ?? [];

    expect(identifiers).not.toContain("_input");
  });
});
