import type { DetectionSignal } from "../detection-pipeline";

export type DataTransformationSignals = {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
};

const TRANSFORM_RE =
  /\.map\s*\([^)]*=>\s*\(?\s*\{[\s\S]{0,360}\b(id|name|date|amount|status|createdAt|updatedAt)\s*:|\bnew\s+Date\s*\(|\bNumber\s*\(|\bparseFloat\s*\(|\btoFixed\s*\(|\btoUpperCase\s*\(/i;

const LARGE_MAPPING_RE =
  /\.map\s*\([^)]*=>[\s\S]{0,800}\{[\s\S]{0,800}\}/i;

const GOOD_TRANSFORM_RE =
  /\b(mapper|adapter|serializer|toDto|toDTO|fromDto|fromDTO|normalize[A-Z]|serialize[A-Z]|create[A-Z].*Dto|DtoFactory)\b/i;

export function detectDataTransformationSignals(source: string): DataTransformationSignals {
  const positiveSignals: DetectionSignal[] = [];
  const negativeSignals: DetectionSignal[] = [];

  if (TRANSFORM_RE.test(source)) {
    positiveSignals.push({
      id: "local_data_transformation",
      evidence: "Local DTO/entity/date/status transformation logic appears in caller code.",
    });
  }

  if (LARGE_MAPPING_RE.test(source)) {
    positiveSignals.push({
      id: "large_mapping_block",
      evidence: "A larger map/adapter block appears inline.",
    });
  }

  if (GOOD_TRANSFORM_RE.test(source)) {
    negativeSignals.push({
      id: "shared_transformation_helper",
      evidence: "A mapper, adapter, serializer, DTO factory, or normalization helper is present.",
    });
  }

  return { positiveSignals, negativeSignals };
}
