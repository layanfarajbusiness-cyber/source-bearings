import type { Finding } from "../../findings/finding.types";
import { isExecutableSourceFile } from "../../files/source-file-kind";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "../shared/detection-pipeline";
import {
  activeFiles,
  normalizePath,
  pathOf,
  sourceOf,
  type PerformanceDetector,
} from "./performance-rule-helpers";
const RULE_SCORE_12 = 12;
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_42 = 42;
const RULE_SCORE_62 = 62;
const RULE_SCORE_82 = 82;

const P002_SEQUENTIAL_AWAITS_24_THRESHOLD = 24;
const PERFORMANCE_TEXT = "performance";

type AwaitStatement = {
  lineIndex: number;
  column: number;
  variableName?: string;
  expression: string;
  statement: string;
};

type SequentialAwaitCandidate = {
  first: AwaitStatement;
  second: AwaitStatement;
  linesBetween: string[];
};

export const p002Calibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_82,
  infoThreshold: RULE_SCORE_62,
  shadowThreshold: RULE_SCORE_42,
  positiveSignalWeights: {
    sequential_awaits: P002_SEQUENTIAL_AWAITS_24_THRESHOLD,
    independent_operands: P002_SEQUENTIAL_AWAITS_24_THRESHOLD,
    independent_async_calls: RULE_SCORE_18,
    same_function_multi_async: RULE_SCORE_12,
    promise_all_preserves_behavior: RULE_SCORE_16,
  },
  negativeSignalWeights: {
    weak_async_context: RULE_SCORE_18,
    broad_expression: RULE_SCORE_16,
    nearby_control_flow: P002_SEQUENTIAL_AWAITS_24_THRESHOLD,
  },
  maxVisiblePerFile: 2,
};

export const p002SequentialAwaitsCouldRunInParallel: PerformanceDetector = {
  id: "P-002",
  name: "Sequential awaits could run in parallel",
  detect(context) {
    return activeFiles(context).flatMap((file) => {
      const source = sourceOf(file);
      const filePath = normalizePath(pathOf(file));

      if (!filePath || !isExecutableSourceFile(filePath)) {
        return [];
      }

      const candidate = findSequentialAwaitCandidate(source);

      if (!candidate) {
        return [];
      }

      const suppressionSignals = collectSuppressionSignals({
        source,
        filePath,
        candidate,
        isTestFile: file.isTestFile === true,
      });

      if (suppressionSignals.length > 0) {
        return [];
      }

      const positiveSignals = collectPositiveSignals(source, candidate);
      const negativeSignals = collectNegativeSignals(candidate);
      const evaluation = evaluateDetection({
        positiveSignals,
        negativeSignals,
        calibration: p002Calibration,
        strongContext: isStrongIndependentContext(candidate, positiveSignals),
        baseScore: 6,
      });
      const finding = createVisibleFindingOrShadowFinding({
        evaluation,
        ruleId: "P-002",
        ruleName: "Sequential awaits could run in parallel",
        category: PERFORMANCE_TEXT,
        severity: "warning",
        confidence: "likely",
        maturity: "stable",
        filePath,
        startLine: candidate.second.lineIndex + 1,
        startColumn: candidate.second.column,
        title: "Independent awaits run sequentially",
        problem:
          "This function awaits two independent async operations one after another. If neither result feeds the next call, the current shape creates an avoidable waterfall.",
        evidence: [
          `First await: ${candidate.first.statement.trim()}`,
          `Second await: ${candidate.second.statement.trim()}`,
          "The second await expression does not reference the first awaited result.",
          "No mutation, transaction, auth-before-fetch, retry, loop, or intentional-order signal was detected nearby.",
        ],
        whyItMatters:
          "Sequential awaits can add the latency of independent operations together. Running independent work with Promise.all usually preserves behavior while reducing response time.",
        recommendation:
          "Confirm the operations are independent, then start both promises before awaiting them or await them together with Promise.all.",
        impactAreas: [PERFORMANCE_TEXT, "latency", "user-experience"],
        relatedFiles: [],
        tags: [PERFORMANCE_TEXT, "async", "waterfall"],
      });

      return finding ? [finding] : [];
    });
  },
};

