/**
 * Universal element properties for the Procli Assurance Graph.
 *
 * Design commitment (§1.3 / invariant 2): no node or edge exists without a
 * `provenance` range. Uncited => not a fact => not in the graph. Every element
 * also records an `evidence` level (§6) describing *how Procli knows it exists*.
 */

/**
 * Where in the repository an element was observed. Every graph element carries
 * one; the invariant checker (§17) rejects a graph that contains an element
 * without a valid range.
 */
export interface Provenance {
  repo: string;
  branch: string;
  commit: string;
  file: string;
  /** Symbol name, or a deterministic file-level anchor when no narrower symbol is known. */
  symbol: string;
  /** 1-based inclusive line range. */
  startLine: number;
  endLine: number;
  /** 1-based inclusive start column when the extractor can locate it. */
  startColumn: number;
  /** 1-based inclusive end column when the extractor can locate it. */
  endColumn: number;
  /** Stable hash of the scanned file content that produced this evidence. */
  fileContentHash: string;
  /** Deterministic parser/adapter/rule that produced the evidence. */
  producer: string;
  /** Version of the producer contract. */
  producerVersion: string;
  /** Plain-language reason this range supports the graph fact. */
  reason: string;
}

/**
 * How Procli knows an element exists / a relationship holds (§6).
 *
 * - `observed`   — found directly in source/config.
 * - `structural` — a static relationship proves the connection (symbol
 *                  resolved, route matched).
 * - `runtime`    — execution proven by an ingested CI/test/coverage report (§8).
 * - `inferred`   — probable but unproven (dynamic/heuristic only).
 *
 * The fact layer never upgrades `inferred` to `structural`/`runtime` without an
 * actual resolution (invariant 4).
 */
export type EvidenceLevel = "observed" | "structural" | "runtime" | "inferred";

/** Whether an element's existence/type is certain or merely inferred. */
export type ElementConfidence = "certain" | "inferred";

export const EVIDENCE_RANK: Record<EvidenceLevel, number> = {
  inferred: 0,
  observed: 1,
  structural: 2,
  runtime: 3,
};

/**
 * Returns the stronger of two evidence levels. Used when the same relationship
 * accrues evidence from more than one producer (e.g. a structural edge later
 * proven by a runtime report).
 */
export function strongerEvidence(
  left: EvidenceLevel,
  right: EvidenceLevel,
): EvidenceLevel {
  return EVIDENCE_RANK[right] > EVIDENCE_RANK[left] ? right : left;
}

export function isValidProvenance(value: Provenance | null | undefined): value is Provenance {
  if (!value) {
    return false;
  }

  return (
    typeof value.repo === "string" &&
    value.repo.length > 0 &&
    typeof value.branch === "string" &&
    value.branch.length > 0 &&
    typeof value.commit === "string" &&
    value.commit.length > 0 &&
    typeof value.file === "string" &&
    value.file.length > 0 &&
    typeof value.symbol === "string" &&
    value.symbol.length > 0 &&
    Number.isInteger(value.startLine) &&
    Number.isInteger(value.endLine) &&
    Number.isInteger(value.startColumn) &&
    Number.isInteger(value.endColumn) &&
    typeof value.fileContentHash === "string" &&
    value.fileContentHash.length > 0 &&
    typeof value.producer === "string" &&
    value.producer.length > 0 &&
    typeof value.producerVersion === "string" &&
    value.producerVersion.length > 0 &&
    typeof value.reason === "string" &&
    value.reason.length > 0 &&
    value.startLine >= 1 &&
    value.endLine >= value.startLine &&
    value.startColumn >= 1 &&
    value.endColumn >= 1
  );
}

/** True when `inner` is fully contained within `outer` in the same file. */
export function rangeContains(outer: Provenance, inner: Provenance): boolean {
  return (
    outer.file === inner.file &&
    inner.startLine >= outer.startLine &&
    inner.endLine <= outer.endLine
  );
}

/** True when the two ranges overlap at all within the same file. */
export function rangeOverlaps(a: Provenance, b: Provenance): boolean {
  return a.file === b.file && a.startLine <= b.endLine && b.startLine <= a.endLine;
}

/** Number of lines spanned by a range (1-based inclusive). */
export function rangeSize(range: Provenance): number {
  return range.endLine - range.startLine + 1;
}
