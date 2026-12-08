import {
  createFileClassification,
  createUnknownFileClassification,
  filterFileClassifications,
  summarizeFileClassifications,
  type FileClassification,
  type FileClassificationFilter,
  type FileClassificationInput,
  type FileClassificationSummary,
  type FileRole,
  type FileLayer,
  type FileRuntime,
  type FileLanguage,
} from "./file-classification.types";
import {
  detectFileRoles,
  type RoleDetectorOptions,
  type RoleDetectorResult,
} from "./role-detectors";

const THRESHOLD_11 = 11;
const THRESHOLD_12 = 12;
const THRESHOLD_13 = 13;
const THRESHOLD_14 = 14;
const THRESHOLD_15 = 15;
const THRESHOLD_16 = 16;
const THRESHOLD_17 = 17;
const THRESHOLD_18 = 18;
const THRESHOLD_19 = 19;
const THRESHOLD_20 = 20;

export type ClassifyFileInput = {
  filePath: string;
  source?: string;
  content?: string;
  extension?: string;
  manual?: Partial<FileClassificationInput>;
};

export type ClassifyFilesOptions = RoleDetectorOptions & {
  includeUnknown?: boolean;
  applyManualOverrides?: boolean;
  sort?: boolean;
};

export type ClassifyFilesResult = {
  classifications: FileClassification[];
  byPath: Map<string, FileClassification>;
  detectorResults: Map<string, RoleDetectorResult>;
  summary: FileClassificationSummary;
};

export type ClassificationGroup = {
  key: string;
  classifications: FileClassification[];
  count: number;
};

export function classifyFile(
  input: ClassifyFileInput,
  options: ClassifyFilesOptions = {},
): FileClassification {
  const filePath = normalizePath(input.filePath);

  if (!filePath) {
    return createUnknownFileClassification("unknown");
  }

  const source = input.source ?? input.content ?? "";

  const detectorResult = detectFileRoles(
    {
      filePath,
      source,
      extension: input.extension,
    },
    options,
  );

  const classification = createFileClassification({
    filePath,
    source,
    content: source,
    extension: input.extension,
    roles: detectorResult.roles,
    primaryRole: detectorResult.primaryRole,
    layer: detectorResult.layer,
    runtime: detectorResult.runtime,
    language: detectorResult.language,
    signals: detectorResult.signals,
    reasons: detectorResult.reasons,
  });

  if (options.applyManualOverrides === false || !input.manual) {
    return classification;
  }

  return createFileClassification({
    ...classification,
    ...input.manual,
    filePath,
    source,
    content: source,
    roles: input.manual.roles ?? classification.roles,
    primaryRole: input.manual.primaryRole ?? classification.primaryRole,
    layer: input.manual.layer ?? classification.layer,
    runtime: input.manual.runtime ?? classification.runtime,
    language: input.manual.language ?? classification.language,
    confidence: input.manual.confidence ?? classification.confidence,
    signals: input.manual.signals ?? classification.signals,
    reasons: [
      ...classification.reasons,
      ...(input.manual.reasons ?? []),
    ],
  });
}

export function classifyFiles(
  files: ClassifyFileInput[],
  options: ClassifyFilesOptions = {},
): ClassifyFilesResult {
  const detectorResults = new Map<string, RoleDetectorResult>();
  const byPath = new Map<string, FileClassification>();

  for (const file of files) {
    const filePath = normalizePath(file.filePath);

    if (!filePath) {
      continue;
    }

    const source = file.source ?? file.content ?? "";

    const detectorResult = detectFileRoles(
      {
        filePath,
        source,
        extension: file.extension,
      },
      options,
    );

    detectorResults.set(filePath, detectorResult);

    const classification = classifyFile(file, options);

    if (
      options.includeUnknown === false &&
      classification.primaryRole === "unknown"
    ) {
      continue;
    }

    byPath.set(filePath, classification);
  }

  const classifications = [...byPath.values()];
  const sortedClassifications =
    options.sort === false
      ? classifications
      : classifications.sort(compareFileClassifications);

  return {
    classifications: sortedClassifications,
    byPath,
    detectorResults,
    summary: summarizeFileClassifications(sortedClassifications),
  };
}

export function classifyFilesFromSources(
  sources: Record<string, string>,
  options: ClassifyFilesOptions = {},
): ClassifyFilesResult {
  return classifyFiles(
    Object.entries(sources).map(([filePath, source]) => ({
      filePath,
      source,
    })),
    options,
  );
}

export function getClassificationByPath(
  result: ClassifyFilesResult,
  filePath: string,
): FileClassification | undefined {
  return result.byPath.get(normalizePath(filePath));
}

export function requireClassificationByPath(
  result: ClassifyFilesResult,
  filePath: string,
): FileClassification {
  const classification = getClassificationByPath(result, filePath);

  if (!classification) {
    throw new Error(`No classification found for file: ${filePath}`);
  }

  return classification;
}

export function filterClassifiedFiles(
  result: ClassifyFilesResult,
  filter: FileClassificationFilter = {},
): FileClassification[] {
  return filterFileClassifications(result.classifications, filter);
}

export function getClassifiedFilesByRole(
  result: ClassifyFilesResult,
  role: FileRole,
): FileClassification[] {
  return result.classifications.filter((classification) =>
    classification.roles.includes(role),
  );
}

export function getClassifiedFilesByLayer(
  result: ClassifyFilesResult,
  layer: FileLayer,
): FileClassification[] {
  return result.classifications.filter(
    (classification) => classification.layer === layer,
  );
}

