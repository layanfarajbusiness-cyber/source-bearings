/**
 * Claim verification inputs (§10). An AI-agent claim ("authentication is fully
 * implemented") is verified deterministically by decomposing it into a
 * required-evidence set and evaluating that set against the graph.
 */

export interface AgentClaim {
  id: string;
  /** The raw claim text, e.g. "authentication is fully implemented". */
  text: string;
  /**
   * Explicit template tag from the builder. When present the binding is
   * deterministic; when absent we keyword-match and mark the binding inferred.
   */
  templateId?: string;
}

export interface ClaimSet {
  scanId: string;
  claims: AgentClaim[];
}
