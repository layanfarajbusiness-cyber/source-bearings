const EXPENSIVE_ACTION_ABUSE_ID = "expensive_action_abuse";
const EXTERNAL_API_CALL_ID = "external_api_call";
const PAYMENT_ACTION_ID = "payment_action";
const DATABASE_READ_ID = "database_read";
const EMAIL_SEND_ID = "email_send";
const AI_PROMPT_ID = "ai_prompt";
const SMS_SEND_ID = "sms_send";

const ADMIN_DECISION = "admin_decision";
const ROLE_OR_PLAN_DECISION = "role_or_plan_decision";
const OWNERSHIP_LOOKUP = "ownership_lookup";
const DATABASE_WRITE = "database_write";
const FILE_UPLOAD_TEXT = "file_upload";
export type TaintSourceKind =
  | "request_json"
  | "req_body"
  | "route_params"
  | "search_params"
  | "form_data"
  | "headers"
  | "cookies"
  | "local_storage"
  | "unknown_user_input";

export type TaintSinkKind =
  | "admin_decision"
  | "role_or_plan_decision"
  | "database_read"
  | "database_write"
  | "ownership_lookup"
  | "ai_prompt"
  | "email_send"
  | "sms_send"
  | "payment_action"
  | "file_upload"
  | "external_api_call"
  | "raw_sql";

export type TaintRiskKind =
  | "client_trusted_role"
  | "idor"
  | "write_without_validation"
  | "prompt_injection"
  | "expensive_action_abuse"
  | "unsafe_upload"
  | "sensitive_data_exposure"
  | "unknown"
  | "sql_injection";

export type TaintConfidence = "low" | "medium" | "high";

export type TaintSeverity = "info" | "warning" | "high" | "critical";

export type TaintSource = {
  kind: TaintSourceKind;
  variableName: string;
  propertyPath: string[];
  filePath: string;
  line: number;
  text: string;
};

export type TaintPropagation = {
  fromVariable: string;
  toVariable: string;
  propertyPath: string[];
  filePath: string;
  line: number;
  text: string;
};

export type TaintSink = {
  kind: TaintSinkKind;
  variableName: string;
  propertyPath: string[];
  filePath: string;
  line: number;
  text: string;
};

export type TaintFlow = {
  source: TaintSource;
  propagations: TaintPropagation[];
  sink: TaintSink;
  riskKind: TaintRiskKind;
  severity: TaintSeverity;
  confidence: TaintConfidence;
  explanation: string;
};

export type TaintedValue = {
  variableName: string;
  propertyPath: string[];
  source: TaintSource;
  propagations: TaintPropagation[];
};

export type TaintAnalysisResult = {
  filePath: string;
  sources: TaintSource[];
  propagations: TaintPropagation[];
  sinks: TaintSink[];
  flows: TaintFlow[];
};

export const USER_INPUT_SOURCE_KINDS: readonly TaintSourceKind[] = [
  "request_json",
  "req_body",
  "route_params",
  "search_params",
  "form_data",
  "headers",
  "cookies",
  "local_storage",
  "unknown_user_input",
];

export const HIGH_RISK_SINK_KINDS: readonly TaintSinkKind[] = [
  ADMIN_DECISION,
  ROLE_OR_PLAN_DECISION,
  DATABASE_WRITE,
  OWNERSHIP_LOOKUP,
  PAYMENT_ACTION_ID,
  FILE_UPLOAD_TEXT,
  "raw_sql",
];

export function createTaintSource(input: {
  kind: TaintSourceKind;
  variableName: string;
  propertyPath?: string[];
  filePath: string;
  line: number;
  text: string;
}): TaintSource {
  return {
    kind: input.kind,
    variableName: input.variableName,
    propertyPath: input.propertyPath ?? [],
    filePath: input.filePath,
    line: input.line,
    text: input.text.trim(),
  };
}

export function createTaintPropagation(input: {
  fromVariable: string;
  toVariable: string;
  propertyPath?: string[];
  filePath: string;
  line: number;
  text: string;
}): TaintPropagation {
  return {
    fromVariable: input.fromVariable,
    toVariable: input.toVariable,
    propertyPath: input.propertyPath ?? [],
    filePath: input.filePath,
    line: input.line,
    text: input.text.trim(),
  };
}

