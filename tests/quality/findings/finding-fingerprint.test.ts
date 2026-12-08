import { describe, expect, test } from "vitest";
import {
  createContentFingerprint,
  createFindingFingerprint,
  createFindingFingerprintParts,
  createLocationFingerprint,
  createRuleFingerprint,
  createStableHash,
  normalizeFingerprintInput,
  normalizeFingerprintPath,
} from "@procli/quality/findings/finding-fingerprint";
import type { Finding } from "@procli/quality/findings/finding.types";

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001:src/components/Hero.tsx:12:5:abc123",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    title: overrides.title ?? "Oversized component",
    message: overrides.message ?? "Component is too large.",
    evidence: overrides.evidence ?? [],
    recommendation:
      overrides.recommendation ?? "Split the component into smaller parts.",
    fingerprint: overrides.fingerprint ?? "",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("finding-fingerprint", () => {
  test("creates deterministic fingerprint for same finding identity", () => {
    const first = createFindingFingerprint({
      ruleId: "B-001",
      filePath: "./src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    const second = createFindingFingerprint({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    expect(first).toMatch(/^[a-f0-9]{8}$/);
    expect(second).toBe(first);
  });

  test("changes fingerprint when rule changes", () => {
    const first = createFindingFingerprint({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    const second = createFindingFingerprint({
      ruleId: "B-003",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    expect(second).not.toBe(first);
  });

  test("changes fingerprint when location changes", () => {
    const first = createFindingFingerprint({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    const second = createFindingFingerprint({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 13,
      column: 5,
      message: "Component is too large.",
    });

    expect(second).not.toBe(first);
  });

  test("changes fingerprint when message changes", () => {
    const first = createFindingFingerprint({
      ruleId: "D-010",
      filePath: "src/lib/api.ts",
      line: 20,
      column: 3,
      message: "External request has no timeout.",
    });

    const second = createFindingFingerprint({
      ruleId: "D-010",
      filePath: "src/lib/api.ts",
      line: 20,
      column: 3,
      message: "External request has no retry.",
    });

    expect(second).not.toBe(first);
  });

  test("creates fingerprint from Finding object", () => {
    const finding = createFinding({
      ruleId: "E-006",
      filePath: "tsconfig.json",
      line: 1,
      column: 1,
      message: "TypeScript strict mode is disabled.",
    });

    const fingerprint = createFindingFingerprint(finding);

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);
  });

  test("normalizes Windows paths before fingerprinting", () => {
    const first = createFindingFingerprint({
      ruleId: "B-001",
      filePath: "src\\components\\Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    const second = createFindingFingerprint({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    expect(first).toBe(second);
  });

  test("normalizes weak line and column values", () => {
    const first = createFindingFingerprint({
      ruleId: "A-001",
      filePath: "README.md",
      line: -1,
      column: 0,
      message: "README is missing.",
    });

    const second = createFindingFingerprint({
      ruleId: "A-001",
      filePath: "README.md",
      line: 1,
      column: 1,
      message: "README is missing.",
    });

    expect(first).toBe(second);
  });

  test("normalizes whitespace in message", () => {
    const first = createFindingFingerprint({
      ruleId: "A-001",
      filePath: "README.md",
      line: 1,
      column: 1,
      message: "README is missing.",
    });

    const second = createFindingFingerprint({
      ruleId: " A-001 ",
      filePath: "./README.md",
      line: 1,
      column: 1,
      message: "  README   is   missing.  ",
    });

    expect(second).toBe(first);
  });

  test("creates rule fingerprint", () => {
    const fingerprint = createRuleFingerprint(" B-001 ");

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(createRuleFingerprint("B-001")).toBe(fingerprint);
    expect(createRuleFingerprint("B-002")).not.toBe(fingerprint);
  });

  test("creates location fingerprint", () => {
    const fingerprint = createLocationFingerprint({
      filePath: "./src\\components\\Hero.tsx",
      line: 12,
      column: 5,
    });

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);

    expect(
      createLocationFingerprint({
        filePath: "src/components/Hero.tsx",
        line: 12,
        column: 5,
      }),
    ).toBe(fingerprint);
  });

  test("creates content fingerprint", () => {
    const fingerprint = createContentFingerprint(
      " Component is too large. ",
    );

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(createContentFingerprint("Component is too large.")).toBe(fingerprint);
    expect(createContentFingerprint("Different content.")).not.toBe(fingerprint);
  });

  test("creates fingerprint parts", () => {
    const parts = createFindingFingerprintParts({
      ruleId: " B-001 ",
      filePath: "./src/components/Hero.tsx",
      line: -1,
      column: 0,
      message: "  Component   is   too large. ",
    });

    expect(parts).toEqual({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 1,
      column: 1,
      message: "Component is too large.",
    });
  });

  test("normalizes fingerprint input from finding", () => {
    const input = normalizeFingerprintInput(
      createFinding({
        ruleId: " B-001 ",
        filePath: "./src/components/Hero.tsx",
        line: -1,
        column: 0,
        message: "  Component is too large. ",
      }),
    );

    expect(input.ruleId).toBe("B-001");
    expect(input.filePath).toBe("src/components/Hero.tsx");
    expect(input.line).toBe(1);
    expect(input.column).toBe(1);
    expect(input.message).toBe("Component is too large.");
  });

  test("normalizes fingerprint path", () => {
    expect(normalizeFingerprintPath("./src\\components\\Hero.tsx")).toBe(
      "src/components/Hero.tsx",
    );

    expect(normalizeFingerprintPath("")).toBe("unknown");
    expect(normalizeFingerprintPath("   ")).toBe("unknown");
  });

  test("creates stable hash from string", () => {
    const first = createStableHash("hello world");
    const second = createStableHash("hello world");
    const third = createStableHash("different");

    expect(first).toMatch(/^[a-f0-9]{8}$/);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  test("creates stable hash from object independent of key order", () => {
    const first = createStableHash({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
    });

    const second = createStableHash({
      line: 12,
      filePath: "src/components/Hero.tsx",
      ruleId: "B-001",
    });

    expect(first).toMatch(/^[a-f0-9]{8}$/);
    expect(second).toBe(first);
  });

  test("creates stable hash from arrays", () => {
    const first = createStableHash(["B-001", "src/components/Hero.tsx", 12]);
    const second = createStableHash(["B-001", "src/components/Hero.tsx", 12]);
    const third = createStableHash(["B-001", "src/components/Hero.tsx", 13]);

    expect(first).toMatch(/^[a-f0-9]{8}$/);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  test("handles missing values safely", () => {
    const fingerprint = createFindingFingerprint({
      ruleId: "",
      filePath: "",
      line: undefined,
      column: undefined,
      message: "",
    });

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);

    const parts = createFindingFingerprintParts({
      ruleId: "",
      filePath: "",
      line: undefined,
      column: undefined,
      message: "",
    });

    expect(parts).toEqual({
      ruleId: "unknown",
      filePath: "unknown",
      line: 1,
      column: 1,
      message: "unknown finding",
    });
  });

  test("does not use unstable createdAt in fingerprint", () => {
    const first = createFindingFingerprint(
      createFinding({
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    );

    const second = createFindingFingerprint(
      createFinding({
        createdAt: "2026-05-01T00:00:00.000Z",
      }),
    );

    expect(second).toBe(first);
  });

  test("does not use severity or confidence in fingerprint identity", () => {
    const first = createFindingFingerprint(
      createFinding({
        severity: "warning",
        confidence: "possible",
      }),
    );

    const second = createFindingFingerprint(
      createFinding({
        severity: "critical",
        confidence: "confirmed",
      }),
    );

    expect(second).toBe(first);
  });
});