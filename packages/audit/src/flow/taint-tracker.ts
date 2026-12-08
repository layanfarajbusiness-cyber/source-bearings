import {
  Node,
  SyntaxKind,
  type BinaryExpression,
  type CallExpression,
  type Expression,
  type IfStatement,
  type PropertyAccessExpression,
  type SourceFile,
  type VariableDeclaration,
} from "ts-morph";
import {
  createEmptyTaintAnalysisResult,
  createTaintFlow,
  createTaintPropagation,
  createTaintSink,
  createTaintSource,
  formatTaintedVariable,
  type TaintAnalysisResult,
  type TaintedValue,
  type TaintConfidence,
  type TaintSinkKind,
  type TaintSourceKind,
} from "./taint";

import { classifyCallSemantics } from "./call-semantics";
const ROLE_OR_PLAN_DECISION = "role_or_plan_decision";
type TaintTrackerOptions = {
  filePath: string;
};

type ExpressionTaint = {
  variableName: string;
  propertyPath: string[];
  sourceKind?: TaintSourceKind;
  confidence: TaintConfidence;
};

const USER_INPUT_CALLS: Array<{
  kind: TaintSourceKind;
  matcher: (expression: Expression) => boolean;
}> = [
  {
    kind: "request_json",
    matcher: (expression) =>
      isAwaitedCall(expression, "request.json") ||
      isAwaitedCall(expression, "req.json"),
  },
  {
    kind: "form_data",
    matcher: (expression) =>
      isAwaitedCall(expression, "request.formData") ||
      isAwaitedCall(expression, "req.formData") ||
      isDirectCall(expression, "formData.get"),
  },
  {
    kind: "search_params",
    matcher: (expression) =>
      isDirectCall(expression, "searchParams.get") ||
      isDirectCall(expression, "url.searchParams.get"),
  },
  {
    kind: "headers",
    matcher: (expression) =>
      isDirectCall(expression, "request.headers.get") ||
      isDirectCall(expression, "req.headers.get") ||
      isDirectCall(expression, "headers().get"),
  },
  {
    kind: "cookies",
    matcher: (expression) =>
      isDirectCall(expression, "cookies().get") ||
      isDirectCall(expression, "cookieStore.get"),
  },
];

const ROLE_OR_PLAN_PROPERTIES = new Set([
  "role",
  "isAdmin",
  "admin",
  "plan",
  "tier",
  "isPro",
  "subscription",
  "subscriptionStatus",
]);

const ADMIN_VALUES = new Set(["admin", "superadmin", "owner"]);
const PAID_PLAN_VALUES = new Set(["pro", "premium", "enterprise", "active"]);

export function analyzeTaint(
  sourceFile: SourceFile,
  options: TaintTrackerOptions,
): TaintAnalysisResult {
  const result = createEmptyTaintAnalysisResult(options.filePath);
  const taintedValues = new Map<string, TaintedValue>();

  const analysisNodes = [
    ...sourceFile.getDescendantsOfKind(SyntaxKind.VariableDeclaration),
    ...sourceFile
      .getDescendantsOfKind(SyntaxKind.BinaryExpression)
      .filter(
        (expression) =>
          expression.getOperatorToken().getKind() === SyntaxKind.EqualsToken,
      ),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.IfStatement),
    ...sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression),
  ].sort((left, right) => left.getStart() - right.getStart());

  for (const node of analysisNodes) {
    if (Node.isVariableDeclaration(node)) {
      analyzeVariableDeclaration(node, taintedValues, result, options);
      continue;
    }

    if (Node.isBinaryExpression(node)) {
      analyzeAssignmentExpression(node, taintedValues, result, options);
      continue;
    }

    if (Node.isIfStatement(node)) {
      analyzeIfStatement(node, taintedValues, result, options);
      continue;
    }

    if (Node.isCallExpression(node)) {
      analyzeCallExpression(node, taintedValues, result, options);
    }
  }

  return result;
}

