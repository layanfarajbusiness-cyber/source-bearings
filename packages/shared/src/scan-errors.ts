export type ScanErrorCode =
  | "REPOSITORY_NOT_FOUND"
  | "REPOSITORY_ACCESS_REVOKED"
  | "GITHUB_INSTALLATION_EXPIRED"
  | "BRANCH_NOT_FOUND"
  | "BRANCH_FETCH_FAILED"
  | "SCAN_PATH_NOT_FOUND"
  | "SCAN_PATH_TYPE_MISMATCH"
  | "UNSUPPORTED_FILE_TYPE"
  | "NO_SUPPORTED_FILES"
  | "REPOSITORY_FETCH_FAILED"
  | "REPOSITORY_TOO_LARGE"
  | "TOO_MANY_FILES"
  | "SOURCE_SIZE_LIMIT_EXCEEDED"
  | "FILE_TOO_LARGE"
  | "ARCHIVE_EXTRACTION_FAILED"
  | "DISK_LIMIT_EXCEEDED"
  | "MEMORY_LIMIT_EXCEEDED"
  | "SCAN_TIMEOUT"
  | "WORKER_TERMINATED"
  | "WORKER_HEARTBEAT_LOST"
  | "SCANNER_PROCESS_FAILED"
  | "SCANNER_OUTPUT_INVALID"
  | "RESULT_PERSISTENCE_FAILED"
  | "RATE_LIMITED"
  | "SCAN_CANCELLED"
  | "INTERNAL_SCAN_ERROR";

export type ScanStage =
  | "QUEUED"
  | "PREPARING"
  | "FETCHING_REPOSITORY"
  | "DISCOVERING_FILES"
  | "ANALYZING"
  | "AGGREGATING"
  | "SAVING_RESULTS"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "COMPLETED_WITH_WARNINGS";

export type ScanError = {
  code: ScanErrorCode;
  userMessage: string;
  technicalMessage?: string;
  stage: ScanStage;
  retryable: boolean;
  retryAfterSeconds?: number;
  correlationId: string;
  safeDetails?: Record<string, unknown>;
};

export class ProcliScanError extends Error {
  scanError: ScanError;
  statusCode: number;

  constructor(scanError: ScanError, statusCode = 500) {
    super(scanError.technicalMessage || scanError.userMessage);
    this.name = "ProcliScanError";
    this.scanError = scanError;
    this.statusCode = statusCode;
  }
}

export function createCorrelationId(prefix = "scan"): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function scanErrorResponse(error: ScanError): {
  error: {
    code: ScanErrorCode;
    message: string;
    retryable: boolean;
    retryAfterSeconds?: number;
    correlationId: string;
    details?: Record<string, unknown>;
  };
} {
  return {
    error: {
      code: error.code,
      message: error.userMessage,
      retryable: error.retryable,
      retryAfterSeconds: error.retryAfterSeconds,
      correlationId: error.correlationId,
      details: error.safeDetails,
    },
  };
}
