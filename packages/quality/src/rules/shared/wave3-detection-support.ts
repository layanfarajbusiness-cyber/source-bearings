import type { CreateFindingInput, Finding } from "../../findings/finding.types";
import { detectApiClientUsageSignals } from "./detectors/api-client-usage-detector";
import { detectApiErrorShapeSignals } from "./detectors/api-error-shape-detector";
import { detectApiResponseShapeSignals } from "./detectors/api-response-shape-detector";
import { detectDataTransformationSignals } from "./detectors/data-transformation-detector";
import { detectUiAsyncStateSignals } from "./detectors/ui-async-state-detector";
import { detectValidationBoundarySignals } from "./detectors/validation-boundary-detector";
import {
  createVisibleFindingOrShadowFinding,
  evaluateDetection,
  type DetectionCalibration,
  type DetectionSignal,
} from "./detection-pipeline";
const RULE_SCORE_12 = 12;
const RULE_SCORE_14 = 14;
const RULE_SCORE_16 = 16;
const RULE_SCORE_18 = 18;
const RULE_SCORE_20 = 20;
const RULE_SCORE_22 = 22;
const RULE_SCORE_24 = 24;
const RULE_SCORE_28 = 28;
const RULE_SCORE_34 = 34;
const RULE_SCORE_36 = 36;
const RULE_SCORE_40 = 40;
const RULE_SCORE_60 = 60;
const RULE_SCORE_80 = 80;
const RULE_SCORE_90 = 90;

const WAVE3_DETECTION_SUPPORT_30_THRESHOLD = 30;

export type Wave3FindingInput = CreateFindingInput & {
  source?: string;
  positiveSignals?: DetectionSignal[];
  negativeSignals?: DetectionSignal[];
  calibration?: DetectionCalibration;
  strongContext?: boolean;
};

export const wave3DefaultCalibration: DetectionCalibration = {
  warningThreshold: RULE_SCORE_80,
  infoThreshold: RULE_SCORE_60,
  shadowThreshold: RULE_SCORE_40,
  positiveSignalWeights: {
    legacy_rule_detection: RULE_SCORE_36,
    raw_response_passthrough: RULE_SCORE_24,
    plain_or_nullable_result: RULE_SCORE_18,
    mixed_response_envelopes: RULE_SCORE_24,
    mixed_error_shapes: RULE_SCORE_24,
    string_error_shape: RULE_SCORE_16,
    raw_boundary_input: RULE_SCORE_24,
    raw_input_used_directly: RULE_SCORE_22,
    inline_api_client_logic: RULE_SCORE_20,
    inline_base_or_query_logic: RULE_SCORE_14,
    repeated_across_files: RULE_SCORE_34,
    local_data_transformation: RULE_SCORE_18,
    large_mapping_block: RULE_SCORE_22,
    component_uses_async_data: RULE_SCORE_24,
    async_data_rendered: RULE_SCORE_20,
    api_data_boundary_context: 10,
    ui_component_context: 10,
    source_backed_static_analysis: 10,
    subjective_repetition: RULE_SCORE_18,
    subjective_mixed_responsibilities: RULE_SCORE_22,
  },
  negativeSignalWeights: {
    normalized_response_contract: WAVE3_DETECTION_SUPPORT_30_THRESHOLD,
    shared_response_envelope: RULE_SCORE_28,
    shared_api_error_shape: WAVE3_DETECTION_SUPPORT_30_THRESHOLD,
    schema_or_validation_boundary: RULE_SCORE_34,
    dto_conversion_boundary: RULE_SCORE_22,
    central_api_client: RULE_SCORE_34,
    shared_transformation_helper: WAVE3_DETECTION_SUPPORT_30_THRESHOLD,
    loading_state_present: WAVE3_DETECTION_SUPPORT_30_THRESHOLD,
    error_state_present: WAVE3_DETECTION_SUPPORT_30_THRESHOLD,
    static_or_props_only_component: RULE_SCORE_36,
    delegated_to_helper: WAVE3_DETECTION_SUPPORT_30_THRESHOLD,
    audit_implementation_context: RULE_SCORE_90,
    quality_tooling_context: RULE_SCORE_90,
  },
  maxVisiblePerFile: 3,
};

const SUBJECTIVE_RULE_IDS = new Set(["B-014", "B-017", "B-018"]);

export function createWave3Finding(input: Wave3FindingInput): Finding | undefined {
  const sourceSignals = input.source ? signalsForRule(input.ruleId, input.source) : emptySignals();
  const evidenceSignals = evidenceBackedSignals(input);
  const subjectiveSignals = subjectiveSignalsForRule(input.ruleId);
  const repeatedSignals = repeatedSignalsForFinding(input);
  const positiveSignals = [
    ...sourceSignals.positiveSignals,
    ...evidenceSignals,
    ...contextSignalsForFinding(input),
    ...sourceBackedSignals(input),
    ...subjectiveSignals,
    ...repeatedSignals,
    ...(input.positiveSignals ?? []),
  ];
  const negativeSignals = [
    ...sourceSignals.negativeSignals,
    ...auditImplementationSignals(input.filePath),
    ...(input.negativeSignals ?? []),
  ];
  const evaluation = evaluateDetection({
    positiveSignals,
    negativeSignals,
    calibration: input.calibration ?? wave3DefaultCalibration,
    strongContext: input.strongContext ?? !SUBJECTIVE_RULE_IDS.has(input.ruleId),
    baseScore: SUBJECTIVE_RULE_IDS.has(input.ruleId) ? 8 : RULE_SCORE_14,
  });

  return createVisibleFindingOrShadowFinding({
    ...input,
    evaluation,
  });
}

