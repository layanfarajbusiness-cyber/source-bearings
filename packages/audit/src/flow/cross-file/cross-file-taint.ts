import { classifyCallSemantics } from "../call-semantics";
import {
  Node,
  SyntaxKind,
  type CallExpression,
  type SourceFile,
} from "ts-morph";
import type { AstProject } from "../../ast/ast-project";
import { normalizeProjectPath } from "../../ast/ast-project";
import {
  buildImportGraph,
  resolveImportPath,
  type ImportGraph,
} from "../../graph/import-graph";
import { analyzeTaint } from "../taint-tracker";
import type {
  TaintAnalysisResult,
  TaintFlow,
  TaintSource,
  TaintPropagation,
  TaintSink,
  TaintRiskKind,
  TaintSeverity,
  TaintConfidence,
} from "../taint";
import {
  createTaintFlow,
  createTaintPropagation,
  createTaintSink,
} from "../taint";
import {
  buildExportedFunctionIndex,
  type ExportedFunctionIndex,
  type IndexedExportedFunction,
} from "./exported-function-index";
import {
  getFunctionParameterNames,
  getFunctionBodyText,
} from "./function-boundary";
const DATABASE_WRITE = "database_write";
const ADMIN_DECISION = "admin_decision";
const CLIENT_TRUSTED_ROLE = "client_trusted_role";
const CRITICAL_TEXT = "critical";

export type CrossFileTaintHop = {
  fromFilePath: string;
  toFilePath: string;
  importedName: string;
  exportedName: string;
  callLine: number;
  callText: string;
};

export type CrossFileTaintFlow = TaintFlow & {
  crossFileHops: CrossFileTaintHop[];
};

export type CrossFileTaintAnalysisResult = {
  filePath: string;
  local: TaintAnalysisResult;
  crossFileFlows: CrossFileTaintFlow[];
};

export type AnalyzeCrossFileTaintOptions = {
  maxDepth?: number;
};

type TaintedCallArgument = {
  source: TaintSource;
  propagations: TaintPropagation[];
  argumentIndex: number;
  argumentName: string;
};

type ImportedReturnDependency = {
  propertyPath: string[];
  hops: CrossFileTaintHop[];
};

type ResolvedExportedFunction = {
  filePath: string;
  exportedName: string;
  exportedFunction: IndexedExportedFunction;
};

const DEFAULT_MAX_DEPTH = 4;

export function analyzeCrossFileTaint(
  astProject: AstProject,
  entryFilePath: string,
  options: AnalyzeCrossFileTaintOptions = {},
): CrossFileTaintAnalysisResult {
  const normalizedEntryPath = normalizeProjectPath(entryFilePath);
  const entryFile = astProject.fileMap.get(normalizedEntryPath);

  if (!entryFile) {
    return {
      filePath: normalizedEntryPath,
      local: {
        filePath: normalizedEntryPath,
        sources: [],
        propagations: [],
        sinks: [],
        flows: [],
      },
      crossFileFlows: [],
    };
  }

  const graph = buildImportGraph(astProject);
  const exportedFunctionIndex = buildExportedFunctionIndex(astProject);
  const local = analyzeTaint(entryFile.sourceFile, {
    filePath: normalizedEntryPath,
  });

  const crossFileFlows = findCrossFileFlows({
    astProject,
    graph,
    exportedFunctionIndex,
    sourceFile: entryFile.sourceFile,
    filePath: normalizedEntryPath,
    local,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
    visited: new Set(),
    hops: [],
  });

  return {
    filePath: normalizedEntryPath,
    local,
    crossFileFlows: dedupeCrossFileFlows(crossFileFlows),
  };
}

export function analyzeAllCrossFileTaint(
  astProject: AstProject,
  options: AnalyzeCrossFileTaintOptions = {},
): CrossFileTaintAnalysisResult[] {
  return astProject.files.map((file) =>
    analyzeCrossFileTaint(astProject, file.path, options),
  );
}

