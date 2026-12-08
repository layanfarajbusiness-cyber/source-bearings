import {
  Node,
  SyntaxKind,
  type CallExpression,
  type Expression,
  type ObjectLiteralExpression,
  type PropertyAccessExpression,
  type SourceFile,
  type Statement,
  type VariableDeclaration,
} from "ts-morph";

export type CallMatch = {
  name: string;
  line: number;
  text: string;
  node: CallExpression;
};

export type ObjectPropertyValue = {
  key: string;
  valueText: string;
  line: number;
};

export type ImportMatch = {
  moduleSpecifier: string;
  importedName: string;
  localName: string;
  line: number;
};

export function getCallName(callExpression: CallExpression): string {
  return callExpression.getExpression().getText();
}

export function getCalls(sourceFile: SourceFile): CallMatch[] {
  return sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .map((callExpression) => ({
      name: getCallName(callExpression),
      line: callExpression.getStartLineNumber(),
      text: callExpression.getText(),
      node: callExpression,
    }))
    .sort((a, b) => a.line - b.line);
}

export function findCallsByName(
  sourceFile: SourceFile,
  callName: string,
): CallMatch[] {
  return getCalls(sourceFile).filter((call) => call.name === callName);
}

export function findCallsContaining(
  sourceFile: SourceFile,
  partialCallName: string,
): CallMatch[] {
  return getCalls(sourceFile).filter((call) =>
    call.name.includes(partialCallName),
  );
}

export function isCallNamed(
  expression: Expression,
  callName: string,
): expression is CallExpression {
  return (
    Node.isCallExpression(expression) && getCallName(expression) === callName
  );
}

export function isCallContaining(
  expression: Expression,
  partialCallName: string,
): expression is CallExpression {
  return (
    Node.isCallExpression(expression) &&
    getCallName(expression).includes(partialCallName)
  );
}

export function getPropertyAccessPath(
  expression: PropertyAccessExpression,
): string[] {
  const parts: string[] = [];
  let current: Expression = expression;

  while (Node.isPropertyAccessExpression(current)) {
    parts.unshift(current.getName());
    current = current.getExpression();
  }

  parts.unshift(current.getText());

  return parts;
}

