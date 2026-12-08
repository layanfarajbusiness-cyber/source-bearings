/**
 * Pipeline inputs/outputs (§2). The manifest pipeline is a pure function of its
 * inputs: the extracted nodes/edges, the connection candidates to verify, the
 * overlay findings, the structured requirement/claim sets, and any ingested CI
 * report. `ingest -> roll-up` is reproducible; identical inputs yield an
 * identical result.
 */
import type { GNode } from "./substrate/node.types";
import type { GEdge } from "./substrate/edge.types";
import type { ScanMeta, AssuranceGraph } from "./substrate/graph.types";
import type { Finding } from "./substrate/finding.types";
import type { ConnectionCandidate } from "./engines/connection-verification.types";
import type { Requirement } from "./requirement.types";
import type { AgentClaim } from "./claim.types";
import type { RuntimeReport } from "./engines/runtime-evidence";
import type { WorkspaceRuntimeAssessment } from "./engines/runtime-evidence";
import type { ReconciliationResult } from "./engines/reconciliation.types";
import type { ClaimVerificationResult } from "./engines/claim-verification";
import type { Journey } from "./engines/grouping";
import type { RollupResult } from "./engines/rollup";
import type { MapFlag } from "./engines/flag-catalog";
import type { PathRisk, WorkspaceOverlayIndexes } from "./engines/overlay-integration";
import type { InternalMap, ClientMap } from "./projection/projection.types";
import type { StyleIndex } from "./substrate/style.types";
import type { InvariantViolation } from "./invariants";
import type { OracleInputs, OracleDiscrepancy } from "./engines/oracles";

/**
 * A frontend->backend connection awaiting verification: an edge skeleton (from,
 * to, provenance, type) plus the `candidate` the verification engine scores.
 */
export interface RawConnection {
  edge: Pick<GEdge, "from" | "to" | "type" | "provenance"> &
    Partial<Pick<GEdge, "id" | "meta" | "attributes" | "candidateTargetIds" | "resolutionPath" | "targetRange">>;
  candidate: ConnectionCandidate;
}

export interface WorkspaceInput {
  scan: ScanMeta;
  nodes: GNode[];
  /** Already-resolved structural edges (imports/renders/reads/writes/testedBy). */
  edges: GEdge[];
  /** Frontend->backend connections to verify (§5). */
  connections?: RawConnection[];
  findings?: Finding[];
  requirements?: Requirement[];
  claims?: AgentClaim[];
  runtimeReport?: RuntimeReport;
  /**
   * Component → style links and the stylesheet rules they resolve to. Carried
   * beside the graph rather than on the nodes: a style is a fact *about* an
   * element, and keeping it out of `GNode` keeps the client projection's
   * whitelist — and its redaction guarantee — unchanged.
   */
  styles?: StyleIndex;
  /** Env var names documented in `.env.example`/config (§L). */
  documentedEnv?: string[];
  /** Ground-truth sources for oracle cross-checks (§Y). */
  oracles?: OracleInputs;
  /** When true (default), invariant violations throw instead of being reported. */
  enforceInvariants?: boolean;
}

export interface WorkspaceResult {
  graph: AssuranceGraph;
  reconciliation: ReconciliationResult;
  claims: ClaimVerificationResult;
  journeys: Journey[];
  rollup: RollupResult;
  flags: MapFlag[];
  pathRisks: PathRisk[];
  overlays: WorkspaceOverlayIndexes;
  /** Component → style links, indexed by block id (empty when none were found). */
  styles: StyleIndex;
  runtime: WorkspaceRuntimeAssessment;
  invariantViolations: InvariantViolation[];
  oracleDiscrepancies: OracleDiscrepancy[];
  internalMap: InternalMap;
  clientMap: ClientMap;
}

export type { WorkspaceRuntimeAssessment } from "./engines/runtime-evidence";
