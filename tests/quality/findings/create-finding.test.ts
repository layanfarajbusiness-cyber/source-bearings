import { describe, expect, test } from "vitest";
import {
  createFinding,
  createFindingFromIssue,
  createFindingId,
  createFindingLocation,
  createFindingRecommendation,
  createFindingTitle,
  normalizeCreateFindingInput,
} from "@procli/quality/findings/create-finding";
import type { Finding } from "@procli/quality/findings/finding.types";

describe("create-finding", () => {
  test("creates a normalized finding from full input", () => {
    const finding = createFinding({
      ruleId: "B-001",
      ruleName: "Oversized Component",
      category: "ui",
      severity: "warning",
      confidence: "confirmed",
      filePath: "./src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
      title: "Oversized component",
      evidence: [
        {
          kind: "source",
          message: "Component spans too many lines.",
          filePath: "./src/components/Hero.tsx",
          line: 12,
          column: 5,
          snippet: "export function Hero() {}",
        },
      ],
      recommendation: "Split the component into smaller focused components.",
    });

    expect(finding.ruleId).toBe("B-001");
    expect(finding.ruleName).toBe("Oversized Component");
    expect(finding.category).toBe("ui");
    expect(finding.severity).toBe("warning");
    expect(finding.confidence).toBe("confirmed");
    expect(finding.filePath).toBe("src/components/Hero.tsx");
    expect(finding.line).toBe(12);
    expect(finding.column).toBe(5);
    expect(finding.message).toBe("Component is too large.");
    expect(finding.title).toBe("Oversized component");
    expect(finding.evidence).toHaveLength(1);
    expect(finding.recommendation).toBe(
      "Split the component into smaller focused components.",
    );
    expect(finding.id).toMatch(/^B-001:src\/components\/Hero\.tsx:12:5:/);
    expect(finding.fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(finding.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  test("creates a stable id for the same finding identity", () => {
    const first = createFinding({
      ruleId: "D-007",
      category: "api",
      severity: "critical",
      confidence: "likely",
      filePath: "./src/app/api/users/route.ts",
      line: 20,
      column: 3,
      message: "Missing schema validation.",
    });

    const second = createFinding({
      ruleId: "D-007",
      category: "api",
      severity: "critical",
      confidence: "likely",
      filePath: "src/app/api/users/route.ts",
      line: 20,
      column: 3,
      message: "Missing schema validation.",
    });

    expect(second.id).toBe(first.id);
    expect(second.fingerprint).toBe(first.fingerprint);
  });

  test("changes fingerprint when the finding message changes", () => {
    const first = createFinding({
      ruleId: "D-010",
      category: "api",
      severity: "warning",
      confidence: "likely",
      filePath: "src/lib/api.ts",
      line: 10,
      column: 1,
      message: "External request has no timeout.",
    });

    const second = createFinding({
      ruleId: "D-010",
      category: "api",
      severity: "warning",
      confidence: "likely",
      filePath: "src/lib/api.ts",
      line: 10,
      column: 1,
      message: "External request has no retry.",
    });

    expect(second.id).not.toBe(first.id);
    expect(second.fingerprint).not.toBe(first.fingerprint);
  });

  test("uses provided id and fingerprint when supplied", () => {
    const finding = createFinding({
      id: "custom-id",
      fingerprint: "custom-fingerprint",
      ruleId: "A-001",
      category: "structure",
      severity: "info",
      confidence: "possible",
      filePath: "README.md",
      line: 1,
      column: 1,
      message: "README is missing details.",
    });

    expect(finding.id).toBe("custom-id");
    expect(finding.fingerprint).toBe("custom-fingerprint");
  });

  test("normalizes weak numeric location values", () => {
    const finding = createFinding({
      ruleId: "A-001",
      category: "structure",
      severity: "info",
      confidence: "possible",
      filePath: "./README.md",
      line: -10,
      column: 0,
      message: "README is missing.",
    });

    expect(finding.line).toBe(1);
    expect(finding.column).toBe(1);
    expect(finding.filePath).toBe("README.md");
  });

  test("defaults missing optional values safely", () => {
    const finding = createFinding({
      ruleId: "UNKNOWN",
      filePath: "src/app/page.tsx",
      message: "Something looks wrong.",
    });

    expect(finding.ruleId).toBe("UNKNOWN");
    expect(finding.ruleName).toBe("UNKNOWN");
    expect(finding.category).toBe("general");
    expect(finding.severity).toBe("warning");
    expect(finding.confidence).toBe("possible");
    expect(finding.line).toBe(1);
    expect(finding.column).toBe(1);
    expect(finding.title).toBe("Something looks wrong.");
    expect(finding.evidence).toEqual([]);
    expect(finding.recommendation).toBeUndefined();
  });

  test("creates finding from generic detector issue", () => {
    const finding = createFindingFromIssue({
      ruleId: "B-012",
      ruleName: "Server Code In Client Component",
      category: "ui",
      issue: {
        kind: "server-module-in-client",
        filePath: "./src/components/FileReader.tsx",
        line: 4,
        column: 1,
        severity: "critical",
        confidence: "confirmed",
        message: "Client component imports node:fs.",
        evidence: "node:fs import found in a client component",
      },
      recommendation: "Move filesystem access to a server-only module.",
    });

    expect(finding.ruleId).toBe("B-012");
    expect(finding.ruleName).toBe("Server Code In Client Component");
    expect(finding.category).toBe("ui");
    expect(finding.severity).toBe("critical");
    expect(finding.confidence).toBe("confirmed");
    expect(finding.filePath).toBe("src/components/FileReader.tsx");
    expect(finding.line).toBe(4);
    expect(finding.column).toBe(1);
    expect(finding.message).toBe("Client component imports node:fs.");
    expect(finding.evidence[0]?.message).toBe(
      "node:fs import found in a client component",
    );
    expect(finding.recommendation).toBe(
      "Move filesystem access to a server-only module.",
    );
  });

  test("creates finding title from message when title is missing", () => {
    expect(
      createFindingTitle({
        title: "",
        message:
          "This component mixes layout rendering, API calls, and business behavior in one place.",
      }),
    ).toBe("This component mixes layout rendering, API calls, and business behavior in one place.");
  });

  test("truncates very long generated title", () => {
    const title = createFindingTitle({
      message: "x".repeat(200),
    });

    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith("...")).toBe(true);
  });

  test("creates finding recommendation from string", () => {
    const recommendation = createFindingRecommendation(
      "Extract business logic into a service.",
    );

    expect(recommendation).toBe("Extract business logic into a service.");
  });

  test("returns undefined for blank recommendation", () => {
    expect(createFindingRecommendation("   ")).toBeUndefined();
    expect(createFindingRecommendation(undefined)).toBeUndefined();
  });

  test("creates normalized finding location", () => {
    const location = createFindingLocation({
      filePath: "./src\\components\\Hero.tsx",
      line: -1,
      column: 0,
    });

    expect(location).toEqual({
      filePath: "src/components/Hero.tsx",
      line: 1,
      column: 1,
    });
  });

  test("creates deterministic finding id", () => {
    const id = createFindingId({
      ruleId: "B-001",
      filePath: "./src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    const sameId = createFindingId({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      line: 12,
      column: 5,
      message: "Component is too large.",
    });

    expect(id).toBe(sameId);
    expect(id).toMatch(/^B-001:src\/components\/Hero\.tsx:12:5:/);
  });

  test("normalizes create finding input", () => {
    const input = normalizeCreateFindingInput({
      ruleId: " B-001 ",
      ruleName: " Oversized Component ",
      category: " ui ",
      severity: "warning",
      confidence: "confirmed",
      filePath: "./src/components/Hero.tsx",
      line: -1,
      column: 0,
      message: " Component is too large. ",
      title: " Oversized component ",
      recommendation: " Split it. ",
    });

    expect(input.ruleId).toBe("B-001");
    expect(input.ruleName).toBe("Oversized Component");
    expect(input.category).toBe("ui");
    expect(input.filePath).toBe("src/components/Hero.tsx");
    expect(input.line).toBe(1);
    expect(input.column).toBe(1);
    expect(input.message).toBe("Component is too large.");
    expect(input.title).toBe("Oversized component");
    expect(input.recommendation).toBe("Split it.");
  });

  test("normalizes invalid severity and confidence to safe defaults", () => {
    const finding = createFinding({
      ruleId: "CUSTOM",
      category: "general",
      severity: "high" as Finding["severity"],
      confidence: "certain" as Finding["confidence"],
      filePath: "src/file.ts",
      line: 1,
      column: 1,
      message: "Invalid values should be normalized.",
    });

    expect(finding.severity).toBe("warning");
    expect(finding.confidence).toBe("possible");
  });

  test("keeps evidence array empty when evidence is missing", () => {
    const finding = createFinding({
      ruleId: "A-001",
      filePath: "README.md",
      message: "README missing.",
    });

    expect(finding.evidence).toEqual([]);
  });

  test("supports evidence string by converting it into evidence object", () => {
    const finding = createFinding({
      ruleId: "A-001",
      filePath: "README.md",
      message: "README missing.",
      evidence: ["README.md file was not found."],
    });

    expect(finding.evidence).toHaveLength(1);
    expect(finding.evidence[0]?.kind).toBe("text");
    expect(finding.evidence[0]?.message).toBe("README.md file was not found.");
  });

  test("supports object evidence and normalizes its location", () => {
    const finding = createFinding({
      ruleId: "B-001",
      filePath: "src/components/Hero.tsx",
      message: "Component is large.",
      evidence: [
        {
          kind: "source",
          message: "Long component body.",
          filePath: "./src/components/Hero.tsx",
          line: -1,
          column: 0,
          snippet: "export function Hero() {}",
        },
      ],
    });

    expect(finding.evidence[0]).toMatchObject({
      kind: "source",
      message: "Long component body.",
      filePath: "src/components/Hero.tsx",
      line: 1,
      column: 1,
      snippet: "export function Hero() {}",
    });
  });
});