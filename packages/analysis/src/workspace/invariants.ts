/**
 * Structural invariants (§17) asserted pre-persist. An invalid graph blocks the
 * draw — we never persist or serve a half-truth. These encode the non-negotiable
 * invariants from the design doc:
 *
 *  - provenance on every element (invariant 2)
 *  - every non-broken edge endpoint exists
 *  - child range ⊂ parent range where a containment edge exists
 *  - unresolved/broken edges carry a reason
 *  - unique route -> page (no two api-route nodes share method+pattern)
 */
import type { AssuranceGraph } from "./substrate/graph.types";
import { isValidProvenance, rangeContains } from "./substrate/provenance.types";

export interface InvariantViolation {
  code: string;
  elementId: string;
  message: string;
}

export function checkInvariants(graph: AssuranceGraph): InvariantViolation[] {
  const violations: InvariantViolation[] = [];

  // Provenance on every node/edge.
  for (const node of graph.nodes) {
    if (!isValidProvenance(node.provenance)) {
      violations.push({
        code: "missing-provenance",
        elementId: node.id,
        message: "Node has no valid provenance range.",
      });
    }
  }

  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const routeSignatures = new Map<string, string>();
  const renderParentByChild = new Map<string, string>();

  for (const edge of graph.edges) {
    if (!isValidProvenance(edge.provenance)) {
      violations.push({
        code: "missing-provenance",
        elementId: edge.id,
        message: "Edge has no valid provenance range.",
      });
    }

    if (edge.directness !== "direct" && edge.directness !== "transitive") {
      violations.push({
        code: "missing-edge-directness",
        elementId: edge.id,
        message: "Edge must declare whether it is direct or transitive.",
      });
    }

    if (!Array.isArray(edge.evidenceIds) || edge.evidenceIds.length === 0) {
      violations.push({
        code: "missing-edge-evidence-id",
        elementId: edge.id,
        message: "Edge must carry at least one evidence id.",
      });
    }

    if (!Array.isArray(edge.resolutionPath) || edge.resolutionPath.length === 0) {
      violations.push({
        code: "missing-resolution-path",
        elementId: edge.id,
        message: "Edge must carry a resolver path explaining how it reached its status.",
      });
    }

    if (edge.status === "runtime-verified" && edge.evidence !== "runtime") {
      violations.push({
        code: "runtime-without-runtime-evidence",
        elementId: edge.id,
        message: "Runtime-verified edge must carry runtime evidence.",
      });
    }

    if (
      (edge.type === "contains" ||
        edge.type === "renders" ||
        edge.type === "instance-of" ||
        edge.type === "handles") &&
      (edge.status === "structurally-verified" || edge.status === "runtime-verified")
    ) {
      if (!isValidProvenance(edge.sourceRange ?? edge.provenance)) {
        violations.push({
          code: "confirmed-edge-without-source-range",
          elementId: edge.id,
          message: `${edge.type} edge is confirmed but lacks a valid declaration source range.`,
        });
      }
      if (edge.to !== null && !isValidProvenance(edge.targetRange)) {
        violations.push({
          code: "confirmed-edge-without-target-range",
          elementId: edge.id,
          message: `${edge.type} edge is confirmed but lacks a valid target source range.`,
        });
      }
    }

    // `from` must always resolve to a real node.
    if (!nodeIds.has(edge.from)) {
      violations.push({
        code: "dangling-edge-source",
        elementId: edge.id,
        message: `Edge source ${edge.from} is not a node in the graph.`,
      });
    }

    if (edge.to === null) {
      // A null target is only valid for edges whose target is legitimately not
      // an in-repo node: broken/unknown/ambiguous (couldn't resolve), external
      // (outside the repo), or suppressed. Each must carry a plain-language reason.
      if (
        edge.status !== "broken" &&
        edge.status !== "unknown" &&
        edge.status !== "ambiguous" &&
        edge.status !== "external" &&
        edge.status !== "suppressed"
      ) {
        violations.push({
          code: "null-target-non-broken",
          elementId: edge.id,
          message: `Edge with null target has status ${edge.status}; only broken/unknown/ambiguous/external/suppressed may be null.`,
        });
      }
      if (!edge.reason) {
        violations.push({
          code: "broken-without-reason",
          elementId: edge.id,
          message: "Unresolved/broken/external edge with a null target must carry a reason.",
        });
      }
    } else if (!nodeIds.has(edge.to)) {
      violations.push({
        code: "dangling-edge-target",
        elementId: edge.id,
        message: `Edge target ${edge.to} is not a node in the graph.`,
      });
    }

    // Containment/render child range must sit within the parent range when
    // both facts are physically declared in the same source file.
    if ((edge.type === "renders" || edge.type === "contains") && edge.to !== null) {
      const parent = graph.byId[edge.from];
      const child = graph.byId[edge.to];
      if (
        parent &&
        child &&
        parent.provenance.file === child.provenance.file &&
        !rangeContains(parent.provenance, child.provenance)
      ) {
        violations.push({
          code: "containment-range-escape",
          elementId: edge.id,
          message: "Child range is not contained within parent range for a renders edge.",
        });
      }
    }

    if (edge.type === "renders" && edge.to !== null) {
      const existingParent = renderParentByChild.get(edge.to);
      if (existingParent && existingParent !== edge.from) {
        violations.push({
          code: "multiple-render-parents",
          elementId: edge.id,
          message: `Rendered instance ${edge.to} has multiple immediate render parents.`,
        });
      } else {
        renderParentByChild.set(edge.to, edge.from);
      }
    }

    if (edge.type === "instance-of" && edge.to !== null) {
      const source = graph.byId[edge.from];
      const target = graph.byId[edge.to];
      if (source && source.type !== "component-instance") {
        violations.push({
          code: "instance-edge-source-not-instance",
          elementId: edge.id,
          message: "instance-of edge source must be a component instance.",
        });
      }
      if (target && target.type !== "component-definition") {
        violations.push({
          code: "instance-edge-target-not-definition",
          elementId: edge.id,
          message: "instance-of edge target must be a component definition.",
        });
      }
    }
  }

  // Unique route -> page: two api-route nodes must not share method+pattern.
  for (const node of graph.nodes) {
    if (node.type !== "api-route") {
      continue;
    }
    const method = String(node.meta.method ?? "").toUpperCase();
    const pattern = String(node.meta.routePattern ?? node.meta.route ?? "");
    if (!method || !pattern) {
      continue;
    }
    const signature = `${method} ${pattern}`;
    const existing = routeSignatures.get(signature);
    if (existing) {
      violations.push({
        code: "duplicate-route",
        elementId: node.id,
        message: `Duplicate route ${signature} also defined by ${existing}.`,
      });
    } else {
      routeSignatures.set(signature, node.id);
    }
  }

  return violations;
}

