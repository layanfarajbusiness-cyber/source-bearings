/**
 * Assurance control synthesis (§F/§G bridge).
 *
 * The Connection Verification Engine (§5) records auth / ownership / validation /
 * test facts as candidate fields and negative assurance flags stamped on the
 * `calls` edge. But the downstream engines that consume those facts —
 * reconciliation (§9), claim verification (§10), and the client projection
 * (§13) — key off dedicated relationship edges (`authenticatesThrough`,
 * `authorizes`, `validates`, `testedBy`). Without this stage those edge types
 * are never emitted by any extractor, so a route that genuinely verifies
 * identity/validates input is reported as `contradictory`, under-credits claims,
 * and shows an unverified client cell.
 *
 * This stage turns a *positive* candidate fact into a first-class control edge
 * plus a control/test node, giving every consumer the same deterministic view.
 * It is purely additive and deterministic: identical connections yield identical
 * synthesized nodes/edges, and a control the graph already carries is never
 * duplicated.
 */
import type { GNode, NodeType } from "../substrate/node.types";
import { nodeFamilyForType } from "../substrate/node.types";
import type { GEdge, EdgeType } from "../substrate/edge.types";
import type { Provenance } from "../substrate/provenance.types";
import { buildNodeId, buildEdgeId } from "../substrate/ids";
import type { RawConnection } from "../pipeline.types";
import type { ConnectionCandidate } from "./connection-verification.types";

interface ControlSpec {
  edgeType: EdgeType;
  nodeType: NodeType;
  /** Deterministic provenance symbol so distinct controls get distinct ids. */
  symbol: string;
  label: (routeLabel: string) => string;
  nodeReason: string;
  edgeReason: string;
  applies: (candidate: ConnectionCandidate) => boolean;
}

const CONTROL_SPECS: ControlSpec[] = [
  {
    edgeType: "authenticatesThrough",
    nodeType: "security-control",
    symbol: "assurance:auth-control",
    label: (route) => `${route} identity check`,
    nodeReason: "Authentication control inferred from an identity check on the route path.",
    edgeReason: "Route verifies caller identity before handling the request.",
    applies: (c) => c.authRequired === true && c.authPresent === true,
  },
  {
    edgeType: "authorizes",
    nodeType: "security-control",
    symbol: "assurance:authorization-control",
    label: (route) => `${route} ownership check`,
    nodeReason: "Authorization control inferred from an ownership/role check on the route path.",
    edgeReason: "Route checks object ownership/role before acting.",
    applies: (c) => c.ownershipExpected === true && c.authorizationPresent === true,
  },
  {
    edgeType: "validates",
    nodeType: "security-control",
    symbol: "assurance:validation-control",
    label: (route) => `${route} input validation`,
    nodeReason: "Validation control inferred from input validation/parsing on the route path.",
    edgeReason: "Route validates untrusted input before use.",
    applies: (c) => c.validationPresent === true,
  },
  {
    edgeType: "testedBy",
    nodeType: "test",
    symbol: "assurance:test",
    label: (route) => `${route} test`,
    nodeReason: "Test coverage inferred from a test that exercises the route path.",
    edgeReason: "A test exercises this route path.",
    applies: (c) => c.testKind !== undefined && c.testKind !== "none",
  },
];

function controlProvenance(routeProvenance: Provenance, spec: ControlSpec): Provenance {
  return { ...routeProvenance, symbol: spec.symbol, reason: spec.nodeReason };
}

export interface AssuranceSynthesisResult {
  nodes: GNode[];
  edges: GEdge[];
}

/**
 * Emits control/test nodes and control edges for every connection candidate that
 * *proves* a control. A `${from}:${edgeType}` already present in the graph is
 * left untouched, so a producer that already drew the edge is authoritative.
 */
export function synthesizeAssuranceControls(input: {
  connections: RawConnection[];
  existingEdges: GEdge[];
  nodeById: Record<string, GNode>;
}): AssuranceSynthesisResult {
  const nodes: GNode[] = [];
  const edges: GEdge[] = [];
  const emittedNodeIds = new Set<string>();
  const controlByRoute = new Set(
    input.existingEdges.map((edge) => `${edge.from}:${edge.type}`),
  );

  for (const connection of input.connections) {
    const routeId = connection.edge.to;
    if (!routeId) {
      continue;
    }
    const route = input.nodeById[routeId];
    if (!route) {
      continue;
    }
    const candidate = connection.candidate;

    for (const spec of CONTROL_SPECS) {
      if (!spec.applies(candidate)) {
        continue;
      }
      const key = `${routeId}:${spec.edgeType}`;
      if (controlByRoute.has(key)) {
        continue;
      }
      controlByRoute.add(key);

      const provenance = controlProvenance(route.provenance, spec);
      const controlId = buildNodeId({ type: spec.nodeType, provenance });
      if (!emittedNodeIds.has(controlId) && !input.nodeById[controlId]) {
        emittedNodeIds.add(controlId);
        nodes.push({
          id: controlId,
          family: nodeFamilyForType(spec.nodeType),
          type: spec.nodeType,
          label: spec.label(route.label),
          provenance,
          // Heuristic, signal-derived facts are never asserted as observed.
          evidence: "inferred",
          confidence: "inferred",
          findings: [],
          meta: { synthesized: true, controlFor: routeId },
        });
      }

      const edgeId = buildEdgeId({ from: routeId, to: controlId, type: spec.edgeType, provenance });
      edges.push({
        id: edgeId,
        from: routeId,
        to: controlId,
        type: spec.edgeType,
        status: "structurally-verified",
        evidence: "structural",
        provenance,
        directness: "direct",
        sourceRange: provenance,
        targetRange: provenance,
        evidenceIds: [`ev:${edgeId}`],
        reason: null,
        candidateTargetIds: [controlId],
        resolutionPath: [
          {
            resolver: "assurance-synthesis",
            status: "resolved",
            reason: spec.edgeReason,
            targetId: controlId,
            evidenceId: `ev:${edgeId}`,
          },
        ],
        attributes: { synthesizedFrom: "connection-candidate" },
        findings: [],
        meta: { synthesized: "true" },
      });
    }
  }

  return { nodes, edges };
}
