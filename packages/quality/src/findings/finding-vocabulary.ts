/**
 * The scalar vocabulary a finding is described with.
 *
 * These sit in their own leaf module because both sides of the finding model
 * need them: `finding.types.ts` describes a finding, and
 * `classification/finding-risk.types.ts` describes how one is ranked, and each
 * refers to the other's terms. Giving the shared words a module with no
 * imports of its own is what keeps that from being a cycle.
 *
 * Nothing here may import anything. That is the whole point.
 */

export type FindingSeverity = "critical" | "warning" | "info";

export type FindingConfidence = "possible" | "likely" | "confirmed";

export type FindingMaturity = "experimental" | "heuristic" | "stable";

export type FindingVisibility = "visible" | "shadow";

export type FindingEvidenceStrength = "weak" | "medium" | "strong";
