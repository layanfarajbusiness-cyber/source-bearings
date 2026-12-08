import path from "node:path";
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type ExportDeclaration,
  type ImportDeclaration,
  type SourceFile,
} from "ts-morph";
import type { AstProject } from "../ast/ast-project";
import { normalizeProjectPath } from "../ast/ast-project";
import type { ImportGraph } from "../graph/import-graph";
import { resolveImportPath } from "../graph/import-graph";
const NAMESPACE_TEXT_2 = "namespace";

const UNRESOLVED_TEXT = "unresolved";
const NAMESPACE_TEXT = NAMESPACE_TEXT_2;
const EXTERNAL_TEXT = "external";

const RESOLVED_TEXT = "resolved";

export type SemanticResolutionStatus =
  | "resolved"
  | "local"
  | "namespace"
  | "external"
  | "unresolved";

export type SemanticDeclarationKind =
  | "function"
  | "variable"
  | "class"
  | "method"
  | "namespace"
  | "package"
  | "re_export"
  | "unknown";

export type SemanticResolution = {
  status: SemanticResolutionStatus;
  symbolName: string;
  requestedExportName?: string;
  filePath: string | null;
  declarationName?: string;
  declarationKind: SemanticDeclarationKind;
  line?: number;
  text?: string;
  importChain: string[];
  depth: number;
  confidence: "high" | "medium" | "low";
  reason: string;
};

export type SemanticResolverOptions = {
  maxDepth?: number;
};

export type SemanticResolver = {
  resolveIdentifier: (
    filePath: string,
    identifierName: string,
  ) => SemanticResolution;
  resolveQualifiedName: (
    filePath: string,
    namespaceName: string,
    memberName: string,
  ) => SemanticResolution;
  resolveModuleExport: (
    fromPath: string,
    moduleSpecifier: string,
    exportName: string,
  ) => SemanticResolution;
  resolveCallExpression: (
    filePath: string,
    callExpression: CallExpression,
  ) => SemanticResolution;
};

type ExportedDeclaration = {
  exportName: string;
  declarationName: string;
  kind: SemanticDeclarationKind;
  line: number;
  text: string;
};

const DEFAULT_MAX_DEPTH = 8;

const TRUSTED_AUTH_PROVIDER_MODULE_PATTERNS = [
  /^@clerk\/nextjs(?:\/server)?$/,
  /^next-auth(?:\/.*)?$/,
  /^@auth\/(?:core|nextjs)(?:\/.*)?$/,
  /^@supabase\/(?:ssr|auth-helpers-nextjs)$/,
  /^firebase-admin\/auth$/,
  /^@firebase\/auth$/,
  /^lucia$/,
  /^better-auth(?:\/.*)?$/,
];

