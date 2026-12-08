import { describe, expect, it } from "vitest";
import { extractNodeBackend, runWorkspacePipeline } from "@procli/analysis/workspace";
import { scan } from "./fixtures";

/**
 * Regression for the representation mismatch: extractors record auth/validation
 * as connection-candidate facts, but reconciliation, claims, and the client map
 * key off `authenticatesThrough`/`validates` edges. The pipeline synthesis stage
 * must bridge the two so a route that genuinely authenticates + validates is not
 * reported as `contradictory` / unverified.
 */
const AUTH_VALIDATED_SERVER = `const express = require("express");
const app = express();
app.post("/api/orders", async (req, res) => {
  const session = await getSession(req);
  const data = orderSchema.parse(req.body);
  const order = await prisma.order.create({ data });
  res.json(order);
});
app.listen(3000);`;

const ORDER_CLIENT = `export function createOrder(body) {
  return api.post("/api/orders", body);
}`;

describe("assurance control synthesis (§F/§G bridge)", () => {
  function run() {
    return runWorkspacePipeline({
      ...extractNodeBackend({
        scan: scan(),
        files: [
          { path: "src/server.js", content: AUTH_VALIDATED_SERVER },
          { path: "src/orders-client.js", content: ORDER_CLIENT },
        ],
      }),
      requirements: [
        {
          id: "req-orders",
          capability: "Orders",
          anchors: ["orders"],
          expects: { auth: true, validation: true },
        },
      ],
      claims: [{ id: "claim-validation", text: "input is validated", templateId: "input-validated" }],
    });
  }

  it("emits authenticatesThrough + validates edges from the extracted route", () => {
    const result = run();
    const route = result.graph.nodes.find((n) => n.type === "api-route");
    expect(route).toBeDefined();
    const outgoing = result.graph.edges.filter((e) => e.from === route!.id);
    expect(outgoing.some((e) => e.type === "authenticatesThrough")).toBe(true);
    expect(outgoing.some((e) => e.type === "validates")).toBe(true);
    // No structural invariant violations from the synthesized elements.
    expect(result.invariantViolations).toEqual([]);
  });

  it("does not report a genuinely auth+validated route as contradictory", () => {
    const row = run().reconciliation.rows.find((r) => r.requirementId === "req-orders");
    expect(row).toBeDefined();
    expect(row?.state).not.toBe("contradictory");
    expect(row?.state).toBe("intended-and-implemented");
  });

  it("credits the input-validated claim from the synthesized validates edge", () => {
    const claim = run().claims.evaluations.find((c) => c.claimId === "claim-validation");
    expect(claim?.verdict).toBe("supported");
    expect(claim?.unmetItems).toEqual([]);
  });

  it("shows the client-map security cell as verified for a controlled route", () => {
    const cap = run().clientMap.capabilities.find((c) => c.capability === "Orders");
    expect(cap).toBeDefined();
    expect(cap?.security).toBe("verified");
  });

  it("remains deterministic across runs", () => {
    expect(JSON.stringify(run())).toEqual(JSON.stringify(run()));
  });
});
