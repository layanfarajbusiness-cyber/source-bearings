import type { DetectionResult } from "../types/pattern";
const VALIDATION_MODEL_ID = "validation_model";
const OWNERSHIP_MODEL_ID = "ownership_model";
const IMPORT_BOUNDARY_ID = "import_boundary";
const RUNTIME_PROBE_ID = "runtime_probe";
const VALIDATION_TEXT = "validation";
const OWNERSHIP_TEXT = "ownership";
const THRESHOLD_140 = 140;
const THRESHOLD_600 = 600;

const AST_TAINT_TEXT = "ast_taint";

export type AuditEvidenceSeverity = "critical" | "high" | "warning" | "info";
export type AuditEvidenceConfidence = "high" | "medium" | "low";

export type AuditEvidenceKind =
  | "static_pattern"
  | "ast_taint"
  | "auth_model"
  | "validation_model"
  | "ownership_model"
  | "import_boundary"
  | "config_model"
  | "dependency_audit"
  | "database_policy"
  | "runtime_probe"
  | "manual_review";

export type AuditEvidenceLocation = {
  filePath: string;
  line: number;
  column?: number;
  symbolName?: string;
};

export type AuditEvidenceItem = {
  id: string;
  kind: AuditEvidenceKind;
  title: string;
  severity: AuditEvidenceSeverity;
  confidence: AuditEvidenceConfidence;
  location: AuditEvidenceLocation;
  summary: string;
  sourceText?: string;
  reason: string;
  remediation?: string;
  patternId?: string;
  patternName?: string;
  relatedLocations?: AuditEvidenceLocation[];
  tags: string[];
};

export type AuditEvidenceBundle = {
  findingId: string;
  patternId: string;
  patternName: string;
  title: string;
  severity: AuditEvidenceSeverity;
  confidence: AuditEvidenceConfidence;
  launchBlocking: boolean;
  primaryLocation: AuditEvidenceLocation;
  items: AuditEvidenceItem[];
  summary: AuditEvidenceBundleSummary;
};

export type AuditEvidenceBundleSummary = {
  evidenceCount: number;
  highConfidenceCount: number;
  mediumConfidenceCount: number;
  lowConfidenceCount: number;
  kinds: AuditEvidenceKind[];
  files: string[];
  strongestSeverity: AuditEvidenceSeverity;
};

export function buildEvidenceBundleFromFinding(
  finding: DetectionResult,
): AuditEvidenceBundle {
  const primaryLocation: AuditEvidenceLocation = {
    filePath: finding.file,
    line: finding.line,
  };

  const items = buildEvidenceItemsFromFinding(finding);

  return {
    findingId: createFindingEvidenceId(finding),
    patternId: finding.patternId,
    patternName: finding.patternName,
    title: finding.title,
    severity: finding.severity,
    confidence: finding.confidence,
    launchBlocking: finding.launchBlocking,
    primaryLocation,
    items,
    summary: buildEvidenceBundleSummary(items, finding.severity),
  };
}

export function buildEvidenceItemsFromFinding(
  finding: DetectionResult,
): AuditEvidenceItem[] {
  const baseItem: AuditEvidenceItem = {
    id: createEvidenceItemId(finding, 1),
    kind: inferEvidenceKind(finding),
    title: finding.title,
    severity: finding.severity,
    confidence: finding.confidence,
    location: {
      filePath: finding.file,
      line: finding.line,
    },
    summary: finding.whatIsWrong,
    sourceText: extractSourceTextFromFinding(finding),
    reason: finding.whyThisHappened,
    remediation: finding.whatToDo,
    patternId: finding.patternId,
    patternName: finding.patternName,
    relatedLocations: extractRelatedLocations(finding),
    tags: inferEvidenceTags(finding),
  };

  const noteItems = parseStructuredNoteEvidence(finding);

  return dedupeEvidenceItems([baseItem, ...noteItems]);
}

