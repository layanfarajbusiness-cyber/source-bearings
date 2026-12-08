/**
 * Public rule ID contract for `procli quality`.
 *
 * Canonical public format:
 *
 *   <CATEGORY>-<THREE_DIGITS>
 *
 * Examples:
 *   A-001
 *   E-001
 *   G-001
 *   M-001
 *   P-001
 *   R-001
 *   T-001
 *   U-001
 *   X-001
 *
 * Legacy/internal IDs such as G-001, M-001, P-001, T-001, X-001, U-001,
 * R-001, S-001, and E-001 may exist during migration, but must not leak
 * into terminal output, JSON reports, baselines, suppressions, or docs
 * as public IDs.
 */

const CANONICAL_PUBLIC_RULE_ID_RE = /^[A-Z]-[0-9]{3}$/;
const LEGACY_COMPACT_RULE_ID_RE = /^([A-Z])([0-9]{3})$/;

export type PublicRuleId = `${Uppercase<string>}-${number}`;

export function isCanonicalPublicRuleId(ruleId: string): boolean {
  return CANONICAL_PUBLIC_RULE_ID_RE.test(ruleId);
}

export function isLegacyCompactRuleId(ruleId: string): boolean {
  return LEGACY_COMPACT_RULE_ID_RE.test(ruleId);
}

/**
 * Converts known legacy compact rule IDs into the canonical public format.
 *
 * This function is intentionally small and predictable:
 * - A-001 stays A-001
 * - G-001 becomes G-001
 * - M-001 becomes M-001
 * - Invalid IDs are returned unchanged so callers can decide whether to fail.
 */
export function toPublicRuleId(ruleId: string): string {
  const normalized = String(ruleId).trim().toUpperCase();

  if (isCanonicalPublicRuleId(normalized)) {
    return normalized;
  }

  const legacyMatch = normalized.match(LEGACY_COMPACT_RULE_ID_RE);

  if (legacyMatch) {
    const [, category, numericPart] = legacyMatch;
    return `${category}-${numericPart}`;
  }

  return normalized;
}

export function assertCanonicalPublicRuleId(ruleId: string): void {
  if (!isCanonicalPublicRuleId(ruleId)) {
    throw new Error(
      `Invalid public rule ID "${ruleId}". Expected format "<CATEGORY>-<THREE_DIGITS>", for example "A-001".`,
    );
  }
}
