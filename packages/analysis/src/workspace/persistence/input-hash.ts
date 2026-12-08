/**
 * Content-addressed input hashing (§AA, invariant 3). The scan cache key is a
 * pure function of *all* inputs — repo snapshot hash + requirement set + claim
 * set + ingested CI report — so changing any structured input busts the cache
 * and produces a fresh, reproducible scan. Same inputs => same key => same graph.
 */
import { stableHash } from "@procli/shared/stable-hash";
import { canonicalJson } from "@procli/shared/canonical-json";
import type { Requirement } from "../requirement.types";
import type { AgentClaim } from "../claim.types";
import type { RuntimeReport } from "../engines/runtime-evidence";

export { canonicalJson };

export function hashObject(value: unknown): string {
  return stableHash(canonicalJson(value));
}

export function hashRequirementSet(requirements: Requirement[] = []): string {
  const ordered = [...requirements].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return hashObject(ordered);
}

export function hashClaimSet(claims: AgentClaim[] = []): string {
  const ordered = [...claims].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return hashObject(ordered);
}

/**
 * Composite cache key. Empty structured inputs contribute a stable "∅" so a scan
 * with no requirements hashes differently from one that later gains them.
 */
export function computeInputsHash(input: {
  repoHash: string;
  requirements?: Requirement[];
  claims?: AgentClaim[];
  runtimeReport?: RuntimeReport;
}): string {
  const parts = [
    `repo:${input.repoHash}`,
    `req:${input.requirements && input.requirements.length ? hashRequirementSet(input.requirements) : "∅"}`,
    `claim:${input.claims && input.claims.length ? hashClaimSet(input.claims) : "∅"}`,
    `ci:${input.runtimeReport ? input.runtimeReport.reportHash : "∅"}`,
  ];
  return stableHash(parts.join("|"));
}