export function parseStructuredNoteEvidence(
  finding: DetectionResult,
): AuditEvidenceItem[] {
  const note = finding.note ?? "";

  if (!note.trim()) {
    return [];
  }

  const items: AuditEvidenceItem[] = [];
  const lines = note
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const sourceLine = lines.find((line) => /^Source line\s+\d+/i.test(line));
  const sinkLine = lines.find((line) => /^Sink line\s+\d+/i.test(line));
  const importChainLine = lines.find((line) => /^Import chain:/i.test(line));
  const validationLine = lines.find((line) =>
    /^Validation evidence:/i.test(line),
  );
  const ownershipLine = lines.find((line) => /^Ownership/i.test(line));
  const runtimeLine = lines.find((line) => /^Runtime/i.test(line));

  if (sourceLine) {
    items.push(
      createNoteEvidenceItem({
        finding,
        index: items.length + 2,
        kind: AST_TAINT_TEXT,
        title: "Tainted source evidence",
        lineText: sourceLine,
        summary: sourceLine,
        tags: ["source", "taint"],
      }),
    );
  }

  if (sinkLine) {
    items.push(
      createNoteEvidenceItem({
        finding,
        index: items.length + 2,
        kind: AST_TAINT_TEXT,
        title: "Risky sink evidence",
        lineText: sinkLine,
        summary: sinkLine,
        tags: ["sink", "taint"],
      }),
    );
  }

  if (importChainLine) {
    items.push(
      createNoteEvidenceItem({
        finding,
        index: items.length + 2,
        kind: IMPORT_BOUNDARY_ID,
        title: "Import boundary evidence",
        lineText: importChainLine,
        summary: importChainLine,
        tags: ["import-graph", "client-boundary"],
      }),
    );
  }

  if (validationLine) {
    items.push(
      createNoteEvidenceItem({
        finding,
        index: items.length + 2,
        kind: VALIDATION_MODEL_ID,
        title: "Validation evidence",
        lineText: validationLine,
        summary: validationLine,
        tags: [VALIDATION_TEXT],
      }),
    );
  }

  if (ownershipLine) {
    items.push(
      createNoteEvidenceItem({
        finding,
        index: items.length + 2,
        kind: OWNERSHIP_MODEL_ID,
        title: "Ownership evidence",
        lineText: ownershipLine,
        summary: ownershipLine,
        tags: [OWNERSHIP_TEXT, "idor"],
      }),
    );
  }

  if (runtimeLine) {
    items.push(
      createNoteEvidenceItem({
        finding,
        index: items.length + 2,
        kind: RUNTIME_PROBE_ID,
        title: "Runtime probe evidence",
        lineText: runtimeLine,
        summary: runtimeLine,
        tags: ["runtime"],
      }),
    );
  }

  return items;
}

export function buildEvidenceBundleSummary(
  items: AuditEvidenceItem[],
  fallbackSeverity: AuditEvidenceSeverity,
): AuditEvidenceBundleSummary {
  const kinds = unique(items.map((item) => item.kind));
  const files = unique(items.map((item) => item.location.filePath));

  return {
    evidenceCount: items.length,
    highConfidenceCount: items.filter((item) => item.confidence === "high")
      .length,
    mediumConfidenceCount: items.filter((item) => item.confidence === "medium")
      .length,
    lowConfidenceCount: items.filter((item) => item.confidence === "low")
      .length,
    kinds,
    files,
    strongestSeverity: getStrongestSeverity(
      items.map((item) => item.severity),
      fallbackSeverity,
    ),
  };
}

export function inferEvidenceKind(finding: DetectionResult): AuditEvidenceKind {
  const text = [
    finding.patternId,
    finding.patternName,
    finding.title,
    finding.note ?? "",
  ]
    .join("\n")
    .toLowerCase();

  if (text.includes("runtime")) {
    return RUNTIME_PROBE_ID;
  }

  if (
    text.includes("rls") ||
    text.includes("row level security") ||
    text.includes("policy")
  ) {
    return "database_policy";
  }

  if (
    text.includes("dependency") ||
    text.includes("npm audit") ||
    text.includes("package")
  ) {
    return "dependency_audit";
  }

  if (
    text.includes("config") ||
    text.includes("header") ||
    text.includes("middleware")
  ) {
    return "config_model";
  }

  if (text.includes("import chain") || text.includes("client boundary")) {
    return IMPORT_BOUNDARY_ID;
  }

  if (text.includes(OWNERSHIP_TEXT) || text.includes("idor")) {
    return OWNERSHIP_MODEL_ID;
  }

  if (text.includes(VALIDATION_TEXT)) {
    return VALIDATION_MODEL_ID;
  }

  if (text.includes("auth")) {
    return "auth_model";
  }

  if (
    text.includes("taint") ||
    text.includes("source line") ||
    text.includes("sink line")
  ) {
    return AST_TAINT_TEXT;
  }

  return "static_pattern";
}

export function inferEvidenceTags(finding: DetectionResult): string[] {
  const tags = new Set<string>();

  tags.add(finding.patternId.toLowerCase());
  tags.add(finding.patternName);

  if (finding.launchBlocking) {
    tags.add("launch-blocking");
  }

  const text = [
    finding.title,
    finding.whatIsWrong,
    finding.whyThisHappened,
    finding.note ?? "",
  ]
    .join("\n")
    .toLowerCase();

  const mappings: Array<[RegExp, string]> = [
    [/auth|session|token|login/, "auth"],
    [/role|admin|permission/, "authorization"],
    [/idor|ownership|owner|tenant|user_id/, OWNERSHIP_TEXT],
    [/validation|schema|safeparse|parse/, VALIDATION_TEXT],
    [/rate.?limit|expensive|ai|provider/, "rate-limit"],
    [/secret|service.?role|private.?key|env/, "secret"],
    [/header|csp|cors|middleware|vercel|next\.config/, "config"],
    [/dependency|npm|package|vulnerab/, "dependency"],
    [/rls|row level security|policy/, "database"],
    [/runtime|probe|http/, "runtime"],
  ];

  for (const [pattern, tag] of mappings) {
    if (pattern.test(text)) {
      tags.add(tag);
    }
  }

  return [...tags].sort();
}

