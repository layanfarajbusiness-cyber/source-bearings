import { SyntaxKind, type CallExpression, type SourceFile } from "ts-morph";
import {
  createCandidateCheck,
  decideAuditCandidate,
  isConfirmedCandidate,
  type AuditCandidateSourceType,
  type AuditDetectionCandidate,
} from "../candidates/candidate-verification";
import { createAstProjectFromFiles, getSourceFile } from "../ast/ast-project";
import { FileRole, type ClassifiedFile } from "../types/file-role";
import { analyzeTaint } from "../flow/taint-tracker";
import type { TaintFlow } from "../flow/taint";
import {
  analyzeValidationModel,
  hasStrongValidationBeforeLine,
  hasValidationBeforeLine,
  type ValidationTarget,
} from "../security-model/validation-model";
import type { AuditV2DeepAnalysisContext } from "../deep-analysis/deep-analysis-context";
import {
  buildSecurityContext,
  hasSensitiveData,
  hasSink,
} from "../security-context/security-context";
import {
  hasRiskyResolvedBillingHelper,
  hasStrongResolvedValidationHelper,
  resolveCalledHelperContexts,
} from "../security-context/helper-context";
import type {
  AuditV2DetectionResult,
  AuditV2PatternDetector,
} from "./detector-contract";
import { isLineProductionReachable } from "../flow/production-reachability";
const THRESHOLD_14 = 14;
const THRESHOLD_217 = 217;
const THRESHOLD_220 = 220;

const BILLING_ACTION = "billing_action";
const VERIFIED_TEXT = "verified";
const UNVERIFIED_TEXT = "unverified";

const BODY_READ_SIGNALS = [
  "req.json()",
  "request.json()",
  "req.body",
  "request.body",
  "formData.get(",
  "await req.formData()",
  "await request.formData()",
];

const WRITE_SIGNALS = [
  ".insert(",
  ".create(",
  ".createMany(",
  ".update(",
  ".updateMany(",
  ".upsert(",
  ".delete(",
  ".deleteMany(",
  "createRecord(",
  "updateRecord(",
  "deleteRecord(",
  "upsertRecord(",
  "insertRecord(",
];

const VALIDATION_SIGNALS = [
  ".parse(",
  ".safeParse(",
  "validateInput(",
  "validateRequest(",
  "validateBody(",
  "validateFormData(",
  "z.object(",
  "yup.object(",
  "Joi.object(",
];

const STRONG_VALIDATION_SIGNALS = [
  ".parse(",
  ".safeParse(",
  "z.object(",
  "yup.object(",
  "Joi.object(",
];

