import { describe, expect, test } from "vitest";
import {
  buildClassificationReasons,
  createClassificationReason,
  createFallbackClassificationReason,
  createInferenceClassificationReason,
  createOverrideClassificationReason,
  createSignalClassificationReason,
  formatClassificationReason,
  formatClassificationReasons,
  getReasonsByConfidence,
  getReasonsByKind,
  getStrongestReason,
  getStrongestReasonConfidence,
  groupClassificationReasonsByConfidence,
  groupClassificationReasonsByKind,
  hasConfirmedClassificationReason,
  hasFallbackClassificationReason,
  hasOverrideClassificationReason,
  inferReasonConfidenceFromSignals,
  mergeClassificationReasons,
  normalizeClassificationReasons,
  reasonsFromSignals,
  summarizeClassificationReasonForFile,
  summarizeClassificationReasons,
} from "@procli/quality/classifier/classification-reasons";
import type {
  FileClassification,
  FileClassificationReason,
  FileClassificationSignal,
} from "@procli/quality/classifier/file-classification.types";

function createSignal(
  overrides: Partial<FileClassificationSignal> = {},
): FileClassificationSignal {
  return {
    role: "component",
    layer: "components",
    runtime: "shared",
    language: "typescript-react",
    source: "path",
    confidence: "likely",
    filePath: "src/components/Hero.tsx",
    line: 3,
    column: 5,
    reason: "  Component path segment  ",
    matchedText: "components/Hero.tsx",
    ...overrides,
  };
}