export function extractRelatedLocations(
  finding: DetectionResult,
): AuditEvidenceLocation[] {
  const note = finding.note ?? "";
  const locations: AuditEvidenceLocation[] = [];

  const sourceMatch = /Source line\s+(\d+)/i.exec(note);
  const sinkMatch = /Sink line\s+(\d+)/i.exec(note);

  if (sourceMatch?.[1]) {
    locations.push({
      filePath: finding.file,
      line: Number(sourceMatch[1]),
      symbolName: "source",
    });
  }

  if (sinkMatch?.[1]) {
    locations.push({
      filePath: finding.file,
      line: Number(sinkMatch[1]),
      symbolName: "sink",
    });
  }

  const importChainMatch = /Import chain:\s*(.+)$/im.exec(note);

  if (importChainMatch?.[1]) {
    const chainFiles = importChainMatch[1]
      .split(/\s*->\s*/)
      .map((item) => item.trim())
      .filter(Boolean);

    for (const filePath of chainFiles) {
      locations.push({
        filePath,
        line: 1,
        symbolName: "import-chain",
      });
    }
  }

  return dedupeLocations(locations);
}

export function formatEvidenceBundleMarkdown(
  bundle: AuditEvidenceBundle,
): string {
  const lines = [
    `### ${bundle.title}`,
    "",
    `- Pattern: ${bundle.patternId} (${bundle.patternName})`,
    `- Severity: ${bundle.severity}`,
    `- Confidence: ${bundle.confidence}`,
    `- Launch blocking: ${bundle.launchBlocking ? "yes" : "no"}`,
    `- Location: ${bundle.primaryLocation.filePath}:${bundle.primaryLocation.line}`,
    "",
    "Evidence:",
    ...bundle.items.map(
      (item, index) =>
        `${index + 1}. [${item.kind}] ${item.summary} (${item.location.filePath}:${item.location.line})`,
    ),
  ];

  return lines.join("\n");
}

function createNoteEvidenceItem(input: {
  finding: DetectionResult;
  index: number;
  kind: AuditEvidenceKind;
  title: string;
  lineText: string;
  summary: string;
  tags: string[];
}): AuditEvidenceItem {
  return {
    id: createEvidenceItemId(input.finding, input.index),
    kind: input.kind,
    title: input.title,
    severity: input.finding.severity,
    confidence: input.finding.confidence,
    location: {
      filePath: input.finding.file,
      line: extractLineNumber(input.lineText) ?? input.finding.line,
    },
    summary: input.summary,
    sourceText: input.lineText,
    reason: input.finding.whyThisHappened,
    remediation: input.finding.whatToDo,
    patternId: input.finding.patternId,
    patternName: input.finding.patternName,
    relatedLocations: [],
    tags: unique([...input.tags, input.finding.patternId.toLowerCase()]).sort(),
  };
}

function extractSourceTextFromFinding(
  finding: DetectionResult,
): string | undefined {
  if (finding.note?.trim()) {
    return compact(finding.note, THRESHOLD_600);
  }

  return undefined;
}

function extractLineNumber(text: string): number | null {
  const match = /\bline\s+(\d+)/i.exec(text);

  if (!match?.[1]) {
    return null;
  }

  return Number(match[1]);
}

function createFindingEvidenceId(finding: DetectionResult): string {
  return slug(
    [finding.patternId, finding.file, finding.line, finding.title].join(":"),
  );
}

function createEvidenceItemId(finding: DetectionResult, index: number): string {
  return slug(
    ["evidence", finding.patternId, finding.file, finding.line, index].join(
      ":",
    ),
  );
}

function getStrongestSeverity(
  severities: AuditEvidenceSeverity[],
  fallback: AuditEvidenceSeverity,
): AuditEvidenceSeverity {
  const values = severities.length > 0 ? severities : [fallback];

  return (
    [...values].sort((a, b) => severityScore(b) - severityScore(a))[0] ??
    fallback
  );
}

function severityScore(severity: AuditEvidenceSeverity): number {
  switch (severity) {
    case "critical":
      return 4;
    case "high":
      return 3;
    case "warning":
      return 2;
    case "info":
      return 1;
  }
}

function dedupeEvidenceItems(items: AuditEvidenceItem[]): AuditEvidenceItem[] {
  const seen = new Set<string>();
  const result: AuditEvidenceItem[] = [];

  for (const item of items) {
    const key = [
      item.kind,
      item.location.filePath,
      item.location.line,
      item.summary,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(item);
  }

  return result;
}

function dedupeLocations(
  locations: AuditEvidenceLocation[],
): AuditEvidenceLocation[] {
  const seen = new Set<string>();
  const result: AuditEvidenceLocation[] = [];

  for (const location of locations) {
    const key = [
      location.filePath,
      location.line,
      location.column ?? "",
      location.symbolName ?? "",
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    result.push(location);
  }

  return result;
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

function slug(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, THRESHOLD_140);
}

function compact(text: string, maxLength: number): string {
  const value = text.replace(/\s+/g, " ").trim();

  if (value.length <= maxLength) {
    return value;
  }

  return `${value.slice(0, maxLength - 3)}...`;
}