export function createTaintSink(input: {
  kind: TaintSinkKind;
  variableName: string;
  propertyPath?: string[];
  filePath: string;
  line: number;
  text: string;
}): TaintSink {
  return {
    kind: input.kind,
    variableName: input.variableName,
    propertyPath: input.propertyPath ?? [],
    filePath: input.filePath,
    line: input.line,
    text: input.text.trim(),
  };
}

export function createTaintFlow(input: {
  source: TaintSource;
  propagations?: TaintPropagation[];
  sink: TaintSink;
  riskKind?: TaintRiskKind;
  severity?: TaintSeverity;
  confidence?: TaintConfidence;
  explanation?: string;
}): TaintFlow {
  const riskKind = input.riskKind ?? inferRiskKind(input.sink.kind);

  return {
    source: input.source,
    propagations: input.propagations ?? [],
    sink: input.sink,
    riskKind,
    severity: input.severity ?? inferSeverity(input.sink.kind),
    confidence: input.confidence ?? "high",
    explanation:
      input.explanation ??
      buildDefaultExplanation(input.source, input.sink, riskKind),
  };
}

export function createEmptyTaintAnalysisResult(
  filePath: string,
): TaintAnalysisResult {
  return {
    filePath,
    sources: [],
    propagations: [],
    sinks: [],
    flows: [],
  };
}

export function isHighRiskSink(kind: TaintSinkKind): boolean {
  return HIGH_RISK_SINK_KINDS.includes(kind);
}

export function isUserInputSource(kind: TaintSourceKind): boolean {
  return USER_INPUT_SOURCE_KINDS.includes(kind);
}

export function joinPropertyPath(propertyPath: string[]): string {
  return propertyPath.length === 0 ? "" : `.${propertyPath.join(".")}`;
}

export function formatTaintedVariable(value: {
  variableName: string;
  propertyPath: string[];
}): string {
  return `${value.variableName}${joinPropertyPath(value.propertyPath)}`;
}

export function inferRiskKind(sinkKind: TaintSinkKind): TaintRiskKind {
  switch (sinkKind) {
    case ADMIN_DECISION:
    case ROLE_OR_PLAN_DECISION:
      return "client_trusted_role";

    case DATABASE_READ_ID:
    case OWNERSHIP_LOOKUP:
      return "idor";

    case DATABASE_WRITE:
      return "write_without_validation";

    case "raw_sql":
      return "sql_injection";

    case AI_PROMPT_ID:
      return "prompt_injection";

    case EMAIL_SEND_ID:
    case SMS_SEND_ID:
    case EXTERNAL_API_CALL_ID:
      return EXPENSIVE_ACTION_ABUSE_ID;

    case FILE_UPLOAD_TEXT:
      return "unsafe_upload";

    case PAYMENT_ACTION_ID:
      return EXPENSIVE_ACTION_ABUSE_ID;

    default:
      return "unknown";
  }
}

export function inferSeverity(sinkKind: TaintSinkKind): TaintSeverity {
  switch (sinkKind) {
    case ADMIN_DECISION:
    case ROLE_OR_PLAN_DECISION:
    case PAYMENT_ACTION_ID:
      return "critical";

    case DATABASE_WRITE:
    case OWNERSHIP_LOOKUP:
    case FILE_UPLOAD_TEXT:
    case "raw_sql":
      return "high";

    case AI_PROMPT_ID:
    case EMAIL_SEND_ID:
    case SMS_SEND_ID:
    case EXTERNAL_API_CALL_ID:
      return "warning";

    case DATABASE_READ_ID:
      return "warning";

    default:
      return "info";
  }
}

function buildDefaultExplanation(
  source: TaintSource,
  sink: TaintSink,
  riskKind: TaintRiskKind,
): string {
  const sourceValue = formatTaintedVariable(source);
  const sinkValue = formatTaintedVariable(sink);

  return `User-controlled input ${sourceValue} flows into ${sink.kind} at ${sinkValue}. Risk: ${riskKind}.`;
}