function findCrossFileFlows(input: {
  astProject: AstProject;
  graph: ImportGraph;
  exportedFunctionIndex: ExportedFunctionIndex;
  sourceFile: SourceFile;
  filePath: string;
  local: TaintAnalysisResult;
  maxDepth: number;
  visited: Set<string>;
  hops: CrossFileTaintHop[];
}): CrossFileTaintFlow[] {
  if (input.maxDepth < 0) {
    return [];
  }

  const visitKey = `${input.filePath}:${input.hops.map((hop) => hop.toFilePath).join(">")}`;

  if (input.visited.has(visitKey)) {
    return [];
  }

  input.visited.add(visitKey);

  const flows: CrossFileTaintFlow[] = [];

  const callExpressions = input.sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  );

  for (const callExpression of callExpressions) {
    const importedCall = resolveImportedCall(
      input.astProject,
      input.graph,
      input.exportedFunctionIndex,
      input.filePath,
      callExpression,
    );

    if (!importedCall) {
      continue;
    }

    const taintedArguments = findTaintedCallArgumentsWithFallback(
      callExpression,
      input.local,
    );

    if (taintedArguments.length === 0) {
      continue;
    }

    for (const taintedArgument of taintedArguments) {
      const parameterName =
        importedCall.parameterNames[taintedArgument.argumentIndex] ??
        importedCall.parameterNames[0];

      if (!parameterName) {
        continue;
      }

      const hop: CrossFileTaintHop = {
        fromFilePath: input.filePath,
        toFilePath: importedCall.filePath,
        importedName: importedCall.importedName,
        exportedName: importedCall.exportedName,
        callLine: callExpression.getStartLineNumber(),
        callText: callExpression.getText(),
      };

      const calleeFlows = analyzeExportedFunctionWithInjectedSource({
        exportedFunction: importedCall.exportedFunction,
        source: taintedArgument.source,
        existingPropagations: taintedArgument.propagations,
        parameterName,
        hop,
      });

      flows.push(
        ...calleeFlows.map((flow) => ({
          ...flow,
          crossFileHops: [...input.hops, hop],
        })),
      );

      const returnedDependency = resolveImportedReturnDependency({
        astProject: input.astProject,
        graph: input.graph,
        exportedFunctionIndex: input.exportedFunctionIndex,
        importedCall,
        taintedArgumentIndex: taintedArgument.argumentIndex,
        hop,
        maxDepth: input.maxDepth,
        visited: new Set(),
      });

      if (returnedDependency) {
        flows.push(
          ...findCallerSinksForImportedReturn({
            callExpression,
            source: taintedArgument.source,
            existingPropagations: taintedArgument.propagations,
            returnedDependency,
            inheritedHops: input.hops,
          }),
        );
      }

      const calleeFile = input.astProject.fileMap.get(importedCall.filePath);

      if (!calleeFile) {
        continue;
      }

      const calleeLocal = analyzeTaint(calleeFile.sourceFile, {
        filePath: importedCall.filePath,
      });

      flows.push(
        ...findCrossFileFlows({
          astProject: input.astProject,
          graph: input.graph,
          exportedFunctionIndex: input.exportedFunctionIndex,
          sourceFile: calleeFile.sourceFile,
          filePath: importedCall.filePath,
          local: calleeLocal,
          maxDepth: input.maxDepth - 1,
          visited: input.visited,
          hops: [...input.hops, hop],
        }),
      );
    }
  }

  return flows;
}

function analyzeExportedFunctionWithInjectedSource(input: {
  exportedFunction: IndexedExportedFunction;
  source: TaintSource;
  existingPropagations: TaintPropagation[];
  parameterName: string;
  hop: CrossFileTaintHop;
}): TaintFlow[] {
  const bodyText = getFunctionBodyText(input.exportedFunction.node);
  const parameterName = escapeRegExp(input.parameterName);

  const decisionFlows = findDecisionSinksInFunction({
    bodyText,
    source: input.source,
    existingPropagations: input.existingPropagations,
    parameterName: input.parameterName,
    parameterNamePattern: parameterName,
    hop: input.hop,
  });

  const directDecisionFlows = findDirectParameterDecisionSinksInFunction({
    bodyText,
    source: input.source,
    existingPropagations: input.existingPropagations,
    parameterName: input.parameterName,
    parameterNamePattern: parameterName,
    hop: input.hop,
  });

  const writeFlows = findDatabaseWriteSinksInFunction({
    bodyText,
    source: input.source,
    existingPropagations: input.existingPropagations,
    parameterName: input.parameterName,
    parameterNamePattern: parameterName,
    hop: input.hop,
    exportedFunction: input.exportedFunction,
  });

  const directWriteFlows = findDirectParameterDatabaseWriteSinksInFunction({
    bodyText,
    source: input.source,
    existingPropagations: input.existingPropagations,
    parameterName: input.parameterName,
    parameterNamePattern: parameterName,
    hop: input.hop,
    exportedFunction: input.exportedFunction,
  });

  return [
    ...decisionFlows,
    ...directDecisionFlows,
    ...writeFlows,
    ...directWriteFlows,
  ];
}

