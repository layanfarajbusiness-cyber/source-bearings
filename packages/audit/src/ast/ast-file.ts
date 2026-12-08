import {
  Node,
  SyntaxKind,
  type CallExpression,
  type FunctionDeclaration,
  type ImportDeclaration,
  type SourceFile,
  type VariableDeclaration,
} from "ts-morph";

export type AstFileKind =
  | "api_route"
  | "server_action"
  | "page"
  | "component"
  | "middleware"
  | "config"
  | "service"
  | "unknown";

export type AstImport = {
  moduleSpecifier: string;
  namedImports: string[];
  defaultImport: string | null;
  namespaceImport: string | null;
  isTypeOnly: boolean;
  line: number;
  text: string;
};

export type AstFunction = {
  name: string;
  line: number;
  isAsync: boolean;
  isExported: boolean;
  text: string;
};

export type AstCall = {
  name: string;
  line: number;
  text: string;
};

export type AstVariable = {
  name: string;
  line: number;
  initializerText: string | null;
  text: string;
};

export type AstFileSummary = {
  filePath: string;
  kind: AstFileKind;
  isClientFile: boolean;
  isServerFile: boolean;
  imports: AstImport[];
  functions: AstFunction[];
  calls: AstCall[];
  variables: AstVariable[];
};

export function summarizeAstFile(
  sourceFile: SourceFile,
  input: {
    filePath: string;
  },
): AstFileSummary {
  return {
    filePath: input.filePath,
    kind: inferAstFileKind(input.filePath, sourceFile),
    isClientFile: isClientFile(sourceFile),
    isServerFile: isServerFile(input.filePath, sourceFile),
    imports: getAstImports(sourceFile),
    functions: getAstFunctions(sourceFile),
    calls: getAstCalls(sourceFile),
    variables: getAstVariables(sourceFile),
  };
}

export function inferAstFileKind(
  filePath: string,
  sourceFile: SourceFile,
): AstFileKind {
  const normalizedPath = normalizePath(filePath);
  const fileName = normalizedPath.split("/").at(-1) ?? normalizedPath;

  if (
    fileName === "middleware.ts" ||
    fileName === "middleware.js" ||
    fileName === "proxy.ts" ||
    fileName === "proxy.js"
  ) {
    return "middleware";
  }

  if (
    fileName === "next.config.ts" ||
    fileName === "next.config.js" ||
    fileName === "next.config.mjs" ||
    fileName === "next.config.cjs"
  ) {
    return "config";
  }

  if (
    normalizedPath.includes("/app/api/") ||
    normalizedPath.includes("/pages/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.tsx") ||
    normalizedPath.endsWith("/route.js") ||
    normalizedPath.endsWith("/route.jsx")
  ) {
    return "api_route";
  }

  if (
    hasUseServerDirective(sourceFile) ||
    normalizedPath.endsWith("/actions.ts") ||
    normalizedPath.endsWith("/actions.tsx") ||
    normalizedPath.includes(".actions.")
  ) {
    return "server_action";
  }

  if (
    normalizedPath.endsWith("/page.tsx") ||
    normalizedPath.endsWith("/page.jsx") ||
    normalizedPath.endsWith("/layout.tsx") ||
    normalizedPath.endsWith("/layout.jsx")
  ) {
    return "page";
  }

  if (
    normalizedPath.includes("/components/") ||
    normalizedPath.endsWith(".tsx") ||
    normalizedPath.endsWith(".jsx") ||
    containsReactComponent(sourceFile)
  ) {
    return "component";
  }

  if (
    normalizedPath.includes("/lib/") ||
    normalizedPath.includes("/services/") ||
    normalizedPath.includes("/server/") ||
    normalizedPath.includes("/utils/")
  ) {
    return "service";
  }

  return "unknown";
}

export function isClientFile(sourceFile: SourceFile): boolean {
  return hasDirective(sourceFile, "use client");
}

export function isServerFile(
  filePath: string,
  sourceFile: SourceFile,
): boolean {
  const normalizedPath = normalizePath(filePath);

  if (hasUseServerDirective(sourceFile)) {
    return true;
  }

  return (
    normalizedPath.includes("/app/api/") ||
    normalizedPath.includes("/pages/api/") ||
    normalizedPath.endsWith("/route.ts") ||
    normalizedPath.endsWith("/route.js") ||
    normalizedPath.includes("/server/") ||
    normalizedPath.includes("/lib/server/")
  );
}

export function hasUseServerDirective(sourceFile: SourceFile): boolean {
  return hasDirective(sourceFile, "use server");
}

export function hasDirective(
  sourceFile: SourceFile,
  directive: "use client" | "use server",
): boolean {
  const statements = sourceFile.getStatements();

  for (const statement of statements.slice(0, 5)) {
    const text = statement.getText().trim();

    if (text === `"${directive}";` || text === `'${directive}';`) {
      return true;
    }

    if (!text.startsWith('"') && !text.startsWith("'")) {
      return false;
    }
  }

  return false;
}