export function createSemanticResolver(
  astProject: AstProject,
  _graph: ImportGraph,
  options: SemanticResolverOptions = {},
): SemanticResolver {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const cache = new Map<string, SemanticResolution>();

  function resolveIdentifier(
    filePath: string,
    identifierName: string,
  ): SemanticResolution {
    return withCache(`id:${normalizeProjectPath(filePath)}:${identifierName}`, () =>
      resolveIdentifierInner(
        normalizeProjectPath(filePath),
        identifierName,
        [],
        0,
        new Set<string>(),
      ),
    );
  }

  function resolveQualifiedName(
    filePath: string,
    namespaceName: string,
    memberName: string,
  ): SemanticResolution {
    return withCache(
      `qualified:${normalizeProjectPath(filePath)}:${namespaceName}.${memberName}`,
      () => {
        const normalizedFilePath = normalizeProjectPath(filePath);
        const sourceFile = getSourceFile(filePath);

        if (!sourceFile) {
          return unresolved(namespaceName, null, [], 0, "Source file is not in the AST project.");
        }

        const localMember = findQualifiedDeclaration(sourceFile, namespaceName, memberName);

        if (localMember) {
          return {
            status: "local",
            symbolName: memberName,
            filePath: normalizedFilePath,
            declarationName: localMember.declarationName,
            declarationKind: localMember.kind,
            line: localMember.line,
            text: localMember.text,
            importChain: [],
            depth: 0,
            confidence: "high",
            reason: "Resolved to a local object or class member declaration.",
          };
        }

        const namespaceImport = sourceFile
          .getImportDeclarations()
          .find((declaration) =>
            declaration.getNamespaceImport()?.getText() === namespaceName,
          );

        if (namespaceImport) {
          return resolveImportDeclarationExport(
            normalizedFilePath,
            namespaceImport,
            memberName,
            [normalizedFilePath],
            0,
            new Set<string>(),
          );
        }

        const owner = resolveIdentifierInner(
          normalizedFilePath,
          namespaceName,
          [],
          0,
          new Set<string>(),
        );

        if (owner.status === EXTERNAL_TEXT && owner.filePath) {
          return externalPackage(memberName, owner.filePath, owner.importChain, owner.depth);
        }

        if (owner.status === RESOLVED_TEXT && owner.filePath && owner.declarationName) {
          const ownerFile = getSourceFile(owner.filePath);
          const importedMember = ownerFile
            ? findQualifiedDeclaration(ownerFile, owner.declarationName, memberName)
            : null;

          if (importedMember) {
            return {
              status: RESOLVED_TEXT,
              symbolName: importedMember.declarationName,
              requestedExportName: memberName,
              filePath: owner.filePath,
              declarationName: importedMember.declarationName,
              declarationKind: importedMember.kind,
              line: importedMember.line,
              text: importedMember.text,
              importChain: owner.importChain,
              depth: owner.depth,
              confidence: "high",
              reason: "Resolved to a member declaration through an imported object or class identity.",
            };
          }
        }

        return unresolved(
          `${namespaceName}.${memberName}`,
          normalizedFilePath,
          [],
          0,
          "No namespace import, local member, or imported member identity matched this qualifier.",
        );
      },
    );
  }

  function resolveModuleExport(
    fromPath: string,
    moduleSpecifier: string,
    exportName: string,
  ): SemanticResolution {
    return withCache(
      `module:${normalizeProjectPath(fromPath)}:${moduleSpecifier}:${exportName}`,
      () => {
        const resolved = resolveImportPath(fromPath, moduleSpecifier, astProject);

        if (!resolved.path) {
          if (resolved.kind === "package") {
            return externalPackage(exportName, moduleSpecifier, [normalizeProjectPath(fromPath)], 0);
          }

          return unresolved(
            exportName,
            null,
            [normalizeProjectPath(fromPath)],
            0,
            `Module ${moduleSpecifier} could not be resolved.`,
          );
        }

        return resolveExportFromFile(
          resolved.path,
          exportName,
          [normalizeProjectPath(fromPath), resolved.path],
          1,
          new Set<string>(),
        );
      },
    );
  }

  function resolveCallExpression(
    filePath: string,
    callExpression: CallExpression,
  ): SemanticResolution {
    const expression = callExpression.getExpression();

    if (Node.isIdentifier(expression)) {
      return resolveIdentifier(filePath, expression.getText());
    }

    if (Node.isPropertyAccessExpression(expression)) {
      const left = expression.getExpression();
      const memberName = expression.getName();

      if (Node.isIdentifier(left)) {
        return resolveQualifiedName(filePath, left.getText(), memberName);
      }

      return unresolved(
        expression.getText(),
        normalizeProjectPath(filePath),
        [],
        0,
        "Only direct identifier and namespace member calls are resolved.",
      );
    }

    return unresolved(
      expression.getText(),
      normalizeProjectPath(filePath),
      [],
      0,
      "Dynamic or computed call expression could not be resolved statically.",
    );
  }

  function resolveIdentifierInner(
    filePath: string,
    identifierName: string,
    chain: string[],
    depth: number,
    visited: Set<string>,
  ): SemanticResolution {
    if (depth > maxDepth) {
      return unresolved(identifierName, filePath, chain, depth, "Resolution depth limit reached.");
    }

    const sourceFile = getSourceFile(filePath);

    if (!sourceFile) {
      return unresolved(identifierName, filePath, chain, depth, "Source file is not in the AST project.");
    }

    const localAlias = resolveLocalAlias(
      sourceFile,
      filePath,
      identifierName,
      chain,
      depth,
      visited,
    );

    if (localAlias) {
      return localAlias;
    }

    const localDeclaration = findLocalDeclaration(sourceFile, identifierName);

    if (localDeclaration) {
      return {
        status: "local",
        symbolName: identifierName,
        filePath,
        declarationName: localDeclaration.declarationName,
        declarationKind: localDeclaration.kind,
        line: localDeclaration.line,
        text: localDeclaration.text,
        importChain: chain,
        depth,
        confidence: "high",
        reason: "A local declaration shadows any imported symbol with the same name.",
      };
    }

    for (const importDeclaration of sourceFile.getImportDeclarations()) {
      const resolved = resolveImportBinding(
        filePath,
        importDeclaration,
        identifierName,
        chain,
        depth,
        visited,
      );

      if (resolved) {
        return resolved;
      }
    }

    return unresolved(
      identifierName,
      filePath,
      chain,
      depth,
      "No local declaration or import binding matched this identifier.",
    );
  }

  function resolveImportBinding(
    fromPath: string,
    importDeclaration: ImportDeclaration,
    identifierName: string,
    chain: string[],
    depth: number,
    visited: Set<string>,
  ): SemanticResolution | null {
    const namespaceImport = importDeclaration.getNamespaceImport();

    if (namespaceImport?.getText() === identifierName) {
      const moduleSpecifier = importDeclaration.getModuleSpecifierValue();
      const resolved = resolveImportPath(fromPath, moduleSpecifier, astProject);

      if (!resolved.path) {
        if (resolved.kind === "package") {
          return externalPackage(identifierName, moduleSpecifier, chain, depth);
        }

        return unresolved(
          identifierName,
          null,
          chain,
          depth,
          `Namespace import module ${moduleSpecifier} could not be resolved.`,
        );
      }

      return {
        status: NAMESPACE_TEXT,
        symbolName: identifierName,
        filePath: resolved.path,
        declarationName: identifierName,
        declarationKind: NAMESPACE_TEXT,
        importChain: [...chain, resolved.path],
        depth: depth + 1,
        confidence: "medium",
        reason: "Identifier resolves to a namespace import; resolve a member to inspect declaration identity.",
      };
    }

    const defaultImport = importDeclaration.getDefaultImport();

    if (defaultImport?.getText() === identifierName) {
      return resolveImportDeclarationExport(
        fromPath,
        importDeclaration,
        "default",
        chain,
        depth,
        visited,
      );
    }

    for (const namedImport of importDeclaration.getNamedImports()) {
      const alias = namedImport.getAliasNode()?.getText();
      const localName = alias ?? namedImport.getName();

      if (localName !== identifierName) {
        continue;
      }

      return resolveImportDeclarationExport(
        fromPath,
        importDeclaration,
        namedImport.getName(),
        chain,
        depth,
        visited,
      );
    }

    return null;
  }

  function resolveImportDeclarationExport(
    fromPath: string,
    importDeclaration: ImportDeclaration,
    exportName: string,
    chain: string[],
    depth: number,
    visited: Set<string>,
  ): SemanticResolution {
    const moduleSpecifier = importDeclaration.getModuleSpecifierValue();
    const resolved = resolveImportPath(fromPath, moduleSpecifier, astProject);

    if (!resolved.path) {
      if (resolved.kind === "package") {
        return externalPackage(exportName, moduleSpecifier, chain, depth);
      }

      return unresolved(
        exportName,
        null,
        chain,
        depth,
        `Import module ${moduleSpecifier} could not be resolved.`,
      );
    }

    return resolveExportFromFile(
      resolved.path,
      exportName,
      [...chain, resolved.path],
      depth + 1,
      visited,
    );
  }

  function resolveExportFromFile(
    filePath: string,
    exportName: string,
    chain: string[],
    depth: number,
    visited: Set<string>,
  ): SemanticResolution {
    const normalizedPath = normalizeProjectPath(filePath);
    const visitKey = `${normalizedPath}:${exportName}`;

    if (depth > maxDepth) {
      return unresolved(exportName, normalizedPath, chain, depth, "Resolution depth limit reached.");
    }

    if (visited.has(visitKey)) {
      return unresolved(exportName, normalizedPath, chain, depth, "Circular export chain detected.");
    }

    visited.add(visitKey);

    const sourceFile = getSourceFile(normalizedPath);

    if (!sourceFile) {
      return unresolved(exportName, normalizedPath, chain, depth, "Resolved module is not in the AST project.");
    }

    const direct = findExportedDeclaration(sourceFile, exportName);

    if (direct) {
      return {
        status: RESOLVED_TEXT,
        symbolName: direct.declarationName,
        requestedExportName: exportName,
        filePath: normalizedPath,
        declarationName: direct.declarationName,
        declarationKind: direct.kind,
        line: direct.line,
        text: direct.text,
        importChain: chain,
        depth,
        confidence: "high",
        reason: "Resolved to an exported declaration identity.",
      };
    }

    for (const exportDeclaration of sourceFile.getExportDeclarations()) {
      const reExport = resolveReExport(
        normalizedPath,
        exportDeclaration,
        exportName,
        chain,
        depth,
        visited,
      );

      if (reExport.status === RESOLVED_TEXT) {
        return reExport;
      }

      if (reExport.reason.includes("Circular")) {
        return reExport;
      }
    }

    return unresolved(
      exportName,
      normalizedPath,
      chain,
      depth,
      "No exported declaration or re-export matched this symbol.",
    );
  }

  function resolveReExport(
    fromPath: string,
    exportDeclaration: ExportDeclaration,
    exportName: string,
    chain: string[],
    depth: number,
    visited: Set<string>,
  ): SemanticResolution {
    const moduleSpecifier = exportDeclaration.getModuleSpecifierValue();

    if (!moduleSpecifier) {
      return unresolved(exportName, fromPath, chain, depth, "Local export list did not contain a declaration match.");
    }

    const namedExports = exportDeclaration.getNamedExports();

    if (namedExports.length > 0) {
      for (const namedExport of namedExports) {
        const alias = namedExport.getAliasNode()?.getText();
        const localExportName = alias ?? namedExport.getName();

        if (localExportName !== exportName) {
          continue;
        }

        const originalName = namedExport.getName();
        const resolved = resolveImportPath(fromPath, moduleSpecifier, astProject);

        if (!resolved.path) {
          if (resolved.kind === "package") {
            return externalPackage(originalName, moduleSpecifier, chain, depth);
          }

          return unresolved(
            exportName,
            null,
            chain,
            depth,
            `Re-export module ${moduleSpecifier} could not be resolved.`,
          );
        }

        return resolveExportFromFile(
          resolved.path,
          originalName,
          [...chain, resolved.path],
          depth + 1,
          visited,
        );
      }

      return unresolved(exportName, fromPath, chain, depth, "Named re-export did not match requested symbol.");
    }

    const resolved = resolveImportPath(fromPath, moduleSpecifier, astProject);

    if (!resolved.path) {
      if (resolved.kind === "package") {
        return externalPackage(exportName, moduleSpecifier, chain, depth);
      }

      return unresolved(
        exportName,
        null,
        chain,
        depth,
        `Barrel export module ${moduleSpecifier} could not be resolved.`,
      );
    }

    return resolveExportFromFile(
      resolved.path,
      exportName,
      [...chain, resolved.path],
      depth + 1,
      visited,
    );
  }

  function resolveLocalAlias(
    sourceFile: SourceFile,
    filePath: string,
    identifierName: string,
    chain: string[],
    depth: number,
    visited: Set<string>,
  ): SemanticResolution | null {
    const variable = sourceFile
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .find((item) => {
        const statement = item.getVariableStatement();
        return item.getName() === identifierName && !statement?.isExported();
      });

    const initializer = variable?.getInitializer();

    if (!initializer) {
      return null;
    }

    const visitKey = `local-alias:${filePath}:${identifierName}`;

    if (visited.has(visitKey)) {
      return unresolved(identifierName, filePath, chain, depth, "Circular local alias chain detected.");
    }

    if (Node.isIdentifier(initializer) && initializer.getText() !== identifierName) {
      visited.add(visitKey);
      const resolved = resolveIdentifierInner(
        filePath,
        initializer.getText(),
        chain,
        depth + 1,
        visited,
      );
      visited.delete(visitKey);

      if (resolved.status !== UNRESOLVED_TEXT) {
        return withAliasReason(identifierName, chain, depth, initializer.getText(), resolved);
      }
    }

    if (Node.isPropertyAccessExpression(initializer)) {
      const left = initializer.getExpression();

      if (Node.isIdentifier(left)) {
        const resolved = resolveQualifiedName(filePath, left.getText(), initializer.getName());

        if (resolved.status !== UNRESOLVED_TEXT) {
          return withAliasReason(identifierName, chain, depth, initializer.getText(), resolved);
        }
      }
    }

    return null;
  }

  function findExportedDeclaration(
    sourceFile: SourceFile,
    exportName: string,
  ): ExportedDeclaration | null {
    if (exportName === "default") {
      const defaultExport = sourceFile.getDefaultExportSymbol();
      const declaration = defaultExport?.getDeclarations()[0];

      if (declaration) {
        return declarationFromNode(exportName, exportName, declaration);
      }
    }

    for (const fn of sourceFile.getFunctions()) {
      if (fn.isExported() && fn.getName() === exportName) {
        return declarationFromNode(exportName, exportName, fn);
      }
    }

    for (const variable of sourceFile.getVariableDeclarations()) {
      const statement = variable.getVariableStatement();

      if (statement?.isExported() && variable.getName() === exportName) {
        return declarationFromNode(exportName, exportName, variable);
      }
    }

    for (const cls of sourceFile.getClasses()) {
      if (cls.isExported() && cls.getName() === exportName) {
        return declarationFromNode(exportName, exportName, cls);
      }

      if (!cls.isExported()) {
        continue;
      }

      for (const method of cls.getMethods()) {
        if (method.isStatic() && method.getName() === exportName) {
          return declarationFromNode(exportName, exportName, method, "method");
        }
      }
    }

    return null;
  }

  function findLocalDeclaration(
    sourceFile: SourceFile,
    identifierName: string,
  ): ExportedDeclaration | null {
    for (const fn of sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration)) {
      if (!fn.isExported() && fn.getName() === identifierName) {
        return declarationFromNode(identifierName, identifierName, fn);
      }
    }

    for (const variable of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      if (variable.getName() === identifierName) {
        const statement = variable.getVariableStatement();

        if (!statement?.isExported()) {
          return declarationFromNode(identifierName, identifierName, variable);
        }
      }
    }

    for (const cls of sourceFile.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
      if (!cls.isExported() && cls.getName() === identifierName) {
        return declarationFromNode(identifierName, identifierName, cls);
      }
    }

    return null;
  }

  function findQualifiedDeclaration(
    sourceFile: SourceFile,
    ownerName: string,
    memberName: string,
  ): ExportedDeclaration | null {
    for (const variable of sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
      if (variable.getName() !== ownerName) {
        continue;
      }

      const initializer = variable.getInitializer();

      if (!initializer || !Node.isObjectLiteralExpression(initializer)) {
        continue;
      }

      for (const property of initializer.getProperties()) {
        if (getObjectMemberName(property) === memberName) {
          return declarationFromNode(memberName, memberName, property, "method");
        }
      }
    }

    for (const cls of sourceFile.getDescendantsOfKind(SyntaxKind.ClassDeclaration)) {
      if (cls.getName() !== ownerName) {
        continue;
      }

      for (const method of cls.getMethods()) {
        if (method.isStatic() && method.getName() === memberName) {
          return declarationFromNode(memberName, memberName, method, "method");
        }
      }
    }

    return null;
  }

  function declarationFromNode(
    exportName: string,
    declarationName: string,
    node: Node,
    forcedKind?: SemanticDeclarationKind,
  ): ExportedDeclaration {
    return {
      exportName,
      declarationName,
      kind: forcedKind ?? inferDeclarationKind(node),
      line: node.getStartLineNumber(),
      text: compact(node.getText()),
    };
  }

  function inferDeclarationKind(node: Node): SemanticDeclarationKind {
    if (Node.isFunctionDeclaration(node)) return "function";
    if (Node.isVariableDeclaration(node)) return "variable";
    if (Node.isClassDeclaration(node)) return "class";
    if (Node.isMethodDeclaration(node)) return "method";

    return "unknown";
  }

  function getSourceFile(filePath: string): SourceFile | null {
    return astProject.fileMap.get(normalizeProjectPath(filePath))?.sourceFile ?? null;
  }

  function withCache(key: string, compute: () => SemanticResolution): SemanticResolution {
    const cached = cache.get(key);

    if (cached) {
      return cached;
    }

    const result = compute();
    cache.set(key, result);
    return result;
  }

  return {
    resolveIdentifier,
    resolveQualifiedName,
    resolveModuleExport,
    resolveCallExpression,
  };
}