function findTaintedCallArgumentsWithFallback(
  callExpression: CallExpression,
  local: TaintAnalysisResult,
): TaintedCallArgument[] {
  const direct = findTaintedCallArguments(callExpression, local);
  const results = [...direct];

  const existingKeys = new Set(
    results.map((item) => `${item.argumentIndex}:${item.argumentName}`),
  );

  const args = callExpression.getArguments();
  const sourceText = callExpression.getSourceFile().getFullText();

  args.forEach((arg, argumentIndex) => {
    const argumentName = arg.getText();

    if (existingKeys.has(`${argumentIndex}:${argumentName}`)) {
      return;
    }

    for (const source of local.sources) {
      const sourceVariable = escapeRegExp(source.variableName);

      if (
        argumentName === source.variableName ||
        argumentName.startsWith(`${source.variableName}.`)
      ) {
        results.push({
          source,
          propagations: [],
          argumentIndex,
          argumentName,
        });
        return;
      }

      const inlinePropertyPattern = new RegExp(
        `\\b${sourceVariable}\\.([A-Za-z0-9_$]+)\\b`,
        "m",
      );

      const inlinePropertyMatch = argumentName.match(inlinePropertyPattern);

      if (inlinePropertyMatch) {
        const propertyName = inlinePropertyMatch[1] ?? "unknown";

        results.push({
          source,
          propagations: [
            createTaintPropagation({
              fromVariable: `${source.variableName}.${propertyName}`,
              toVariable: argumentName,
              propertyPath: [propertyName],
              filePath: local.filePath,
              line: callExpression.getStartLineNumber(),
              text: argumentName,
            }),
          ],
          argumentIndex,
          argumentName,
        });

        return;
      }

      const aliasPattern = new RegExp(
        `\\b(?:const|let|var)\\s+${escapeRegExp(argumentName)}\\s*=\\s*${sourceVariable}\\.([A-Za-z0-9_$]+)`,
        "m",
      );

      const aliasMatch = sourceText.match(aliasPattern);

      if (!aliasMatch) {
        continue;
      }

      const propertyName = aliasMatch[1] ?? "unknown";

      results.push({
        source,
        propagations: [
          createTaintPropagation({
            fromVariable: `${source.variableName}.${propertyName}`,
            toVariable: argumentName,
            propertyPath: [propertyName],
            filePath: local.filePath,
            line: callExpression.getStartLineNumber(),
            text: aliasMatch[0] ?? argumentName,
          }),
        ],
        argumentIndex,
        argumentName,
      });

      return;
    }
  });

  return results;
}

function findDirectParameterDecisionSinksInFunction(input: {
  bodyText: string;
  source: TaintSource;
  existingPropagations: TaintPropagation[];
  parameterName: string;
  parameterNamePattern: string;
  hop: CrossFileTaintHop;
}): TaintFlow[] {
  const flows: TaintFlow[] = [];

  const directRoleDecisionPattern = new RegExp(
    `\\b${input.parameterNamePattern}\\b\\s*(?:===|==)\\s*["'](?:admin|pro|premium|enterprise|active)["']|["'](?:admin|pro|premium|enterprise|active)["']\\s*(?:===|==)\\s*\\b${input.parameterNamePattern}\\b`,
    "gi",
  );

  for (const match of input.bodyText.matchAll(directRoleDecisionPattern)) {
    const matchedText = match[0] ?? "";

    const sink = createCrossFileSink({
      kind: ADMIN_DECISION,
      variableName: input.parameterName,
      propertyPath: [],
      filePath: input.hop.toFilePath,
      line: input.hop.callLine,
      text: matchedText,
    });

    flows.push(
      createCrossFileFlow({
        source: input.source,
        propagations: [
          ...input.existingPropagations,
          createTaintPropagation({
            fromVariable: input.source.variableName,
            toVariable: input.parameterName,
            propertyPath: [],
            filePath: input.hop.toFilePath,
            line: input.hop.callLine,
            text: input.hop.callText,
          }),
        ],
        sink,
        riskKind: CLIENT_TRUSTED_ROLE,
        severity: CRITICAL_TEXT,
        confidence: "medium",
      }),
    );
  }

  return flows;
}

