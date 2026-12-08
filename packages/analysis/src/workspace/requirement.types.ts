/**
 * Intended input model (§9.1). The "Intended" side is *structured input*, not
 * free-text parsed by AI — which keeps reconciliation deterministic and makes it
 * a stronger contractual artifact (a structured acceptance spec, not a machine's
 * interpretation of a contract).
 */

export type RequiredTestKind = "unit" | "integration" | "e2e";

export interface RequirementExpectations {
  auth?: boolean;
  ownership?: boolean;
  validation?: boolean;
  persistence?: boolean;
  tests?: RequiredTestKind;
}

export interface Requirement {
  id: string;
  /** e.g. "User registration". */
  capability: string;
  /** Ordered journey steps, optional. */
  journey?: string[];
  /** Optional required assurances the implementation must demonstrate. */
  expects?: RequirementExpectations;
  /** Optional hints: route/page names to bind to. */
  anchors?: string[];
}

export interface RequirementSet {
  id: string;
  projectId: string;
  requirements: Requirement[];
}
