import {
  Node,
  SyntaxKind,
  type FunctionDeclaration,
  type SourceFile,
} from "ts-morph";
import type { AstProject } from "../../ast/ast-project";
import {
  getFunctionBoundary,
  getFunctionName,
  type FunctionBoundary,
  type FunctionLikeNode,
} from "./function-boundary";

export type ExportKind = "named" | "default" | "re_export" | "unknown";

export type IndexedExportedFunction = {
  filePath: string;
  exportedName: string;
  localName: string;
  exportKind: ExportKind;
  node: FunctionLikeNode;
  boundary: FunctionBoundary;
  line: number;
  text: string;
};

export type ExportedFunctionIndex = {
  all: IndexedExportedFunction[];
  byFilePath: Map<string, IndexedExportedFunction[]>;
  byExportedName: Map<string, IndexedExportedFunction[]>;
};

export function buildExportedFunctionIndex(
  astProject: AstProject,
): ExportedFunctionIndex {
  const all: IndexedExportedFunction[] = [];

  for (const file of astProject.files) {
    all.push(...collectExportedFunctions(file.path, file.sourceFile));
  }

  const byFilePath = new Map<string, IndexedExportedFunction[]>();
  const byExportedName = new Map<string, IndexedExportedFunction[]>();

  for (const item of all) {
    const fileItems = byFilePath.get(item.filePath) ?? [];
    fileItems.push(item);
    byFilePath.set(item.filePath, fileItems);

    const exportedItems = byExportedName.get(item.exportedName) ?? [];
    exportedItems.push(item);
    byExportedName.set(item.exportedName, exportedItems);
  }

  for (const [filePath, items] of byFilePath.entries()) {
    byFilePath.set(filePath, sortIndexedFunctions(items));
  }

  for (const [exportedName, items] of byExportedName.entries()) {
    byExportedName.set(exportedName, sortIndexedFunctions(items));
  }

  return {
    all: sortIndexedFunctions(dedupeIndexedFunctions(all)),
    byFilePath,
    byExportedName,
  };
}

export function collectExportedFunctions(
  filePath: string,
  sourceFile: SourceFile,
): IndexedExportedFunction[] {
  const indexed: IndexedExportedFunction[] = [];

  for (const fn of sourceFile.getFunctions()) {
    const directExport = indexFunctionDeclaration(filePath, fn);

    if (directExport) {
      indexed.push(directExport);
    }
  }

  for (const variable of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    const initializer = variable.getInitializer();

    if (!initializer) {
      continue;
    }

    if (
      !Node.isArrowFunction(initializer) &&
      !Node.isFunctionExpression(initializer)
    ) {
      continue;
    }

    const variableStatement = variable.getFirstAncestorByKind(
      SyntaxKind.VariableStatement,
    );

    if (!variableStatement?.isExported()) {
      continue;
    }

    const localName = variable.getName();

    indexed.push(
      createIndexedFunction({
        filePath,
        exportedName: localName,
        localName,
        exportKind: "named",
        node: initializer,
      }),
    );
  }

  indexed.push(...collectDefaultExportFunctions(filePath, sourceFile));
  indexed.push(...collectNamedExportListFunctions(filePath, sourceFile));

  return sortIndexedFunctions(dedupeIndexedFunctions(indexed));
}

export function getExportedFunctionsForFile(
  index: ExportedFunctionIndex,
  filePath: string,
): IndexedExportedFunction[] {
  return index.byFilePath.get(filePath) ?? [];
}

export function findExportedFunction(
  index: ExportedFunctionIndex,
  input: {
    filePath: string;
    exportedName: string;
  },
): IndexedExportedFunction | null {
  return (
    getExportedFunctionsForFile(index, input.filePath).find(
      (item) =>
        item.exportedName === input.exportedName ||
        item.localName === input.exportedName,
    ) ?? null
  );
}

export function hasExportedFunction(
  index: ExportedFunctionIndex,
  input: {
    filePath: string;
    exportedName: string;
  },
): boolean {
  return Boolean(findExportedFunction(index, input));
}