describe("classification-reasons", () => {
  test("normalizes ad hoc reasons", () => {
    const reason = createClassificationReason({
      kind: "signal",
      message: "  Found    component    signal  ",
      confidence: "likely",
      evidence: `${"x".repeat(250)} trailing`,
    });

    expect(reason).toMatchObject({
      kind: "signal",
      message: "Found component signal",
      confidence: "likely",
    });
    expect(reason.evidence).toHaveLength(240);
  });

  test("creates signal, inference, fallback, and override reasons", () => {
    const signalReason = createSignalClassificationReason(createSignal());
    const inferenceReason = createInferenceClassificationReason({
      role: "component",
      layer: "components",
      runtime: "shared",
      language: "typescript-react",
    });
    const fallbackReason = createFallbackClassificationReason(".\\notes\\README.md");
    const overrideReason = createOverrideClassificationReason({
      field: "runtime",
      value: "client",
    });

    expect(signalReason).toMatchObject({
      kind: "signal",
      confidence: "likely",
      evidence: "components/Hero.tsx",
    });
    expect(inferenceReason.message).toContain("role=component");
    expect(fallbackReason.message).toContain("notes/README.md");
    expect(overrideReason).toMatchObject({
      kind: "override",
      confidence: "confirmed",
      evidence: "manual-override",
    });
  });

  test("builds sorted reasons from signals, inference, fallback, and overrides", () => {
    const reasons = buildClassificationReasons({
      signals: [createSignal({ confidence: "confirmed" })],
      role: "component",
      layer: "components",
      runtime: "shared",
      language: "typescript-react",
      fallbackFilePath: "src/components/Hero.tsx",
      overrides: [{ field: "runtime", value: "client" }],
    });

    expect(reasons.map((reason) => reason.kind)).toEqual([
      "override",
      "signal",
      "inference",
    ]);
    expect(reasons.every((reason) => reason.confidence === "confirmed")).toBe(true);
  });

  test("adds fallback when no signals are present", () => {
    const reasons = buildClassificationReasons({
      role: "unknown",
      layer: "unknown",
      runtime: "unknown",
      language: "unknown",
      fallbackFilePath: "./src/unknown.custom",
    });

    expect(reasons.map((reason) => reason.kind)).toEqual([
      "inference",
      "fallback",
    ]);
    expect(hasFallbackClassificationReason(reasons)).toBe(true);
  });

  test("normalizes, dedupes, filters, and merges reasons", () => {
    const duplicate: FileClassificationReason = {
      kind: "signal",
      message: "Component signal",
      confidence: "likely",
      evidence: "path",
    };
    const merged = mergeClassificationReasons(
      [duplicate, duplicate],
      [
        {
          kind: "override",
          message: "Runtime override",
          confidence: "confirmed",
        },
      ],
    );

    expect(normalizeClassificationReasons([duplicate, duplicate])).toHaveLength(1);
    expect(merged.map((reason) => reason.kind)).toEqual(["override", "signal"]);
    expect(getReasonsByKind(merged, "signal")).toHaveLength(1);
    expect(getReasonsByConfidence(merged, "confirmed")).toHaveLength(1);
  });

  test("summarizes and groups reasons", () => {
    const reasons = [
      createSignalClassificationReason(createSignal({ confidence: "confirmed" })),
      createInferenceClassificationReason({
        role: "component",
        layer: "components",
        runtime: "shared",
        language: "typescript-react",
        confidence: "likely",
      }),
      createOverrideClassificationReason({ field: "runtime", value: "client" }),
    ];

    const summary = summarizeClassificationReasons(reasons);
    const byKind = groupClassificationReasonsByKind(reasons);
    const byConfidence = groupClassificationReasonsByConfidence(reasons);

    expect(summary).toMatchObject({
      totalReasons: 3,
      signalReasons: 1,
      inferenceReasons: 1,
      overrideReasons: 1,
      confirmedReasons: 2,
      likelyReasons: 1,
      strongestConfidence: "confirmed",
    });
    expect(byKind.map((group) => group.key)).toEqual([
      "inference",
      "override",
      "signal",
    ]);
    expect(byConfidence[0]).toMatchObject({ key: "confirmed", count: 2 });
  });

  test("finds strongest reason and formats reason text", () => {
    const possibleReason = createFallbackClassificationReason("src/unknown.custom");
    const confirmedReason = createOverrideClassificationReason({
      field: "role",
      value: "component",
      evidence: "fixture",
    });
    const reasons = [possibleReason, confirmedReason];

    expect(getStrongestReason(reasons)).toMatchObject({ kind: "override" });
    expect(getStrongestReasonConfidence(reasons)).toBe("confirmed");
    expect(hasConfirmedClassificationReason(reasons)).toBe(true);
    expect(hasOverrideClassificationReason(reasons)).toBe(true);
    expect(formatClassificationReason(confirmedReason)).toContain(
      "[confirmed] override",
    );
    expect(formatClassificationReasons(reasons)).toContain("Evidence: fixture.");
  });

  test("summarizes reasons from a file classification", () => {
    const reasons = reasonsFromSignals([
      createSignal({ confidence: "likely" }),
      createSignal({ confidence: "likely" }),
    ]);
    const classification: FileClassification = {
      filePath: "src/components/Hero.tsx",
      roles: ["component"],
      primaryRole: "component",
      layer: "components",
      runtime: "shared",
      language: "typescript-react",
      confidence: "likely",
      signals: [],
      reasons,
    };

    expect(reasons).toHaveLength(1);
    expect(summarizeClassificationReasonForFile(classification)).toMatchObject({
      totalReasons: 1,
      signalReasons: 1,
      strongestConfidence: "likely",
    });
  });

  test("infers confidence from the strongest signal", () => {
    expect(
      inferReasonConfidenceFromSignals([
        createSignal({ confidence: "possible" }),
        createSignal({ confidence: "likely" }),
      ]),
    ).toBe("likely");
    expect(
      inferReasonConfidenceFromSignals([
        createSignal({ confidence: "confirmed" }),
        createSignal({ confidence: "likely" }),
      ]),
    ).toBe("confirmed");
    expect(inferReasonConfidenceFromSignals([])).toBe("possible");
  });
});
