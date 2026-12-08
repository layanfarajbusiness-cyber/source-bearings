/**
 * Claim verification (Cheat, §10). Binds a claim to a template, evaluates each
 * required item against the graph, and produces Supported / Partially supported /
 * Unsupported with the specific unmet items listed. The claim becomes an
 * Assurance node; unmet facts are recorded so a `contradictsClaim` edge can be
 * drawn to any fact that disproves it.
 *
 * Verdicts are deterministic once the template is chosen. A fuzzy (keyword)
 * template choice is marked `inferred` and never fabricates evidence.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import type { AgentClaim } from "../claim.types";
import {
  findTemplateById,
  inferTemplate,
  type ClaimTemplate,
} from "./claim-templates";

export type ClaimVerdict = "supported" | "partially-supported" | "unsupported";

export interface ClaimEvaluation {
  claimId: string;
  templateId: string | null;
  verdict: ClaimVerdict;
  /** Whether the template was chosen deterministically or by keyword. */
  boundBy: "tag" | "keyword-inferred" | "none";
  metItems: string[];
  unmetItems: Array<{ key: string; description: string }>;
  reason: string;
}

export interface ClaimVerificationResult {
  evaluations: ClaimEvaluation[];
}

function chooseTemplate(claim: AgentClaim): {
  template: ClaimTemplate | undefined;
  boundBy: ClaimEvaluation["boundBy"];
} {
  if (claim.templateId) {
    const template = findTemplateById(claim.templateId);
    if (template) {
      return { template, boundBy: "tag" };
    }
  }
  const inferred = inferTemplate(claim.text);
  if (inferred) {
    return { template: inferred, boundBy: "keyword-inferred" };
  }
  return { template: undefined, boundBy: "none" };
}

function evaluateClaim(
  graph: AssuranceGraph,
  claim: AgentClaim,
): ClaimEvaluation {
  const { template, boundBy } = chooseTemplate(claim);

  if (!template) {
    return {
      claimId: claim.id,
      templateId: null,
      verdict: "unsupported",
      boundBy: "none",
      metItems: [],
      unmetItems: [],
      reason: "No claim template matched; cannot verify deterministically.",
    };
  }

  const metItems: string[] = [];
  const unmetItems: Array<{ key: string; description: string }> = [];
  for (const requirement of template.requirements) {
    if (requirement.satisfied(graph)) {
      metItems.push(requirement.key);
    } else {
      unmetItems.push({ key: requirement.key, description: requirement.description });
    }
  }

  let verdict: ClaimVerdict;
  if (unmetItems.length === 0) {
    verdict = "supported";
  } else if (metItems.length === 0) {
    verdict = "unsupported";
  } else {
    verdict = "partially-supported";
  }

  return {
    claimId: claim.id,
    templateId: template.id,
    verdict,
    boundBy,
    metItems,
    unmetItems,
    reason:
      unmetItems.length === 0
        ? "All required graph facts are present."
        : `${unmetItems.length} required fact(s) missing.`,
  };
}

export function verifyClaims(
  graph: AssuranceGraph,
  claims: AgentClaim[],
): ClaimVerificationResult {
  const ordered = [...claims].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  return {
    evaluations: ordered.map((claim) => evaluateClaim(graph, claim)),
  };
}
