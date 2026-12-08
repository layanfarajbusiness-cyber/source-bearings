import type { Finding } from "../../findings/finding.types";

export function normalizeRuleIds(values: readonly string[] | undefined): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const value of values ?? []) {
    const normalized = value.trim();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

export function shouldRunRule(input: {
  ruleId: string;
  enabledRuleIds?: readonly string[];
  disabledRuleIds?: readonly string[];
}): boolean {
  const enabled = new Set(normalizeRuleIds(input.enabledRuleIds));
  const disabled = new Set(normalizeRuleIds(input.disabledRuleIds));

  if (disabled.has(input.ruleId)) return false;
  if (enabled.size > 0 && !enabled.has(input.ruleId)) return false;

  return true;
}

export function filterFindingsByRuleSelection(
  findings: Finding[],
  input: {
    enabledRuleIds?: readonly string[];
    disabledRuleIds?: readonly string[];
  },
): Finding[] {
  return findings.filter((finding) =>
    shouldRunRule({
      ruleId: finding.ruleId,
      enabledRuleIds: input.enabledRuleIds,
      disabledRuleIds: input.disabledRuleIds,
    }),
  );
}