function signalsForRule(ruleId: string, source: string): {
  positiveSignals: DetectionSignal[];
  negativeSignals: DetectionSignal[];
} {
  if (ruleId === "D-003" || ruleId === "D-009" || ruleId === "D-015") {
    return detectApiResponseShapeSignals(source);
  }

  if (ruleId === "D-014") {
    return detectApiErrorShapeSignals(source);
  }

  if (ruleId === "D-007") {
    return detectValidationBoundarySignals(source);
  }

  if (ruleId === "D-012") {
    return detectApiClientUsageSignals(source);
  }

  if (ruleId === "D-013") {
    return detectDataTransformationSignals(source);
  }

  if (ruleId === "B-007" || ruleId === "B-008") {
    return detectUiAsyncStateSignals(source);
  }

  if (ruleId === "B-014" || ruleId === "B-017" || ruleId === "B-018") {
    return {
      positiveSignals: detectUiAsyncStateSignals(source).positiveSignals,
      negativeSignals: delegatedLogicSignals(source),
    };
  }

  return emptySignals();
}

function evidenceBackedSignals(input: Wave3FindingInput): DetectionSignal[] {
  const evidenceCount = Array.isArray(input.evidence) ? input.evidence.length : input.evidence ? 1 : 0;
  const signals: DetectionSignal[] = [];

  if (evidenceCount > 0) {
    signals.push({
      id: "legacy_rule_detection",
      evidence: "The migrated rule produced concrete source evidence before pipeline scoring.",
    });
  }

  if (evidenceCount >= 4 && !SUBJECTIVE_RULE_IDS.has(input.ruleId)) {
    signals.push({
      id: "legacy_multiple_evidence_items",
      weight: RULE_SCORE_12,
      evidence: "The finding includes several independent evidence items.",
    });
  }

  return signals;
}

function repeatedSignalsForFinding(input: Wave3FindingInput): DetectionSignal[] {
  const relatedFiles = input.relatedFiles ?? [];
  if (relatedFiles.length === 0 && input.ruleId !== "D-013" && input.ruleId !== "D-012") {
    return [];
  }

  return [
    {
      id: "repeated_across_files",
      evidence: "The detector found repeated behavior across files or independent call sites.",
    },
  ];
}

function contextSignalsForFinding(input: Wave3FindingInput): DetectionSignal[] {
  if (SUBJECTIVE_RULE_IDS.has(input.ruleId)) {
    return [];
  }

  if (input.ruleId.startsWith("D-")) {
    return [
      {
        id: "api_data_boundary_context",
        evidence: "The finding is in an API/data-flow rule context.",
      },
    ];
  }

  if (input.ruleId.startsWith("B-")) {
    return [
      {
        id: "ui_component_context",
        evidence: "The finding is in a UI component/page rule context.",
      },
    ];
  }

  return [];
}

function sourceBackedSignals(input: Wave3FindingInput): DetectionSignal[] {
  if (!input.source || SUBJECTIVE_RULE_IDS.has(input.ruleId)) {
    return [];
  }

  return [
    {
      id: "source_backed_static_analysis",
      evidence: "The rule evaluated source text with shared Wave 3 static detectors.",
    },
  ];
}

function auditImplementationSignals(filePath: string): DetectionSignal[] {
  const normalizedPath = filePath.replace(/\\/g, "/");

  if (/^src\/audit\/(patterns|findings|reporting|detectors|rules)\//.test(normalizedPath)) {
    return [
      {
        id: "audit_implementation_context",
        evidence: "The file is procli audit implementation code; quality data-boundary rules stay conservative here.",
      },
    ];
  }

  if (/^scripts\/quality\//.test(normalizedPath)) {
    return [
      {
        id: "quality_tooling_context",
        evidence: "The file is quality-tooling or fixture harness code; Wave 3 API/data rules stay conservative here.",
      },
    ];
  }

  return [];
}

function subjectiveSignalsForRule(ruleId: string): DetectionSignal[] {
  if (ruleId === "B-014" || ruleId === "B-018") {
    return [
      {
        id: "subjective_repetition",
        evidence: "The subjective UI rule detected repeated structure and will stay conservative unless evidence is strong.",
      },
    ];
  }

  if (ruleId === "B-017") {
    return [
      {
        id: "subjective_mixed_responsibilities",
        evidence: "The subjective UI rule detected multiple responsibility signals and will stay conservative unless evidence is strong.",
      },
    ];
  }

  return [];
}

function delegatedLogicSignals(source: string): DetectionSignal[] {
  if (/\b(use[A-Z][A-Za-z0-9_]*|service\.|apiClient\.|mapper|adapter|serializer|helper)\b/.test(source)) {
    return [
      {
        id: "delegated_to_helper",
        evidence: "Some data access, transformation, or behavior appears delegated to a hook/service/helper.",
      },
    ];
  }

  return [];
}

function emptySignals(): { positiveSignals: DetectionSignal[]; negativeSignals: DetectionSignal[] } {
  return { positiveSignals: [], negativeSignals: [] };
}
