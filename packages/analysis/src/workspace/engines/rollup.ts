/**
 * Assurance roll-up (§12). Deterministic aggregation up the hierarchy. A
 * journey's status is the worst of its parts under explicit rules, with hard
 * security gates:
 *
 *  - any Broken connection on the path            -> Blocked/Incomplete
 *  - any critical/high Audit finding on the path  -> Blocked (security gate)
 *  - verified but missing required auth/ownership/validation -> Exception
 *  - verified + no integration/E2E where required -> Partial
 *  - all present + evidence                        -> Ready
 *  - insufficient coverage                         -> Unknown/Provisional
 *
 * Every status carries its contributing evidence.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import { outgoingEdges } from "../substrate/graph";
import { isBlockingSeverity } from "../substrate/finding.types";
import type { Journey } from "./grouping";
import type { WorkspaceRuntimeAssessment } from "./runtime-evidence";

export type JourneyStatus =
  | "ready"
  | "partial"
  | "exception"
  | "blocked"
  | "incomplete"
  | "provisional";

export interface JourneyRollup {
  journeyId: string;
  capability: string;
  status: JourneyStatus;
  /** Node/edge/finding ids that drove the status. */
  contributingEvidence: string[];
  reasons: string[];
}

export interface RollupResult {
  journeys: JourneyRollup[];
  /** Worst status across all journeys, for the top-level scan verdict. */
  overall: JourneyStatus;
}

const STATUS_RANK: Record<JourneyStatus, number> = {
  blocked: 0,
  incomplete: 1,
  exception: 2,
  provisional: 3,
  partial: 4,
  ready: 5,
};

function worse(a: JourneyStatus, b: JourneyStatus): JourneyStatus {
  return STATUS_RANK[b] < STATUS_RANK[a] ? b : a;
}

function rollupJourney(
  graph: AssuranceGraph,
  journey: Journey,
  options: {
    requireIntegrationTest: boolean;
    lowCoverage: boolean;
    runtime?: WorkspaceRuntimeAssessment;
  },
): JourneyRollup {
  const requireIntegrationTest = options.requireIntegrationTest;
  const evidence: string[] = [];
  const reasons: string[] = [];
  let status: JourneyStatus = "ready";

  let hasConnected = false;
  let hasBroken = false;
  let hasRuntime = false;
  let sawExceptionFlag = false;

  const seenEdges = new Set<string>();
  for (const nodeId of journey.orderedNodeIds) {
    const node = graph.byId[nodeId];
    if (!node) {
      continue;
    }

    // Hard security gate: critical/high finding on any node of the path.
    for (const ref of node.findings) {
      if (ref.producer === "audit" && isBlockingSeverity(ref.severity)) {
        status = worse(status, "blocked");
        evidence.push(ref.findingId);
        reasons.push(`Blocked: ${ref.severity} security finding ${ref.ruleId}.`);
      }
    }

    for (const edge of outgoingEdges(graph, nodeId)) {
      if (seenEdges.has(edge.id)) {
        continue;
      }
      seenEdges.add(edge.id);

      if (edge.status === "broken") {
        hasBroken = true;
        evidence.push(edge.id);
        reasons.push(`Broken connection: ${edge.reason ?? "unresolved target"}.`);
      }
      if (edge.status === "structurally-verified" || edge.status === "runtime-verified") {
        hasConnected = true;
      }
      if (edge.status === "runtime-verified" || edge.evidence === "runtime") {
        hasRuntime = true;
      }

      // Assurance flags recorded on edge meta by the pipeline downgrade to Exception.
      const flagCodes = new Set(
        String(edge.meta.assuranceFlags ?? "")
          .split(",")
          .map((code) => code.trim())
          .filter((code) => code.length > 0),
      );
      if (
        flagCodes.has("no-auth") ||
        flagCodes.has("no-authorization") ||
        flagCodes.has("no-validation")
      ) {
        sawExceptionFlag = true;
        evidence.push(edge.id);
        reasons.push(`Exception: assurance flag(s) [${[...flagCodes].join(",")}] on the path.`);
      }

      // Audit findings attached to edges are also a hard gate.
      for (const ref of edge.findings) {
        if (ref.producer === "audit" && isBlockingSeverity(ref.severity)) {
          status = worse(status, "blocked");
          evidence.push(ref.findingId);
        }
      }
    }
  }

  if (hasBroken) {
    status = worse(status, "incomplete");
  }
  if (sawExceptionFlag) {
    status = worse(status, "exception");
  }
  if (requireIntegrationTest && hasConnected && !hasRuntime) {
    status = worse(status, "partial");
    if (options.runtime?.supplied && options.runtime.validity !== "current") {
      reasons.push(
        `Partial: runtime evidence was rejected as ${options.runtime.validity}; ${options.runtime.reason ?? "no reason supplied"}`,
      );
    } else {
      reasons.push("Partial: structurally verified but no integration/E2E evidence.");
    }
  } else if (options.runtime?.supplied && options.runtime.validity !== "current") {
    reasons.push(
      `Runtime evidence not used: ${options.runtime.validity}; ${options.runtime.reason ?? "no reason supplied"}`,
    );
  }
  if (!hasConnected && !hasBroken) {
    status = worse(status, "incomplete");
    reasons.push("Incomplete: no proven connection on the path.");
  }
  if (options.lowCoverage) {
    status = worse(status, "provisional");
    reasons.push("Provisional: scan coverage is low.");
  }

  if (reasons.length === 0) {
    reasons.push("All connections present with required evidence.");
  }

  return {
    journeyId: journey.id,
    capability: journey.capability,
    status,
    contributingEvidence: [...new Set(evidence)].sort(),
    reasons,
  };
}

/**
 * Rolls up journey statuses. `requireIntegrationTest` reflects whether the
 * project's requirements demand integration/E2E coverage; `coverage` (< 0.5)
 * marks journeys provisional.
 */
export function rollup(
  graph: AssuranceGraph,
  journeys: Journey[],
  options: {
    requireIntegrationTest?: boolean;
    /**
     * Journeys whose own requirement demands integration/E2E coverage. When
     * provided, the integration-test gate applies per journey instead of
     * scan-wide, so a unit-only capability is not marked Partial for lacking an
     * integration test another capability required (§12 "where required").
     */
    integrationRequiredJourneyIds?: Set<string>;
    runtime?: WorkspaceRuntimeAssessment;
  } = {},
): RollupResult {
  const lowCoverage = graph.scan.coverage < 0.5;
  const globalRequire = options.requireIntegrationTest ?? false;

  const rows = journeys.map((journey) =>
    rollupJourney(graph, journey, {
      requireIntegrationTest: options.integrationRequiredJourneyIds
        ? options.integrationRequiredJourneyIds.has(journey.id)
        : globalRequire,
      lowCoverage,
      runtime: options.runtime,
    }),
  );

  let overall: JourneyStatus = "ready";
  for (const row of rows) {
    overall = worse(overall, row.status);
  }
  if (rows.length === 0) {
    overall = "incomplete";
  }

  return { journeys: rows, overall };
}