function findSequentialAwaitCandidate(source: string): SequentialAwaitCandidate | undefined {
  const lines = source.split(/\r?\n/);
  let previousAwait: AwaitStatement | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";

    if (startsNewControlScope(line) || closesOrBranchesControlScope(line)) {
      previousAwait = undefined;
      if (!/\bawait\b/.test(line)) {
        continue;
      }
    }

    const awaitStatements = parseAwaitStatements(line, index);

    if (awaitStatements.length === 0) {
      if (isHardControlFlowBoundary(line)) {
        previousAwait = undefined;
      }

      continue;
    }

    for (const awaitStatement of awaitStatements) {
      if (previousAwait) {
        const linesBetween =
          previousAwait.lineIndex === index
            ? []
            : lines.slice(previousAwait.lineIndex + 1, index);

        if (
          index - previousAwait.lineIndex <= 10 &&
          !statementDependsOnPreviousAwait(awaitStatement, previousAwait, linesBetween) &&
          !hasHardControlFlowBetween(linesBetween)
        ) {
          return {
            first: previousAwait,
            second: awaitStatement,
            linesBetween,
          };
        }
      }

      previousAwait = awaitStatement;
    }
  }

  return undefined;
}

function parseAwaitStatements(line: string, lineIndex: number): AwaitStatement[] {
  const declarations = [...line.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+([^;]+)/g,
  )].map((match) => ({
    lineIndex,
    column: (match.index ?? 0) + 1,
    variableName: match[1],
    expression: match[2]?.trim() ?? "",
    statement: match[0],
  }));

  if (declarations.length > 0) {
    return declarations;
  }

  return [...line.matchAll(/\bawait\s+([^;]+)/g)].map((match) => ({
    lineIndex,
    column: (match.index ?? 0) + 1,
    expression: match[1]?.trim() ?? "",
    statement: match[0],
  }));
}

function collectPositiveSignals(
  source: string,
  candidate: SequentialAwaitCandidate,
): DetectionSignal[] {
  const signals: DetectionSignal[] = [
    {
      id: "sequential_awaits",
      evidence: "Two await statements occur sequentially in the same execution path.",
    },
    {
      id: "independent_operands",
      evidence: "The second await does not reference the first awaited result.",
    },
  ];

  if (isIndependentAsyncExpression(candidate.first.expression) && isIndependentAsyncExpression(candidate.second.expression)) {
    signals.push({
      id: "independent_async_calls",
      evidence: "Both awaited expressions look like independent fetch/read/query/compute calls.",
    });
  }

  if (countAwaitStatementsInNearbyFunction(source, candidate.first.lineIndex) >= 2) {
    signals.push({
      id: "same_function_multi_async",
      evidence: "The same function owns multiple async operations.",
    });
  }

  if (candidate.first.variableName && candidate.second.variableName) {
    signals.push({
      id: "promise_all_preserves_behavior",
      evidence:
        "Both awaits assign independent values, so Promise.all can usually preserve the result variables while reducing latency.",
    });
  }

  return signals;
}

