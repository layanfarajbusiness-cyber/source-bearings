import { describe, expect, it } from "vitest";
import {
  assertAuditV2DetectorRegistryIsValid,
  auditV2PatternDetectors,
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

describe("Audit V2 pattern detector registry", () => {
  it("only allows detectors that have a pattern contract", () => {
    expect(() => assertAuditV2DetectorRegistryIsValid()).not.toThrow();
  });

  it("does not register duplicate detector IDs", () => {
    const detectorIds = getRegisteredAuditV2DetectorIds();

    expect(new Set(detectorIds).size).toBe(detectorIds.length);
  });

  it("registers all contracted detectors in contract order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toEqual(
      expectedAuditV2PatternIds,
    );
    expect(getMissingAuditV2DetectorIds()).toEqual([]);
    expect(auditV2PatternDetectors).toHaveLength(
      expectedAuditV2PatternIds.length,
    );
  });
});