function analyzeVariableDeclaration(
  declaration: VariableDeclaration,
  taintedValues: Map<string, TaintedValue>,
  result: TaintAnalysisResult,
  options: TaintTrackerOptions,
): void {
  const nameNode = declaration.getNameNode();
  const initializer = declaration.getInitializer();

  if (!initializer) {
    return;
  }

  if (
    Node.isObjectBindingPattern(nameNode) ||
    Node.isArrayBindingPattern(nameNode)
  ) {
    propagateBindingPattern(declaration, taintedValues, result, options);
    return;
  }

  const variableName = declaration.getName();

  const sourceKind = detectSourceKind(initializer);

  if (sourceKind) {
    const source = createTaintSource({
      kind: sourceKind,
      variableName,
      propertyPath: [],
      filePath: options.filePath,
      line: declaration.getStartLineNumber(),
      text: declaration.getText(),
    });

    const taintedValue: TaintedValue = {
      variableName,
      propertyPath: [],
      source,
      propagations: [],
    };

    taintedValues.set(variableName, taintedValue);
    result.sources.push(source);

    return;
  }

  if (isReqBodyExpression(initializer)) {
    const source = createTaintSource({
      kind: "req_body",
      variableName,
      propertyPath: [],
      filePath: options.filePath,
      line: declaration.getStartLineNumber(),
      text: declaration.getText(),
    });

    const taintedValue: TaintedValue = {
      variableName,
      propertyPath: [],
      source,
      propagations: [],
    };

    taintedValues.set(variableName, taintedValue);
    result.sources.push(source);

    return;
  }

  if (isRouteParamsExpression(initializer)) {
    const source = createTaintSource({
      kind: "route_params",
      variableName,
      propertyPath: [],
      filePath: options.filePath,
      line: declaration.getStartLineNumber(),
      text: declaration.getText(),
    });

    const taintedValue: TaintedValue = {
      variableName,
      propertyPath: [],
      source,
      propagations: [],
    };

    taintedValues.set(variableName, taintedValue);
    result.sources.push(source);

    return;
  }

  const expressionTaint = resolveExpressionTaint(initializer, taintedValues);

  if (!expressionTaint) {
    return;
  }

  const propagation = createTaintPropagation({
    fromVariable: formatTaintedVariable(expressionTaint),
    toVariable: variableName,
    propertyPath: expressionTaint.propertyPath,
    filePath: options.filePath,
    line: declaration.getStartLineNumber(),
    text: declaration.getText(),
  });

  const newTaintedValue: TaintedValue = {
    variableName,
    propertyPath: [],
    source: expressionTaintToSource(expressionTaint, taintedValues),
    propagations: [
      ...expressionTaintToPropagations(expressionTaint, taintedValues),
      propagation,
    ],
  };

  taintedValues.set(variableName, newTaintedValue);
  result.propagations.push(propagation);
}

function analyzeIfStatement(
  ifStatement: IfStatement,
  taintedValues: Map<string, TaintedValue>,
  result: TaintAnalysisResult,
  options: TaintTrackerOptions,
): void {
  const expression = ifStatement.getExpression();
  const expressionTaint = resolveExpressionTaint(expression, taintedValues);

  if (!expressionTaint) {
    return;
  }

  const sinkKind = inferDecisionSinkKind(expression);

  if (!sinkKind) {
    return;
  }

  const sink = createTaintSink({
    kind: sinkKind,
    variableName: expressionTaint.variableName,
    propertyPath: expressionTaint.propertyPath,
    filePath: options.filePath,
    line: ifStatement.getStartLineNumber(),
    text: ifStatement.getText(),
  });

  const source = expressionTaintToSource(expressionTaint, taintedValues);
  const propagations = expressionTaintToPropagations(
    expressionTaint,
    taintedValues,
  );

  result.sinks.push(sink);
  result.flows.push(
    createTaintFlow({
      source,
      propagations,
      sink,
      confidence: "high",
      explanation: `User-controlled value ${formatTaintedVariable(
        expressionTaint,
      )} is used in an access decision.`,
    }),
  );
}