export function getStaticCallExpressions(sourceFile: SourceFile): CallExpression[] {
  return sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression);
}

export function isSecurityModulePath(filePath: string | null): boolean {
  if (!filePath) return false;

  const normalized = `/${normalizeProjectPath(filePath).toLowerCase()}`;

  return (
    normalized.includes("/auth") ||
    normalized.includes("/authorization") ||
    normalized.includes("/permissions") ||
    normalized.includes("/rbac") ||
    normalized.includes("/role") ||
    normalized.includes("/admin") ||
    path.posix.basename(normalized).includes("auth")
  );
}

export function isSecurityExportName(name: string | undefined): boolean {
  if (!name) return false;

  return /^(require|assert|check|verify|ensure|has|is)(Admin|Role|Auth|User|Session|Permission)/.test(name);
}

export function isTrustedAuthProviderModule(filePath: string | null): boolean {
  if (!filePath) return false;

  return TRUSTED_AUTH_PROVIDER_MODULE_PATTERNS.some((pattern) =>
    pattern.test(filePath),
  );
}

function unresolved(
  symbolName: string,
  filePath: string | null,
  importChain: string[],
  depth: number,
  reason: string,
): SemanticResolution {
  return {
    status: UNRESOLVED_TEXT,
    symbolName,
    filePath,
    declarationKind: "unknown",
    importChain,
    depth,
    confidence: "low",
    reason,
  };
}

function externalPackage(
  exportName: string,
  moduleSpecifier: string,
  importChain: string[],
  depth: number,
): SemanticResolution {
  return {
    status: EXTERNAL_TEXT,
    symbolName: exportName,
    requestedExportName: exportName,
    filePath: moduleSpecifier,
    declarationName: exportName,
    declarationKind: "package",
    importChain,
    depth,
    confidence: "medium",
    reason: "Resolved to an external package import; project declaration identity is not available.",
  };
}

function withAliasReason(
  aliasName: string,
  importChain: string[],
  depth: number,
  targetText: string,
  resolution: SemanticResolution,
): SemanticResolution {
  return {
    ...resolution,
    symbolName: aliasName,
    importChain,
    depth,
    reason: `Local alias ${aliasName} resolves to ${targetText}. ${resolution.reason}`,
  };
}

function getObjectMemberName(node: Node): string | null {
  const candidate = node as Node & { getName?: () => string };

  if (typeof candidate.getName !== "function") {
    return null;
  }

  return candidate.getName();
}

function compact(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();

  if (value.length <= 220) {
    return value;
  }

  return `${value.slice(0, 217)}...`;
}