function findDirectParameterDatabaseWriteSinksInFunction(input: {
  bodyText: string;
  source: TaintSource;
  existingPropagations: TaintPropagation[];
  parameterName: string;
  parameterNamePattern: string;
  hop: CrossFileTaintHop;
  exportedFunction: IndexedExportedFunction;
}): TaintFlow[] {
  // Direct parameter writes are covered by the AST-based semantic scan below.
  // Keeping a separate text heuristic would duplicate findings and reintroduce
  // create/update/delete method-name collisions.
  void input;
  return [];
}

function findDecisionSinksInFunction(input: {
  bodyText: string;
  source: TaintSource;
  existingPropagations: TaintPropagation[];
  parameterName: string;
  parameterNamePattern: string;
  hop: CrossFileTaintHop;
}): TaintFlow[] {
  const flows: TaintFlow[] = [];

  const roleDecisionPattern = new RegExp(
    `\\b${input.parameterNamePattern}\\.(role|plan|tier|isPro|subscription|subscriptionStatus)\\b[^\\n]*(admin|pro|premium|enterprise|active)|\\b(admin|pro|premium|enterprise|active)[^\\n]*\\b${input.parameterNamePattern}\\.(role|plan|tier|isPro|subscription|subscriptionStatus)\\b`,
    "gi",
  );

  for (const match of input.bodyText.matchAll(roleDecisionPattern)) {
    const matchedText = match[0] ?? "";
    const propertyName = match[1] ?? match[4] ?? "role";

    const sink = createCrossFileSink({
      kind:
        propertyName === "role" || propertyName === "isPro"
          ? ADMIN_DECISION
          : "role_or_plan_decision",
      variableName: input.parameterName,
      propertyPath: [propertyName],
      filePath: input.hop.toFilePath,
      line: input.hop.callLine,
      text: matchedText,
    });

    flows.push(
      createCrossFileFlow({
        source: input.source,
        propagations: [
          ...input.existingPropagations,
          createTaintPropagation({
            fromVariable: input.source.variableName,
            toVariable: input.parameterName,
            propertyPath: [],
            filePath: input.hop.toFilePath,
            line: input.hop.callLine,
            text: input.hop.callText,
          }),
        ],
        sink,
        riskKind: CLIENT_TRUSTED_ROLE,
        severity: CRITICAL_TEXT,
        confidence: "medium",
      }),
    );
  }

  return flows;
}

function findDatabaseWriteSinksInFunction(input: {
  bodyText: string;
  source: TaintSource;
  existingPropagations: TaintPropagation[];
  parameterName: string;
  parameterNamePattern: string;
  hop: CrossFileTaintHop;
  exportedFunction: IndexedExportedFunction;
}): TaintFlow[] {
  const callExpressions = input.exportedFunction.node
    .getDescendants()
    .filter((node): node is CallExpression => Node.isCallExpression(node));

  const flows: TaintFlow[] = [];

  for (const callExpression of callExpressions) {
    const classification = classifyCallSemantics(callExpression);

    if (classification.kind !== DATABASE_WRITE) {
      continue;
    }

    const referencesParameter = callExpression
      .getArguments()
      .some((argument) =>
        expressionReferencesTaintedValue(
          argument.getText(),
          input.parameterName,
        ),
      );

    if (!referencesParameter) {
      continue;
    }

    const sink = createCrossFileSink({
      kind: DATABASE_WRITE,
      variableName: input.parameterName,
      propertyPath: [],
      filePath: input.hop.toFilePath,
      line: callExpression.getStartLineNumber(),
      text: callExpression.getText(),
    });

    flows.push(
      createCrossFileFlow({
        source: input.source,
        propagations: [
          ...input.existingPropagations,
          createTaintPropagation({
            fromVariable: input.source.variableName,
            toVariable: input.parameterName,
            propertyPath: [],
            filePath: input.hop.toFilePath,
            line: input.hop.callLine,
            text: input.hop.callText,
          }),
        ],
        sink,
        riskKind: "write_without_validation",
        severity: "high",
        confidence: classification.confidence === "high" ? "high" : "medium",
      }),
    );
  }

  return flows;
}

