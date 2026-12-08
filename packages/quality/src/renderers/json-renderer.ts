type JsonRenderOptions = {
  pretty?: boolean;
  includeInternalFields?: boolean;
  includeMetadata?: boolean;
  schemaVersion?: string;
};

type NormalizedJsonRenderOptions = {
  pretty: boolean;
  includeInternalFields: boolean;
  includeMetadata: boolean;
  schemaVersion: string;
};

type JsonRenderResult = {
  ok: boolean;
  format: "json";
  contentType: "application/json";
  extension: ".json";
  rendered: string;
  bytes: number;
  durationMs: number;
  error?: string;
};

type JsonRenderPayloadInput = {
  result?: unknown;
  report?: unknown;
  payload?: unknown;
  generatedAt?: string;
  schemaVersion?: string;
  [key: string]: unknown;
};

function getPublicBaselinePayload(source: Record<string, unknown>): unknown {
  if (source.baseline === undefined) {
    return undefined;
  }

  return source.baseline;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isBlank(value: unknown): boolean {
  return typeof value !== "string" || value.trim().length === 0;
}

function normalizeSchemaVersion(value: unknown): string {
  return isBlank(value) ? "1.0.0" : String(value).trim();
}

function normalizeGeneratedAt(value: unknown): string {
  return isBlank(value) ? new Date().toISOString() : String(value).trim();
}

export function normalizeJsonRenderOptions(
  options: JsonRenderOptions = {},
): NormalizedJsonRenderOptions {
  return {
    pretty: options.pretty !== false,
    includeInternalFields: options.includeInternalFields === true,
    includeMetadata: options.includeMetadata !== false,
    schemaVersion: normalizeSchemaVersion(options.schemaVersion),
  };
}

function toJsonSafeValue(
  input: unknown,
  includeInternalFields: boolean,
  allowBigInt: boolean,
): unknown {
  const seen = new WeakSet<object>();

  function normalize(value: unknown): unknown {
    if (typeof value === "bigint") {
      if (!allowBigInt) {
        throw new TypeError("Do not know how to serialize a BigInt");
      }

      return value.toString();
    }

    if (typeof value === "function" || typeof value === "symbol") {
      return undefined;
    }

    if (value === null || typeof value !== "object") {
      return value;
    }

    if (seen.has(value)) {
      return "[Circular]";
    }

    seen.add(value);

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (value instanceof Error) {
      return {
        name: value.name,
        message: value.message,
        stack: value.stack,
      };
    }

    if (value instanceof Map) {
      return Object.fromEntries(
        Array.from(value.entries()).map(([key, mapValue]) => [
          String(key),
          normalize(mapValue),
        ]),
      );
    }

    if (value instanceof Set) {
      return Array.from(value.values()).map(normalize);
    }

    if (Array.isArray(value)) {
      return value.map((item) => {
        const normalized = normalize(item);
        return normalized === undefined ? null : normalized;
      });
    }

    const output: Record<string, unknown> = {};

    for (const [key, fieldValue] of Object.entries(value)) {
      if (!includeInternalFields) {
        if (key.startsWith("_") || key.toLowerCase().startsWith("internal")) {
      continue;
    }
        if (key === "internal" || key === "debug" || key === "private") continue;
      }

      const normalized = normalize(fieldValue);
      if (normalized !== undefined) {
        output[key] = normalized;
      }
    }

    return output;
  }

  return normalize(input);
}

export function stripJsonInternalFields<T = unknown>(input: T): T {
  return toJsonSafeValue(input, false, true) as T;
}

export function safeJsonStringify(
  payload: unknown,
  options: JsonRenderOptions = {},
): string {
  const normalizedOptions = normalizeJsonRenderOptions(options);
  const safePayload = toJsonSafeValue(
    payload,
    normalizedOptions.includeInternalFields,
    true,
  );

  return JSON.stringify(
    safePayload,
    null,
    normalizedOptions.pretty ? 2 : 0,
  );
}

export function renderJson(input: {
  payload: unknown;
  pretty?: boolean;
  includeInternalFields?: boolean;
  includeMetadata?: boolean;
  schemaVersion?: string;
  options?: JsonRenderOptions;
}): string {
  const nestedOptions = isObject(input.options) ? input.options : {};

  return safeJsonStringify(input.payload, {
    pretty:
      typeof input.pretty === "boolean"
        ? input.pretty
        : typeof nestedOptions.pretty === "boolean"
          ? nestedOptions.pretty
          : undefined,
    includeInternalFields:
      typeof input.includeInternalFields === "boolean"
        ? input.includeInternalFields
        : typeof nestedOptions.includeInternalFields === "boolean"
          ? nestedOptions.includeInternalFields
          : undefined,
    includeMetadata:
      typeof input.includeMetadata === "boolean"
        ? input.includeMetadata
        : typeof nestedOptions.includeMetadata === "boolean"
          ? nestedOptions.includeMetadata
          : undefined,
    schemaVersion:
      typeof input.schemaVersion === "string"
        ? input.schemaVersion
        : typeof nestedOptions.schemaVersion === "string"
          ? nestedOptions.schemaVersion
          : undefined,
  });
}

export function normalizeJsonRenderPayload(
  input: JsonRenderPayloadInput = {},
): {
  schemaVersion: string;
  generatedAt: string;
  result: unknown;
  metadata?: unknown;
} {
  const result = input.result ?? input.payload ?? input.report ?? {};
  const metadata = input.metadata;

  return {
    schemaVersion: normalizeSchemaVersion(input.schemaVersion),
    generatedAt: normalizeGeneratedAt(input.generatedAt),
    result,
    ...(metadata === undefined ? {} : { metadata }),
  };
}

export function createJsonRenderPayload(
  input: JsonRenderPayloadInput = {},
): {
  schemaVersion: string;
  generatedAt: string;
  result: unknown;
  metadata?: unknown;
} {
  return normalizeJsonRenderPayload(input);
}

export function createJsonRenderResult(input: {
  ok?: unknown;
  rendered?: unknown;
  content?: unknown;
  bytes?: unknown;
  durationMs?: unknown;
  error?: unknown;
}): JsonRenderResult {
  const rendered =
    typeof input.rendered === "string"
      ? input.rendered
      : typeof input.content === "string"
        ? input.content
        : "";

  const hasError =
    input.error !== undefined &&
    input.error !== null &&
    String(input.error).trim().length > 0;
  const ok = typeof input.ok === "boolean" ? input.ok : !hasError;

  return {
    ok,
    format: "json",
    contentType: "application/json",
    extension: ".json",
    rendered,
    bytes:
      typeof input.bytes === "number" && Number.isFinite(input.bytes)
        ? Math.max(0, input.bytes)
        : 0,
    durationMs:
      typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
        ? Math.max(0, input.durationMs)
        : 0,
    ...(hasError
      ? {
          error:
            input.error instanceof Error
              ? input.error.message
              : String(input.error),
        }
      : {}),
  };
}

export function renderQualityJson(
  report: unknown,
  options: JsonRenderOptions = {},
): string {
  return renderJson({
    payload: report,
    pretty: options.pretty,
    includeInternalFields: options.includeInternalFields,
    includeMetadata: options.includeMetadata,
    schemaVersion: options.schemaVersion,
  });
}

export function renderQualityJsonReport(
  report: unknown,
  options: JsonRenderOptions = {},
): string {
  return renderQualityJson(report, options);
}

function createPublicJsonReportPayload(
  source: Record<string, unknown>,
  schemaVersion: string,
): Record<string, unknown> {
  const baseline = getPublicBaselinePayload(source);

  return {
    schemaVersion,
    format: "json",
    summary: source.summary ?? {},
    findings: Array.isArray(source.findings) ? source.findings : [],
    groupedFindings: Array.isArray(source.groupedFindings)
      ? source.groupedFindings
      : [],
    recommendations: Array.isArray(source.recommendations)
      ? source.recommendations
      : [],
    metadata: isObject(source.metadata) ? source.metadata : {},
    ...(baseline === undefined ? {} : { baseline }),
  };
}

export function renderJsonReport(
  input: unknown,
  options: JsonRenderOptions = {},
): JsonRenderResult {
  try {
    const normalizedOptions = normalizeJsonRenderOptions(options);

    const payload =
      isObject(input) && "payload" in input
        ? (input as { payload: unknown }).payload
        : input;

    const pretty =
      isObject(input) && typeof input.pretty === "boolean"
        ? input.pretty
        : normalizedOptions.pretty;

    const includeInternalFields =
      isObject(input) && typeof input.includeInternalFields === "boolean"
        ? input.includeInternalFields
        : normalizedOptions.includeInternalFields;

    const publicPayload = createPublicJsonReportPayload(
      isObject(payload) ? payload : {},
      normalizedOptions.schemaVersion,
    );

    const safePayload = toJsonSafeValue(publicPayload, includeInternalFields, false);

    const rendered = JSON.stringify(safePayload, null, pretty ? 2 : 0);

    return createJsonRenderResult({
      ok: true,
      rendered,
      bytes: Buffer.byteLength(rendered, "utf8"),
    });
  } catch (error) {
    return createJsonRenderResult({
      ok: false,
      rendered: "",
      error,
    });
  }
}
