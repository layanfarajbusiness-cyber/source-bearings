import {
  Node,
  SyntaxKind,
  type CallExpression,
  type IfStatement,
  type SourceFile,
} from "ts-morph";
const CUSTOM_VALIDATE_CALL_ID = "custom_validate_call";
const SCHEMA_SAFE_PARSE_ID = "schema_safe_parse";
const MIME_TYPE_CHECK_ID = "mime_type_check";
const SCHEMA_PARSE_ID = "schema_parse";
const ZOD_SCHEMA_ID = "zod_schema";
const YUP_SCHEMA_ID = "yup_schema";
const JOI_SCHEMA_ID = "joi_schema";
const TYPE_CHECK_ID = "type_check";
const SIZE_CHECK_ID = "size_check";

const FILE_UPLOAD_TEXT = "file_upload";
const ALLOWLIST_CHECK = "allowlist_check";

export type ValidationKind =
  | "schema_parse"
  | "schema_safe_parse"
  | "custom_validate_call"
  | "zod_schema"
  | "yup_schema"
  | "joi_schema"
  | "type_check"
  | "size_check"
  | "mime_type_check"
  | "allowlist_check"
  | "unknown";

export type ValidationTarget =
  | "request_body"
  | "form_data"
  | "file_upload"
  | "query_params"
  | "route_params"
  | "unknown";

export type ValidationStrength = "none" | "weak" | "medium" | "strong";

export type ValidationSignal = {
  kind: ValidationKind;
  target: ValidationTarget;
  line: number;
  text: string;
  confidence: "low" | "medium" | "high";
};

export type ValidationGuard = {
  target: ValidationTarget;
  strength: ValidationStrength;
  line: number;
  text: string;
  confidence: "low" | "medium" | "high";
  reason: string;
};

export type ValidationModelAnalysisResult = {
  filePath: string;
  signals: ValidationSignal[];
  guards: ValidationGuard[];
  hasValidationSignal: boolean;
  hasStrongValidation: boolean;
  strongestValidation: ValidationStrength;
};