function resolveImportedCall(
  astProject: AstProject,
  graph: ImportGraph,
  exportedFunctionIndex: ExportedFunctionIndex,
  fromFilePath: string,
  callExpression: CallExpression,
): {
  filePath: string;
  importedName: string;
  exportedName: string;
  exportedFunction: IndexedExportedFunction;
  parameterNames: string[];
} | null {
  const callName = getSimpleCallIdentifier(callExpression);

  if (!callName) {
    return null;
  }

  const sourceFile = callExpression.getSourceFile();
  const importDeclaration = sourceFile.getImportDeclarations().find((item) => {
    const defaultImport = item.getDefaultImport()?.getText();
    const namedImport = item
      .getNamedImports()
      .some(
        (named) =>
          named.getAliasNode()?.getText() === callName ||
          named.getName() === callName,
      );

    return defaultImport === callName || namedImport;
  });

  if (!importDeclaration) {
    return null;
  }

  const moduleSpecifier = importDeclaration.getModuleSpecifierValue();
  const resolved = resolveImportPath(fromFilePath, moduleSpecifier, astProject);

  if (!resolved.path) {
    return null;
  }

  const namedImport = importDeclaration
    .getNamedImports()
    .find(
      (named) =>
        named.getAliasNode()?.getText() === callName ||
        named.getName() === callName,
    );

  const exportedName =
    namedImport?.getName() ??
    (importDeclaration.getDefaultImport()?.getText() === callName
      ? "default"
      : callName);

  const resolvedExport = resolveExportedFunctionFromFile({
    astProject,
    graph,
    exportedFunctionIndex,
    filePath: resolved.path,
    exportedName,
    visited: new Set(),
  });

  if (!resolvedExport) {
    return null;
  }

  return {
    filePath: resolvedExport.filePath,
    importedName: callName,
    exportedName: resolvedExport.exportedName,
    exportedFunction: resolvedExport.exportedFunction,
    parameterNames: getFunctionParameterNames(
      resolvedExport.exportedFunction.node,
    ),
  };
}

function resolveExportedFunctionFromFile(input: {
  astProject: AstProject;
  graph: ImportGraph;
  exportedFunctionIndex: ExportedFunctionIndex;
  filePath: string;
  exportedName: string;
  visited: Set<string>;
}): ResolvedExportedFunction | null {
  const visitKey = `${input.filePath}:${input.exportedName}`;

  if (input.visited.has(visitKey)) {
    return null;
  }

  input.visited.add(visitKey);

  const directFunction = input.exportedFunctionIndex.byFilePath
    .get(input.filePath)
    ?.find(
      (item) =>
        item.exportedName === input.exportedName ||
        item.localName === input.exportedName,
    );

  if (directFunction) {
    return {
      filePath: input.filePath,
      exportedName: input.exportedName,
      exportedFunction: directFunction,
    };
  }

  const projectFile = input.astProject.fileMap.get(input.filePath);

  if (!projectFile) {
    return null;
  }

  for (const exportDeclaration of projectFile.sourceFile.getExportDeclarations()) {
    const moduleSpecifier = exportDeclaration.getModuleSpecifierValue();

    if (!moduleSpecifier) {
      continue;
    }

    const namedExport = exportDeclaration.getNamedExports().find((item) => {
      const alias = item.getAliasNode()?.getText();
      const exportedName = alias ?? item.getName();

      return exportedName === input.exportedName;
    });

    if (!namedExport) {
      continue;
    }

    const targetExportName = namedExport.getName();
    const resolved = resolveImportPath(
      input.filePath,
      moduleSpecifier,
      input.astProject,
    );

    if (!resolved.path) {
      continue;
    }

    const nested = resolveExportedFunctionFromFile({
      astProject: input.astProject,
      graph: input.graph,
      exportedFunctionIndex: input.exportedFunctionIndex,
      filePath: resolved.path,
      exportedName: targetExportName,
      visited: input.visited,
    });

    if (nested) {
      return nested;
    }
  }

  return null;
}