function collectNegativeSignals(candidate: SequentialAwaitCandidate): DetectionSignal[] {
  const signals: DetectionSignal[] = [];

  if (!isIndependentAsyncExpression(candidate.first.expression) || !isIndependentAsyncExpression(candidate.second.expression)) {
    signals.push({
      id: "weak_async_context",
      evidence: "One awaited expression is too generic to prove independent data work strongly.",
    });
  }

  if (isBroadAwaitExpression(candidate.first.expression) || isBroadAwaitExpression(candidate.second.expression)) {
    signals.push({
      id: "broad_expression",
      evidence: "A broad awaited expression lowers confidence that parallel execution is behavior-preserving.",
    });
  }

  if (candidate.linesBetween.some((line) => /if\s*\(|return\b|throw\b|try\b|catch\b/.test(line))) {
    signals.push({
      id: "nearby_control_flow",
      evidence: "Nearby control flow lowers confidence that the awaits are safely parallelizable.",
    });
  }

  return signals;
}

function collectSuppressionSignals(input: {
  source: string;
  filePath: string;
  candidate: SequentialAwaitCandidate;
  isTestFile: boolean;
}): string[] {
  const normalizedPath = normalizePath(input.filePath);
  const statements = `${input.candidate.first.statement}\n${input.candidate.second.statement}`;
  const expressions = `${input.candidate.first.expression}\n${input.candidate.second.expression}`;
  const nearby = getNearbySource(input.source, input.candidate);

  return [
    input.isTestFile || isTestLikePath(normalizedPath) ? "test file" : "",
    statementDependsOnPreviousAwait(input.candidate.second, input.candidate.first, input.candidate.linesBetween)
      ? "second await depends on first result"
      : "",
    isMutationOrWriteSequence(statements) ? "mutation/write/order-sensitive operation" : "",
    isTransactionLike(nearby) ? "transaction-like flow" : "",
    isAuthBeforeNextCall(input.candidate.first.expression, input.candidate.second.expression) ? "auth/authorization boundary" : "",
    isRetryBackoffOrRateLimited(nearby) ? "retry/backoff/rate-limited flow" : "",
    isLoggingAuditOrEventSequence(expressions) ? "logging/audit/event sequencing" : "",
    isLoopContext(input.source, input.candidate.first.lineIndex) ? "loop context" : "",
    hasIntentionalOrderingComment(nearby) ? "intentional ordering comment" : "",
    /\bPromise\.all\s*\(/.test(input.source) ? "file already uses Promise.all nearby" : "",
  ].filter(Boolean);
}

function statementDependsOnPreviousAwait(
  statement: AwaitStatement,
  previousStatement: AwaitStatement,
  linesBetween: string[] = [],
): boolean {
  const previousName = previousStatement.variableName;

  if (!previousName) {
    return false;
  }

  const dependencyPattern = new RegExp(`\\b${escapeRegExp(previousName)}\\b`);

  return dependencyPattern.test(statement.expression) ||
    linesBetween.some((line) => dependencyPattern.test(line));
}

function hasHardControlFlowBetween(lines: string[]): boolean {
  return lines.some((line) => isHardControlFlowBoundary(line));
}

function startsNewControlScope(line: string): boolean {
  return /^\s*(export\s+)?(async\s+)?function\s+/.test(line) ||
    /^\s*(class|interface|type)\s+/.test(line);
}

function closesOrBranchesControlScope(line: string): boolean {
  return /^\s*}\s*(catch|finally|else)?\b/.test(line);
}

function isHardControlFlowBoundary(line: string): boolean {
  const trimmed = line.trim();

  return (
    /^if\s*\(/.test(trimmed) ||
    /^else\b/.test(trimmed) ||
    /^}\s*else\b/.test(trimmed) ||
    /^for\s*\(/.test(trimmed) ||
    /^while\s*\(/.test(trimmed) ||
    /^switch\s*\(/.test(trimmed) ||
    /^try\b/.test(trimmed) ||
    /^catch\b/.test(trimmed) ||
    /^return\b/.test(trimmed) ||
    /^throw\b/.test(trimmed) ||
    /^break\b/.test(trimmed) ||
    /^continue\b/.test(trimmed)
  );
}

function isIndependentAsyncExpression(expression: string): boolean {
  return /\b(fetch|axios\.|request|get|list|load|read|query|find|search|count|compute|calculate|aggregate)\w*\s*\(/i.test(
    expression,
  );
}

function isBroadAwaitExpression(expression: string): boolean {
  return /^([A-Za-z_$][\w$.]*)\s*\(/.test(expression) &&
    !isIndependentAsyncExpression(expression);
}

function isMutationOrWriteSequence(text: string): boolean {
  return /\b(create|update|delete|insert|upsert|patch|post|put|save|write|remove|destroy|mutate|send|publish|enqueue|dispatch|charge|refund|commit|rollback)\w*\s*\(|\.(create|update|delete|insert|upsert|patch|post|put|save|write|remove|destroy|mutate|send|publish|enqueue|dispatch|charge|refund|commit|rollback)\s*\(/i.test(
    text,
  );
}

function isTransactionLike(text: string): boolean {
  return /\b(transaction|tx\.|beginTransaction|commit|rollback|withTransaction|atomic|unitOfWork)\b/i.test(text);
}

function isAuthBeforeNextCall(firstExpression: string, secondExpression: string): boolean {
  return /\b(auth|session|token|permission|authorize|authenticate|currentUser|requireUser|requireAuth)\w*\s*\(/i.test(firstExpression) &&
    /\b(fetch|request|get|list|load|query|find|search)\w*\s*\(/i.test(secondExpression);
}

function isRetryBackoffOrRateLimited(text: string): boolean {
  return /\b(retry|backoff|rateLimit|rateLimiter|throttle|debounce|sleep|delay|setTimeout|waitFor)\b/i.test(text);
}

function isLoggingAuditOrEventSequence(text: string): boolean {
  return /\b(log|logger|audit|track|analytics|event|telemetry|metric|span)\w*\s*\(/i.test(text);
}

function hasIntentionalOrderingComment(text: string): boolean {
  return /\/\/.*\b(intentional|sequential|in order|must run after|depends on|rate limit|avoid parallel|do not parallel)\b|\/\*[\s\S]*?\b(intentional|sequential|in order|must run after|depends on|rate limit|avoid parallel|do not parallel)\b[\s\S]*?\*\//i.test(
    text,
  );
}

function isLoopContext(source: string, lineIndex: number): boolean {
  const lines = source.split(/\r?\n/);
  const start = Math.max(0, lineIndex - 8);
  const context = lines.slice(start, lineIndex + 1).join("\n");

  return /\b(for|for await|while)\s*\(/.test(context);
}

function getNearbySource(source: string, candidate: SequentialAwaitCandidate): string {
  const lines = source.split(/\r?\n/);
  const start = Math.max(0, candidate.first.lineIndex - 4);
  const end = Math.min(lines.length, candidate.second.lineIndex + 5);

  return lines.slice(start, end).join("\n");
}

function countAwaitStatementsInNearbyFunction(source: string, lineIndex: number): number {
  const lines = source.split(/\r?\n/);
  let start = lineIndex;

  while (start > 0 && !/^\s*(export\s+)?(default\s+)?(async\s+)?function\b|^\s*(export\s+)?const\s+\w+\s*=\s*async\b/.test(lines[start] ?? "")) {
    start -= 1;
  }

  let end = lineIndex;

  while (end < lines.length - 1 && !/^\s*}\s*$/.test(lines[end] ?? "")) {
    end += 1;
  }

  return (lines.slice(start, end + 1).join("\n").match(/\bawait\b/g) ?? []).length;
}

function isStrongIndependentContext(
  candidate: SequentialAwaitCandidate,
  positiveSignals: DetectionSignal[],
): boolean {
  return positiveSignals.length >= 4 &&
    isIndependentAsyncExpression(candidate.first.expression) &&
    isIndependentAsyncExpression(candidate.second.expression);
}

function isTestLikePath(filePath: string): boolean {
  return /(\.test|\.spec|\.e2e|\.integration)\.(ts|tsx|js|jsx)$|(^|\/)(__tests__|tests|test|e2e|spec)\//i.test(
    filePath,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[|\\{}()[\]^$+*?.]/g, "\\$&");
}
