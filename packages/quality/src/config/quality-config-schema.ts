import type {
  QualityConfigSchema,
  QualityConfigSchemaProperty,
  QualityConfigSchemaType,
} from "./quality-config-schema.types";
import { QUALITY_CONFIG_SCHEMA } from "./quality-config-schema-definition";
export type {
  QualityConfigSchema,
  QualityConfigSchemaProperty,
  QualityConfigSchemaType,
} from "./quality-config-schema.types";

import {
  QUALITY_FAIL_ON_SEVERITIES,
  QUALITY_OUTPUT_FORMATS,
  QUALITY_SEVERITIES,
  type QualityBaselineConfig,
  type QualityConfig,
  type QualityFailOnSeverity,
  type QualityOutputConfig,
  type QualityOutputFormat,
  type QualityRuleOverride,
  type QualitySeverity,
} from "./quality-config.types";


export function getQualityConfigSchema(): QualityConfigSchema {
  return QUALITY_CONFIG_SCHEMA;
}

export function getQualityConfigSchemaProperty(
  key: keyof QualityConfig,
): QualityConfigSchemaProperty {
  return QUALITY_CONFIG_SCHEMA.properties[key];
}

export function getQualityConfigSchemaKeys(): Array<keyof QualityConfig> {
  return Object.keys(QUALITY_CONFIG_SCHEMA.properties) as Array<keyof QualityConfig>;
}

export function isQualityConfigSchemaKey(
  value: string,
): value is keyof QualityConfig {
  return Object.prototype.hasOwnProperty.call(
    QUALITY_CONFIG_SCHEMA.properties,
    value,
  );
}

export function getQualityConfigRequiredKeys(): Array<keyof QualityConfig> {
  return getQualityConfigSchemaKeys().filter(
    (key) => QUALITY_CONFIG_SCHEMA.properties[key].required === true,
  );
}

export function getQualityConfigDefaultValue(
  key: keyof QualityConfig,
): unknown {
  return QUALITY_CONFIG_SCHEMA.properties[key].default;
}

export function createQualityConfigJsonSchema(): Record<string, unknown> {
  return toJsonSchema(QUALITY_CONFIG_SCHEMA);
}

export function createQualityConfigSchemaForDocs(): Array<{
  key: keyof QualityConfig;
  type: string;
  required: boolean;
  defaultValue: string;
  description: string;
}> {
  return getQualityConfigSchemaKeys().map((key) => {
    const property = QUALITY_CONFIG_SCHEMA.properties[key];

    return {
      key,
      type: formatSchemaType(property.type),
      required: property.required === true,
      defaultValue:
        property.default === undefined
          ? ""
          : JSON.stringify(property.default),
      description: property.description,
    };
  });
}

export function validateConfigKeyAgainstSchema(
  key: string,
  value: unknown,
): {
  ok: boolean;
  message?: string;
} {
  if (!isQualityConfigSchemaKey(key)) {
    return {
      ok: false,
      message: `Unknown quality config key "${key}".`,
    };
  }

  const property = getQualityConfigSchemaProperty(key);

  return validateSchemaValue(value, property, key);
}

export function validateQualityOutputFormatValue(
  value: unknown,
): value is QualityOutputFormat {
  return (
    typeof value === "string" &&
    QUALITY_OUTPUT_FORMATS.includes(value as QualityOutputFormat)
  );
}

export function validateQualitySeverityValue(
  value: unknown,
): value is QualitySeverity {
  return (
    typeof value === "string" &&
    QUALITY_SEVERITIES.includes(value as QualitySeverity)
  );
}

export function validateQualityFailOnSeverityValue(
  value: unknown,
): value is QualityFailOnSeverity {
  return (
    typeof value === "string" &&
    QUALITY_FAIL_ON_SEVERITIES.includes(value as QualityFailOnSeverity)
  );
}

export function createRuleOverrideSchema(): QualityConfigSchemaProperty {
  return {
    type: "object",
    description: "Per-rule override schema.",
    properties: {
      enabled: {
        type: "boolean",
        required: false,
        description: "Whether this rule is enabled.",
      },
      severity: {
        type: "string",
        required: false,
        description: "Override severity for this rule.",
        enum: [...QUALITY_SEVERITIES],
      },
      options: {
        type: "object",
        required: false,
        description: "Rule-specific options.",
        additionalProperties: true,
      },
    },
    additionalProperties: false,
  };
}

export function createOutputConfigSchema(): QualityConfigSchemaProperty {
  return QUALITY_CONFIG_SCHEMA.properties.output;
}

