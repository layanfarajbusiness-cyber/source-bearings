/**
 * Deterministic identifier builders. Same repo + same inputs => identical ids,
 * which is what makes the whole fact layer reproducible (§0, invariant 5).
 *
 * Reuses the quality engine's `stableHash` so ids are stable across the
 * codebase.
 */
import { stableHash } from "@procli/shared/stable-hash";
import type { Provenance } from "./provenance.types";
import type { EdgeType } from "./edge.types";
import type { NodeType } from "./node.types";

export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

/** Deterministic key for a provenance range: file + symbol + lines. */
export function provenanceKey(p: Provenance): string {
  return [normalizePath(p.file), p.symbol ?? "", p.startLine, p.endLine].join(
    ":",
  );
}

export function buildNodeId(input: {
  type: NodeType;
  provenance: Provenance;
}): string {
  return `n:${input.type}:${stableHash(provenanceKey(input.provenance))}`;
}

export function buildEdgeId(input: {
  from: string;
  to: string | null;
  type: EdgeType;
  provenance: Provenance;
}): string {
  return `e:${input.type}:${stableHash(
    [input.from, input.to ?? "∅", input.type, provenanceKey(input.provenance)].join(
      "|",
    ),
  )}`;
}

export function buildFindingId(input: {
  producer: string;
  ruleId: string;
  location: { file: string; startLine: number; endLine: number };
}): string {
  return `f:${input.producer}:${stableHash(
    [
      input.ruleId,
      normalizePath(input.location.file),
      input.location.startLine,
      input.location.endLine,
    ].join(":"),
  )}`;
}

export function buildJourneyId(scanId: string, capability: string): string {
  return `j:${stableHash(`${scanId}:${capability}`)}`;
}

/** Deterministic id for one authored stylesheet rule block. */
export function buildStyleRuleId(input: {
  selector: string;
  atRules: string[];
  provenance: Provenance;
}): string {
  return `sr:${stableHash(
    [input.selector, input.atRules.join(">"), provenanceKey(input.provenance)].join("|"),
  )}`;
}

/** Deterministic id for one application of style to a graph element. */
export function buildStyleBindingId(input: {
  blockId: string;
  kind: string;
  token: string;
  provenance: Provenance;
}): string {
  return `sb:${input.kind}:${stableHash(
    [input.blockId, input.token, provenanceKey(input.provenance)].join("|"),
  )}`;
}