export function getClassifiedFilesByRuntime(
  result: ClassifyFilesResult,
  runtime: FileRuntime,
): FileClassification[] {
  return result.classifications.filter(
    (classification) => classification.runtime === runtime,
  );
}

export function getClassifiedFilesByLanguage(
  result: ClassifyFilesResult,
  language: FileLanguage,
): FileClassification[] {
  return result.classifications.filter(
    (classification) => classification.language === language,
  );
}

export function getUiClassifiedFiles(
  result: ClassifyFilesResult,
): FileClassification[] {
  return result.classifications.filter((classification) =>
    classification.roles.some((role) =>
      ["page", "layout", "component", "style"].includes(role),
    ),
  );
}

export function getApiClassifiedFiles(
  result: ClassifyFilesResult,
): FileClassification[] {
  return result.classifications.filter((classification) =>
    classification.roles.some((role) =>
      ["api_route", "route_handler"].includes(role),
    ),
  );
}

export function getTestClassifiedFiles(
  result: ClassifyFilesResult,
): FileClassification[] {
  return result.classifications.filter((classification) =>
    classification.roles.includes("test"),
  );
}

export function getConfigClassifiedFiles(
  result: ClassifyFilesResult,
): FileClassification[] {
  return result.classifications.filter((classification) =>
    classification.roles.includes("config"),
  );
}

export function getUnknownClassifiedFiles(
  result: ClassifyFilesResult,
): FileClassification[] {
  return result.classifications.filter(
    (classification) => classification.primaryRole === "unknown",
  );
}

export function groupClassificationsByRole(
  classifications: FileClassification[],
): ClassificationGroup[] {
  return groupClassifications(classifications, (classification) =>
    classification.primaryRole,
  );
}

export function groupClassificationsByLayer(
  classifications: FileClassification[],
): ClassificationGroup[] {
  return groupClassifications(classifications, (classification) =>
    classification.layer,
  );
}

export function groupClassificationsByRuntime(
  classifications: FileClassification[],
): ClassificationGroup[] {
  return groupClassifications(classifications, (classification) =>
    classification.runtime,
  );
}

export function groupClassificationsByLanguage(
  classifications: FileClassification[],
): ClassificationGroup[] {
  return groupClassifications(classifications, (classification) =>
    classification.language,
  );
}

export function createClassificationMap(
  classifications: FileClassification[],
): Map<string, FileClassification> {
  return new Map(
    classifications.map((classification) => [
      normalizePath(classification.filePath),
      classification,
    ]),
  );
}

export function mergeClassifications(
  base: FileClassification[],
  incoming: FileClassification[],
): FileClassification[] {
  const byPath = createClassificationMap(base);

  for (const classification of incoming) {
    byPath.set(normalizePath(classification.filePath), classification);
  }

  return [...byPath.values()].sort(compareFileClassifications);
}

export function compareFileClassifications(
  left: FileClassification,
  right: FileClassification,
): number {
  return (
    classificationRoleRank(right.primaryRole) -
      classificationRoleRank(left.primaryRole) ||
    classificationLayerRank(right.layer) -
      classificationLayerRank(left.layer) ||
    confidenceRank(right.confidence) - confidenceRank(left.confidence) ||
    left.filePath.localeCompare(right.filePath)
  );
}

function groupClassifications(
  classifications: FileClassification[],
  getKey: (classification: FileClassification) => string,
): ClassificationGroup[] {
  const groups = new Map<string, FileClassification[]>();

  for (const classification of classifications) {
    const key = getKey(classification);
    groups.set(key, [...(groups.get(key) ?? []), classification]);
  }

  return [...groups.entries()]
    .map(([key, groupClassifications]) => ({
      key,
      classifications: groupClassifications.sort(compareFileClassifications),
      count: groupClassifications.length,
    }))
    .sort((left, right) => right.count - left.count || left.key.localeCompare(right.key));
}

function classificationRoleRank(role: FileRole): number {
  const rank: Record<FileRole, number> = {
    route_handler: THRESHOLD_20,
    api_route: THRESHOLD_19,
    page: THRESHOLD_18,
    layout: THRESHOLD_17,
    component: THRESHOLD_16,
    hook: THRESHOLD_15,
    service: THRESHOLD_14,
    state: THRESHOLD_13,
    type: THRESHOLD_12,
    config: THRESHOLD_11,
    test: 10,
    fixture: 9,
    style: 8,
    script: 7,
    asset: 6,
    unknown: 0,
  };

  return rank[role];
}

function classificationLayerRank(layer: FileLayer): number {
  const rank: Record<FileLayer, number> = {
    app: THRESHOLD_20,
    pages: THRESHOLD_19,
    components: THRESHOLD_18,
    features: THRESHOLD_17,
    hooks: THRESHOLD_16,
    services: THRESHOLD_15,
    lib: THRESHOLD_14,
    server: THRESHOLD_13,
    client: THRESHOLD_12,
    shared: THRESHOLD_11,
    state: 10,
    types: 9,
    config: 8,
    tests: 7,
    public: 6,
    scripts: 5,
    unknown: 0,
  };

  return rank[layer];
}

function confidenceRank(
  confidence: FileClassification["confidence"],
): number {
  const rank: Record<FileClassification["confidence"], number> = {
    confirmed: 3,
    likely: 2,
    possible: 1,
  };

  return rank[confidence];
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}