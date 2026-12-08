import { describe, expect, it } from "vitest";
import {
  buildPatternDetectorRegistryIntegrityModel,
  completedRuleAccuracyPackPatternIds,
  summarizePatternDetectorRegistryIntegrity,
  validatePatternDetectorRegistryIntegrity,
  type FindingOutputSample,
  type PatternDetectorRegistryIntegrityModel,
} from "@procli/audit/patterns/pattern-detector-registry-integrity";
import type { DetectorAccuracyContract } from "@procli/audit/patterns/detector-accuracy-contract";
import type {
  AuditV2PatternContract,
  AuditV2PatternId,
} from "@procli/audit/patterns/pattern-registry";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function model(): PatternDetectorRegistryIntegrityModel {
  return clone(buildPatternDetectorRegistryIntegrityModel());
}

function issueCodes(
  input: PatternDetectorRegistryIntegrityModel,
): string[] {
  return validatePatternDetectorRegistryIntegrity(input).map(
    (issue) => issue.code,
  );
}

function removePattern<T extends { patternId?: AuditV2PatternId }>(
  items: T[],
  patternId: AuditV2PatternId,
): T[] {
  return items.filter((item) => item.patternId !== patternId);
}

function removeContract(
  contracts: DetectorAccuracyContract[],
  patternId: AuditV2PatternId,
): DetectorAccuracyContract[] {
  return contracts.filter((contract) => contract.internalDetectorId !== patternId);
}

function contractFor(
  input: PatternDetectorRegistryIntegrityModel,
  patternId: AuditV2PatternId,
): DetectorAccuracyContract {
  const contract = input.contracts.find(
    (candidate) => candidate.internalDetectorId === patternId,
  );

  if (!contract) {
    throw new Error(`Missing test contract for ${patternId}`);
  }

  return contract;
}

function outputFor(
  contract: DetectorAccuracyContract,
  ruleId = contract.externalRuleId,
): Record<string, unknown> {
  return Object.fromEntries(
    contract.outputFieldsRequired.map((field) => [
      field,
      field === "ruleId" ? ruleId : `${field} value`,
    ]),
  );
}

