const THRESHOLD_16 = 16;
const THRESHOLD_33 = 33;
const THRESHOLD_50 = 50;
const THRESHOLD_5381 = 5381;

export type StableJsonPrimitive = string | number | boolean | null;

export type StableJsonValue =
  | StableJsonPrimitive
  | StableJsonValue[]
  | {
      [key: string]: StableJsonValue | undefined;
    };

export type StableJsonStringifyOptions = {
  space?: number | string;
  sortArrays?: boolean;
  omitUndefined?: boolean;
  maxDepth?: number;
  redactedKeys?: string[];
  redactValue?: string;
};

type StringifyState = {
  seen: WeakSet<object>;
  depth: number;
};

const DEFAULT_REDACTED_KEYS = [
  "password",
  "pass",
  "secret",
  "token",
  "accessToken",
  "refreshToken",
  "apiKey",
  "privateKey",
  "serviceRoleKey",
  "authorization",
  "cookie",
];

export function stableJsonStringify(
  value: unknown,
  options: StableJsonStringifyOptions = {},
): string {
  const normalized = normalizeForStableJson(value, options, {
    seen: new WeakSet<object>(),
    depth: 0,
  });

  return JSON.stringify(normalized, null, options.space);
}

export function normalizeForStableJson(
  value: unknown,
  options: StableJsonStringifyOptions = {},
  state: StringifyState = {
    seen: new WeakSet<object>(),
    depth: 0,
  },
): StableJsonValue | undefined {
  const maxDepth = options.maxDepth ?? THRESHOLD_50;

  if (state.depth > maxDepth) {
    return "[MaxDepth]" as StableJsonValue;
  }

  if (value === undefined) {
    return options.omitUndefined === false ? null : undefined;
  }

  if (value === null) {
    return null;
  }

  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number") {
    if (Number.isNaN(value)) {
      return "NaN";
    }

    if (value === Number.POSITIVE_INFINITY) {
      return "Infinity";
    }

    if (value === Number.NEGATIVE_INFINITY) {
      return "-Infinity";
    }

    return value;
  }

  if (typeof value === "boolean") {
    return value;
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (typeof value === "symbol") {
    return value.toString();
  }

  if (typeof value === "function") {
    return `[Function ${value.name || "anonymous"}]`;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof RegExp) {
    return value.toString();
  }

  if (value instanceof Error) {
    return normalizeError(value, options, state);
  }

  if (Array.isArray(value)) {
    return normalizeArray(value, options, state);
  }

  if (value instanceof Map) {
    return normalizeMap(value, options, state);
  }

  if (value instanceof Set) {
    return normalizeSet(value, options, state);
  }

  if (typeof value === "object") {
    return normalizeObject(value as Record<string, unknown>, options, state);
  }

  return String(value);
}

export function stableHashJson(
  value: unknown,
  options: StableJsonStringifyOptions = {},
): string {
  return stableHash(stableJsonStringify(value, options));
}

export function stableJsonEquals(
  left: unknown,
  right: unknown,
  options: StableJsonStringifyOptions = {},
): boolean {
  return stableJsonStringify(left, options) === stableJsonStringify(right, options);
}

export function stableJsonClone<T>(value: T, options: StableJsonStringifyOptions = {}): T {
  return JSON.parse(stableJsonStringify(value, options)) as T;
}

function normalizeArray(
  value: unknown[],
  options: StableJsonStringifyOptions,
  state: StringifyState,
): StableJsonValue[] {
  if (state.seen.has(value)) {
    return ["[Circular]"];
  }

  state.seen.add(value);

  const normalized = value
    .map((item) =>
      normalizeForStableJson(item, options, {
        seen: state.seen,
        depth: state.depth + 1,
      }),
    )
    .map((item) => item ?? null);

  state.seen.delete(value);

  if (options.sortArrays !== true) {
    return normalized;
  }

  return [...normalized].sort((left, right) =>
    stableJsonStringify(left).localeCompare(stableJsonStringify(right)),
  );
}

