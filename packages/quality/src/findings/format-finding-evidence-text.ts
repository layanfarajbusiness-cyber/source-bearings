import type { FindingEvidence } from "./finding.types";

export function evidenceItemToText(evidence: FindingEvidence | unknown): string {
  if (typeof evidence === "string") {
    return compactText(evidence);
  }

  if (!evidence || typeof evidence !== "object") {
    return "";
  }

  const record = evidence as Record<string, unknown>;

  const trustedParts = [
    textValue(record.pattern),
    textValue(record.reason),
    textValue(record.affectedRole),
    textValue(record.recommendation),
    textValue(record.snippet),
  ].filter(Boolean);

  if (trustedParts.length > 0) {
    return compactText(trustedParts.join(" | "));
  }

  const legacyParts = [
    textValue(record.kind),
    textValue(record.message),
    textValue(record.description),
    textValue(record.value),
    textValue(record.text),
    textValue(record.source),
  ].filter(Boolean);

  return compactText(legacyParts.join(" | "));
}

export function evidenceToTextList(evidence: FindingEvidence[] | unknown): string[] {
  if (!Array.isArray(evidence)) return [];

  return evidence
    .map(evidenceItemToText)
    .map(compactText)
    .filter(Boolean);
}

export function evidenceToText(evidence: FindingEvidence[] | unknown): string {
  return evidenceToTextList(evidence).join("; ");
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function compactText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}
