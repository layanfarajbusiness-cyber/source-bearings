import { describe, expect, it } from "vitest";
import { verifyConnection } from "@procli/analysis/workspace";
import type { ConnectionCandidate } from "@procli/analysis/workspace";

function base(overrides: Partial<ConnectionCandidate> = {}): ConnectionCandidate {
  return {
    callerExists: true,
    routeExists: true,
    callerMethod: "POST",
    routeMethods: ["POST"],
    ...overrides,
  };
}

describe("connection verification engine (§5)", () => {
  it("marks a statically supported route as structurally verified", () => {
    const verdict = verifyConnection(base());
    expect(verdict.status).toBe("structurally-verified");
    expect(verdict.evidence).toBe("structural");
    expect(verdict.reason).toBeNull();
  });

  it("promotes to runtime-verified when an integration test covers it", () => {
    const verdict = verifyConnection(base({ testKind: "integration" }));
    expect(verdict.status).toBe("runtime-verified");
    expect(verdict.evidence).toBe("runtime");
  });

  it("marks a missing route as broken", () => {
    const verdict = verifyConnection(base({ routeExists: false }));
    expect(verdict.status).toBe("broken");
    expect(verdict.reason).toMatch(/no matching backend route/i);
  });

  it("marks a method mismatch as broken", () => {
    const verdict = verifyConnection(
      base({ callerMethod: "GET", routeMethods: ["POST"] }),
    );
    expect(verdict.status).toBe("broken");
    expect(verdict.reason).toMatch(/method mismatch/i);
  });

  it("marks a request-shape conflict broken only when statically provable", () => {
    const provable = verifyConnection(base({ requestShapeMatches: false }));
    expect(provable.status).toBe("broken");

    const inferredOnly = verifyConnection(
      base({ requestShapeMatches: false, shapeInferredOnly: true }),
    );
    expect(inferredOnly.status).not.toBe("broken");
  });

  it("never marks a dynamic target broken (unknown/partial instead)", () => {
    // Dynamic target with no resolvable route => unknown, never broken.
    const noRoute = verifyConnection(
      base({ routeExists: false, callerTargetDynamic: true }),
    );
    expect(noRoute.status).toBe("unknown");

    // Dynamic target but a route IS matched => partial, not fully verified.
    const dynamicButMatched = verifyConnection(
      base({ callerTargetDynamic: true }),
    );
    expect(dynamicButMatched.status).toBe("partially-resolved");
  });

  it("treats an external provider as external, not broken", () => {
    const verdict = verifyConnection(
      base({ routeExists: false, routeExternal: true }),
    );
    expect(verdict.status).toBe("external");
  });

  it("attaches assurance flags without downgrading connectivity", () => {
    const verdict = verifyConnection(
      base({ authRequired: true, authPresent: false, validationPresent: false }),
    );
    expect(verdict.status).toBe("structurally-verified");
    const codes = verdict.flags.map((f) => f.code);
    expect(codes).toContain("no-auth");
    expect(codes).toContain("no-validation");
  });

  it("does not flag missing validation on a read-only GET with no body", () => {
    const verdict = verifyConnection(
      base({ callerMethod: "GET", routeMethods: ["GET"], validationPresent: false }),
    );
    expect(verdict.flags.map((f) => f.code)).not.toContain("no-validation");
  });

  it("still flags missing validation on a mutating request", () => {
    const verdict = verifyConnection(
      base({ callerMethod: "PUT", routeMethods: ["PUT"], validationPresent: false }),
    );
    expect(verdict.flags.map((f) => f.code)).toContain("no-validation");
  });

  it("is deterministic for identical input", () => {
    const candidate = base({ testKind: "e2e", validationPresent: true });
    expect(verifyConnection(candidate)).toEqual(verifyConnection(candidate));
  });
});
