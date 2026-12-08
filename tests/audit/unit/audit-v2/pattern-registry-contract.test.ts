import { describe, expect, it } from "vitest";
import {
  auditV2PatternRegistry,
  expectedAuditV2PatternIds,
  getAuditV2PatternContract,
} from "@procli/audit/patterns/pattern-registry";

describe("Audit V2 pattern registry contract", () => {
  it("registers exactly the contracted Audit V2 patterns", () => {
    expect(auditV2PatternRegistry).toHaveLength(expectedAuditV2PatternIds.length);

    const actualIds = auditV2PatternRegistry.map(
      (pattern) => pattern.patternId,
    );

    expect(actualIds).toEqual(expectedAuditV2PatternIds);
    expect(new Set(actualIds).size).toBe(expectedAuditV2PatternIds.length);
  });

  it("does not allow missing pattern contracts", () => {
    for (const patternId of expectedAuditV2PatternIds) {
      expect(getAuditV2PatternContract(patternId).patternId).toBe(patternId);
    }
  });

  it("requires every pattern to carry useful explanation content", () => {
    for (const pattern of auditV2PatternRegistry) {
      expect(pattern.patternName.trim().length).toBeGreaterThan(5);
      expect(pattern.dangerousSignals.length).toBeGreaterThan(0);
      expect(pattern.confidenceRules.length).toBeGreaterThan(0);

      expect(pattern.whatIsWrong.trim().length).toBeGreaterThan(40);
      expect(pattern.whyThisHappened.trim().length).toBeGreaterThan(40);
      expect(pattern.whatToDo.trim().length).toBeGreaterThan(40);
      expect(pattern.limitations.trim().length).toBeGreaterThan(20);
    }
  });

  it("keeps the P02 contract aligned with semantic public-secret detection", () => {
    const p02 = auditV2PatternRegistry.find(
      (pattern) => pattern.patternId === "P02-V2",
    );

    expect(p02).toBeDefined();

    const contractText = [
      ...(p02?.dangerousSignals ?? []),
      ...(p02?.safetySignals ?? []),
      ...(p02?.confidenceRules ?? []),
      p02?.whatIsWrong ?? "",
      p02?.limitations ?? "",
    ].join("\n");

    expect(contractText).toContain(
      "Generic KEY-like names alone do not produce a finding.",
    );
    expect(contractText).toContain("recognized private credential value");
    expect(contractText).toContain(
      "strings, regexes, types, comments, or detector metadata",
    );

    expect(p02?.dangerousSignals).not.toContain("NEXT_PUBLIC_*KEY*");
    expect(contractText).not.toContain(
      "Medium when NEXT_PUBLIC_ is combined with a generic key-like name.",
    );
    expect(contractText).not.toContain(
      "This pattern relies mostly on variable names.",
    );
  });

  it("keeps the P14 contract aligned with AST-sensitive-log semantics", () => {
    const contract = auditV2PatternRegistry.find(
      (pattern) => pattern.patternId === "P14-V2",
    );

    expect(contract).toBeDefined();

    const dangerousSignals = contract?.dangerousSignals.join("\n") ?? "";
    const safetySignals = contract?.safetySignals.join("\n") ?? "";
    const confidenceRules = contract?.confidenceRules.join("\n") ?? "";
    const completeContract = [
      contract?.whatIsWrong,
      contract?.whyThisHappened,
      contract?.whatToDo,
      contract?.limitations,
    ].join("\n");

    expect(dangerousSignals).toContain("Real console.log");
    expect(dangerousSignals).toContain("Complete request");
    expect(dangerousSignals).toContain("Aliases");
    expect(dangerousSignals).toContain("Provider response");

    expect(safetySignals).toContain("Static diagnostic strings");
    expect(safetySignals).toContain("Safe scalar values");
    expect(safetySignals).toContain("redacted or masked");
    expect(safetySignals).toContain("shadowed objects named console");
    expect(safetySignals).toContain("Unknown logger receivers");

    expect(confidenceRules).toContain("High when a real global console call");
    expect(confidenceRules).toContain(
      "Medium when a complete provider response",
    );

    expect(completeContract).toContain("argument shapes");
    expect(completeContract).toContain("redaction wrappers");
    expect(completeContract).not.toContain(
      "uses variable names and cannot always know",
    );
  });

  it("keeps severities aligned with the pattern contract", () => {
    const severityByPattern = Object.fromEntries(
      auditV2PatternRegistry.map((pattern) => [
        pattern.patternId,
        pattern.severity,
      ]),
    );

    expect(severityByPattern).toMatchObject({
      "P01-V2": "critical",
      "P02-V2": "critical",
      "P03-V2": "critical",
      "P04-V2": "high",
      "P05-V2": "high",
      "P06-V2": "critical",
      "P07-V2": "high",
      "P08-V2": "critical",
      "P09-V2": "critical",
      "P10-V2": "critical",
      "P11-V2": "high",
      "P12-V2": "high",
      "P13-V2": "high",
      "P14-V2": "warning",
      "P15-V2": "critical",
      "P16-V2": "warning",
      "P17-V2": "warning",
      "P18-V2": "high",
      "P19-V2": "high",
      "P21-V2": "high",
    });
  });
});
