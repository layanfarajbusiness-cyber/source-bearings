import type { Finding } from "../../findings/finding.types";
import type {
  RuleCategory,
  RuleConfidence,
  RuleMaturity,
  Severity,
} from "../core/rule.types";
import { findLocation } from "./location-utils";
import { normalizePath } from "./path-utils";

export type CreateRuleFindingInput = {
  ruleId: string;
  ruleName: string;
  category: RuleCategory;
  severity?: Severity;
  confidence?: RuleConfidence;
  maturity?: RuleMaturity;
  filePath: string;
  source?: string;
  token?: string;
  title: string;
  message: string;
  recommendation: string;
  whyItMatters?: string;
  evidence?: string[];
  impactAreas?: Finding["impactAreas"];
  relatedFiles?: string[];
  tags?: string[];
};

export function createRuleFinding(input: CreateRuleFindingInput): Finding {
  const location = findLocation(input.source, input.token);
  const filePath = normalizePath(input.filePath);
  const fingerprint = `${input.ruleId}:${filePath}:${location.line}:${input.title}`;

  return {
    id: fingerprint,
    ruleId: input.ruleId,
    ruleName: input.ruleName,
    category: input.category,
    severity: input.severity ?? "warning",
    confidence: input.confidence ?? "likely",
    maturity: input.maturity ?? "stable",
    filePath,
    startLine: location.line,
    startColumn: location.column,
    ...({
      line: location.line,
      column: location.column,
      fingerprint,
    } as { line: number; column: number; fingerprint: string }),
    title: input.title,
    ...({
      message: input.message,
    } as { message: string }),
    problem: input.message,
    evidence: input.evidence ?? [input.message],
    whyItMatters:
      input.whyItMatters ??
      "Consistent rule findings make quality issues easier to understand, compare, and fix.",
    recommendation: input.recommendation,
    impactAreas: input.impactAreas ?? ["maintainability"],
    relatedFiles: input.relatedFiles ?? [],
    tags: input.tags ?? [input.category],
    dedupeKey: fingerprint,
    ...({
      createdAt: "2026-01-01T00:00:00.000Z",
    } as { createdAt: string }),
  };
}

export function dedupeRuleFindings(findings: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  const result: Finding[] = [];

  for (const finding of findings) {
    const compatibilityFinding = finding as Finding & { fingerprint?: string };
    const key =
      finding.dedupeKey ??
      compatibilityFinding.fingerprint ??
      `${finding.ruleId}:${finding.filePath}:${finding.title}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(finding);
  }

  return result;
}