const SCHEMA_PARSE_PATTERNS = [/\.parse\s*\(/];

const SCHEMA_SAFE_PARSE_PATTERNS = [/\.safeParse\s*\(/];

const CUSTOM_VALIDATE_PATTERNS = [
  /\bvalidate\s*\(/,
  /\bvalidateInput\s*\(/,
  /\bvalidateRequest\s*\(/,
  /\bvalidateBody\s*\(/,
  /\bvalidateFormData\s*\(/,
  /\bvalidateFile\s*\(/,
];

const ZOD_SCHEMA_PATTERNS = [
  /\bz\.object\s*\(/,
  /\bz\.string\s*\(/,
  /\bz\.number\s*\(/,
  /\bz\.boolean\s*\(/,
];

const YUP_SCHEMA_PATTERNS = [
  /\byup\.object\s*\(/,
  /\byup\.string\s*\(/,
  /\byup\.number\s*\(/,
];

const JOI_SCHEMA_PATTERNS = [
  /\bJoi\.object\s*\(/,
  /\bJoi\.string\s*\(/,
  /\bJoi\.number\s*\(/,
];

const TYPE_CHECK_PATTERNS = [
  /typeof\s+[a-zA-Z0-9_$.]+\s*={2,3}\s*['"](string|number|boolean)['"]/,
  /Array\.isArray\s*\(/,
  /instanceof\s+File/,
];

const SIZE_CHECK_PATTERNS = [
  /\bfile\.size\b/,
  /\bmaxSize\b/,
  /\bmaxFileSize\b/,
  /\bMAX_FILE_SIZE\b/,
  /\bMAX_UPLOAD_SIZE\b/,
  /\bbyteLength\b/,
  /\bcontent-length\b/i,
];

const MIME_TYPE_PATTERNS = [
  /\bfile\.type\b/,
  /\bfile\.mimetype\b/,
  /\bmimetype\b/,
  /\.type\.startsWith\s*\(/,
  /\bfileTypeFromBuffer\s*\(/,
  /\bimage\/jpeg\b/,
  /\bimage\/png\b/,
  /\bimage\/webp\b/,
  /\bapplication\/pdf\b/,
];

const ALLOWLIST_PATTERNS = [
  /\ballowedTypes\b/,
  /\ballowedMimeTypes\b/,
  /\bALLOWED_TYPES\b/,
  /\bincludes\s*\(/,
  /\.has\s*\(/,
];

export function analyzeValidationModel(
  sourceFile: SourceFile,
  input: { filePath: string },
): ValidationModelAnalysisResult {
  const signals = collectValidationSignals(sourceFile);
  const guards = collectValidationGuards(sourceFile, signals);
  const strongestValidation = getStrongestValidation(guards);

  return {
    filePath: input.filePath,
    signals,
    guards,
    hasValidationSignal: signals.length > 0,
    hasStrongValidation: strongestValidation === "strong",
    strongestValidation,
  };
}

export function collectValidationSignals(
  sourceFile: SourceFile,
): ValidationSignal[] {
  const signals: ValidationSignal[] = [];

  for (const call of sourceFile.getDescendantsOfKind(
    SyntaxKind.CallExpression,
  )) {
    const signal = inferValidationSignalFromCall(call);

    if (signal) {
      signals.push(signal);
    }
  }

  for (const ifStatement of sourceFile.getDescendantsOfKind(
    SyntaxKind.IfStatement,
  )) {
    const signal = inferValidationSignalFromIfStatement(ifStatement);

    if (signal) {
      signals.push(signal);
    }
  }

  return dedupeSignals(signals).sort((a, b) => a.line - b.line);
}

export function collectValidationGuards(
  sourceFile: SourceFile,
  signals: ValidationSignal[] = collectValidationSignals(sourceFile),
): ValidationGuard[] {
  const guards: ValidationGuard[] = [];

  for (const signal of signals) {
    guards.push(signalToGuard(signal));
  }

  const fileUploadGuard = inferCombinedFileUploadGuard(signals);

  if (fileUploadGuard) {
    guards.push(fileUploadGuard);
  }

  return dedupeGuards(guards).sort((a, b) => a.line - b.line);
}

export function hasValidationBeforeLine(
  sourceFile: SourceFile,
  line: number,
  target: ValidationTarget = "unknown",
): boolean {
  return collectValidationGuards(sourceFile).some((guard) => {
    const targetMatches = target === "unknown" || guard.target === target;

    return targetMatches && guard.line < line && guard.strength !== "none";
  });
}

export function hasStrongValidationBeforeLine(
  sourceFile: SourceFile,
  line: number,
  target: ValidationTarget = "unknown",
): boolean {
  return collectValidationGuards(sourceFile).some((guard) => {
    const targetMatches = target === "unknown" || guard.target === target;

    return targetMatches && guard.line < line && guard.strength === "strong";
  });
}

export function getStrongestValidation(
  guards: ValidationGuard[],
): ValidationStrength {
  const score: Record<ValidationStrength, number> = {
    none: 0,
    weak: 1,
    medium: 2,
    strong: 3,
  };

  return guards.reduce<ValidationStrength>((best, guard) => {
    return score[guard.strength] > score[best] ? guard.strength : best;
  }, "none");
}

export function inferValidationTarget(text: string): ValidationTarget {
  if (
    /\bfile\b/.test(text) ||
    /\bupload\b/i.test(text) ||
    /\bmimetype\b/.test(text) ||
    /\bfile\.type\b/.test(text) ||
    /\bfile\.size\b/.test(text)
  ) {
    return FILE_UPLOAD_TEXT;
  }

  if (/\bformData\b/.test(text) || /\bFormData\b/.test(text)) {
    return "form_data";
  }

  if (/\bsearchParams\b/.test(text) || /\bquery\b/.test(text)) {
    return "query_params";
  }

  if (/\bparams\b/.test(text)) {
    return "route_params";
  }

  if (
    /\bbody\b/.test(text) ||
    /\brequest\.json\b/.test(text) ||
    /\breq\.body\b/.test(text)
  ) {
    return "request_body";
  }

  return "unknown";
}

function inferValidationSignalFromCall(
  call: CallExpression,
): ValidationSignal | null {
  const callText = call.getText();
  const callName = call.getExpression().getText();

  if (matchesAny(callText, SCHEMA_SAFE_PARSE_PATTERNS)) {
    return {
      kind: SCHEMA_SAFE_PARSE_ID,
      target: inferValidationTarget(callText),
      line: call.getStartLineNumber(),
      text: callText,
      confidence: "high",
    };
  }

  if (matchesAny(callText, SCHEMA_PARSE_PATTERNS)) {
    return {
      kind: SCHEMA_PARSE_ID,
      target: inferValidationTarget(callText),
      line: call.getStartLineNumber(),
      text: callText,
      confidence: "high",
    };
  }

  if (
    callName === "validate" ||
    callName === "validateInput" ||
    callName === "validateRequest" ||
    callName === "validateBody" ||
    callName === "validateFormData" ||
    callName === "validateFile" ||
    matchesAny(callText, CUSTOM_VALIDATE_PATTERNS)
  ) {
    return {
      kind: CUSTOM_VALIDATE_CALL_ID,
      target: inferValidationTarget(callText),
      line: call.getStartLineNumber(),
      text: callText,
      confidence: "medium",
    };
  }

  if (matchesAny(callText, ZOD_SCHEMA_PATTERNS)) {
    return {
      kind: ZOD_SCHEMA_ID,
      target: inferValidationTarget(callText),
      line: call.getStartLineNumber(),
      text: callText,
      confidence: "medium",
    };
  }

  if (matchesAny(callText, YUP_SCHEMA_PATTERNS)) {
    return {
      kind: YUP_SCHEMA_ID,
      target: inferValidationTarget(callText),
      line: call.getStartLineNumber(),
      text: callText,
      confidence: "medium",
    };
  }

  if (matchesAny(callText, JOI_SCHEMA_PATTERNS)) {
    return {
      kind: JOI_SCHEMA_ID,
      target: inferValidationTarget(callText),
      line: call.getStartLineNumber(),
      text: callText,
      confidence: "medium",
    };
  }

  if (matchesAny(callText, ALLOWLIST_PATTERNS)) {
    return {
      kind: ALLOWLIST_CHECK,
      target: inferValidationTarget(callText),
      line: call.getStartLineNumber(),
      text: callText,
      confidence: "medium",
    };
  }

  return null;
}

function inferValidationSignalFromIfStatement(
  ifStatement: IfStatement,
): ValidationSignal | null {
  const text = ifStatement.getText();
  const expressionText = ifStatement.getExpression().getText();

  if (matchesAny(text, SIZE_CHECK_PATTERNS)) {
    return {
      kind: SIZE_CHECK_ID,
      target: FILE_UPLOAD_TEXT,
      line: ifStatement.getStartLineNumber(),
      text,
      confidence: "high",
    };
  }

  if (matchesAny(text, MIME_TYPE_PATTERNS)) {
    return {
      kind: MIME_TYPE_CHECK_ID,
      target: FILE_UPLOAD_TEXT,
      line: ifStatement.getStartLineNumber(),
      text,
      confidence: "high",
    };
  }

  if (matchesAny(expressionText, TYPE_CHECK_PATTERNS)) {
    return {
      kind: TYPE_CHECK_ID,
      target: inferValidationTarget(expressionText),
      line: ifStatement.getStartLineNumber(),
      text,
      confidence: "medium",
    };
  }

  if (matchesAny(text, ALLOWLIST_PATTERNS)) {
    return {
      kind: ALLOWLIST_CHECK,
      target: inferValidationTarget(text),
      line: ifStatement.getStartLineNumber(),
      text,
      confidence: "medium",
    };
  }

  return null;
}

function signalToGuard(signal: ValidationSignal): ValidationGuard {
  switch (signal.kind) {
    case SCHEMA_PARSE_ID:
    case SCHEMA_SAFE_PARSE_ID:
      return {
        target: signal.target,
        strength: "strong",
        line: signal.line,
        text: signal.text,
        confidence: signal.confidence,
        reason: `${signal.kind} provides strong schema validation when applied before risky operations.`,
      };

    case CUSTOM_VALIDATE_CALL_ID:
      return {
        target: signal.target,
        strength: "medium",
        line: signal.line,
        text: signal.text,
        confidence: signal.confidence,
        reason:
          "A custom validation helper is present, but its strictness cannot be proven by this model.",
      };

    case ZOD_SCHEMA_ID:
    case YUP_SCHEMA_ID:
    case JOI_SCHEMA_ID:
      return {
        target: signal.target,
        strength: "weak",
        line: signal.line,
        text: signal.text,
        confidence: signal.confidence,
        reason:
          "A schema is defined, but this model must also see parse/safeParse to treat it as strong validation.",
      };

    case TYPE_CHECK_ID:
    case ALLOWLIST_CHECK:
      return {
        target: signal.target,
        strength: "medium",
        line: signal.line,
        text: signal.text,
        confidence: signal.confidence,
        reason: "A targeted validation check is present.",
      };

    case SIZE_CHECK_ID:
    case MIME_TYPE_CHECK_ID:
      return {
        target: signal.target,
        strength: "medium",
        line: signal.line,
        text: signal.text,
        confidence: signal.confidence,
        reason: "One required upload validation layer is present.",
      };

    default:
      return {
        target: signal.target,
        strength: "weak",
        line: signal.line,
        text: signal.text,
        confidence: "low",
        reason: "A possible validation signal is present.",
      };
  }
}

function inferCombinedFileUploadGuard(
  signals: ValidationSignal[],
): ValidationGuard | null {
  const uploadSignals = signals.filter(
    (signal) => signal.target === FILE_UPLOAD_TEXT,
  );

  const typeSignal = uploadSignals.find(
    (signal) =>
      signal.kind === MIME_TYPE_CHECK_ID || signal.kind === ALLOWLIST_CHECK,
  );

  const sizeSignal = uploadSignals.find(
    (signal) => signal.kind === SIZE_CHECK_ID,
  );

  if (!typeSignal || !sizeSignal) {
    return null;
  }

  return {
    target: FILE_UPLOAD_TEXT,
    strength: "strong",
    line: Math.max(typeSignal.line, sizeSignal.line),
    text: `${typeSignal.text}\n${sizeSignal.text}`,
    confidence: "high",
    reason:
      "Both file type validation and file size validation are visible before upload handling.",
  };
}

function dedupeSignals(signals: ValidationSignal[]): ValidationSignal[] {
  const seen = new Set<string>();
  const deduped: ValidationSignal[] = [];

  for (const signal of signals) {
    const key = `${signal.kind}:${signal.target}:${signal.line}:${signal.text}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(signal);
  }

  return deduped;
}

function dedupeGuards(guards: ValidationGuard[]): ValidationGuard[] {
  const seen = new Set<string>();
  const deduped: ValidationGuard[] = [];

  for (const guard of guards) {
    const key = `${guard.target}:${guard.strength}:${guard.line}:${guard.text}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    deduped.push(guard);
  }

  return deduped;
}

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(text));
}