export function getExpressionPropertyPath(expression: Expression): string[] {
  if (Node.isPropertyAccessExpression(expression)) {
    return getPropertyAccessPath(expression);
  }

  if (Node.isElementAccessExpression(expression)) {
    const basePath = getExpressionPropertyPath(expression.getExpression());
    const argument = expression.getArgumentExpression();
    const propertyName =
      argument?.getText().replace(/^['"]|['"]$/g, "") ?? "unknown";

    return [...basePath, propertyName];
  }

  return [expression.getText()];
}

export function getRootIdentifierName(expression: Expression): string | null {
  if (Node.isIdentifier(expression)) {
    return expression.getText();
  }

  if (Node.isPropertyAccessExpression(expression)) {
    return getRootIdentifierName(expression.getExpression());
  }

  if (Node.isElementAccessExpression(expression)) {
    return getRootIdentifierName(expression.getExpression());
  }

  if (Node.isCallExpression(expression)) {
    return getRootIdentifierName(expression.getExpression());
  }

  return null;
}

export function getObjectPropertyValues(
  objectLiteral: ObjectLiteralExpression,
): ObjectPropertyValue[] {
  const values: ObjectPropertyValue[] = [];

  for (const property of objectLiteral.getProperties()) {
    if (Node.isPropertyAssignment(property)) {
      values.push({
        key: property.getName(),
        valueText: property.getInitializer()?.getText() ?? "",
        line: property.getStartLineNumber(),
      });
      continue;
    }

    if (Node.isShorthandPropertyAssignment(property)) {
      values.push({
        key: property.getName(),
        valueText: property.getName(),
        line: property.getStartLineNumber(),
      });
      continue;
    }

    if (Node.isSpreadAssignment(property)) {
      values.push({
        key: "...",
        valueText: property.getExpression().getText(),
        line: property.getStartLineNumber(),
      });
    }
  }

  return values;
}

export function getObjectPropertyValue(
  objectLiteral: ObjectLiteralExpression,
  propertyName: string,
): string | null {
  return (
    getObjectPropertyValues(objectLiteral).find(
      (property) => property.key === propertyName,
    )?.valueText ?? null
  );
}

export function findNearestAncestorCall(
  node: Node,
  predicate: (callExpression: CallExpression) => boolean,
): CallExpression | null {
  return (
    node.getFirstAncestor((ancestor): ancestor is CallExpression => {
      return Node.isCallExpression(ancestor) && predicate(ancestor);
    }) ?? null
  );
}

export function findNearestFunctionLike(node: Node): Node | null {
  return (
    node.getFirstAncestor((ancestor) => {
      return (
        Node.isFunctionDeclaration(ancestor) ||
        Node.isFunctionExpression(ancestor) ||
        Node.isArrowFunction(ancestor) ||
        Node.isMethodDeclaration(ancestor)
      );
    }) ?? null
  );
}

export function getStatementsBeforeNodeInSameFunction(node: Node): Statement[] {
  const functionLike = findNearestFunctionLike(node);

  if (!functionLike) {
    return [];
  }

  const body =
    Node.isFunctionDeclaration(functionLike) ||
    Node.isFunctionExpression(functionLike) ||
    Node.isArrowFunction(functionLike) ||
    Node.isMethodDeclaration(functionLike)
      ? functionLike.getBody()
      : undefined;

  if (!body || !Node.isBlock(body)) {
    return [];
  }

  return body
    .getStatements()
    .filter((statement) => statement.getStart() < node.getStart());
}

export function hasTextBeforeNodeInSameFunction(
  node: Node,
  pattern: RegExp,
): boolean {
  return getStatementsBeforeNodeInSameFunction(node).some((statement) =>
    pattern.test(statement.getText()),
  );
}

export function getVariableDeclarations(
  sourceFile: SourceFile,
): VariableDeclaration[] {
  return sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration);
}

export function findVariableDeclaration(
  sourceFile: SourceFile,
  variableName: string,
): VariableDeclaration | null {
  return (
    getVariableDeclarations(sourceFile).find(
      (declaration) => declaration.getName() === variableName,
    ) ?? null
  );
}

export function getInitializerText(
  declaration: VariableDeclaration,
): string | null {
  return declaration.getInitializer()?.getText() ?? null;
}

export function hasUseDirective(
  sourceFile: SourceFile,
  directive: "use client" | "use server",
): boolean {
  for (const statement of sourceFile.getStatements().slice(0, 5)) {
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

export function getImportMatches(sourceFile: SourceFile): ImportMatch[] {
  const matches: ImportMatch[] = [];

  for (const declaration of sourceFile.getImportDeclarations()) {
    const moduleSpecifier = declaration.getModuleSpecifierValue();

    const defaultImport = declaration.getDefaultImport();

    if (defaultImport) {
      matches.push({
        moduleSpecifier,
        importedName: "default",
        localName: defaultImport.getText(),
        line: declaration.getStartLineNumber(),
      });
    }

    const namespaceImport = declaration.getNamespaceImport();

    if (namespaceImport) {
      matches.push({
        moduleSpecifier,
        importedName: "*",
        localName: namespaceImport.getText(),
        line: declaration.getStartLineNumber(),
      });
    }

    for (const namedImport of declaration.getNamedImports()) {
      matches.push({
        moduleSpecifier,
        importedName: namedImport.getName(),
        localName:
          namedImport.getAliasNode()?.getText() ?? namedImport.getName(),
        line: namedImport.getStartLineNumber(),
      });
    }
  }

  return matches;
}

export function sourceFileContainsText(
  sourceFile: SourceFile,
  pattern: RegExp,
): boolean {
  return pattern.test(sourceFile.getFullText());
}

export function getLineText(
  sourceFile: SourceFile,
  lineNumber: number,
): string {
  return sourceFile.getFullText().split(/\r?\n/)[lineNumber - 1]?.trim() ?? "";
}

export function isInsideComment(node: Node): boolean {
  const sourceFile = node.getSourceFile();
  const lineText = getLineText(sourceFile, node.getStartLineNumber());
  const nodeText = node.getText();
  const index = lineText.indexOf(nodeText);

  if (lineText.trim().startsWith("//")) {
    return true;
  }

  if (index > 0 && lineText.slice(0, index).includes("//")) {
    return true;
  }

  return false;
}

export function isStringLiteralLike(expression: Expression): boolean {
  return (
    Node.isStringLiteral(expression) ||
    Node.isNoSubstitutionTemplateLiteral(expression)
  );
}

export function getStringLiteralValue(expression: Expression): string | null {
  if (Node.isStringLiteral(expression)) {
    return expression.getLiteralText();
  }

  if (Node.isNoSubstitutionTemplateLiteral(expression)) {
    return expression.getLiteralText();
  }

  return null;
}