describe("Pattern detector registry integrity harness", () => {
  it("passes the current Audit V2 registry without changing detector status counts", () => {
    const input = model();

    expect(validatePatternDetectorRegistryIntegrity(input)).toEqual([]);
    expect(summarizePatternDetectorRegistryIntegrity(input)).toMatchObject({
      totalRegisteredDetectors: 20,
      activeExecutableCount: 20,
      totalContracts: 20,
      full: 19,
      partial: 1,
      legacy: 0,
      deprecated: 0,
      validationIssueCount: 0,
      orphanDetectors: [],
      phantomRegistryEntries: [],
      duplicateIdIssues: [],
      metadataDriftIssues: [],
      docsCoverage: {
        covered: 20,
        total: 20,
        missing: [],
      },
      testCoverage: {
        covered: 20,
        total: 20,
        missing: [],
      },
    });
  });

  it("keeps completed rule accuracy packs full, registered, executable, documented, and tested", () => {
    const input = model();
    const registeredIds = new Set(input.registeredDetectorIds);
    const implementationIds = new Set(
      input.detectorImplementations.map(
        (implementation) => implementation.patternId,
      ),
    );
    const documentsByPath = new Map(
      input.documents.map((document) => [document.path, document]),
    );

    expect(completedRuleAccuracyPackPatternIds).toEqual([
      "P08-V2",
      "P09-V2",
      "P17-V2",
      "P10-V2",
      "P11-V2",
      "P03-V2",
      "P04-V2",
      "P05-V2",
      "P12-V2",
      "P06-V2",
      "P02-V2",
      "P18-V2",
      "P13-V2",
      "P14-V2",
      "P15-V2",
      "P19-V2",
      "P21-V2",
      "P01-V2",
      "P16-V2",
    ]);

    for (const patternId of completedRuleAccuracyPackPatternIds) {
      const contract = contractFor(input, patternId);

      expect(contract.legacyContractStatus).toBe("full");
      expect(registeredIds.has(patternId)).toBe(true);
      expect(implementationIds.has(patternId)).toBe(true);
      expect(documentsByPath.get(contract.docsPath)?.content).toContain(
        patternId,
      );
      expect(
        contract.testPath
          ? documentsByPath.get(contract.testPath)?.content
          : "",
      ).toContain(patternId);
    }
  });

  it("catches missing registry, registration, implementation, and contract entries", () => {
    const input = model();
    const missingId = "P08-V2";

    input.registryPatterns = removePattern(input.registryPatterns, missingId);
    input.registeredDetectorIds = input.registeredDetectorIds.filter(
      (patternId) => patternId !== missingId,
    );
    input.detectorImplementations = removePattern(
      input.detectorImplementations,
      missingId,
    );
    input.contracts = removeContract(input.contracts, missingId);

    expect(issueCodes(input)).toEqual(
      expect.arrayContaining([
        "missing_pattern_registry_entry",
        "missing_detector_registration",
        "missing_detector_implementation",
        "missing_accuracy_contract",
      ]),
    );
  });

  it("catches orphan detector implementations and phantom registry or contract entries", () => {
    const input = model();
    const phantomId = "P99-V2" as AuditV2PatternId;
    const phantomPattern = {
      ...input.registryPatterns[0],
      patternId: phantomId,
      patternName: "Phantom detector",
    } satisfies AuditV2PatternContract;
    const phantomContract = {
      ...input.contracts[0],
      internalDetectorId: phantomId,
      externalRuleId: "P99",
      name: "Phantom detector",
    } satisfies DetectorAccuracyContract;

    input.registryPatterns.push(phantomPattern);
    input.registeredDetectorIds.push(phantomId);
    input.detectorImplementations.push({
      path: "src/audit/patterns/phantom-detector-v2.ts",
      exportName: "phantomDetector",
      patternId: phantomId,
    });
    input.contracts.push(phantomContract);

    expect(issueCodes(input)).toEqual(
      expect.arrayContaining([
        "unexpected_pattern_registry_entry",
        "unexpected_detector_registration",
        "orphan_detector_implementation",
        "phantom_accuracy_contract",
      ]),
    );
  });

  it("catches duplicate registry, detector, implementation, and external rule IDs", () => {
    const input = model();

    input.registryPatterns.push({ ...input.registryPatterns[0] });
    input.registeredDetectorIds.push(input.registeredDetectorIds[0]);
    input.detectorImplementations.push({
      ...input.detectorImplementations[0],
      path: "src/audit/patterns/duplicate-detector-v2.ts",
    });
    input.contracts.push({
      ...input.contracts[1],
      internalDetectorId: "P04-V2",
      externalRuleId: input.contracts[1].externalRuleId,
    });

    expect(issueCodes(input)).toEqual(
      expect.arrayContaining([
        "duplicate_registry_pattern_id",
        "duplicate_registered_detector_id",
        "duplicate_detector_implementation_id",
        "duplicate_contract_external_rule_id",
      ]),
    );
  });

  it("catches contract metadata drift, weak status reasons, output, safe-file, and stable-ID policy gaps", () => {
    const input = model();
    const fullContract = contractFor(input, "P08-V2");
    const partialContract = contractFor(input, "P07-V2");

    fullContract.name = "Drifted detector name";
    fullContract.outputFieldsRequired =
      fullContract.outputFieldsRequired.filter((field) => field !== "ruleId");
    fullContract.safeFileExclusions = fullContract.safeFileExclusions.filter(
      (policy) => !/docs?/i.test(policy),
    );
    fullContract.stableFindingIdStrategy = "Use a counter.";
    partialContract.statusReason = "TODO";

    expect(issueCodes(input)).toEqual(
      expect.arrayContaining([
        "contract_metadata_drift",
        "missing_output_field_requirement",
        "missing_safe_file_policy",
        "missing_stable_finding_id_strategy",
        "placeholder_partial_status_reason",
      ]),
    );
  });

  it("catches completed-pack documentation and test coverage regressions", () => {
    const input = model();
    const contract = contractFor(input, "P18-V2");
    const docs = input.documents.find(
      (document) => document.path === contract.docsPath,
    );
    const tests = input.documents.find(
      (document) => document.path === contract.testPath,
    );

    if (!docs || !tests) {
      throw new Error("Expected Pack 009 docs and tests in integrity model.");
    }

    docs.content = docs.content.replaceAll("P18-V2", "P18-MISSING");
    tests.content = tests.content.replaceAll("P18-V2", "P18-MISSING");

    expect(issueCodes(input)).toEqual(
      expect.arrayContaining([
        "missing_completed_pack_document",
        "missing_completed_pack_test",
      ]),
    );
  });

  it("catches reporting metadata, scan execution, and benchmark gate drift", () => {
    const input = model();

    input.reportingMetadataSurfaces[1].content =
      input.reportingMetadataSurfaces[1].content.replaceAll(
        "P12-V2",
        "P12-MISSING",
      );
    input.scanExecutionGates[0].content =
      input.scanExecutionGates[0].content.replaceAll(
        "auditV2PatternDetectors",
        "detectorsManuallyListedElsewhere",
      );
    input.benchmarkGates[0].content = input.benchmarkGates[0].content.replaceAll(
      "expectedAuditV2PatternIds",
      "hardcodedPatternIds",
    );

    expect(issueCodes(input)).toEqual(
      expect.arrayContaining([
        "missing_reporting_metadata",
        "missing_scan_execution_reference",
        "benchmark_gate_missing_reference",
      ]),
    );
  });

  it("catches finding output rule ID, required fields, and stable ID regressions", () => {
    const input = model();
    const contract = contractFor(input, "P18-V2");
    const completeOutput = outputFor(contract);
    const incompleteOutput = outputFor(contract);

    delete incompleteOutput.recommendation;

    input.findingSamples = [
      {
        patternId: "P18-V2",
        stableFindingId: "src/app/api/auth/callback/route.ts:7:P18-V2",
        evidence: "ruleId: WRONG-RULE",
        output: outputFor(contract, "WRONG-RULE"),
      },
      {
        patternId: "P18-V2",
        stableFindingId: "src/app/api/auth/callback/route.ts:7:P18-V2",
        evidence: `ruleId: ${contract.externalRuleId}`,
        output: completeOutput,
      },
      {
        patternId: "P18-V2",
        evidence: `ruleId: ${contract.externalRuleId}`,
        output: incompleteOutput,
      },
    ] satisfies FindingOutputSample[];

    expect(issueCodes(input)).toEqual(
      expect.arrayContaining([
        "finding_rule_id_mismatch",
        "finding_evidence_missing_rule_id",
        "finding_output_field_missing",
        "duplicate_stable_finding_id",
      ]),
    );
  });

  it("catches hardcoded user-specific identifiers in integrity inputs", () => {
    const input = model();
    const syntheticEmail = `${["user", "example123"].join("_")}@${[
      "example",
      "com",
    ].join(".")}`;

    input.identifierScanTexts.push(`Do not add ${syntheticEmail}.`);

    expect(issueCodes(input)).toContain("hardcoded_user_identifier");
  });
});
