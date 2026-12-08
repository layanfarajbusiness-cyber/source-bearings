/**
 * Manifest pipeline (§2) — the deterministic orchestrator.
 *
 *   verify connections -> build graph -> overlay findings -> ingest runtime
 *   -> invariants -> group journeys -> reconcile -> verify claims -> roll up
 *   -> detect flags -> project (internal | client)
 *
 * Every stage is a pure function; the whole pipeline is reproducible from the
 * same inputs (invariant 5).
 */
import { buildGraph } from "./substrate/graph";
import { buildEdgeId } from "./substrate/ids";
import { computeInputsHash } from "./persistence/input-hash";
import type { GEdge } from "./substrate/edge.types";
import { verifyConnection } from "./engines/connection-verification";
import { synthesizeAssuranceControls } from "./engines/assurance-synthesis";
import { integrateFindings, withJourneyImpacts } from "./engines/overlay-integration";
import { ingestRuntimeEvidence } from "./engines/runtime-evidence";
import { groupJourneys } from "./engines/grouping";
import { reconcile } from "./engines/reconciliation";
import { verifyClaims } from "./engines/claim-verification";
import { rollup } from "./engines/rollup";
import { detectFlags, verdictFlags } from "./engines/flag-catalog";
import { projectClientMap, projectInternalMap, assertClientSafe } from "./projection/projection";
import {
  assertInvariants,
  checkInvariants,
  checkReconciliationBindings,
  InvariantError,
} from "./invariants";
import { crossCheckOracles } from "./engines/oracles";
import { emptyStyleIndex } from "./substrate/style.types";
import type {
  WorkspaceInput,
  WorkspaceResult,
  WorkspaceRuntimeAssessment,
  RawConnection,
} from "./pipeline.types";

function noRuntimeAssessment(): WorkspaceRuntimeAssessment {
  return {
    supplied: false,
    validity: null,
    reason: null,
    provider: null,
    runId: null,
    commit: null,
    stampedNodeIds: [],
    stampedEdgeIds: [],
  };
}

/** Turns a verified connection into a concrete graph edge. */
function materializeConnection(connection: RawConnection): GEdge {
  const verdict = verifyConnection(connection.candidate);
  const provenance = connection.edge.provenance;
  const id =
    connection.edge.id ??
    buildEdgeId({
      from: connection.edge.from,
      to: connection.edge.to,
      type: connection.edge.type,
      provenance,
    });

  return {
    id,
    from: connection.edge.from,
    to: verdict.status === "broken" || verdict.status === "unknown" || verdict.status === "ambiguous"
      ? null
      : connection.edge.to,
    type: connection.edge.type,
    status: verdict.status,
    evidence: verdict.evidence,
    provenance,
    directness: "direct",
    sourceRange: provenance,
    targetRange: connection.edge.targetRange ?? null,
    evidenceIds: [`ev:${id}`],
    reason: verdict.reason,
    candidateTargetIds: connection.edge.candidateTargetIds ??
      (connection.edge.to ? [connection.edge.to] : []),
    resolutionPath: [
      ...(connection.edge.resolutionPath ?? []),
      {
        resolver: "connection-verification",
        status:
          verdict.status === "structurally-verified" ||
          verdict.status === "runtime-verified"
            ? "resolved"
            : verdict.status,
        reason: verdict.reason ?? "Connection checklist resolved the target and contract status.",
        targetId: connection.edge.to ?? undefined,
        evidenceId: `ev:${id}`,
      },
    ],
    attributes: {
      ...(connection.edge.attributes ?? {}),
      checks: verdict.checks,
      assuranceFlags: verdict.flags.map((flag) => flag.code),
    },
    findings: [],
    meta: {
      ...(connection.edge.meta ?? {}),
      assuranceFlags: verdict.flags.map((flag) => flag.code).join(","),
    },
  };
}

function requiresIntegrationTest(input: WorkspaceInput): boolean {
  return (input.requirements ?? []).some(
    (requirement) =>
      requirement.expects?.tests === "integration" ||
      requirement.expects?.tests === "e2e",
  );
}

/**
 * Maps requirements that demand integration/E2E coverage to the journeys they
 * bind to (via the reconciliation bindings), so the integration-test gate is
 * applied per journey rather than scan-wide.
 */
function journeysRequiringIntegration(
  requirements: NonNullable<WorkspaceInput["requirements"]>,
  reconciliationRows: Array<{ requirementId: string | null; boundNodeIds: string[] }>,
  journeys: Array<{ id: string; orderedNodeIds: string[] }>,
): Set<string> {
  const result = new Set<string>();
  const boundByRequirement = new Map<string, string[]>();
  for (const row of reconciliationRows) {
    if (row.requirementId) {
      boundByRequirement.set(row.requirementId, row.boundNodeIds);
    }
  }
  for (const requirement of requirements ?? []) {
    const wants = requirement.expects?.tests;
    if (wants !== "integration" && wants !== "e2e") {
      continue;
    }
    const bound = new Set(boundByRequirement.get(requirement.id) ?? []);
    if (bound.size === 0) {
      continue;
    }
    for (const journey of journeys) {
      if (journey.orderedNodeIds.some((id) => bound.has(id))) {
        result.add(journey.id);
      }
    }
  }
  return result;
}

