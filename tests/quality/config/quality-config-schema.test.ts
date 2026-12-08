import { describe, expect, test } from "vitest";
import {
  createBaselineConfigSchema,
  createOutputConfigSchema,
  createQualityConfigJsonSchema,
  createQualityConfigSchemaForDocs,
  createRuleOverrideSchema,
  getQualityConfigDefaultValue,
  getQualityConfigRequiredKeys,
  getQualityConfigSchema,
  getQualityConfigSchemaKeys,
  getQualityConfigSchemaProperty,
  isQualityBaselineConfig,
  isQualityConfigSchemaKey,
  isQualityOutputConfig,
  isQualityRuleOverride,
  validateConfigKeyAgainstSchema,
  validateQualityFailOnSeverityValue,
  validateQualityOutputFormatValue,
  validateQualitySeverityValue,
} from "@procli/quality/config/quality-config-schema";

describe("quality-config-schema", () => {
  test("exposes stable schema keys and docs rows", () => {
    const keys = getQualityConfigSchemaKeys();
    const docs = createQualityConfigSchemaForDocs();

    expect(keys).toContain("rules");
    expect(keys).toContain("output");
    expect(getQualityConfigRequiredKeys()).toEqual([]);
    expect(docs.map((entry) => entry.key)).toEqual(keys);
    expect(getQualityConfigSchemaProperty("output").type).toBe("object");
    expect(getQualityConfigDefaultValue("output")).toBeUndefined();
  });

  test("builds JSON schema with nested properties", () => {
    const jsonSchema = createQualityConfigJsonSchema();

    expect(jsonSchema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(jsonSchema.title).toBe(getQualityConfigSchema().title);
    expect(jsonSchema.properties).toMatchObject({
      output: expect.objectContaining({ type: "object" }),
      baseline: expect.objectContaining({ type: "object" }),
    });
  });

  test("validates schema keys and value types with clear messages", () => {
    expect(isQualityConfigSchemaKey("output")).toBe(true);
    expect(isQualityConfigSchemaKey("notReal")).toBe(false);

    expect(validateConfigKeyAgainstSchema("notReal", true)).toEqual({
      ok: false,
      message: 'Unknown quality config key "notReal".',
    });
    expect(validateConfigKeyAgainstSchema("output", "json")).toEqual({
      ok: false,
      message: "output must be object.",
    });
  });

  test("validates enums and typed sub-configs", () => {
    expect(validateQualityOutputFormatValue("json")).toBe(true);
    expect(validateQualityOutputFormatValue("yaml")).toBe(false);
    expect(validateQualitySeverityValue("warning")).toBe(true);
    expect(validateQualitySeverityValue("severe")).toBe(false);
    expect(validateQualityFailOnSeverityValue("none")).toBe(true);
    expect(validateQualityFailOnSeverityValue("always")).toBe(false);

    expect(
      isQualityRuleOverride({
        enabled: true,
        severity: "warning",
        options: { threshold: 5 },
      }),
    ).toBe(true);
    expect(isQualityRuleOverride({ severity: "severe" })).toBe(false);
    expect(
      isQualityOutputConfig({
        formats: ["json", "summary"],
        writeToFile: true,
        outputDir: ".procli/quality",
        prettyJson: true,
      }),
    ).toBe(true);
    expect(isQualityOutputConfig({ formats: ["yaml"] })).toBe(false);
    expect(
      isQualityBaselineConfig({
        enabled: true,
        path: ".procli/quality-baseline.json",
        update: false,
      }),
    ).toBe(true);
    expect(isQualityBaselineConfig({ enabled: true, path: 42 })).toBe(false);
  });

  test("returns reusable nested schema fragments", () => {
    expect(createRuleOverrideSchema()).toMatchObject({
      type: "object",
      additionalProperties: false,
    });
    expect(createOutputConfigSchema()).toBe(getQualityConfigSchemaProperty("output"));
    expect(createBaselineConfigSchema()).toBe(
      getQualityConfigSchemaProperty("baseline"),
    );
  });

  test("throws a clear invariant error for unsupported internal schema types", () => {
    const property = getQualityConfigSchemaProperty("output");
    const originalType = property.type;
    const mutableProperty = property as unknown as { type: string | string[] };

    try {
      mutableProperty.type = "unsupported";

      expect(() => validateConfigKeyAgainstSchema("output", {})).toThrow(
        "Unsupported quality config schema type: unsupported",
      );
    } finally {
      mutableProperty.type = originalType;
    }
  });
});
