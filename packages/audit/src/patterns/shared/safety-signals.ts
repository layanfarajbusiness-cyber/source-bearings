import { hasAnySignal } from "./signal-utils";

export function hasAnySafetySignal(
  content: string,
  safetySignals: readonly string[],
): boolean {
  if (safetySignals.length === 0) return false;

  return hasAnySignal(content, safetySignals);
}

export function missingSafetySignal(
  content: string,
  safetySignals: readonly string[],
): boolean {
  return !hasAnySafetySignal(content, safetySignals);
}
