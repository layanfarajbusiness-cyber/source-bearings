import type { Finding, GroupedFinding } from "../findings/finding.types";
import type { Recommendation } from "../recommendations/recommendation.types";

export function enrichRecommendationsWithExamples(input: {
  recommendations: Recommendation[];
  findings: Finding[];
  groupedFindings: GroupedFinding[];
}): Recommendation[] {
  return input.recommendations.map((recommendation) => {
    const record = asRecord(recommendation);
    const relatedFindingIds = uniqueTextList(record.relatedFindingIds);
    const title = normalizeMatchText(
      stringFromRecord(record, "title") ||
      stringFromRecord(record, "message") ||
      stringFromRecord(record, "ruleName"),
    );
    const ruleId = normalizeMatchText(stringFromRecord(record, "ruleId"));

    const matchedFindings = input.findings.filter((finding) => {
      const findingRecord = asRecord(finding);
      const findingId = String(finding.id ?? "").trim();

      if (findingId && relatedFindingIds.includes(findingId)) {
        return true;
      }

      const findingTitle = normalizeMatchText(
        String(
          finding.title ??
            findingRecord.message ??
            finding.ruleName ??
            "",
        ),
      );
      const findingRuleId = normalizeMatchText(String(finding.ruleId ?? ""));

      return (
        (title && findingTitle && matchTextLoosely(title, findingTitle)) ||
        (ruleId && findingRuleId && ruleId === findingRuleId) ||
        (title &&
          normalizeMatchText(String(findingRecord.recommendation ?? "")) &&
          matchTextLoosely(
            title,
            normalizeMatchText(String(findingRecord.recommendation ?? "")),
          ))
      );
    });

    const matchedGroups = input.groupedFindings.filter((group) => {
      const groupTitle = normalizeMatchText(String(group.title ?? group.key ?? ""));
      const groupIds = Array.isArray(group.relatedFindingIds) ? group.relatedFindingIds : [];

      return (
        (title && groupTitle && matchTextLoosely(title, groupTitle)) ||
        groupIds.some((id) => relatedFindingIds.includes(String(id)))
      );
    });

    const exampleFiles = uniqueTextList([
      ...uniqueTextList(record.exampleFiles),
      ...uniqueTextList(record.affectedFiles),
      ...matchedGroups.flatMap((group) =>
        uniqueTextList(asRecord(group).exampleFiles),
      ),
      ...matchedFindings.map((finding) => String(finding.filePath ?? "").trim()),
    ]).slice(0, 5);

    const mergedRelatedFindingIds = uniqueTextList([
      ...relatedFindingIds,
      ...matchedGroups.flatMap((group) => group.relatedFindingIds ?? []),
      ...matchedFindings.map((finding) => finding.id),
    ]);

    const findingCount =
      numberFromRecord(record, "findingCount") ??
      numberFromRecord(record, "count") ??
      Math.max(mergedRelatedFindingIds.length, matchedFindings.length, exampleFiles.length, 1);

    return {
      ...recommendation,
      findingCount,
      count: findingCount,
      relatedFindingIds: mergedRelatedFindingIds,
      exampleFiles,
    };
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? { ...value } as Record<string, unknown> : {};
}

function stringFromRecord(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

function numberFromRecord(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];

  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }

  return undefined;
}

function uniqueTextList(value: unknown): string[] {
  const list = Array.isArray(value) ? value : [value];

  return [
    ...new Set(
      list
        .flatMap((item) => Array.isArray(item) ? item : [item])
        .map((item) => String(item ?? "").trim())
        .filter(Boolean),
    ),
  ];
}

function normalizeMatchText(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchTextLoosely(left: string, right: string): boolean {
  if (!left || !right) return false;
  return left === right || left.includes(right) || right.includes(left);
}
