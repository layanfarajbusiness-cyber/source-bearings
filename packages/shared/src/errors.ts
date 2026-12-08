export type ProcliErrorCode =
  | "UNKNOWN_ERROR"
  | "INVALID_ARGUMENTS"
  | "INVALID_CONFIG"
  | "PROJECT_ACCESS_ERROR"
  | "FILE_READ_ERROR"
  | "FILE_WRITE_ERROR"
  | "PARSER_ERROR"
  | "RULE_ERROR"
  | "INTERNAL_ERROR";

export type ProcliErrorOptions = {
  code: ProcliErrorCode;
  message: string;
  cause?: unknown;
  details?: Record<string, unknown>;
};

export class ProcliError extends Error {
  readonly code: ProcliErrorCode;
  readonly details?: Record<string, unknown>;
  readonly cause?: unknown;

  constructor(options: ProcliErrorOptions) {
    super(options.message);

    this.name = "ProcliError";
    this.code = options.code;
    this.details = options.details;
    this.cause = options.cause;
  }
}

export function createProcliError(options: ProcliErrorOptions): ProcliError {
  return new ProcliError(options);
}

export function isProcliError(error: unknown): error is ProcliError {
  return error instanceof ProcliError;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === "string") {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function getErrorCode(error: unknown): string | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof (error as { code?: unknown }).code === "string"
  ) {
    return (error as { code: string }).code;
  }

  return undefined;
}

export function getErrorStack(error: unknown): string | undefined {
  if (error instanceof Error) {
    return error.stack;
  }

  return undefined;
}

export function normalizeError(
  error: unknown,
  fallbackCode: ProcliErrorCode = "UNKNOWN_ERROR",
): ProcliError {
  if (isProcliError(error)) {
    return error;
  }

  return new ProcliError({
    code: fallbackCode,
    message: getErrorMessage(error),
    cause: error,
  });
}

export function invalidArguments(
  message: string,
  details?: Record<string, unknown>,
): ProcliError {
  return new ProcliError({
    code: "INVALID_ARGUMENTS",
    message,
    details,
  });
}

export function invalidConfig(
  message: string,
  details?: Record<string, unknown>,
): ProcliError {
  return new ProcliError({
    code: "INVALID_CONFIG",
    message,
    details,
  });
}

export function projectAccessError(
  message: string,
  details?: Record<string, unknown>,
): ProcliError {
  return new ProcliError({
    code: "PROJECT_ACCESS_ERROR",
    message,
    details,
  });
}

export function fileReadError(input: {
  path: string;
  cause?: unknown;
  message?: string;
}): ProcliError {
  return new ProcliError({
    code: "FILE_READ_ERROR",
    message:
      input.message ??
      `Could not read file: ${input.path}. ${getErrorMessage(input.cause)}`,
    cause: input.cause,
    details: {
      path: input.path,
    },
  });
}

export function fileWriteError(input: {
  path: string;
  cause?: unknown;
  message?: string;
}): ProcliError {
  return new ProcliError({
    code: "FILE_WRITE_ERROR",
    message:
      input.message ??
      `Could not write file: ${input.path}. ${getErrorMessage(input.cause)}`,
    cause: input.cause,
    details: {
      path: input.path,
    },
  });
}

export function parserError(input: {
  path: string;
  cause?: unknown;
  message?: string;
}): ProcliError {
  return new ProcliError({
    code: "PARSER_ERROR",
    message:
      input.message ??
      `Could not parse file: ${input.path}. ${getErrorMessage(input.cause)}`,
    cause: input.cause,
    details: {
      path: input.path,
    },
  });
}

export function ruleError(input: {
  ruleId: string;
  cause?: unknown;
  message?: string;
}): ProcliError {
  return new ProcliError({
    code: "RULE_ERROR",
    message:
      input.message ??
      `Quality rule failed: ${input.ruleId}. ${getErrorMessage(input.cause)}`,
    cause: input.cause,
    details: {
      ruleId: input.ruleId,
    },
  });
}

export function internalError(
  message: string,
  cause?: unknown,
  details?: Record<string, unknown>,
): ProcliError {
  return new ProcliError({
    code: "INTERNAL_ERROR",
    message,
    cause,
    details,
  });
}

export function formatErrorForTerminal(error: unknown): string {
  const normalized = normalizeError(error);

  const lines = [
    `${normalized.code}: ${normalized.message}`,
  ];

  if (normalized.details && Object.keys(normalized.details).length > 0) {
    lines.push(`Details: ${JSON.stringify(normalized.details, null, 2)}`);
  }

  return lines.join("\n");
}
