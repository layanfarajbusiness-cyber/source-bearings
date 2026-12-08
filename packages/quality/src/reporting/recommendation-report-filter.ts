export function filterRecommendationsByApplicableGroups<T extends Record<string, unknown>>(
  recommendations: T[],
  groups: Array<Record<string, unknown>>,
): T[] {
  const applicableGroups = groups.filter((group) => !isTypeTestOnlyRecommendationGroup(group));

  const groupTitles = new Set(
    applicableGroups
      .map((group) => normalizeRecommendationGateText(group.title))
      .filter(Boolean),
  );

  if (groupTitles.size === 0) {
    return recommendations;
  }

  const filtered = recommendations.filter((recommendation) => {
    const title = normalizeRecommendationGateText(recommendation.title);
    if (!title) return true;

    if (isTypeTestOnlyRecommendation(recommendation)) {
      return false;
    }

    if (groupTitles.has(title)) return true;

    // Drop stale frontend boundary recommendations when final groups no longer contain them.
    if (
      title.includes("client imports server only code through barrel") ||
      title.includes("client imports server only") ||
      title.includes("client server boundary") ||
      title.includes("component imports api route directly") ||
      title.includes("component imports api route") ||
      title.includes("api route directly")
    ) {
      return false;
    }

    return true;
  });

  const deduped = dedupeRecommendationsByTitle(filtered);

  return deduped.length > 0 ? deduped : dedupeRecommendationsByTitle(recommendations);
}

function isTypeTestOnlyRecommendation(recommendation: Record<string, unknown>): boolean {
  const title = normalizeRecommendationGateText(recommendation.title);

  const noisyTypeTestTitle =
    title.includes("explicit any weakens typescript safety") ||
    title.includes("typescript error is suppressed") ||
    title.includes("ts ignore") ||
    title.includes("non null assertion") ||
    title.includes("public function is missing explicit types");

  if (!noisyTypeTestTitle) return false;

  const fileCandidates = [
    ...extractRecommendationFilePaths(recommendation.exampleFiles),
    ...extractRecommendationFilePaths(recommendation.affectedFiles),
    ...extractRecommendationFilePaths(recommendation.files),
  ];

  if (fileCandidates.length === 0) return false;

  return fileCandidates.every(isTypeTestRecommendationPath);
}

function extractRecommendationFilePaths(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        return String(record.filePath ?? record.path ?? record.file ?? "");
      }
      return "";
    })
    .map((item) => item.trim())
    .filter(Boolean);
}

function isTypeTestRecommendationPath(value: string): boolean {
  const filePath = value.replace(/\\/g, "/");

  return (
    /(^|\/)test-d\//i.test(filePath) ||
    /(^|\/)(type-tests?|__type-tests__)\//i.test(filePath) ||
    /\.d\.ts$/i.test(filePath)
  );
}

function isTypeTestOnlyRecommendationGroup(group: Record<string, unknown>): boolean {
  const title = normalizeRecommendationGateText(group.title);

  const noisyTypeTestTitle =
    title.includes("explicit any weakens typescript safety") ||
    title.includes("typescript error is suppressed") ||
    title.includes("ts ignore") ||
    title.includes("non null assertion") ||
    title.includes("public function is missing explicit types");

  if (!noisyTypeTestTitle) return false;

  const examples = Array.isArray(group.examples) ? group.examples : [];
  if (examples.length === 0) return false;

  return examples.every((example) => {
    const record = example && typeof example === "object" ? example as Record<string, unknown> : {};
    const filePath = String(record.filePath ?? "").replace(/\\/g, "/");

    return (
      /(^|\/)test-d\//i.test(filePath) ||
      /(^|\/)(type-tests?|__type-tests__)\//i.test(filePath) ||
      /\.d\.ts$/i.test(filePath)
    );
  });
}

function dedupeRecommendationsByTitle<T extends Record<string, unknown>>(
  recommendations: T[],
): T[] {
  const seen = new Set<string>();
  const result: T[] = [];

  for (const recommendation of recommendations) {
    const key = normalizeRecommendationGateText(recommendation.title);

    if (!key) {
      result.push(recommendation);
      continue;
    }

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(recommendation);
  }

  return result;
}

function normalizeRecommendationGateText(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[—–-]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