function indexFunctionDeclaration(
  filePath: string,
  fn: FunctionDeclaration,
): IndexedExportedFunction | null {
  if (!fn.isExported()) {
    return null;
  }

  const localName = fn.getName() ?? "default";
  const isDefault = fn.isDefaultExport();

  return createIndexedFunction({
    filePath,
    exportedName: isDefault ? "default" : localName,
    localName,
    exportKind: isDefault ? "default" : "named",
    node: fn,
  });
}

function collectDefaultExportFunctions(
  filePath: string,
  sourceFile: SourceFile,
): IndexedExportedFunction[] {
  const indexed: IndexedExportedFunction[] = [];

  const exportAssignments = sourceFile.getExportAssignments();

  for (const assignment of exportAssignments) {
    if (!assignment.isExportEquals()) {
      const expression = assignment.getExpression();

      if (Node.isIdentifier(expression)) {
        const functionLike = findLocalFunctionLike(
          sourceFile,
          expression.getText(),
        );

        if (functionLike) {
          indexed.push(
            createIndexedFunction({
              filePath,
              exportedName: "default",
              localName: expression.getText(),
              exportKind: "default",
              node: functionLike,
            }),
          );
        }
      }

      if (
        Node.isArrowFunction(expression) ||
        Node.isFunctionExpression(expression)
      ) {
        indexed.push(
          createIndexedFunction({
            filePath,
            exportedName: "default",
            localName: "default",
            exportKind: "default",
            node: expression,
          }),
        );
      }
    }
  }

  return indexed;
}

function collectNamedExportListFunctions(
  filePath: string,
  sourceFile: SourceFile,
): IndexedExportedFunction[] {
  const indexed: IndexedExportedFunction[] = [];

  for (const declaration of sourceFile.getExportDeclarations()) {
    if (declaration.getModuleSpecifierValue()) {
      continue;
    }

    for (const namedExport of declaration.getNamedExports()) {
      const exportedName =
        namedExport.getAliasNode()?.getText() ?? namedExport.getName();
      const localName = namedExport.getName();
      const functionLike = findLocalFunctionLike(sourceFile, localName);

      if (!functionLike) {
        continue;
      }

      indexed.push(
        createIndexedFunction({
          filePath,
          exportedName,
          localName,
          exportKind: "named",
          node: functionLike,
        }),
      );
    }
  }

  return indexed;
}

function findLocalFunctionLike(
  sourceFile: SourceFile,
  localName: string,
): FunctionLikeNode | null {
  const fn = sourceFile.getFunction(localName);

  if (fn) {
    return fn;
  }

  for (const variable of sourceFile.getDescendantsOfKind(
    SyntaxKind.VariableDeclaration,
  )) {
    if (variable.getName() !== localName) {
      continue;
    }

    const initializer = variable.getInitializer();

    if (!initializer) {
      continue;
    }

    if (
      Node.isArrowFunction(initializer) ||
      Node.isFunctionExpression(initializer)
    ) {
      return initializer;
    }
  }

  return null;
}

function createIndexedFunction(input: {
  filePath: string;
  exportedName: string;
  localName: string;
  exportKind: ExportKind;
  node: FunctionLikeNode;
}): IndexedExportedFunction {
  return {
    filePath: input.filePath,
    exportedName: input.exportedName,
    localName: input.localName,
    exportKind: input.exportKind,
    node: input.node,
    boundary: getFunctionBoundary(input.node),
    line: input.node.getStartLineNumber(),
    text: input.node.getText(),
  };
}

function sortIndexedFunctions(
  items: IndexedExportedFunction[],
): IndexedExportedFunction[] {
  return [...items].sort(
    (a, b) =>
      a.filePath.localeCompare(b.filePath) ||
      a.line - b.line ||
      a.exportedName.localeCompare(b.exportedName) ||
      a.localName.localeCompare(b.localName),
  );
}

function dedupeIndexedFunctions(
  items: IndexedExportedFunction[],
): IndexedExportedFunction[] {
  const seen = new Set<string>();
  const deduped: IndexedExportedFunction[] = [];

  for (const item of items) {
    const key = [
      item.filePath,
      item.exportedName,
      item.localName,
      item.exportKind,
      item.line,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(item);
  }

  return deduped;
}