/**
 * §Y invariant: every requirement binding must reference a real graph node.
 * Reconciliation binds against live graph nodes, so this guards against drift
 * introduced by serialization or a future binding change.
 */
export function checkReconciliationBindings(
  graph: AssuranceGraph,
  rows: Array<{ requirementId: string | null; boundNodeIds: string[] }>,
): InvariantViolation[] {
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  const violations: InvariantViolation[] = [];
  for (const row of rows) {
    for (const id of row.boundNodeIds) {
      if (!nodeIds.has(id)) {
        violations.push({
          code: "binding-references-missing-node",
          elementId: id,
          message: `Requirement ${row.requirementId ?? "?"} binds to node ${id}, which is not in the graph.`,
        });
      }
    }
  }
  return violations;
}

export class InvariantError extends Error {
  readonly violations: InvariantViolation[];
  constructor(violations: InvariantViolation[]) {
    super(
      `Assurance graph failed ${violations.length} structural invariant(s): ${violations
        .map((v) => v.code)
        .join(", ")}`,
    );
    this.name = "InvariantError";
    this.violations = violations;
  }
}

/** Throws if any invariant is violated. Call before persist/serve. */
export function assertInvariants(graph: AssuranceGraph): void {
  const violations = checkInvariants(graph);
  if (violations.length > 0) {
    throw new InvariantError(violations);
  }
}
