import { describe, expect, it } from "vitest";
import {
  auditV2PatternDetectors,
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";
import {
  auditV2PatternRegistry,
  expectedAuditV2PatternIds,
} from "@procli/audit/patterns/pattern-registry";

describe("Audit V2 contract detector gate", () => {
  it("registers every contracted Audit V2 detector", () => {
    expect(getRegisteredAuditV2DetectorIds()).toEqual(
      expectedAuditV2PatternIds,
    );
    expect(getMissingAuditV2DetectorIds()).toEqual([]);
    expect(auditV2PatternDetectors).toHaveLength(
      expectedAuditV2PatternIds.length,
    );
  });

  it("has one detector for every registry contract and no extra detector", () => {
    const contractIds = auditV2PatternRegistry.map(
      (pattern) => pattern.patternId,
    );
    const detectorIds = getRegisteredAuditV2DetectorIds();

    expect(detectorIds).toEqual(contractIds);
    expect(new Set(detectorIds).size).toBe(expectedAuditV2PatternIds.length);
  });

  it("keeps every detector connected to a useful pattern contract", () => {
    for (const detector of auditV2PatternDetectors) {
      const contract = auditV2PatternRegistry.find(
        (pattern) => pattern.patternId === detector.patternId,
      );

      expect(contract).toBeDefined();
      expect(contract?.patternName.trim().length).toBeGreaterThan(5);
      expect(contract?.whatIsWrong.trim().length).toBeGreaterThan(40);
      expect(contract?.whyThisHappened.trim().length).toBeGreaterThan(40);
      expect(contract?.whatToDo.trim().length).toBeGreaterThan(40);
      expect(contract?.limitations.trim().length).toBeGreaterThan(20);
    }
  });

  it("keeps every detector executable", () => {
    for (const detector of auditV2PatternDetectors) {
      expect(typeof detector.detect).toBe("function");
    }
  });
});
