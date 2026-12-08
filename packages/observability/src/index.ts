/**
 * Observability: structured logging, metrics, correlation and audit policy.
 *
 * Every export here is process-local and dependency-free by design. Shipping a
 * vendor agent or a collector client is a deployment decision, and this phase
 * has not made one — what it has done is give the API and the worker a single
 * place where a log field is checked before it is written and a measurement is
 * checked before it becomes a time series.
 */
export {
  createLogger,
  isForbiddenField,
  REDACTED,
  type CreateLoggerInput,
  type LogContext,
  type LogFields,
  type LogLevel,
  type Logger,
} from "./logging/logger";

export {
  createMetricsRegistry,
  statusClass,
  DEFAULT_LATENCY_BUCKETS,
  METRIC_DEFINITIONS,
  type HistogramSnapshot,
  type MetricKind,
  type MetricLabels,
  type MetricSample,
  type MetricsRegistry,
} from "./metrics/metrics";

export {
  childCorrelationId,
  createTracer,
  resolveCorrelationId,
  type CreateTracerInput,
  type Span,
  type SpanOutcome,
  type StartSpanInput,
  type Tracer,
} from "./tracing/tracer";

export {
  applyAuditPolicy,
  enforceAuditPolicy,
  IncompleteAuditEntryError,
  REQUIRED_AUDIT_FIELDS,
  type AuditPolicyResult,
  type RequiredAuditField,
} from "./audit-trail/audit-trail";

export {
  startStartupDiagnosticServer,
  type StartupDiagnosticServerInput,
} from "./diagnostics/startup-server";