const NON_STORAGE_CREATE_PATTERNS = [
  /openai\.chat\.completions\.create\s*\(/,
  /openai\.responses\.create\s*\(/,
  /groq\.chat\.completions\.create\s*\(/,
  /anthropic\.messages\.create\s*\(/,
];

function isRelevantRole(file: ClassifiedFile): boolean {
  return (
    file.roles.includes(FileRole.API_ROUTE) ||
    file.roles.includes(FileRole.SERVER_ACTION) ||
    file.roles.includes(FileRole.SERVICE)
  );
}

function hasAny(content: string, signals: readonly string[]): boolean {
  return signals.some((signal) => content.includes(signal));
}

function hasBodyRead(content: string): boolean {
  return hasAny(content, BODY_READ_SIGNALS);
}

function hasWrite(content: string): boolean {
  if (NON_STORAGE_CREATE_PATTERNS.some((pattern) => pattern.test(content))) {
    const withoutNonStorageCreates = content.replace(
      /openai\.chat\.completions\.create\s*\(|openai\.responses\.create\s*\(|groq\.chat\.completions\.create\s*\(|anthropic\.messages\.create\s*\(/g,
      "",
    );

    return hasAny(withoutNonStorageCreates, WRITE_SIGNALS);
  }

  return hasAny(content, WRITE_SIGNALS);
}

function hasWriteLikeOperation(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  return (
    hasWrite(file.content) || hasRiskyResolvedBillingHelper(file, deepContext)
  );
}

const REQUEST_BODY_MUTATING_HELPER_RE =
  /\b(?:remove|delete|destroy|archive|revoke|disable|suspend)[A-Z][A-Za-z0-9_$]*\s*\([\s\S]{0,500}\b(?:body|input|parsed)\s*\./i;

function hasRequestBodyToMutatingHelper(content: string): boolean {
  return REQUEST_BODY_MUTATING_HELPER_RE.test(content);
}

function findMutatingHelperRiskLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex(
    (line) =>
      /\b(?:remove|delete|destroy|archive|revoke|disable|suspend)[A-Z][A-Za-z0-9_$]*\s*\(/.test(
        line,
      ) && /\b(?:body|input|parsed)\s*\./.test(line),
  );

  return index >= 0 ? index + 1 : 1;
}

function getMutatingHelperEvidence(content: string): string {
  const lines = content.split(/\r?\n/);

  const line = lines.find(
    (candidate) =>
      /\b(?:remove|delete|destroy|archive|revoke|disable|suspend)[A-Z][A-Za-z0-9_$]*\s*\(/.test(
        candidate,
      ) && /\b(?:body|input|parsed)\s*\./.test(candidate),
  );

  return line
    ? `Mutating helper call: ${compact(line)}`
    : "Mutating helper call: request-controlled input reaches a mutating helper.";
}

function hasValidation(content: string): boolean {
  return hasAny(content, VALIDATION_SIGNALS);
}

function hasStrongFastValidation(content: string): boolean {
  return hasAny(content, STRONG_VALIDATION_SIGNALS);
}

function findRiskLine(content: string): number {
  const lines = content.split(/\r?\n/);

  const index = lines.findIndex((line) => {
    return (
      WRITE_SIGNALS.some((signal) => line.includes(signal)) ||
      /\b(prisma|db)\.[a-zA-Z0-9_$]+\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/.test(
        line,
      ) ||
      /\b(createRecord|updateRecord|deleteRecord|upsertRecord|insertRecord)\s*\(/.test(
        line,
      ) ||
      /\.(insert|update|upsert|delete|upload)\s*\(/.test(line)
    );
  });

  return index >= 0 ? index + 1 : 1;
}

function findRiskLineWithContext(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): number {
  const directLine = findRiskLine(file.content);

  if (directLine !== 1 || !hasRiskyResolvedBillingHelper(file, deepContext)) {
    return directLine;
  }

  const riskyHelpers = resolveCalledHelperContexts(file, deepContext)
    .filter(
      (helper) =>
        helper.kind === BILLING_ACTION && helper.strength === "risky",
    )
    .map((helper) => helper.helperName);

  if (riskyHelpers.length === 0) {
    return 1;
  }

  const helperPattern = new RegExp(`\\b(?:${riskyHelpers.join("|")})\\s*\\(`);
  const lines = file.content.split(/\r?\n/);
  const index = lines.findIndex((line) => helperPattern.test(line));

  return index >= 0 ? index + 1 : 1;
}

function inferConfidence(content: string): "high" | "medium" {
  const lines = content.split(/\r?\n/);

  const bodyLine = lines.findIndex((line) =>
    BODY_READ_SIGNALS.some((signal) => line.includes(signal)),
  );

  const writeLine = lines.findIndex(
    (line) =>
      WRITE_SIGNALS.some((signal) => line.includes(signal)) ||
      /\b(prisma|db)\.[a-zA-Z0-9_$]+\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(/.test(
        line,
      ) ||
      /\.(insert|update|upsert|delete|upload)\s*\(/.test(line),
  );

  if (bodyLine >= 0 && writeLine >= 0 && writeLine > bodyLine) {
    return "high";
  }

  return "medium";
}

function isUnsafeWriteFlow(flow: TaintFlow): boolean {
  return (
    flow.riskKind === "write_without_validation" &&
    flow.sink.kind === "database_write"
  );
}

function inferValidationTargetForFlow(flow: TaintFlow): ValidationTarget {
  switch (flow.source.kind) {
    case "request_json":
    case "req_body":
      return "request_body";

    case "form_data":
      return "form_data";

    case "search_params":
      return "query_params";

    case "route_params":
      return "route_params";

    default:
      return "unknown";
  }
}

function hasAcceptableValidationBeforeWrite(
  sourceFile: SourceFile,
  flow: TaintFlow,
): boolean {
  const target = inferValidationTargetForFlow(flow);

  if (hasStrongValidationBeforeLine(sourceFile, flow.sink.line, target)) {
    return true;
  }

  if (target === "file_upload") {
    return hasStrongValidationBeforeLine(
      sourceFile,
      flow.sink.line,
      "file_upload",
    );
  }

  return false;
}

function flowUsesSchemaParsedBindingBeforeWrite(
  sourceFile: SourceFile,
  flow: TaintFlow,
): boolean {
  const content = sourceFile.getFullText();
  const beforeWrite = content
    .split(/\r?\n/)
    .slice(0, Math.max(0, flow.sink.line - 1))
    .join("\n");
  const sinkText = flow.sink.text;

  for (const match of beforeWrite.matchAll(
    /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*[A-Za-z_$][\w$]*Schema\.parse\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g,
  )) {
    const parsedName = match[1];
    const rawName = match[2];

    if (!parsedName || !rawName) {
      continue;
    }

    if (!new RegExp(String.raw`\b${parsedName}\b`).test(sinkText)) {
      continue;
    }

    if (
      new RegExp(
        String.raw`\b(?:const|let)\s+${rawName}\s*=\s*await\s+(?:req|request)\.json\s*\(\s*\)`,
      ).test(beforeWrite)
    ) {
      return true;
    }
  }

  return false;
}

function hasRequestControlledHelperCall(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  const riskyHelpers = resolveCalledHelperContexts(file, deepContext)
    .filter(
      (helper) =>
        helper.kind === BILLING_ACTION && helper.strength === "risky",
    )
    .map((helper) => helper.helperName);

  if (riskyHelpers.length === 0) {
    return false;
  }

  const helperPattern = new RegExp(
    String.raw`\b(?:${riskyHelpers.join("|")})\s*\([\s\S]{0,600}\b(?:body|input|parsed|data)\b`,
  );

  return helperPattern.test(file.content);
}

function isTrustedProviderWebhookEventFlow(
  sourceFile: SourceFile,
  flow: TaintFlow,
): boolean {
  const content = sourceFile.getFullText();

  const hasRawBodyRead =
    /\b(?:req|request)\.text\s*\(\s*\)|\b(?:req|request)\.arrayBuffer\s*\(\s*\)/.test(
      content,
    );
  const hasSignatureHeader =
    /headers\.get\(\s*["'](?:stripe-signature|paddle-signature|webhook-signature|svix-signature)["']\s*\)/i.test(
      content,
    );
  const hasProviderVerification =
    /\b(?:stripe\.webhooks\.constructEvent|webhooks\.constructEvent|constructEvent|verifyWebhookSignature|validateWebhookSignature)\s*\(/.test(
      content,
    );
  const hasWebhookSecret =
    /\b(?:STRIPE_WEBHOOK_SECRET|PADDLE_WEBHOOK_SECRET|WEBHOOK_SECRET|webhookSecret|getStripeWebhookSecret|getWebhookSecret|getPaymentWebhookSecret)\b/.test(
      content,
    );

  if (
    !hasRawBodyRead ||
    !hasSignatureHeader ||
    !hasProviderVerification ||
    !hasWebhookSecret
  ) {
    return false;
  }

  const verifiedEventNames = new Set<string>();

  for (const match of content.matchAll(
    /\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:stripe\.webhooks\.constructEvent|webhooks\.constructEvent|constructEvent|verifyWebhookSignature|validateWebhookSignature)\s*\(/g,
  )) {
    if (match[1]) {
      verifiedEventNames.add(match[1]);
    }
  }

  if (verifiedEventNames.size === 0) {
    return false;
  }

  const sinkText = flow.sink.text;

  return [...verifiedEventNames].some((eventName) =>
    new RegExp(`\\b${eventName}\\.`).test(sinkText),
  );
}

function compact(text: string): string {
  const value = text.replace(/\s+/g, " ").trim();

  if (value.length <= THRESHOLD_220) {
    return value;
  }

  return `${value.slice(0, THRESHOLD_217)}...`;
}

function buildWriteValidationEvidence(
  sourceFile: SourceFile,
  flow: TaintFlow,
): string {
  const validationResult = analyzeValidationModel(sourceFile, {
    filePath: sourceFile.getFilePath(),
  });

  const target = inferValidationTargetForFlow(flow);
  const hasWeakOrMediumValidation = hasValidationBeforeLine(
    sourceFile,
    flow.sink.line,
    target,
  );

  const lines = [
    "AST/taint evidence:",
    `Source line ${flow.source.line}: ${compact(flow.source.text)}`,
  ];

  if (flow.propagations.length === 0) {
    lines.push(
      "No intermediate assignment was needed; user input reaches the write directly.",
    );
  } else {
    for (const propagation of flow.propagations) {
      lines.push(`Flow line ${propagation.line}: ${compact(propagation.text)}`);
    }
  }

  lines.push(`Write line ${flow.sink.line}: ${compact(flow.sink.text)}`);

  if (validationResult.signals.length === 0) {
    lines.push(
      "Validation evidence: no visible validation signal was found before the write.",
    );
  } else if (hasWeakOrMediumValidation) {
    lines.push(
      "Validation evidence: some validation-like signal exists, but no strong schema validation was visible before the write.",
    );
  } else {
    lines.push(
      "Validation evidence: some validation-like signal exists, but not before this write.",
    );
  }

  return lines.join("\n");
}

function detectWithAstTaint(
  file: ClassifiedFile,
  deepContext: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  const sourceFile = deepContext.getSourceFileForPath(file.path);

  if (!sourceFile) return [];

  const taintResult = analyzeTaint(sourceFile, {
    filePath: file.path,
  });

  if (hasStrongResolvedValidationHelper(file, deepContext)) {
    return [];
  }

  return taintResult.flows
    .filter(isUnsafeWriteFlow)
    .filter((flow) => !hasAcceptableValidationBeforeWrite(sourceFile, flow))
    .filter((flow) => !flowUsesSchemaParsedBindingBeforeWrite(sourceFile, flow))
    .filter((flow) => !isTrustedProviderWebhookEventFlow(sourceFile, flow))
    .map((flow) => ({
      status: "found" as const,
      patternId: "P07-V2" as const,
      line: flow.sink.line,
      confidence: flow.confidence,
      evidence: buildValidationHelperContextEvidence(
        file,
        buildWriteValidationEvidence(sourceFile, flow),
        deepContext,
      ),
    }));
}

function buildValidationHelperContextEvidence(
  file: ClassifiedFile,
  baseEvidence: string,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const helpers = resolveCalledHelperContexts(file, deepContext).filter(
    (helper) => helper.kind === "validation",
  );

  if (helpers.length === 0) {
    return baseEvidence;
  }

  const lines = [baseEvidence, "Validation helper context:"];

  for (const helper of helpers) {
    lines.push(
      `- ${helper.helperName}: ${helper.strength} validation helper${
        helper.sourceFilePath ? ` from ${helper.sourceFilePath}` : ""
      }.`,
    );

    for (const evidence of helper.evidence) {
      lines.push(`  Evidence: ${evidence}`);
    }
  }

  return lines.join("\n");
}

function buildContextAwareWriteEvidence(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): string {
  const context = buildSecurityContext(file, deepContext);

  const inputKinds: string[] = [];

  if (context.input.readsRequestBody) inputKinds.push("request body");
  if (context.input.readsSearchParams) inputKinds.push("query params");
  if (context.input.readsRouteParams) inputKinds.push("route params");

  const sensitiveKinds: string[] = [];

  for (const kind of [
    "users",
    "billing",
    "invoices",
    "reports",
    "admin",
  ] as const) {
    if (hasSensitiveData(context, kind)) sensitiveKinds.push(kind);
  }

  const sinks: string[] = [];

  if (hasSink(context, "database_write")) sinks.push("database write");
  if (hasSink(context, "payment_action")) sinks.push("payment action");

  const lines = [
    `${file.path} writes user-controlled input without visible strong validation.`,
    `Input detected: ${inputKinds.join(", ") || "unknown"}.`,
    `Client-controlled fields: ${context.trustBoundary.clientControlledFields.join(", ") || "unknown"}.`,
    `Sensitive data detected: ${sensitiveKinds.join(", ") || "none detected"}.`,
    `Sink detected: ${sinks.join(", ") || "write-like operation"}.`,
  ];

  if (context.input.hasStrongValidation) {
    lines.push(
      "Validation evidence: strong validation was detected elsewhere, but not clearly before this write.",
    );
  } else if (context.input.validationEvidence.length > 0) {
    lines.push(
      "Validation evidence: validation-like checks exist, but no strong schema validation was visible before this write.",
    );
  } else {
    lines.push(
      "Validation evidence: no strong schema validation was visible before this write.",
    );
  }

  if (context.input.validationEvidence.length > 0) {
    lines.push(
      `Observed validation signals: ${context.input.validationEvidence.join(" | ")}`,
    );
  }

  return lines.join("\\n");
}

function isExplicitlyGuardedE2ERoute(file: ClassifiedFile): boolean {
  const normalizedPath = file.path.replace(/\\/g, "/").toLowerCase();

  return (
    normalizedPath.includes("/api/e2e/") &&
    /\bassertE2EWorkspace\s*\(\s*workspace\s*\)/.test(file.content)
  );
}

function hasRequestControlledWriteEvidence(content: string): boolean {
  const clean = content
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

  const requestBodyVariableNames = new Set<string>();

  for (const match of clean.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*await\s+(?:req|request)\.json\s*\(\s*\)/g,
  )) {
    if (match[1]) requestBodyVariableNames.add(match[1]);
  }

  for (const match of clean.matchAll(
    /\b(?:const|let|var)\s+\{([^}]+)\}\s*=\s*await\s+(?:req|request)\.json\s*\(\s*\)/g,
  )) {
    const destructured = match[1] ?? "";
    for (const part of destructured.split(",")) {
      const name = part
        .split(":")
        .pop()
        ?.trim()
        .replace(/[=\s].*$/, "");
      if (name) requestBodyVariableNames.add(name);
    }
  }

  for (const match of clean.matchAll(
    /\b(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:body|input|parsed|data)\.[A-Za-z0-9_$]+\b/g,
  )) {
    if (match[1]) requestBodyVariableNames.add(match[1]);
  }

  const writeWindows = [
    ...clean.matchAll(
      /\b(?:prisma|db)\.[A-Za-z0-9_$]+\.(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\([\s\S]{0,900}\)/g,
    ),
    ...clean.matchAll(/\.(?:insert|update|upsert|delete)\s*\([\s\S]{0,900}\)/g),
    ...clean.matchAll(
      /\b(?:createRecord|updateRecord|deleteRecord|upsertRecord|insertRecord)\s*\([\s\S]{0,900}\)/g,
    ),
  ].map((match) => match[0] ?? "");

  for (const window of writeWindows) {
    if (/\b(?:body|input|parsed|data)\s*\./.test(window)) return true;
    if (/\b(?:body|input|parsed|data)\b/.test(window)) return true;

    for (const name of requestBodyVariableNames) {
      if (new RegExp(String.raw`\b${name}\b`).test(window)) {
        return true;
      }
    }
  }

  return false;
}

function detectWithFastSignals(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  if (isExplicitlyGuardedE2ERoute(file)) return [];
  if (!hasBodyRead(file.content)) return [];

  const hasMutatingHelperRisk = hasRequestBodyToMutatingHelper(file.content);

  if (!hasWriteLikeOperation(file, deepContext) && !hasMutatingHelperRisk)
    return [];

  const hasResolvedRiskyHelperInput =
    !hasMutatingHelperRisk && hasRequestControlledHelperCall(file, deepContext);

  if (
    !hasMutatingHelperRisk &&
    !hasResolvedRiskyHelperInput &&
    !hasRequestControlledWriteEvidence(file.content)
  ) {
    return [];
  }

  // Do not suppress a mixed route just because one handler has strong validation.
  // Example: POST validates body, but DELETE sends body.memberId to removeMemberUnsafe().
  if (!hasMutatingHelperRisk && hasStrongFastValidation(file.content))
    return [];
  if (
    !hasMutatingHelperRisk &&
    hasStrongResolvedValidationHelper(file, deepContext)
  )
    return [];

  const validationNote = hasValidation(file.content)
    ? " Validation-like helper names exist, but no strong schema parse/safeParse signal was visible before the write."
    : "";

  const baseEvidence = hasMutatingHelperRisk
    ? `${buildContextAwareWriteEvidence(file, deepContext)}\n${getMutatingHelperEvidence(file.content)}`
    : buildContextAwareWriteEvidence(file, deepContext);

  return [
    {
      status: "found",
      patternId: "P07-V2",
      line: hasMutatingHelperRisk
        ? findMutatingHelperRiskLine(file.content)
        : findRiskLineWithContext(file, deepContext),
      confidence: hasMutatingHelperRisk
        ? "high"
        : inferConfidence(file.content),
      evidence: buildValidationHelperContextEvidence(
        file,
        validationNote.length > 0
          ? `${baseEvidence}\n${validationNote.trim()}`
          : baseEvidence,
        deepContext,
      ),
    },
  ];
}

function getP07CandidateSourceFile(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): SourceFile | null {
  const sharedSourceFile = deepContext?.getSourceFileForPath(file.path) ?? null;

  if (sharedSourceFile) {
    return sharedSourceFile;
  }

  const astProject = createAstProjectFromFiles([file], {
    rootDir: "/virtual/p07-candidate",
  });

  return getSourceFile(astProject, file.path);
}

function isP07RequestInputCall(call: CallExpression): boolean {
  const callName = call.getExpression().getText();

  return /^(?:req|request)\.(?:json|formData|text|arrayBuffer)$/.test(callName);
}

function isKnownNonStorageCreateCall(callName: string): boolean {
  return (
    callName === "openai.chat.completions.create" ||
    callName === "openai.responses.create" ||
    callName === "groq.chat.completions.create" ||
    callName === "anthropic.messages.create"
  );
}

function isP07DirectWriteCall(call: CallExpression): boolean {
  const callName = call.getExpression().getText();

  if (isKnownNonStorageCreateCall(callName)) {
    return false;
  }

  if (
    /\.(?:insert|create|createMany|update|updateMany|upsert|delete|deleteMany)$/.test(
      callName,
    )
  ) {
    return true;
  }

  return /^(?:createRecord|updateRecord|deleteRecord|upsertRecord|insertRecord)$/.test(
    callName,
  );
}

function getRiskyResolvedHelperNames(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): Set<string> {
  return new Set(
    resolveCalledHelperContexts(file, deepContext)
      .filter(
        (helper) =>
          helper.kind === BILLING_ACTION && helper.strength === "risky",
      )
      .map((helper) => helper.helperName),
  );
}

function isP07MutatingHelperCall(call: CallExpression): boolean {
  const callName = call.getExpression().getText();

  if (
    !/^(?:remove|delete|destroy|archive|revoke|disable|suspend)[A-Z][A-Za-z0-9_$]*$/.test(
      callName,
    )
  ) {
    return false;
  }

  return call
    .getArguments()
    .some((argument) =>
      /\b(?:body|input|parsed|data)\b/.test(argument.getText()),
    );
}

function findP07ExecutableEvidence(
  file: ClassifiedFile,
  deepContext?: AuditV2DeepAnalysisContext,
): {
  sourceFile: SourceFile | null;
  hasRequestInputCall: boolean;
  hasWriteCall: boolean;
  requestInputLines: number[];
  writeLines: number[];
} {
  const sourceFile = getP07CandidateSourceFile(file, deepContext);

  if (!sourceFile) {
    return {
      sourceFile: null,
      hasRequestInputCall: false,
      hasWriteCall: false,
      requestInputLines: [],
      writeLines: [],
    };
  }

  const riskyHelperNames = getRiskyResolvedHelperNames(file, deepContext);

  const requestInputLines: number[] = [];
  const writeLines: number[] = [];

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    if (isP07RequestInputCall(call)) {
      requestInputLines.push(call.getStartLineNumber());
    }

    const callName = call.getExpression().getText();

    if (
      isP07DirectWriteCall(call) ||
      isP07MutatingHelperCall(call) ||
      riskyHelperNames.has(callName)
    ) {
      writeLines.push(call.getStartLineNumber());
    }
  }

  return {
    sourceFile,
    hasRequestInputCall: requestInputLines.length > 0,
    hasWriteCall: writeLines.length > 0,
    requestInputLines,
    writeLines,
  };
}

function inferP07CandidateSourceType(
  finding: AuditV2DetectionResult,
): AuditCandidateSourceType {
  const evidence = finding.evidence ?? "";

  if (evidence.includes("AST/taint evidence")) {
    return "dataflow";
  }

  if (
    evidence.includes("Validation helper context") ||
    evidence.includes("Mutating helper call")
  ) {
    return "ast";
  }

  return "ast";
}

function hasP07VerifiedReachability(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  const evidence = finding.evidence ?? "";

  if (evidence.includes("AST/taint evidence")) {
    return true;
  }

  if (hasRequestControlledWriteEvidence(file.content)) {
    return true;
  }

  if (hasRequestBodyToMutatingHelper(file.content)) {
    return true;
  }

  if (hasRequestControlledHelperCall(file, deepContext)) {
    return true;
  }

  return false;
}

function buildP07DetectionCandidate(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
): AuditDetectionCandidate {
  return {
    patternId: "P07-V2",
    filePath: file.path,
    line: finding.line,
    signal:
      "Request-controlled input may reach a write operation without strong validation.",
    sourceType: inferP07CandidateSourceType(finding),
    metadata: {
      confidence: finding.confidence,
      detector: "write-validation-v2",
    },
  };
}

function verifyP07Candidate(
  file: ClassifiedFile,
  finding: AuditV2DetectionResult,
  deepContext?: AuditV2DeepAnalysisContext,
): boolean {
  const executableEvidence = findP07ExecutableEvidence(file, deepContext);

  const hasApplicableRole = isRelevantRole(file);
  const hasReachability = hasP07VerifiedReachability(
    file,
    finding,
    deepContext,
  );

  const contradictoryEvidence: string[] = [];

  if (isExplicitlyGuardedE2ERoute(file)) {
    contradictoryEvidence.push(
      "The route is explicitly protected by the E2E workspace guard.",
    );
  }

  const candidate = buildP07DetectionCandidate(file, finding);

  const decision = decideAuditCandidate(
    candidate,
    {
      checks: [
        createCandidateCheck(
          "runtime_context",
          executableEvidence.hasRequestInputCall &&
            executableEvidence.hasWriteCall
            ? VERIFIED_TEXT
            : UNVERIFIED_TEXT,
          executableEvidence.hasRequestInputCall &&
            executableEvidence.hasWriteCall
            ? `Executable request input call(s) were found on line(s) ${executableEvidence.requestInputLines.join(
                ", ",
              )}, followed by write/helper call evidence on line(s) ${executableEvidence.writeLines.join(
                ", ",
              )}.`
            : "The candidate was not backed by both an executable request-input call and an executable write/helper call.",
        ),
        createCandidateCheck(
          "source_type",
          executableEvidence.sourceFile ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          executableEvidence.sourceFile
            ? "The candidate was parsed as executable TypeScript or JavaScript AST."
            : "No executable AST source file was available.",
        ),
        createCandidateCheck(
          "call_identity",
          executableEvidence.hasWriteCall ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          executableEvidence.hasWriteCall
            ? "A recognized storage write or resolved risky helper call exists as an AST CallExpression."
            : "No recognized executable write or risky helper call was found.",
        ),
        createCandidateCheck(
          "file_role",
          hasApplicableRole ? VERIFIED_TEXT : "contradicted",
          hasApplicableRole
            ? `Applicable role detected: ${file.roles.join(", ")}.`
            : `P07 does not apply to roles: ${file.roles.join(", ")}.`,
        ),
        createCandidateCheck(
          "reachability",
          hasReachability ? VERIFIED_TEXT : UNVERIFIED_TEXT,
          hasReachability
            ? "Request-controlled data is connected to the write directly, through taint evidence, or through a resolved helper call."
            : "No verified request-input-to-write connection was established.",
        ),
      ],
      supportingEvidence: [...(finding.evidence ? [finding.evidence] : [])],
      contradictoryEvidence,
    },
    {
      requiredChecks: [
        "runtime_context",
        "source_type",
        "call_identity",
        "file_role",
        "reachability",
      ],
      allowManualReview: false,
      suppressOnContradiction: true,
      allowTextFallbackConfirmation: false,
    },
  );

  return isConfirmedCandidate(decision);
}

function applyP07CandidateVerification(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
  deepContext?: AuditV2DeepAnalysisContext,
): AuditV2DetectionResult[] {
  return findings.filter((finding) =>
    verifyP07Candidate(file, finding, deepContext),
  );
}

function findP07RequestBodyBinding(content: string): {
  name: string;
  line: number;
} | null {
  const lines = content.split(/\r?\n/);

  for (const [index, line] of lines.entries()) {
    const match = line.match(
      /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*await\s+(?:req|request)\.json\s*\(\s*\)/,
    );

    if (match?.[1]) {
      return {
        name: match[1],
        line: index + 1,
      };
    }
  }

  return null;
}

function findP07DirectWriteLine(content: string): number | null {
  const lines = content.split(/\r?\n/);

  const directWritePattern =
    /\b(?:prisma|db)\.[A-Za-z_$][\w$]*\.(?:create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(|\.(?:insert|update|upsert|delete|upload)\s*\(|\b(?:createRecord|updateRecord|deleteRecord|upsertRecord|insertRecord)\s*\(/;

  for (const [index, line] of lines.entries()) {
    if (!directWritePattern.test(line)) {
      continue;
    }

    const lineNumber = index + 1;

    if (isLineProductionReachable(content, lineNumber)) {
      return lineNumber;
    }
  }

  return null;
}

function hasP07ValidationOfBindingBeforeLine(
  content: string,
  bindingName: string,
  targetLine: number,
): boolean {
  const beforeTarget = content
    .split(/\r?\n/)
    .slice(0, Math.max(0, targetLine - 1))
    .join("\n");

  const escapedBinding = bindingName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const directSchemaValidation = new RegExp(
    String.raw`\.(?:parse|safeParse)\s*\(\s*${escapedBinding}\b`,
  );

  const namedValidation = new RegExp(
    String.raw`\b(?:validateInput|validateRequest|validateBody|validateFormData)\s*\(\s*${escapedBinding}\b`,
  );

  return (
    directSchemaValidation.test(beforeTarget) ||
    namedValidation.test(beforeTarget)
  );
}

function directWriteUsesP07Binding(
  content: string,
  bindingName: string,
  writeLine: number,
): boolean {
  const lines = content.split(/\r?\n/);

  const writeWindow = lines
    .slice(Math.max(0, writeLine - 1), writeLine + THRESHOLD_14)
    .join("\n");

  const escapedBinding = bindingName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  return new RegExp(String.raw`\b${escapedBinding}\b`).test(writeWindow);
}

function detectP07ValidationOrderingGap(
  file: ClassifiedFile,
): AuditV2DetectionResult[] {
  const binding = findP07RequestBodyBinding(file.content);

  if (!binding) {
    return [];
  }

  const writeLine = findP07DirectWriteLine(file.content);

  if (writeLine === null) {
    return [];
  }

  if (!directWriteUsesP07Binding(file.content, binding.name, writeLine)) {
    return [];
  }

  if (
    hasP07ValidationOfBindingBeforeLine(file.content, binding.name, writeLine)
  ) {
    return [];
  }

  const hasAnyValidationSignal = VALIDATION_SIGNALS.some((signal) =>
    file.content.includes(signal),
  );

  // This narrow recovery path exists to prevent validation elsewhere in
  // the file from disproving an unsafe direct write. Files with no
  // validation signal continue through the normal P07 analysis.
  if (!hasAnyValidationSignal) {
    return [];
  }

  return [
    {
      status: "found",
      patternId: "P07-V2",
      line: writeLine,
      confidence: "high",
      evidence: [
        `${file.path} writes request-controlled input before strong validation of that input.`,
        `Request binding: ${binding.name}.`,
        `Write line: ${writeLine}.`,
        "Validation evidence: validation is absent before this write, occurs after the write, or applies to unrelated input.",
      ].join("\n"),
    },
  ];
}

function filterP07ProductionReachableFindings(
  file: ClassifiedFile,
  findings: AuditV2DetectionResult[],
): AuditV2DetectionResult[] {
  return findings.filter((finding) =>
    isLineProductionReachable(file.content, finding.line),
  );
}

export const writeValidationV2Detector: AuditV2PatternDetector = {
  patternId: "P07-V2",

  detect(
    file: ClassifiedFile,
    _projectFiles?: ClassifiedFile[],
    deepContext?: AuditV2DeepAnalysisContext,
  ): AuditV2DetectionResult[] {
    if (file.content.trim().length === 0) return [];
    if (!isRelevantRole(file)) return [];

    const orderingFindings = detectP07ValidationOrderingGap(file);

    if (orderingFindings.length > 0) {
      return filterP07ProductionReachableFindings(
        file,
        applyP07CandidateVerification(file, orderingFindings, deepContext),
      );
    }

    if (deepContext) {
      const astFindings = detectWithAstTaint(file, deepContext);

      if (astFindings.length > 0) {
        return filterP07ProductionReachableFindings(
          file,
          applyP07CandidateVerification(file, astFindings, deepContext),
        );
      }

      const fastFindings = detectWithFastSignals(file, deepContext);

      return filterP07ProductionReachableFindings(
        file,
        applyP07CandidateVerification(file, fastFindings, deepContext),
      );
    }

    const fastFindings = detectWithFastSignals(file, deepContext);

    return filterP07ProductionReachableFindings(
      file,
      applyP07CandidateVerification(file, fastFindings, deepContext),
    );
  },
};
