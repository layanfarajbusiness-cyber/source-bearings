import {
  ProcliError,
  type ProcliErrorCode,
  getErrorMessage,
} from "@procli/shared/errors";

const QUALITY_RULE_REGISTRY_INVALID_MESSAGE = "QUALITY_RULE_REGISTRY_INVALID";
const QUALITY_UNSUPPORTED_PROJECT_TEXT = "QUALITY_UNSUPPORTED_PROJECT";
const QUALITY_BASELINE_INVALID_MESSAGE = "QUALITY_BASELINE_INVALID";
const QUALITY_CONFIG_INVALID_MESSAGE = "QUALITY_CONFIG_INVALID";
const QUALITY_OUTPUT_FAILED_MESSAGE = "QUALITY_OUTPUT_FAILED";
const QUALITY_SCAN_FAILED_MESSAGE = "QUALITY_SCAN_FAILED";
const QUALITY_RULE_FAILED_MESSAGE = "QUALITY_RULE_FAILED";

export type QualityErrorCode =
  | ProcliErrorCode
  | "QUALITY_SCAN_FAILED"
  | "QUALITY_CONFIG_INVALID"
  | "QUALITY_RULE_REGISTRY_INVALID"
  | "QUALITY_RULE_FAILED"
  | "QUALITY_BASELINE_INVALID"
  | "QUALITY_OUTPUT_FAILED"
  | "QUALITY_UNSUPPORTED_PROJECT";

export type QualityErrorOptions = {
  code: QualityErrorCode;
  message: string;
  cause?: unknown;
  details?: Record<string, unknown>;
};

export class QualityError extends ProcliError {
  readonly qualityCode: QualityErrorCode;

  constructor(options: QualityErrorOptions) {
    super({
      code: toSharedErrorCode(options.code),
      message: options.message,
      cause: options.cause,
      details: {
        ...options.details,
        qualityCode: options.code,
      },
    });

    this.name = "QualityError";
    this.qualityCode = options.code;
  }
}

export function isQualityError(error: unknown): error is QualityError {
  return error instanceof QualityError;
}

export function createQualityError(options: QualityErrorOptions): QualityError {
  return new QualityError(options);
}

export function qualityScanFailed(input: {
  message?: string;
  cause?: unknown;
  details?: Record<string, unknown>;
} = {}): QualityError {
  return new QualityError({
    code: QUALITY_SCAN_FAILED_MESSAGE,
    message: input.message ?? "The quality scan failed.",
    cause: input.cause,
    details: input.details,
  });
}

export function qualityConfigInvalid(input: {
  errors: string[];
  configPath?: string;
}): QualityError {
  return new QualityError({
    code: QUALITY_CONFIG_INVALID_MESSAGE,
    message: "The procli quality configuration is invalid.",
    details: {
      configPath: input.configPath,
      errors: input.errors,
    },
  });
}

export function qualityRuleRegistryInvalid(input: {
  errors: string[];
}): QualityError {
  return new QualityError({
    code: QUALITY_RULE_REGISTRY_INVALID_MESSAGE,
    message: "The procli quality rule registry is invalid.",
    details: {
      errors: input.errors,
    },
  });
}

export function qualityRuleFailed(input: {
  ruleId: string;
  cause?: unknown;
  filePath?: string;
}): QualityError {
  return new QualityError({
    code: QUALITY_RULE_FAILED_MESSAGE,
    message: `Quality rule failed: ${input.ruleId}. ${getErrorMessage(input.cause)}`,
    cause: input.cause,
    details: {
      ruleId: input.ruleId,
      filePath: input.filePath,
    },
  });
}

export function qualityBaselineInvalid(input: {
  path: string;
  cause?: unknown;
}): QualityError {
  return new QualityError({
    code: QUALITY_BASELINE_INVALID_MESSAGE,
    message: `The quality baseline is invalid: ${input.path}. ${getErrorMessage(
      input.cause,
    )}`,
    cause: input.cause,
    details: {
      path: input.path,
    },
  });
}

export function qualityOutputFailed(input: {
  outputPath?: string;
  format?: string;
  cause?: unknown;
}): QualityError {
  return new QualityError({
    code: QUALITY_OUTPUT_FAILED_MESSAGE,
    message: `Could not write quality output. ${getErrorMessage(input.cause)}`,
    cause: input.cause,
    details: {
      outputPath: input.outputPath,
      format: input.format,
    },
  });
}

export function qualityUnsupportedProject(input: {
  rootPath: string;
  reason: string;
}): QualityError {
  return new QualityError({
    code: QUALITY_UNSUPPORTED_PROJECT_TEXT,
    message: `This project cannot be fully analyzed by procli quality: ${input.reason}`,
    details: {
      rootPath: input.rootPath,
      reason: input.reason,
    },
  });
}

export function normalizeQualityError(error: unknown): QualityError {
  if (isQualityError(error)) {
    return error;
  }

  if (error instanceof ProcliError) {
    return new QualityError({
      code: error.code,
      message: error.message,
      cause: error.cause,
      details: error.details,
    });
  }

  return qualityScanFailed({
    cause: error,
    message: getErrorMessage(error),
  });
}

export function formatQualityErrorForTerminal(error: unknown): string {
  const normalized = normalizeQualityError(error);

  const lines = [
    `${normalized.qualityCode}: ${normalized.message}`,
  ];

  const details = normalized.details;

  if (details && Object.keys(details).length > 0) {
    lines.push(`Details: ${JSON.stringify(details, null, 2)}`);
  }

  return lines.join("\n");
}

function toSharedErrorCode(code: QualityErrorCode): ProcliErrorCode {
  if (isSharedErrorCode(code)) {
    return code;
  }

  switch (code) {
    case QUALITY_CONFIG_INVALID_MESSAGE:
      return "INVALID_CONFIG";

    case QUALITY_RULE_FAILED_MESSAGE:
      return "RULE_ERROR";

    case QUALITY_BASELINE_INVALID_MESSAGE:
    case QUALITY_OUTPUT_FAILED_MESSAGE:
    case QUALITY_RULE_REGISTRY_INVALID_MESSAGE:
    case QUALITY_SCAN_FAILED_MESSAGE:
    case QUALITY_UNSUPPORTED_PROJECT_TEXT:
      return "INTERNAL_ERROR";

    default:
      return assertNeverQualityErrorCode(code);
  }
}

function isSharedErrorCode(code: QualityErrorCode): code is ProcliErrorCode {
  return [
    "UNKNOWN_ERROR",
    "INVALID_ARGUMENTS",
    "INVALID_CONFIG",
    "PROJECT_ACCESS_ERROR",
    "FILE_READ_ERROR",
    "FILE_WRITE_ERROR",
    "PARSER_ERROR",
    "RULE_ERROR",
    "INTERNAL_ERROR",
  ].includes(code);
}

function assertNeverQualityErrorCode(value: never): never {
  throw new Error(`Unsupported quality error code: ${String(value)}`);
}