export function runWorkspacePipeline(input: WorkspaceInput): WorkspaceResult {
  // 1. Verify frontend->backend connections into concrete edges.
  const connectionEdges = (input.connections ?? []).map(materializeConnection);

  // 2. Build the indexed graph. Stamp the composite inputs hash so the same
  //    repo + requirements + claims + CI report always yields the same cache key.
  const scan = {
    ...input.scan,
    inputsHash: computeInputsHash({
      repoHash: input.scan.repoHash,
      requirements: input.requirements,
      claims: input.claims,
      runtimeReport: input.runtimeReport,
    }),
  };
  // 2a. Synthesize assurance control edges (auth/ownership/validation/test) from
  //     the verified connection candidates so reconciliation, claim verification,
  //     and the client projection see the same first-class relationship edges the
  //     taxonomy defines (§F/§G). Purely additive; existing controls win.
  const nodeById = Object.fromEntries(input.nodes.map((node) => [node.id, node]));
  const synthesized = synthesizeAssuranceControls({
    connections: input.connections ?? [],
    existingEdges: [...input.edges, ...connectionEdges],
    nodeById,
  });

  let graph = buildGraph({
    scan,
    nodes: [...input.nodes, ...synthesized.nodes],
    edges: [...input.edges, ...connectionEdges, ...synthesized.edges],
  });

  // 3. Overlay Audit/Quality findings + propagate path risk.
  const overlay = integrateFindings(graph, input.findings ?? []);
  graph = overlay.graph;

  // 4. Ingest runtime evidence (if a CI report was provided).
  let runtime = noRuntimeAssessment();
  if (input.runtimeReport) {
    const ingest = ingestRuntimeEvidence(graph, input.runtimeReport);
    graph = ingest.graph;
    runtime = {
      supplied: true,
      validity: ingest.validity,
      reason: ingest.reason,
      provider: input.runtimeReport.provider ?? null,
      runId: input.runtimeReport.runId ?? null,
      commit: input.runtimeReport.commit ?? null,
      stampedNodeIds: ingest.stampedNodeIds,
      stampedEdgeIds: ingest.stampedEdgeIds,
    };
  }

  // 5. Structural invariants pre-persist (graph shape).
  const invariantViolations = checkInvariants(graph);
  if (input.enforceInvariants !== false && invariantViolations.length > 0) {
    assertInvariants(graph);
  }

  // 6. Group into capability journeys.
  const grouping = groupJourneys(graph, input.requirements ?? []);
  const overlays = withJourneyImpacts(overlay.overlays, grouping.journeys);

  // 7. Reconcile intended-vs-actual.
  const reconciliation = reconcile(graph, input.requirements ?? []);

  // 8. Verify AI-agent claims (Cheat).
  const claims = verifyClaims(graph, input.claims ?? []);

  // 9. Roll up assurance status per journey. The integration-test gate applies
  //    only to journeys whose own bound requirement demands integration/E2E,
  //    computed from the reconciliation bindings (§12 "where required").
  const integrationRequiredJourneyIds = journeysRequiringIntegration(
    input.requirements ?? [],
    reconciliation.rows,
    grouping.journeys,
  );
  const rollupResult = rollup(graph, grouping.journeys, {
    requireIntegrationTest: requiresIntegrationTest(input),
    integrationRequiredJourneyIds,
    runtime,
  });

  // 10. Detect highest-value flags (graph-derived + verdict-derived).
  const flags = [
    ...detectFlags(graph, { documentedEnv: input.documentedEnv }),
    ...verdictFlags({
      reconciliation: reconciliation.rows,
      claims: claims.evaluations,
    }),
  ];

  // 11. Project internal + client maps.
  const internalMap = projectInternalMap({
    graph,
    reconciliation: reconciliation.rows,
    journeys: rollupResult.journeys,
  });
  const clientMap = projectClientMap({
    graph,
    journeys: grouping.journeys,
    rollups: rollupResult.journeys,
  });

  // 12. Post-projection invariants: bindings reference real nodes, and the
  //     client projection leaks no internal fields (§Y). These extend the graph
  //     invariants and, when enforcing, block persist just the same.
  const bindingViolations = checkReconciliationBindings(graph, reconciliation.rows);
  try {
    assertClientSafe(clientMap);
  } catch (thrown) {
    bindingViolations.push({
      code: "client-projection-leak",
      elementId: scan.id,
      message: thrown instanceof Error ? thrown.message : String(thrown),
    });
  }
  const allViolations = [...invariantViolations, ...bindingViolations];
  if (input.enforceInvariants !== false && bindingViolations.length > 0) {
    throw new InvariantError(bindingViolations);
  }

  // 13. Oracle cross-checks (§Y), when ground-truth sources were supplied.
  const oracleDiscrepancies = input.oracles
    ? crossCheckOracles(graph, input.oracles)
    : [];

  return {
    graph,
    reconciliation,
    claims,
    journeys: grouping.journeys,
    rollup: rollupResult,
    flags,
    pathRisks: overlay.pathRisks,
    overlays,
    // Styles pass through untouched: they are extracted facts with their own
    // provenance, and no pipeline stage revises them.
    styles: input.styles ?? emptyStyleIndex(),
    runtime,
    invariantViolations: allViolations,
    oracleDiscrepancies,
    internalMap,
    clientMap,
  };
}