function analyzeCallExpression(
  callExpression: CallExpression,
  taintedValues: Map<string, TaintedValue>,
  result: TaintAnalysisResult,
  options: TaintTrackerOptions,
): void {
  const sinkKind = inferCallSinkKind(callExpression);

  if (!sinkKind) {
    return;
  }

  const taintedArgument = callExpression
    .getArguments()
    .map((argument) => resolveExpressionTaint(argument, taintedValues))
    .find((value): value is ExpressionTaint => Boolean(value));

  if (!taintedArgument) {
    return;
  }

  const sink = createTaintSink({
    kind: sinkKind,
    variableName: taintedArgument.variableName,
    propertyPath: taintedArgument.propertyPath,
    filePath: options.filePath,
    line: callExpression.getStartLineNumber(),
    text: callExpression.getText(),
  });

  const source = expressionTaintToSource(taintedArgument, taintedValues);
  const propagations = expressionTaintToPropagations(
    taintedArgument,
    taintedValues,
  );

  result.sinks.push(sink);
  result.flows.push(
    createTaintFlow({
      source,
      propagations,
      sink,
      confidence: taintedArgument.confidence,
    }),
  );
}

function detectSourceKind(expression: Expression): TaintSourceKind | null {
  for (const source of USER_INPUT_CALLS) {
    if (source.matcher(expression)) {
      return source.kind;
    }
  }

  return null;
}

