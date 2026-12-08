export function assertNever(
  value: never,
  message = "Unexpected unreachable value",
): never {
  throw new Error(`${message}: ${formatUnknownValue(value)}`);
}

export function unreachable(message = "Reached unreachable code"): never {
  throw new Error(message);
}

export function exhaustiveSwitch(value: never, label = "value"): never {
  return assertNever(value, `Unhandled ${label}`);
}

function formatUnknownValue(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (
    typeof value === "number" ||
    typeof value === "boolean" ||
    value === null ||
    value === undefined
  ) {
    return String(value);
  }

  try {
    return JSON.stringify(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}
