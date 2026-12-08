import { describe, expect, test } from "vitest";
import { realSource } from "./real-source";

describe("realSource", () => {
  test("trims values", () => {
    expect(realSource(" hello ")).toBe("hello");
  });
});
