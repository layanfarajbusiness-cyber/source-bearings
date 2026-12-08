/**
 * Metrics.
 *
 * In-process counters, gauges and histograms with a snapshot a scrape endpoint
 * can render. No external client library: the set of things worth measuring
 * here is small and fixed, and a dependency that opens a network connection of
 * its own is a poor trade for that.
 *
 * The design constraint that shapes everything below is **cardinality**. A
 * metric labelled by tenant id has one time series per tenant, which is both an
 * unbounded memory cost and a disclosure — the metric names every customer to
 * anyone who can read a dashboard. So labels are restricted to a declared set
 * of low-cardinality names per metric, values are bounded, and a label that
 * would exceed the bound collapses to `other` rather than being dropped
 * silently or allowed through.
 *
 * Per-tenant questions belong in queries against the database, where the access
 * control already exists.
 */

export type MetricKind = "counter" | "gauge" | "histogram";

export interface MetricLabels {
  readonly [label: string]: string;
}

/** Beyond this many distinct label combinations, a metric collapses to `other`. */
const MAX_SERIES_PER_METRIC = 200;

export interface HistogramSnapshot {
  readonly count: number;
  readonly sum: number;
  /** Cumulative bucket counts, keyed by upper bound. */
  readonly buckets: Readonly<Record<string, number>>;
}

export interface MetricSample {
  readonly name: string;
  readonly kind: MetricKind;
  readonly labels: MetricLabels;
  readonly value?: number;
  readonly histogram?: HistogramSnapshot;
}

/** Latency buckets in seconds. Chosen to straddle the budgets §9 will set. */
export const DEFAULT_LATENCY_BUCKETS: readonly number[] = [
  0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60,
];

interface MetricDefinition {
  readonly name: string;
  readonly kind: MetricKind;
  readonly help: string;
  readonly labelNames: readonly string[];
  readonly buckets?: readonly number[];
}

function seriesKey(labels: MetricLabels, labelNames: readonly string[]): string {
  return labelNames.map((name) => `${name}=${labels[name] ?? ""}`).join("|");
}

/**
 * Restricts a label set to what the metric declared.
 *
 * An undeclared label is dropped rather than accepted: accepting it is how a
 * correlation id or a tenant id ends up as a label and the series count becomes
 * unbounded.
 */
function normalizeLabels(labels: MetricLabels, labelNames: readonly string[]): MetricLabels {
  const normalized: Record<string, string> = {};
  for (const name of labelNames) normalized[name] = labels[name] ?? "unknown";
  return normalized;
}

export interface MetricsRegistry {
  counter(name: string, labels?: MetricLabels, amount?: number): void;
  gauge(name: string, value: number, labels?: MetricLabels): void;
  observe(name: string, value: number, labels?: MetricLabels): void;
  /** Every series currently held, for a scrape endpoint or a test. */
  snapshot(): readonly MetricSample[];
  reset(): void;
}

/**
 * The metrics Phase 3 §7 asks for.
 *
 * Declared up front rather than created on first use, so the set is reviewable
 * in one place and a typo in a call site fails loudly instead of quietly
 * creating a second metric nobody graphs.
 */
export const METRIC_DEFINITIONS: readonly MetricDefinition[] = [
  {
    name: "procli_http_request_duration_seconds",
    kind: "histogram",
    help: "API request latency.",
    labelNames: ["route_group", "method", "status_class"],
    buckets: DEFAULT_LATENCY_BUCKETS,
  },
  {
    name: "procli_http_requests_total",
    kind: "counter",
    help: "API requests, by outcome.",
    labelNames: ["route_group", "method", "status_class"],
  },
  {
    name: "procli_auth_denials_total",
    kind: "counter",
    help: "Authentication and authorization denials.",
    labelNames: ["kind", "reason"],
  },
  {
    name: "procli_repository_run_duration_seconds",
    kind: "histogram",
    help: "Repository run duration, by terminal stage.",
    labelNames: ["stage", "outcome"],
    buckets: DEFAULT_LATENCY_BUCKETS,
  },
  {
    name: "procli_repository_runs_total",
    kind: "counter",
    help: "Repository runs, by stage and failure class.",
    labelNames: ["stage", "outcome", "failure_class"],
  },
  {
    name: "procli_extraction_coverage_ratio",
    kind: "gauge",
    help: "Share of a domain that extraction could answer, 0 to 1.",
    labelNames: ["domain"],
  },
  {
    name: "procli_job_queue_depth",
    kind: "gauge",
    help: "Jobs waiting, by kind and status.",
    labelNames: ["kind", "status"],
  },
  {
    name: "procli_job_wait_seconds",
    kind: "histogram",
    help: "Time from enqueue to claim.",
    labelNames: ["kind"],
    buckets: DEFAULT_LATENCY_BUCKETS,
  },
  {
    name: "procli_job_duration_seconds",
    kind: "histogram",
    help: "Time from claim to terminal state.",
    labelNames: ["kind", "outcome"],
    buckets: DEFAULT_LATENCY_BUCKETS,
  },
  {
    name: "procli_job_outcomes_total",
    kind: "counter",
    help: "Job terminal states, including retries and dead letters.",
    labelNames: ["kind", "outcome"],
  },
  {
    name: "procli_delivery_attempts_total",
    kind: "counter",
    help: "Notification and export delivery attempts.",
    labelNames: ["channel", "outcome"],
  },
  {
    name: "procli_webhook_age_seconds",
    kind: "histogram",
    help: "Age of a webhook when it was processed.",
    labelNames: ["provider", "outcome"],
    buckets: DEFAULT_LATENCY_BUCKETS,
  },
  {
    name: "procli_webhook_failures_total",
    kind: "counter",
    help: "Webhooks rejected or failed, by reason.",
    labelNames: ["provider", "reason"],
  },
  {
    name: "procli_database_pool_connections",
    kind: "gauge",
    help: "Database pool occupancy.",
    labelNames: ["pool", "state"],
  },
  {
    name: "procli_readiness_state",
    kind: "gauge",
    help: "Readiness of a dependency, 1 ready and 0 not.",
    labelNames: ["dependency"],
  },
  {
    name: "procli_storage_bytes",
    kind: "gauge",
    help: "Stored evidence bytes.",
    labelNames: ["bucket"],
  },
  {
    name: "procli_upload_failures_total",
    kind: "counter",
    help: "Failed uploads, by reason.",
    labelNames: ["reason"],
  },
];