export function getAstImports(sourceFile: SourceFile): AstImport[] {
  const staticImports = sourceFile
    .getImportDeclarations()
    .map((importDeclaration) => mapImportDeclaration(importDeclaration));

  const dynamicImports = sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .map((callExpression): AstImport | null => {
      if (
        callExpression.getExpression().getKind() !== SyntaxKind.ImportKeyword
      ) {
        return null;
      }

      const argument = callExpression.getArguments()[0];

      if (
        !argument ||
        (!Node.isStringLiteral(argument) &&
          !Node.isNoSubstitutionTemplateLiteral(argument))
      ) {
        return null;
      }

      return {
        moduleSpecifier: argument.getLiteralText(),
        namedImports: [],
        defaultImport: null,
        namespaceImport: null,
        isTypeOnly: false,
        line: callExpression.getStartLineNumber(),
        text: callExpression.getText(),
      };
    })
    .filter((item): item is AstImport => item !== null);

  return [...staticImports, ...dynamicImports].sort(
    (left, right) => left.line - right.line,
  );
}

export function getAstFunctions(sourceFile: SourceFile): AstFunction[] {
  const functions: AstFunction[] = [];

  for (const fn of sourceFile.getFunctions()) {
    functions.push(mapFunctionDeclaration(fn));
  }

  const variableDeclarations = sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  );

  for (const declaration of variableDeclarations) {
    const initializer = declaration.getInitializer();

    if (!initializer) {
      continue;
    }

    if (
      !Node.isArrowFunction(initializer) &&
      !Node.isFunctionExpression(initializer)
    ) {
      continue;
    }

    functions.push({
      name: declaration.getName(),
      line: declaration.getStartLineNumber(),
      isAsync: initializer.isAsync(),
      isExported: isNodeExported(declaration),
      text: declaration.getText(),
    });
  }

  return functions.sort((a, b) => a.line - b.line);
}

export function getAstCalls(sourceFile: SourceFile): AstCall[] {
  return sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .map((callExpression) => mapCallExpression(callExpression))
    .sort((a, b) => a.line - b.line);
}

export function getAstVariables(sourceFile: SourceFile): AstVariable[] {
  return sourceFile
    .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
    .map((declaration) => mapVariableDeclaration(declaration))
    .sort((a, b) => a.line - b.line);
}

export function getImportedModuleSpecifiers(sourceFile: SourceFile): string[] {
  return getAstImports(sourceFile).map((item) => item.moduleSpecifier);
}

export function importsModule(
  sourceFile: SourceFile,
  moduleSpecifier: string,
): boolean {
  return getImportedModuleSpecifiers(sourceFile).includes(moduleSpecifier);
}

export function importsFromPackage(
  sourceFile: SourceFile,
  packageName: string,
): boolean {
  return getImportedModuleSpecifiers(sourceFile).some(
    (specifier) =>
      specifier === packageName || specifier.startsWith(`${packageName}/`),
  );
}

export function hasCall(sourceFile: SourceFile, callName: string): boolean {
  return getAstCalls(sourceFile).some((call) => call.name === callName);
}

export function hasCallContaining(
  sourceFile: SourceFile,
  partialCallName: string,
): boolean {
  return getAstCalls(sourceFile).some((call) =>
    call.name.includes(partialCallName),
  );
}

function mapImportDeclaration(importDeclaration: ImportDeclaration): AstImport {
  const importClause = importDeclaration.getImportClause();

  return {
    moduleSpecifier: importDeclaration.getModuleSpecifierValue(),
    namedImports: importDeclaration
      .getNamedImports()
      .map((namedImport) => namedImport.getName()),
    defaultImport: importClause?.getDefaultImport()?.getText() ?? null,
    namespaceImport: importClause?.getNamespaceImport()?.getText() ?? null,
    isTypeOnly: importDeclaration.isTypeOnly(),
    line: importDeclaration.getStartLineNumber(),
    text: importDeclaration.getText(),
  };
}

function mapFunctionDeclaration(fn: FunctionDeclaration): AstFunction {
  return {
    name: fn.getName() ?? "anonymous",
    line: fn.getStartLineNumber(),
    isAsync: fn.isAsync(),
    isExported: fn.isExported(),
    text: fn.getText(),
  };
}

function mapCallExpression(callExpression: CallExpression): AstCall {
  return {
    name: callExpression.getExpression().getText(),
    line: callExpression.getStartLineNumber(),
    text: callExpression.getText(),
  };
}

function mapVariableDeclaration(declaration: VariableDeclaration): AstVariable {
  return {
    name: declaration.getName(),
    line: declaration.getStartLineNumber(),
    initializerText: declaration.getInitializer()?.getText() ?? null,
    text: declaration.getText(),
  };
}

function containsReactComponent(sourceFile: SourceFile): boolean {
  return getAstFunctions(sourceFile).some((fn) => {
    if (!/^[A-Z]/.test(fn.name)) {
      return false;
    }

    return (
      /return\s*(\(|<)/.test(fn.text) &&
      /<[A-Za-z][\w.-]*(\s|>|\/>)/.test(fn.text)
    );
  });
}

function isNodeExported(node: Node): boolean {
  const variableStatement = node.getFirstAncestorByKind(
    SyntaxKind.VariableStatement,
  );

  if (!variableStatement) {
    return false;
  }

  return variableStatement.isExported();
}

function normalizePath(input: string): string {
  return input.replace(/\\/g, "/").toLowerCase();
}
