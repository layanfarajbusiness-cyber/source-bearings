import { describe, expect, it } from "vitest";
import { resolveHandler } from "@procli/analysis/workspace";

describe("Manifest indirect handler resolution", () => {
  it("resolves direct identifier handlers", () => {
    const result = resolveHandler({
      expression: "handleSave",
      localHandlers: ["handleSave"],
    });

    expect(result.status).toBe("structurally-verified");
    expect(result.kind).toBe("direct-identifier");
    expect(result.target).toBe("handleSave");
  });

  it("resolves object-property handlers", () => {
    const result = resolveHandler({
      expression: "actions.save",
      objectProperties: {
        "actions.save": "saveSettings",
      },
    });

    expect(result.status).toBe("structurally-verified");
    expect(result.kind).toBe("object-property");
    expect(result.target).toBe("saveSettings");
  });

  it("resolves destructured hook-return handlers", () => {
    const result = resolveHandler({
      expression: "submit",
      destructuredAliases: {
        submit: "useCheckoutActions().submit",
      },
    });

    expect(result.status).toBe("structurally-verified");
    expect(result.kind).toBe("destructured-alias");
    expect(result.target).toBe("useCheckoutActions().submit");
  });

  it("resolves handlers destructured from known hook return objects", () => {
    const result = resolveHandler({
      expression: "submit",
      hookReturnHandlers: {
        submit: "checkoutSubmit",
      },
    });

    expect(result.status).toBe("structurally-verified");
    expect(result.kind).toBe("hook-return");
    expect(result.target).toBe("checkoutSubmit");
    expect(result.resolutionPath[0]?.resolver).toBe("hook-return-handler-resolver");
  });

  it("keeps spread-prop handlers unknown instead of broken", () => {
    const result = resolveHandler({
      expression: "...buttonProps",
      spreadPropCandidates: ["buttonProps.onClick"],
    });

    expect(result.status).toBe("unknown");
    expect(result.kind).toBe("spread-props");
    expect(result.candidateTargets).toEqual(["buttonProps.onClick"]);
    expect(result.reason).toMatch(/Spread props/);
  });

  it("marks multiple spread-prop handler candidates ambiguous", () => {
    const result = resolveHandler({
      expression: "...buttonProps",
      spreadPropCandidates: ["buttonProps.onClick", "fallbackProps.onClick"],
    });

    expect(result.status).toBe("ambiguous");
    expect(result.kind).toBe("spread-props");
    expect(result.candidateTargets).toEqual([
      "buttonProps.onClick",
      "fallbackProps.onClick",
    ]);
  });

  it("resolves native forms and server actions before declaring uncertainty", () => {
    const native = resolveHandler({
      expression: "",
      nativeFormTarget: "POST /checkout",
    });
    const action = resolveHandler({
      expression: "checkoutAction",
      serverActionTarget: "checkoutAction",
    });

    expect(native.status).toBe("structurally-verified");
    expect(native.kind).toBe("native-form");
    expect(action.status).toBe("structurally-verified");
    expect(action.kind).toBe("server-action");
  });

  it("returns unknown, not broken, when all handler resolvers fail", () => {
    const result = resolveHandler({
      expression: "props.onClick",
    });

    expect(result.status).toBe("unknown");
    expect(result.kind).toBe("unknown");
    expect(result.target).toBeUndefined();
  });
});
