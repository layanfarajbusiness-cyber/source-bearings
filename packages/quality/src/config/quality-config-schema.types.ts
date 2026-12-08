import type { QualityConfig } from "./quality-config.types";

export type QualityConfigSchemaType =
  | "object"
  | "array"
  | "string"
  | "number"
  | "boolean";

export type QualityConfigSchemaProperty = {
  type: QualityConfigSchemaType | QualityConfigSchemaType[];
  required?: boolean;
  description: string;
  default?: unknown;
  enum?: string[];
  items?: QualityConfigSchemaProperty;
  properties?: Record<string, QualityConfigSchemaProperty>;
  additionalProperties?: boolean | QualityConfigSchemaProperty;
  minimum?: number;
  maximum?: number;
};

export type QualityConfigSchema = {
  title: string;
  description: string;
  type: "object";
  additionalProperties: boolean;
  properties: Record<keyof QualityConfig, QualityConfigSchemaProperty>;
};
