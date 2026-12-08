/**
 * Correlation and timing.
 *
 * Not distributed tracing in the OpenTelemetry sense — there is no collector to
 * send spans to, and adding one is a deployment decision this phase has not
 * made. What the system actually needs is the thing every incident starts with:
 * given one correlation id, find every log line and every metric that belongs
 * to the same piece of work, including the part that happened in the worker an
 * hour later.
 *
 * So a span here is a correlation id, a name, a duration and an outcome. It
 * writes to the logger and the metrics registry that already exist rather than
 * to a third destination.
 *
 * The correlation id crosses the process boundary through the job payload,
 * which is why `childCorrelationId` exists: a job enqueued by a request keeps
 * the request's id as its root, so the whole causal chain is one search.
 */
import { randomUUID } from "node:crypto";

import type { Logger } from "../logging/logger";
import type { MetricsRegistry } from "../metrics/metrics";

/** Bounded so an attacker-supplied header cannot fill the log with one field. */
const MAX_CORRELATION_LENGTH = 100;

/** Correlation ids appear in logs and URLs, so the alphabet is deliberately narrow. */
const SAFE_CORRELATION = /^[A-Za-z0-9_.:-]+$/;

/**
 * Accepts an inbound correlation id, or mints one.
 *
 * An inbound id is caller-controlled, so it is validated rather than trusted: a
 * newline in a correlation id is a forged log line, and an unbounded one is a
 * cheap way to bloat every record of a request.
 */
export function resolveCorrelationId(inbound: unknown, prefix = "req"): string {
  const candidate = typeof inbound === "string" ? inbound.trim() : "";

  if (
    candidate.length > 0 &&
    candidate.length <= MAX_CORRELATION_LENGTH &&
    SAFE_CORRELATION.test(candidate)
  ) {
    return candidate;
  }

  return `${prefix}-${randomUUID()}`;
}

/**
 * A correlation id for work spawned by other work.
 *
 * Keeps the root visible so one search finds the request and every job it
 * caused, and appends a suffix so the two are still distinguishable.
 */
export function childCorrelationId(parent: string, suffix: string): string {
  const child = `${parent}/${suffix}`;
  return child.length <= MAX_CORRELATION_LENGTH ? child : parent;
}

export type SpanOutcome = "ok" | "error";

export interface Span {
  readonly correlationId: string;
  readonly name: string;
  /** Records a stage transition within the span, for long-running jobs. */
  stage(name: string, fields?: Record<string, unknown>): void;
  end(outcome: SpanOutcome, fields?: Record<string, unknown>): void;
}

export interface Tracer {
  startSpan(name: string, input?: StartSpanInput): Span;
  /**
   * Runs `work` inside a span, ending it either way.
   *
   * The failure path is the reason to prefer this over `startSpan`: a span
   * ended only on success turns an error into a metric that simply never
   * arrives, which reads as "no traffic" rather than "everything is failing".
   */
  inSpan<T>(name: string, work: (span: Span) => Promise<T>, input?: StartSpanInput): Promise<T>;
}

export interface StartSpanInput {
  readonly correlationId?: string;
  /** The histogram this span's duration is observed into, when there is one. */
  readonly durationMetric?: string;
  readonly labels?: Record<string, string>;
  readonly fields?: Record<string, unknown>;
}

export interface CreateTracerInput {
  readonly logger: Logger;
  readonly metrics?: MetricsRegistry;
  /** Injectable so a test can assert on a duration. */
  readonly now?: () => number;
}

export function createTracer(input: CreateTracerInput): Tracer {
  const { logger, metrics, now = () => Date.now() } = input;

  function startSpan(name: string, spanInput: StartSpanInput = {}): Span {
    const correlationId = resolveCorrelationId(spanInput.correlationId, "span");
    const startedAt = now();
    const spanLogger = logger.child({ correlationId, span: name });
    let ended = false;

    spanLogger.debug("span_started", spanInput.fields ?? {});

    return {
      correlationId,
      name,

      stage(stageName, fields = {}) {
        // Stages are how a long job reports progress without inventing a second
        // mechanism: the same correlation id, one line per transition.
        spanLogger.info("span_stage", { stage: stageName, ...fields });
      },

      end(outcome, fields = {}) {
        // Ending twice would double-count the duration histogram, which is
        // worse than losing the second call: a bimodal latency graph sends an
        // operator looking for a cause that does not exist.
        if (ended) return;
        ended = true;

        const durationSeconds = Math.max(0, now() - startedAt) / 1000;

        if (metrics && spanInput.durationMetric) {
          metrics.observe(spanInput.durationMetric, durationSeconds, {
            ...(spanInput.labels ?? {}),
            outcome,
          });
        }

        const write = outcome === "ok" ? spanLogger.info : spanLogger.warn;
        write("span_ended", { outcome, durationSeconds, ...fields });
      },
    };
  }

  return {
    startSpan,

    async inSpan(name, work, spanInput = {}) {
      const span = startSpan(name, spanInput);

      try {
        const result = await work(span);
        span.end("ok");
        return result;
      } catch (error: unknown) {
        span.end("error", {
          errorName: error instanceof Error ? error.name : "unknown",
        });
        throw error;
      }
    },
  };
}
