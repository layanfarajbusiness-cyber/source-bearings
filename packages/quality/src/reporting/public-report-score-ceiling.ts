import {
  applyPublicScoreLoadAdjustment,
  calculatePublicScoreLoadAdjustment,
  type PublicScoreLoadAdjustment,
  type PublicScoreLoadInput,
} from "../scoring/public-score-load";

export type PublicReportScoreCeilingResult = PublicScoreLoadAdjustment;

export function applyPublicReportScoreCeiling(
  input: PublicScoreLoadInput,
): number {
  return applyPublicScoreLoadAdjustment(input);
}

export function explainPublicReportScoreCeiling(
  input: PublicScoreLoadInput,
): PublicReportScoreCeilingResult {
  return calculatePublicScoreLoadAdjustment(input);
}