function resolveImportedReturnDependency(input: {
  astProject: AstProject;
  graph: ImportGraph;
  exportedFunctionIndex: ExportedFunctionIndex;
  importedCall: {
    filePath: string;
    importedName: string;
    exportedName: string;
    exportedFunction: IndexedExportedFunction;
    parameterNames: string[];
  };
  taintedArgumentIndex: number;
  hop: CrossFileTaintHop;
  maxDepth: number;
  visited: Set<string>;
}): ImportedReturnDependency | null {
  if (input.maxDepth < 0) {
    return null;
  }

  const parameterName =
    input.importedCall.parameterNames[input.taintedArgumentIndex] ??
    input.importedCall.parameterNames[0];

  if (!parameterName) {
    return null;
  }

  const visitKey = [
    input.importedCall.filePath,
    input.importedCall.exportedName,
    input.taintedArgumentIndex,
  ].join(":");

  if (input.visited.has(visitKey)) {
    return null;
  }

  input.visited.add(visitKey);

  try {
    const dependencies = new Map<string, string[]>();
    dependencies.set(parameterName, []);

    const functionNode = input.importedCall.exportedFunction.node;

    const declarations = functionNode
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .sort((left, right) => left.getStart() - right.getStart());

    for (const declaration of declarations) {
      const nameNode = declaration.getNameNode();
      const initializer = declaration.getInitializer();

      if (!Node.isIdentifier(nameNode) || !initializer) {
        continue;
      }

      const dependency = resolveReturnExpressionDependency({
        expression: initializer,
        dependencies,
        astProject: input.astProject,
        graph: input.graph,
        exportedFunctionIndex: input.exportedFunctionIndex,
        filePath: input.importedCall.filePath,
        maxDepth: input.maxDepth,
        visited: input.visited,
      });

      if (dependency) {
        dependencies.set(nameNode.getText(), dependency.propertyPath);
      }
    }

    if (Node.isArrowFunction(functionNode)) {
      const body = functionNode.getBody();

      if (!Node.isBlock(body)) {
        const dependency = resolveReturnExpressionDependency({
          expression: body,
          dependencies,
          astProject: input.astProject,
          graph: input.graph,
          exportedFunctionIndex: input.exportedFunctionIndex,
          filePath: input.importedCall.filePath,
          maxDepth: input.maxDepth,
          visited: input.visited,
        });

        if (dependency) {
          return {
            propertyPath: dependency.propertyPath,
            hops: [input.hop, ...dependency.hops],
          };
        }
      }
    }

    const returnStatements = functionNode
      .getDescendantsOfKind(SyntaxKind.ReturnStatement)
      .sort((left, right) => left.getStart() - right.getStart());

    for (const returnStatement of returnStatements) {
      const returnExpression = returnStatement.getExpression();

      if (!returnExpression) {
        continue;
      }

      const dependency = resolveReturnExpressionDependency({
        expression: returnExpression,
        dependencies,
        astProject: input.astProject,
        graph: input.graph,
        exportedFunctionIndex: input.exportedFunctionIndex,
        filePath: input.importedCall.filePath,
        maxDepth: input.maxDepth,
        visited: input.visited,
      });

      if (dependency) {
        return {
          propertyPath: dependency.propertyPath,
          hops: [input.hop, ...dependency.hops],
        };
      }
    }

    return null;
  } finally {
    input.visited.delete(visitKey);
  }
}

