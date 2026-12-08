import { describe, expect, test } from "vitest";
import {
  assertNever,
  exhaustiveSwitch,
  unreachable,
} from "@procli/shared/assert-never";

describe("assert-never helpers", () => {
  test("formats string, primitive, and object unreachable values", () => {
    expect(() => assertNever("missing" as never)).toThrow(
      'Unexpected unreachable value: "missing"',
    );
    expect(() => assertNever(42 as never, "Unsupported number")).toThrow(
      "Unsupported number: 42",
    );
    expect(() => assertNever({ kind: "custom" } as never)).toThrow(
      'Unexpected unreachable value: {"kind":"custom"}',
    );
  });

  test("throws explicit unreachable and exhaustive-switch messages", () => {
    expect(() => unreachable()).toThrow("Reached unreachable code");
    expect(() => unreachable("No branch matched.")).toThrow("No branch matched.");
    expect(() => exhaustiveSwitch("route" as never, "route kind")).toThrow(
      'Unhandled route kind: "route"',
    );
  });
});