function resolveExpressionTaint(
  expression: Node,
  taintedValues: Map<string, TaintedValue>,
): ExpressionTaint | null {
  if (Node.isIdentifier(expression)) {
    const taintedValue = taintedValues.get(expression.getText());

    if (!taintedValue) {
      return null;
    }

    return {
      variableName: taintedValue.variableName,
      propertyPath: taintedValue.propertyPath,
      confidence: "high",
    };
  }

  if (Node.isPropertyAccessExpression(expression)) {
    return resolvePropertyAccessTaint(expression, taintedValues);
  }

  if (Node.isElementAccessExpression(expression)) {
    const base = resolveExpressionTaint(
      expression.getExpression(),
      taintedValues,
    );

    if (!base) {
      return null;
    }

    const argument = expression.getArgumentExpression();
    const propertyName =
      argument?.getText().replace(/^['"]|['"]$/g, "") ?? "unknown";

    return {
      ...base,
      propertyPath: [...base.propertyPath, propertyName],
    };
  }

  if (Node.isCallExpression(expression)) {
    const sourceKind = detectSourceKind(expression);

    if (sourceKind) {
      return {
        variableName: expression.getText(),
        propertyPath: [],
        sourceKind,
        confidence: "high",
      };
    }

    if (hasLocalFunctionDefinition(expression)) {
      return resolveLocalFunctionReturnTaint(expression, taintedValues);
    }

    // An unresolved or imported helper may be a validator, normalizer, or
    // wrapper. Preserve the input taint conservatively because its return
    // implementation is unavailable in this local analysis.
    for (const argument of expression.getArguments()) {
      const taint = resolveExpressionTaint(argument, taintedValues);

      if (taint) {
        return taint;
      }
    }

    return null;
  }

  if (Node.isAwaitExpression(expression)) {
    return resolveExpressionTaint(expression.getExpression(), taintedValues);
  }

  if (Node.isBinaryExpression(expression)) {
    return resolveBinaryExpressionTaint(expression, taintedValues);
  }

  if (Node.isTemplateExpression(expression)) {
    for (const span of expression.getTemplateSpans()) {
      const taint = resolveExpressionTaint(span.getExpression(), taintedValues);

      if (taint) {
        return taint;
      }
    }
  }

  if (Node.isObjectLiteralExpression(expression)) {
    for (const descendant of expression.getDescendants()) {
      const taint = resolveExpressionTaint(descendant, taintedValues);

      if (taint) {
        return taint;
      }
    }
  }

  if (Node.isArrayLiteralExpression(expression)) {
    for (const element of expression.getElements()) {
      const taint = resolveExpressionTaint(element, taintedValues);

      if (taint) {
        return taint;
      }
    }
  }

  return null;
}
function analyzeAssignmentExpression(
  expression: BinaryExpression,
  taintedValues: Map<string, TaintedValue>,
  result: TaintAnalysisResult,
  options: TaintTrackerOptions,
): void {
  if (expression.getOperatorToken().getKind() !== SyntaxKind.EqualsToken) {
    return;
  }

  const left = expression.getLeft();

  if (!Node.isIdentifier(left)) {
    return;
  }

  const variableName = left.getText();
  const expressionTaint = resolveExpressionTaint(
    expression.getRight(),
    taintedValues,
  );

  if (!expressionTaint) {
    taintedValues.delete(variableName);
    return;
  }

  const propagation = createTaintPropagation({
    fromVariable: formatTaintedVariable(expressionTaint),
    toVariable: variableName,
    propertyPath: expressionTaint.propertyPath,
    filePath: options.filePath,
    line: expression.getStartLineNumber(),
    text: expression.getText(),
  });

  taintedValues.set(variableName, {
    variableName,
    propertyPath: [],
    source: expressionTaintToSource(expressionTaint, taintedValues),
    propagations: [
      ...expressionTaintToPropagations(expressionTaint, taintedValues),
      propagation,
    ],
  });

  result.propagations.push(propagation);
}

function propagateBindingPattern(
  declaration: VariableDeclaration,
  taintedValues: Map<string, TaintedValue>,
  result: TaintAnalysisResult,
  options: TaintTrackerOptions,
): void {
  const initializer = declaration.getInitializer();
  const nameNode = declaration.getNameNode();

  if (
    !initializer ||
    (!Node.isObjectBindingPattern(nameNode) &&
      !Node.isArrayBindingPattern(nameNode))
  ) {
    return;
  }

  const baseTaint = resolveExpressionTaint(initializer, taintedValues);

  if (!baseTaint) {
    return;
  }

  propagateBindingName({
    nameNode,
    baseTaint,
    relativePropertyPath: [],
    declaration,
    taintedValues,
    result,
    options,
  });
}

function propagateBindingName(input: {
  nameNode: Node;
  baseTaint: ExpressionTaint;
  relativePropertyPath: string[];
  declaration: VariableDeclaration;
  taintedValues: Map<string, TaintedValue>;
  result: TaintAnalysisResult;
  options: TaintTrackerOptions;
}): void {
  if (Node.isIdentifier(input.nameNode)) {
    const localName = input.nameNode.getText();
    const completePropertyPath = [
      ...input.baseTaint.propertyPath,
      ...input.relativePropertyPath,
    ];

    const propagation = createTaintPropagation({
      fromVariable: formatTaintedVariable({
        variableName: input.baseTaint.variableName,
        propertyPath: completePropertyPath,
      }),
      toVariable: localName,
      propertyPath: completePropertyPath,
      filePath: input.options.filePath,
      line: input.declaration.getStartLineNumber(),
      text: input.nameNode.getText(),
    });

    input.taintedValues.set(localName, {
      variableName: localName,
      propertyPath: [],
      source: expressionTaintToSource(input.baseTaint, input.taintedValues),
      propagations: [
        ...expressionTaintToPropagations(input.baseTaint, input.taintedValues),
        propagation,
      ],
    });

    input.result.propagations.push(propagation);
    return;
  }

  if (Node.isObjectBindingPattern(input.nameNode)) {
    for (const element of input.nameNode.getElements()) {
      const propertyName =
        element.getPropertyNameNode()?.getText() ??
        element.getNameNode().getText();

      propagateBindingName({
        ...input,
        nameNode: element.getNameNode(),
        relativePropertyPath: [...input.relativePropertyPath, propertyName],
      });
    }

    return;
  }

  if (Node.isArrayBindingPattern(input.nameNode)) {
    input.nameNode.getElements().forEach((element, index) => {
      if (!Node.isBindingElement(element)) {
        return;
      }

      propagateBindingName({
        ...input,
        nameNode: element.getNameNode(),
        relativePropertyPath: [...input.relativePropertyPath, String(index)],
      });
    });
  }
}

function hasLocalFunctionDefinition(callExpression: CallExpression): boolean {
  const callTarget = callExpression.getExpression();

  if (!Node.isIdentifier(callTarget)) {
    return false;
  }

  const functionName = callTarget.getText();
  const sourceFile = callExpression.getSourceFile();

  if (sourceFile.getFunction(functionName)) {
    return true;
  }

  const initializer = sourceFile
    .getVariableDeclarations()
    .find((declaration) => declaration.getName() === functionName)
    ?.getInitializer();

  return Boolean(
    initializer &&
    (Node.isArrowFunction(initializer) ||
      Node.isFunctionExpression(initializer)),
  );
}

const activeLocalReturnResolutions = new Set<string>();

function resolveLocalFunctionReturnTaint(
  callExpression: CallExpression,
  taintedValues: Map<string, TaintedValue>,
): ExpressionTaint | null {
  const callTarget = callExpression.getExpression();

  if (!Node.isIdentifier(callTarget)) {
    return null;
  }

  const functionName = callTarget.getText();

  if (activeLocalReturnResolutions.has(functionName)) {
    return null;
  }

  const sourceFile = callExpression.getSourceFile();

  const functionDeclaration = sourceFile.getFunction(functionName);

  const variableFunction = sourceFile
    .getVariableDeclarations()
    .find((declaration) => declaration.getName() === functionName)
    ?.getInitializer();

  const functionNode =
    functionDeclaration ??
    (variableFunction &&
    (Node.isArrowFunction(variableFunction) ||
      Node.isFunctionExpression(variableFunction))
      ? variableFunction
      : undefined);

  if (!functionNode) {
    return null;
  }

  activeLocalReturnResolutions.add(functionName);

  try {
    const localTaintedValues = new Map<string, TaintedValue>();
    const parameters = functionNode.getParameters();
    const argumentsList = callExpression.getArguments();

    parameters.forEach((parameter, index) => {
      const parameterNameNode = parameter.getNameNode();
      const argument = argumentsList[index];

      if (!Node.isIdentifier(parameterNameNode) || !argument) {
        return;
      }

      const argumentTaint = resolveExpressionTaint(argument, taintedValues);

      if (!argumentTaint) {
        return;
      }

      const parameterName = parameterNameNode.getText();

      localTaintedValues.set(parameterName, {
        variableName: parameterName,
        propertyPath: argumentTaint.propertyPath,
        source: expressionTaintToSource(argumentTaint, taintedValues),
        propagations: expressionTaintToPropagations(
          argumentTaint,
          taintedValues,
        ),
      });
    });

    const localDeclarations = functionNode
      .getDescendantsOfKind(SyntaxKind.VariableDeclaration)
      .sort((left, right) => left.getStart() - right.getStart());

    for (const declaration of localDeclarations) {
      const nameNode = declaration.getNameNode();
      const initializer = declaration.getInitializer();

      if (!Node.isIdentifier(nameNode) || !initializer) {
        continue;
      }

      const initializerTaint = resolveExpressionTaint(
        initializer,
        localTaintedValues,
      );

      if (!initializerTaint) {
        continue;
      }

      const localName = nameNode.getText();

      localTaintedValues.set(localName, {
        variableName: localName,
        propertyPath: [],
        source: expressionTaintToSource(initializerTaint, localTaintedValues),
        propagations: expressionTaintToPropagations(
          initializerTaint,
          localTaintedValues,
        ),
      });
    }

    if (Node.isArrowFunction(functionNode)) {
      const body = functionNode.getBody();

      if (!Node.isBlock(body)) {
        return resolveExpressionTaint(body, localTaintedValues);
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

      const returnTaint = resolveExpressionTaint(
        returnExpression,
        localTaintedValues,
      );

      if (returnTaint) {
        return returnTaint;
      }
    }

    return null;
  } finally {
    activeLocalReturnResolutions.delete(functionName);
  }
}

function resolvePropertyAccessTaint(
  expression: PropertyAccessExpression,
  taintedValues: Map<string, TaintedValue>,
): ExpressionTaint | null {
  const baseExpression = expression.getExpression();
  const propertyName = expression.getName();

  const baseTaint = resolveExpressionTaint(baseExpression, taintedValues);

  if (!baseTaint) {
    return null;
  }

  return {
    variableName: baseTaint.variableName,
    propertyPath: [...baseTaint.propertyPath, propertyName],
    confidence: baseTaint.confidence,
  };
}

function resolveBinaryExpressionTaint(
  expression: BinaryExpression,
  taintedValues: Map<string, TaintedValue>,
): ExpressionTaint | null {
  const left = resolveExpressionTaint(expression.getLeft(), taintedValues);

  if (left) {
    return left;
  }

  return resolveExpressionTaint(expression.getRight(), taintedValues);
}

function inferDecisionSinkKind(expression: Expression): TaintSinkKind | null {
  if (!Node.isBinaryExpression(expression)) {
    if (containsRoleOrPlanProperty(expression.getText())) {
      return ROLE_OR_PLAN_DECISION;
    }

    return null;
  }

  const text = expression.getText();
  const comparedValue = getComparedStringLiteral(expression);

  if (
    comparedValue &&
    ADMIN_VALUES.has(comparedValue.toLowerCase()) &&
    containsRoleOrPlanProperty(text)
  ) {
    return "admin_decision";
  }

  if (
    comparedValue &&
    PAID_PLAN_VALUES.has(comparedValue.toLowerCase()) &&
    containsRoleOrPlanProperty(text)
  ) {
    return ROLE_OR_PLAN_DECISION;
  }

  if (containsRoleOrPlanProperty(text)) {
    return ROLE_OR_PLAN_DECISION;
  }

  return null;
}

function inferCallSinkKind(
  callExpression: CallExpression,
): TaintSinkKind | null {
  const classification = classifyCallSemantics(callExpression);
  switch (classification.kind) {
    case "raw_sql":
      return "raw_sql";
    case "ai_call":
      return "ai_prompt";
    case "payment_call":
      return "payment_action";
    case "email_call":
      return "email_send";
    case "sms_call":
      return "sms_send";
    case "database_write":
      return "database_write";
    case "database_read":
    case "database_query":
      return "database_read";
    default:
      return null;
  }
}

function expressionTaintToSource(
  expressionTaint: ExpressionTaint,
  taintedValues: Map<string, TaintedValue>,
) {
  const existing = taintedValues.get(expressionTaint.variableName);

  if (existing) {
    return existing.source;
  }

  return createTaintSource({
    kind: expressionTaint.sourceKind ?? "unknown_user_input",
    variableName: expressionTaint.variableName,
    propertyPath: expressionTaint.propertyPath,
    filePath: "unknown",
    line: 1,
    text: expressionTaint.variableName,
  });
}

function expressionTaintToPropagations(
  expressionTaint: ExpressionTaint,
  taintedValues: Map<string, TaintedValue>,
) {
  return taintedValues.get(expressionTaint.variableName)?.propagations ?? [];
}

function isReqBodyExpression(expression: Expression): boolean {
  return (
    expression.getText() === "req.body" ||
    expression.getText() === "request.body"
  );
}

function isRouteParamsExpression(expression: Expression): boolean {
  const text = expression.getText();

  return text === "params" || text.startsWith("params.");
}

function isAwaitedCall(expression: Expression, callName: string): boolean {
  if (!Node.isAwaitExpression(expression)) {
    return false;
  }

  const awaitedExpression = expression.getExpression();

  return (
    Node.isCallExpression(awaitedExpression) &&
    getCallName(awaitedExpression) === callName
  );
}

function isDirectCall(expression: Expression, callName: string): boolean {
  return (
    Node.isCallExpression(expression) && getCallName(expression) === callName
  );
}

function getCallName(callExpression: CallExpression): string {
  return callExpression.getExpression().getText();
}

function getComparedStringLiteral(expression: BinaryExpression): string | null {
  const left = expression.getLeft();
  const right = expression.getRight();

  if (Node.isStringLiteral(left)) {
    return left.getLiteralText();
  }

  if (Node.isStringLiteral(right)) {
    return right.getLiteralText();
  }

  return null;
}

function containsRoleOrPlanProperty(text: string): boolean {
  for (const property of ROLE_OR_PLAN_PROPERTIES) {
    if (new RegExp(`\\b${property}\\b`).test(text)) {
      return true;
    }
  }

  return false;
}