export function createBaselineConfigSchema(): QualityConfigSchemaProperty {
  return QUALITY_CONFIG_SCHEMA.properties.baseline;
}

export function isQualityRuleOverride(value: unknown): value is QualityRuleOverride {
  if (!isRecord(value)) {
    return false;
  }

  if (value.enabled !== undefined && typeof value.enabled !== "boolean") {
    return false;
  }

  if (
    value.severity !== undefined &&
    !validateQualitySeverityValue(value.severity)
  ) {
    return false;
  }

  if (value.options !== undefined && !isRecord(value.options)) {
    return false;
  }

  return true;
}

export function isQualityOutputConfig(value: unknown): value is QualityOutputConfig {
  if (!isRecord(value)) {
    return false;
  }

  return (
    Array.isArray(value.formats) &&
    value.formats.every(validateQualityOutputFormatValue) &&
    typeof value.writeToFile === "boolean" &&
    typeof value.outputDir === "string" &&
    typeof value.prettyJson === "boolean"
  );
}

export function isQualityBaselineConfig(
  value: unknown,
): value is QualityBaselineConfig {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.enabled === "boolean" &&
    typeof value.path === "string" &&
    typeof value.update === "boolean"
  );
}

function validateSchemaValue(
  value: unknown,
  property: QualityConfigSchemaProperty,
  path: string,
): {
  ok: boolean;
  message?: string;
} {
  const allowedTypes = Array.isArray(property.type)
    ? property.type
    : [property.type];

  if (!allowedTypes.some((type) => matchesSchemaType(value, type))) {
    return {
      ok: false,
      message: `${path} must be ${formatSchemaType(property.type)}.`,
    };
  }

  if (
    property.enum &&
    typeof value === "string" &&
    !property.enum.includes(value)
  ) {
    return {
      ok: false,
      message: `${path} must be one of: ${property.enum.join(", ")}.`,
    };
  }

  if (
    typeof value === "number" &&
    typeof property.minimum === "number" &&
    value < property.minimum
  ) {
    return {
      ok: false,
      message: `${path} must be greater than or equal to ${property.minimum}.`,
    };
  }

  if (
    typeof value === "number" &&
    typeof property.maximum === "number" &&
    value > property.maximum
  ) {
    return {
      ok: false,
      message: `${path} must be less than or equal to ${property.maximum}.`,
    };
  }

  return {
    ok: true,
  };
}

function matchesSchemaType(
  value: unknown,
  type: QualityConfigSchemaType,
): boolean {
  switch (type) {
    case "object":
      return isRecord(value);

    case "array":
      return Array.isArray(value);

    case "string":
      return typeof value === "string";

    case "number":
      return typeof value === "number" && Number.isFinite(value);

    case "boolean":
      return typeof value === "boolean";

    default:
      return assertNeverSchemaType(type);
  }
}

function toJsonSchema(schema: QualityConfigSchema): Record<string, unknown> {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: schema.title,
    description: schema.description,
    type: schema.type,
    additionalProperties: schema.additionalProperties,
    properties: mapObjectValues(schema.properties, propertyToJsonSchema),
  };
}

function propertyToJsonSchema(
  property: QualityConfigSchemaProperty,
): Record<string, unknown> {
  const output: Record<string, unknown> = {
    type: property.type,
    description: property.description,
  };

  if (property.default !== undefined) {
    output.default = property.default;
  }

  if (property.enum) {
    output.enum = property.enum;
  }

  if (property.minimum !== undefined) {
    output.minimum = property.minimum;
  }

  if (property.maximum !== undefined) {
    output.maximum = property.maximum;
  }

  if (property.items) {
    output.items = propertyToJsonSchema(property.items);
  }

  if (property.properties) {
    output.properties = mapObjectValues(property.properties, propertyToJsonSchema);
  }

  if (property.additionalProperties !== undefined) {
    output.additionalProperties =
      typeof property.additionalProperties === "boolean"
        ? property.additionalProperties
        : propertyToJsonSchema(property.additionalProperties);
  }

  return output;
}

function mapObjectValues<TInput, TOutput>(
  input: Record<string, TInput>,
  mapper: (value: TInput) => TOutput,
): Record<string, TOutput> {
  return Object.fromEntries(
    Object.entries(input).map(([key, value]) => [key, mapper(value)]),
  );
}

function formatSchemaType(
  type: QualityConfigSchemaType | QualityConfigSchemaType[],
): string {
  return Array.isArray(type) ? type.join(" | ") : type;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertNeverSchemaType(value: never): never {
  throw new Error(`Unsupported quality config schema type: ${String(value)}`);
}