function normalizeObject(
  value: Record<string, unknown>,
  options: StableJsonStringifyOptions,
  state: StringifyState,
): StableJsonValue | undefined {
  if (state.seen.has(value)) {
    return "[Circular]";
  }

  state.seen.add(value);

  const output: Record<string, StableJsonValue | undefined> = {};
  const redactedKeys = getRedactedKeys(options);

  for (const key of Object.keys(value).sort((left, right) => left.localeCompare(right))) {
    if (shouldRedactKey(key, redactedKeys)) {
      output[key] = options.redactValue ?? "[Redacted]";
      continue;
    }

    const normalized = normalizeForStableJson(value[key], options, {
      seen: state.seen,
      depth: state.depth + 1,
    });

    if (normalized === undefined && options.omitUndefined !== false) {
      continue;
    }

    output[key] = normalized ?? null;
  }

  state.seen.delete(value);

  return output;
}

function normalizeMap(
  value: Map<unknown, unknown>,
  options: StableJsonStringifyOptions,
  state: StringifyState,
): StableJsonValue {
  if (state.seen.has(value)) {
    return "[Circular]";
  }

  state.seen.add(value);

  const entries = [...value.entries()]
    .map(([key, item]) => ({
      key: normalizeForStableJson(key, options, {
        seen: state.seen,
        depth: state.depth + 1,
      }),
      value: normalizeForStableJson(item, options, {
        seen: state.seen,
        depth: state.depth + 1,
      }),
    }))
    .sort((left, right) =>
      stableJsonStringify(left.key).localeCompare(stableJsonStringify(right.key)),
    );

  state.seen.delete(value);

  return {
    __type: "Map",
    entries: entries.map((entry) => [entry.key ?? null, entry.value ?? null]),
  };
}

function normalizeSet(
  value: Set<unknown>,
  options: StableJsonStringifyOptions,
  state: StringifyState,
): StableJsonValue {
  if (state.seen.has(value)) {
    return "[Circular]";
  }

  state.seen.add(value);

  const values = [...value.values()]
    .map((item) =>
      normalizeForStableJson(item, options, {
        seen: state.seen,
        depth: state.depth + 1,
      }),
    )
    .map((item) => item ?? null)
    .sort((left, right) =>
      stableJsonStringify(left).localeCompare(stableJsonStringify(right)),
    );

  state.seen.delete(value);

  return {
    __type: "Set",
    values,
  };
}

function normalizeError(
  value: Error,
  options: StableJsonStringifyOptions,
  state: StringifyState,
): StableJsonValue {
  const output: Record<string, StableJsonValue | undefined> = {
    name: value.name,
    message: value.message,
    stack: value.stack,
  };

  const customFields = normalizeObject(
    Object.fromEntries(
      Object.entries(value).filter(([key]) => !["name", "message", "stack"].includes(key)),
    ),
    options,
    {
      seen: state.seen,
      depth: state.depth + 1,
    },
  );

  if (customFields && typeof customFields === "object" && !Array.isArray(customFields)) {
    for (const [key, item] of Object.entries(customFields)) {
      output[key] = item;
    }
  }

  return output;
}

function getRedactedKeys(options: StableJsonStringifyOptions): string[] {
  return (options.redactedKeys ?? DEFAULT_REDACTED_KEYS).map((key) =>
    key.toLowerCase(),
  );
}

function shouldRedactKey(key: string, redactedKeys: string[]): boolean {
  const normalizedKey = key.toLowerCase();

  return redactedKeys.some((redactedKey) => normalizedKey.includes(redactedKey));
}

function stableHash(value: string): string {
  let hash = THRESHOLD_5381;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * THRESHOLD_33) ^ value.charCodeAt(index);
  }

  return (hash >>> 0).toString(THRESHOLD_16).padStart(8, "0");
}