function resolveReturnExpressionDependency(input: {
  expression: Node;
  dependencies: Map<string, string[]>;
  astProject: AstProject;
  graph: ImportGraph;
  exportedFunctionIndex: ExportedFunctionIndex;
  filePath: string;
  maxDepth: number;
  visited: Set<string>;
}): ImportedReturnDependency | null {
  if (Node.isIdentifier(input.expression)) {
    const dependency = input.dependencies.get(input.expression.getText());

    if (!dependency) {
      return null;
    }

    return {
      propertyPath: dependency,
      hops: [],
    };
  }

  if (Node.isPropertyAccessExpression(input.expression)) {
    const base = resolveReturnExpressionDependency({
      ...input,
      expression: input.expression.getExpression(),
    });

    if (!base) {
      return null;
    }

    return {
      propertyPath: [...base.propertyPath, input.expression.getName()],
      hops: base.hops,
    };
  }

  if (Node.isElementAccessExpression(input.expression)) {
    const base = resolveReturnExpressionDependency({
      ...input,
      expression: input.expression.getExpression(),
    });

    if (!base) {
      return null;
    }

    const argument = input.expression.getArgumentExpression();
    const propertyName =
      argument?.getText().replace(/^['"]|['"]$/g, "") ?? "unknown";

    return {
      propertyPath: [...base.propertyPath, propertyName],
      hops: base.hops,
    };
  }

  if (Node.isAwaitExpression(input.expression)) {
    return resolveReturnExpressionDependency({
      ...input,
      expression: input.expression.getExpression(),
    });
  }

  if (Node.isParenthesizedExpression(input.expression)) {
    return resolveReturnExpressionDependency({
      ...input,
      expression: input.expression.getExpression(),
    });
  }

  if (Node.isAsExpression(input.expression)) {
    return resolveReturnExpressionDependency({
      ...input,
      expression: input.expression.getExpression(),
    });
  }

  if (Node.isCallExpression(input.expression)) {
    const importedCall = resolveImportedCall(
      input.astProject,
      input.graph,
      input.exportedFunctionIndex,
      input.filePath,
      input.expression,
    );

    if (!importedCall) {
      return null;
    }

    const argumentsList = input.expression.getArguments();

    for (let index = 0; index < argumentsList.length; index += 1) {
      const argument = argumentsList[index];

      if (!argument) {
        continue;
      }

      const argumentDependency = resolveReturnExpressionDependency({
        ...input,
        expression: argument,
      });

      if (!argumentDependency) {
        continue;
      }

      const nestedHop: CrossFileTaintHop = {
        fromFilePath: input.filePath,
        toFilePath: importedCall.filePath,
        importedName: importedCall.importedName,
        exportedName: importedCall.exportedName,
        callLine: input.expression.getStartLineNumber(),
        callText: input.expression.getText(),
      };

      const nestedDependency = resolveImportedReturnDependency({
        astProject: input.astProject,
        graph: input.graph,
        exportedFunctionIndex: input.exportedFunctionIndex,
        importedCall,
        taintedArgumentIndex: index,
        hop: nestedHop,
        maxDepth: input.maxDepth - 1,
        visited: input.visited,
      });

      if (!nestedDependency) {
        continue;
      }

      return {
        propertyPath: [
          ...argumentDependency.propertyPath,
          ...nestedDependency.propertyPath,
        ],
        hops: [...argumentDependency.hops, ...nestedDependency.hops],
      };
    }
  }

  return null;
}

function findCallerSinksForImportedReturn(input: {
  callExpression: CallExpression;
  source: TaintSource;
  existingPropagations: TaintPropagation[];
  returnedDependency: ImportedReturnDependency;
  inheritedHops: CrossFileTaintHop[];
}): CrossFileTaintFlow[] {
  const declaration = input.callExpression.getFirstAncestorByKind(
    SyntaxKind.VariableDeclaration,
  );

  if (!declaration) {
    return [];
  }

  const nameNode = declaration.getNameNode();

  if (!Node.isIdentifier(nameNode)) {
    return [];
  }

  const callerVariable = nameNode.getText();
  const sourceFile = input.callExpression.getSourceFile();
  const callerFilePath =
    input.inheritedHops.at(-1)?.toFilePath ??
    input.returnedDependency.hops[0]?.fromFilePath ??
    input.source.filePath;

  const returnedSource: TaintSource = {
    ...input.source,
    propertyPath: [
      ...input.source.propertyPath,
      ...input.returnedDependency.propertyPath,
    ],
  };

  const returnPropagation = createTaintPropagation({
    fromVariable:
      input.returnedDependency.propertyPath.length > 0
        ? `${input.source.variableName}.${input.returnedDependency.propertyPath.join(".")}`
        : input.source.variableName,
    toVariable: callerVariable,
    propertyPath: input.returnedDependency.propertyPath,
    filePath: callerFilePath,
    line: declaration.getStartLineNumber(),
    text: declaration.getText(),
  });

  const propagations = [
    ...input.existingPropagations,
    ...input.returnedDependency.hops.map((hop) =>
      createTaintPropagation({
        fromVariable: hop.importedName,
        toVariable: hop.exportedName,
        propertyPath: input.returnedDependency.propertyPath,
        filePath: hop.toFilePath,
        line: hop.callLine,
        text: hop.callText,
      }),
    ),
    returnPropagation,
  ];

  const crossFileHops = [
    ...input.inheritedHops,
    ...input.returnedDependency.hops,
  ];

  const flows: CrossFileTaintFlow[] = [];

  const callerCalls = sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((call) => call.getStart() > input.callExpression.getStart());

  for (const callerCall of callerCalls) {
    const classification = classifyCallSemantics(callerCall);

    if (classification.kind !== DATABASE_WRITE) {
      continue;
    }

    const consumesReturnedValue = callerCall
      .getArguments()
      .some((argument) =>
        expressionReferencesTaintedValue(argument.getText(), callerVariable),
      );

    if (!consumesReturnedValue) {
      continue;
    }

    const sink = createCrossFileSink({
      kind: DATABASE_WRITE,
      variableName: callerVariable,
      propertyPath: input.returnedDependency.propertyPath,
      filePath: callerFilePath,
      line: callerCall.getStartLineNumber(),
      text: callerCall.getText(),
    });

    flows.push({
      ...createCrossFileFlow({
        source: returnedSource,
        propagations,
        sink,
        riskKind: "write_without_validation",
        severity: "high",
        confidence: classification.confidence === "high" ? "high" : "medium",
      }),
      crossFileHops,
    });
  }

  const callerIfStatements = sourceFile
    .getDescendantsOfKind(SyntaxKind.IfStatement)
    .filter(
      (statement) => statement.getStart() > input.callExpression.getStart(),
    );

  for (const ifStatement of callerIfStatements) {
    const expressionText = ifStatement.getExpression().getText();

    if (!expressionReferencesTaintedValue(expressionText, callerVariable)) {
      continue;
    }

    if (
      !/["'](?:admin|superadmin|owner|pro|premium|enterprise|active)["']/i.test(
        expressionText,
      )
    ) {
      continue;
    }

    const sink = createCrossFileSink({
      kind: /["'](?:admin|superadmin|owner)["']/i.test(expressionText)
        ? ADMIN_DECISION
        : "role_or_plan_decision",
      variableName: callerVariable,
      propertyPath: input.returnedDependency.propertyPath,
      filePath: callerFilePath,
      line: ifStatement.getStartLineNumber(),
      text: ifStatement.getText(),
    });

    flows.push({
      ...createCrossFileFlow({
        source: returnedSource,
        propagations,
        sink,
        riskKind: CLIENT_TRUSTED_ROLE,
        severity: CRITICAL_TEXT,
        confidence: "medium",
      }),
      crossFileHops,
    });
  }

  return flows;
}

function findTaintedCallArguments(
  callExpression: CallExpression,
  local: TaintAnalysisResult,
): TaintedCallArgument[] {
  const results: TaintedCallArgument[] = [];

  callExpression.getArguments().forEach((argument, argumentIndex) => {
    const argumentText = argument.getText();

    for (const source of local.sources) {
      if (expressionReferencesTaintedValue(argumentText, source.variableName)) {
        results.push({
          source,
          propagations: [],
          argumentIndex,
          argumentName: argumentText,
        });
        continue;
      }

      const propagation = local.propagations.find((item) =>
        expressionReferencesTaintedValue(argumentText, item.toVariable),
      );

      if (propagation) {
        results.push({
          source,
          propagations: [propagation],
          argumentIndex,
          argumentName: argumentText,
        });
      }
    }
  });

  return dedupeTaintedArguments(results);
}

function expressionReferencesTaintedValue(
  expressionText: string,
  variableName: string,
): boolean {
  return new RegExp(`\\b${escapeRegExp(variableName)}\\b`).test(expressionText);
}

function getSimpleCallIdentifier(
  callExpression: CallExpression,
): string | null {
  const expression = callExpression.getExpression();

  if (Node.isIdentifier(expression)) {
    return expression.getText();
  }

  return null;
}

function createCrossFileSink(input: {
  kind: TaintSink["kind"];
  variableName: string;
  propertyPath: string[];
  filePath: string;
  line: number;
  text: string;
}): TaintSink {
  return createTaintSink(input);
}

function createCrossFileFlow(input: {
  source: TaintSource;
  propagations: TaintPropagation[];
  sink: TaintSink;
  riskKind: TaintRiskKind;
  severity: TaintSeverity;
  confidence: TaintConfidence;
}): TaintFlow {
  return createTaintFlow(input);
}

function dedupeTaintedArguments(
  items: TaintedCallArgument[],
): TaintedCallArgument[] {
  const seen = new Set<string>();
  const result: TaintedCallArgument[] = [];

  for (const item of items) {
    const key = `${item.argumentIndex}:${item.argumentName}:${item.source.variableName}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(item);
  }

  return result;
}

function dedupeCrossFileFlows(
  flows: CrossFileTaintFlow[],
): CrossFileTaintFlow[] {
  const seen = new Set<string>();
  const result: CrossFileTaintFlow[] = [];

  for (const flow of flows) {
    const key = [
      flow.source.filePath,
      flow.source.line,
      flow.sink.filePath,
      flow.sink.line,
      flow.sink.kind,
      flow.sink.variableName,
      flow.crossFileHops
        .map((hop) => `${hop.fromFilePath}->${hop.toFilePath}`)
        .join("|"),
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(flow);
  }

  return result;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
