/**
 * Structured logging.
 *
 * The API and the worker were each building log lines by hand with
 * `console.log(JSON.stringify({ ... }))`. That works until it doesn't: there is
 * no shared idea of which fields every line carries, and — the part that
 * matters — no single place where a field is checked before it is written. A
 * log pipeline is a place data goes and stays, often somewhere with weaker
 * access control than the database it came from.
 *
 * So redaction is not a helper a caller may remember to use. It runs on every
 * field of every line, and the things Phase 3 forbids logging are dropped by
 * name rather than by the caller's discipline: authorization headers,
 * invitation tokens, payment payload secrets, signed download URLs, and
 * repository file contents.
 *
 * Values are also length-capped. Repository file contents do not arrive in a
 * field called `fileContents`; they arrive as an unexpectedly long string in a
 * field called `excerpt` or `body`, which is why the cap is unconditional.
 */
import { redactKnownSecrets } from "@procli/shared/redaction";

export type LogLevel = "debug" | "info" | "warn" | "error" | "fatal";

const LEVEL_ORDER: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  fatal: 50,
};

export const REDACTED = "[REDACTED]";

/**
 * Field names whose value never reaches a log line, whatever it holds.
 *
 * Matched on a normalized name, so `authorization`, `Authorization` and
 * `auth_header` all land here. Being generous is deliberate: a field wrongly on
 * this list costs a debugging session, and one wrongly off it costs a
 * credential.
 */
const FORBIDDEN_FIELD_PATTERNS: readonly RegExp[] = [
  /^authorization$/,
  /^cookie$/,
  /^set[_-]?cookie$/,
  // A bare substring, like `secret` and `credential` below. Anchoring it missed
  // `tokenHash`, and while a hash is not itself a bearer credential, deciding
  // that per-field is exactly the discipline this list exists to remove.
  /token/,
  /secret/,
  /password/,
  /passwd/,
  /credential/,
  /api[_-]?key$/,
  /^key$/,
  /signature/,
  /^signed[_-]?url$/,
  /download[_-]?url/,
  /(^|_)pii($|_)/,
  /^raw[_-]?body$/,
  /^payload[_-]?json$/,
  /file[_-]?contents?/,
  /^source$/,
  /^excerpt$/,
];

/** How much of any one string value survives. Excerpts are context, not files. */
const MAX_VALUE_LENGTH = 512;

/** How deep a nested object is walked before it is summarized instead. */
const MAX_DEPTH = 4;

function normalizeFieldName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/** True when a field's value must never be written. */
export function isForbiddenField(name: string): boolean {
  const normalized = normalizeFieldName(name);
  return FORBIDDEN_FIELD_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * A URL with its query string removed.
 *
 * Signed download URLs carry their grant in the query, so a URL logged whole is
 * a credential logged whole. The path is the useful part for an operator and
 * the part that carries no grant.
 */
function safeUrl(value: string): string {
  const queryIndex = value.indexOf("?");
  return queryIndex === -1 ? value : `${value.slice(0, queryIndex)}?[REDACTED]`;
}

const URL_LIKE = /^[a-z][a-z0-9+.-]*:\/\//i;

function scrubString(value: string): string {
  const withoutSecrets = redactKnownSecrets(URL_LIKE.test(value) ? safeUrl(value) : value);
  return withoutSecrets.length > MAX_VALUE_LENGTH
    ? `${withoutSecrets.slice(0, MAX_VALUE_LENGTH)}…[truncated]`
    : withoutSecrets;
}

/**
 * Prepares one value for writing.
 *
 * Anything that is not a plain scalar, array or object becomes a type name
 * rather than being serialized — an Error's own enumerable properties, a class
 * instance's private fields and a Buffer's contents are all things a caller did
 * not mean to publish.
 */
function scrubValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return scrubString(value);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();

  if (value instanceof Date) return value.toISOString();
  if (value instanceof Error) {
    // The message may quote input, so it is scrubbed like any other string. The
    // stack is deliberately absent: it carries file paths and sometimes values.
    return { name: value.name, message: scrubString(value.message) };
  }

  if (depth >= MAX_DEPTH) return "[depth-limited]";

  if (Array.isArray(value)) {
    return value.slice(0, 50).map((entry) => scrubValue(entry, depth + 1));
  }

  if (typeof value === "object") {
    return scrubFields(value as Record<string, unknown>, depth + 1);
  }

  return `[${typeof value}]`;
}

function scrubFields(fields: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const output: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(fields)) {
    output[name] = isForbiddenField(name) ? REDACTED : scrubValue(value, depth);
  }

  return output;
}

export interface LogFields {
  readonly [field: string]: unknown;
}

/** The identifiers every line carries when the caller knows them. */
export interface LogContext {
  readonly service: string;
  readonly correlationId?: string;
  /**
   * The tenant, as an opaque id.
   *
   * Ids rather than names throughout: a tenant name is customer data and ends up
   * in dashboards and alerts that a wider audience can read than the database.
   */
  readonly tenantId?: string;
  readonly userId?: string;
  readonly [field: string]: unknown;
}

export interface Logger {
  debug(event: string, fields?: LogFields): void;
  info(event: string, fields?: LogFields): void;
  warn(event: string, fields?: LogFields): void;
  error(event: string, fields?: LogFields): void;
  fatal(event: string, fields?: LogFields): void;
  /** A logger carrying additional bound context. Used per request and per job. */
  child(context: LogFields): Logger;
}

export interface CreateLoggerInput {
  readonly context: LogContext;
  /** Lines below this level are not written. Defaults to `info`. */
  readonly minimumLevel?: LogLevel;
  /** Where a finished line goes. Defaults to the console. */
  readonly sink?: (line: string) => void;
  /** Injectable so a test can assert on a timestamp. */
  readonly now?: () => Date;
}

function defaultSink(line: string): void {
  // eslint-disable-next-line no-console -- this is the log transport itself.
  console.log(line);
}

export function createLogger(input: CreateLoggerInput): Logger {
  const { context, minimumLevel = "info", sink = defaultSink, now = () => new Date() } = input;
  const threshold = LEVEL_ORDER[minimumLevel];
  const boundContext = scrubFields({ ...context });

  function write(level: LogLevel, event: string, fields: LogFields = {}): void {
    if (LEVEL_ORDER[level] < threshold) return;

    sink(
      JSON.stringify({
        timestamp: now().toISOString(),
        level,
        event,
        ...boundContext,
        ...scrubFields({ ...fields }),
      }),
    );
  }

  return {
    debug: (event, fields) => write("debug", event, fields),
    info: (event, fields) => write("info", event, fields),
    warn: (event, fields) => write("warn", event, fields),
    error: (event, fields) => write("error", event, fields),
    fatal: (event, fields) => write("fatal", event, fields),
    child: (childContext) =>
      createLogger({
        ...input,
        context: { ...context, ...childContext } as LogContext,
      }),
  };
}