interface SeriesState {
  value: number;
  count: number;
  sum: number;
  buckets: number[];
}

export function createMetricsRegistry(
  definitions: readonly MetricDefinition[] = METRIC_DEFINITIONS,
): MetricsRegistry {
  const byName = new Map(definitions.map((definition) => [definition.name, definition]));
  const series = new Map<string, Map<string, SeriesState>>();

  function stateFor(name: string, labels: MetricLabels): {
    definition: MetricDefinition;
    state: SeriesState;
    labels: MetricLabels;
  } | null {
    const definition = byName.get(name);
    // An unknown metric is a programming error, not a runtime condition. It is
    // ignored rather than thrown so a mistyped metric name cannot take down a
    // request path, and it is absent from the snapshot so a test catches it.
    if (!definition) return null;

    let bucketOfName = series.get(name);
    if (!bucketOfName) {
      bucketOfName = new Map();
      series.set(name, bucketOfName);
    }

    let resolved = normalizeLabels(labels, definition.labelNames);
    let key = seriesKey(resolved, definition.labelNames);

    if (!bucketOfName.has(key) && bucketOfName.size >= MAX_SERIES_PER_METRIC) {
      // Collapsing beats both alternatives: dropping loses the measurement, and
      // admitting it lets one bad call site exhaust memory.
      resolved = normalizeLabels(
        Object.fromEntries(definition.labelNames.map((label) => [label, "other"])),
        definition.labelNames,
      );
      key = seriesKey(resolved, definition.labelNames);
    }

    let state = bucketOfName.get(key);
    if (!state) {
      state = {
        value: 0,
        count: 0,
        sum: 0,
        buckets: new Array((definition.buckets ?? []).length).fill(0),
      };
      bucketOfName.set(key, state);
    }

    return { definition, state, labels: resolved };
  }

  return {
    counter(name, labels = {}, amount = 1) {
      const resolved = stateFor(name, labels);
      if (resolved) resolved.state.value += amount;
    },

    gauge(name, value, labels = {}) {
      const resolved = stateFor(name, labels);
      if (resolved) resolved.state.value = value;
    },

    observe(name, value, labels = {}) {
      const resolved = stateFor(name, labels);
      if (!resolved) return;

      const buckets = resolved.definition.buckets ?? [];
      resolved.state.count += 1;
      resolved.state.sum += value;
      buckets.forEach((bound, index) => {
        if (value <= bound) resolved.state.buckets[index] += 1;
      });
    },

    snapshot() {
      const samples: MetricSample[] = [];

      for (const [name, bucketOfName] of series) {
        const definition = byName.get(name);
        if (!definition) continue;

        for (const [key, state] of bucketOfName) {
          const labels: Record<string, string> = {};
          key.split("|").forEach((pair) => {
            const separator = pair.indexOf("=");
            if (separator > 0) labels[pair.slice(0, separator)] = pair.slice(separator + 1);
          });

          if (definition.kind === "histogram") {
            const buckets: Record<string, number> = {};
            (definition.buckets ?? []).forEach((bound, index) => {
              buckets[String(bound)] = state.buckets[index] ?? 0;
            });
            samples.push({
              name,
              kind: definition.kind,
              labels,
              histogram: { count: state.count, sum: state.sum, buckets },
            });
          } else {
            samples.push({ name, kind: definition.kind, labels, value: state.value });
          }
        }
      }

      return samples;
    },

    reset() {
      series.clear();
    },
  };
}

/** Groups a status code for labelling, so the label set stays bounded. */
export function statusClass(status: number): string {
  if (status >= 500) return "5xx";
  if (status >= 400) return "4xx";
  if (status >= 300) return "3xx";
  return "2xx";
}
