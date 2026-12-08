import { describe, expect, it } from "vitest";
import {
  detectorAccuracyContracts,
  getDetectorAccuracyContract,
  summarizeDetectorAccuracyContracts,
  validateDetectorAccuracyContracts,
  type DetectorAccuracyContract,
} from "@procli/audit/patterns/detector-accuracy-contract";
import { getRegisteredAuditV2DetectorIds } from "@procli/audit/patterns/pattern-detector-registry";
import type {
  AuditV2Confidence,
  AuditV2PatternId,
  AuditV2Severity,
} from "@procli/audit/patterns/pattern-registry";

const DOCS_PATH = "docs/audit/detector-contracts.md";
const TEST_PATH =
  "tests/audit/unit/audit-v2/detector-accuracy-contract.test.ts";

function makeValidContract(
  overrides: Partial<DetectorAccuracyContract> = {},
): DetectorAccuracyContract {
  const categories = ["positive", "negative", "manualReview", "regression"] as const;

  return {
    externalRuleId: "PX1",
    internalDetectorId: "P01-V2",
    detectorVersion: "V2",
    name: "Example detector contract",
    category: "Authorization",
    subcategory: "Example boundary",
    legacyContractStatus: "full",
    owner: "Audit V2",
    defaultSeverity: "high",
    defaultConfidence: "high",
    summary:
      "Reports when a concrete request-controlled source reaches a security sink.",
    coreFindingCondition:
      "A request-controlled source reaches a security-sensitive sink without a valid server-side protection before the sink.",
    requiredSignals: ["request-controlled source", "security-sensitive sink"],
    reportableSources: ["request body"],
    reportableSinks: ["privileged mutation"],
    validProtections: ["server-side authorization before sink"],
    invalidProtections: ["client-side hiding"],
    nonFindingExamples: ["documentation-only mention"],
    severityRules: ["High when the sink mutates protected data."],
    confidenceRules: ["High when source and sink are in the same handler."],
    evidenceFieldsRequired: ["source", "sink", "line", "file"],
    outputFieldsRequired: [
      "ruleId",
      "title",
      "severity",
      "confidence",
      "file",
      "line",
      "problem",
      "evidence",
      "recommendation",
    ],
    safeFileExclusions: ["docs", "tests", "fixtures", "generated files"],
    fixtureCategoriesRequired: [...categories],
    fixtureReferences: {
      positive: [TEST_PATH],
      negative: [TEST_PATH],
      manualReview: [TEST_PATH],
      regression: [TEST_PATH],
    },
    relatedDetectors: ["P02-V2"],
    duplicateBoundary:
      "The example detector owns this source-to-sink flow; P02 owns public environment exposure.",
    stableFindingIdStrategy:
      "Use the detector ID plus scanner sequence and preserve file/line evidence.",
    regressionPolicy:
      "False positives become negative fixtures, false negatives become positive fixtures, and ambiguous cases become manual-review fixtures.",
    docsPath: DOCS_PATH,
    testPath: TEST_PATH,
    ...overrides,
  };
}

function issueCodes(
  contracts: DetectorAccuracyContract[],
  activeDetectorIds: AuditV2PatternId[] = ["P01-V2"],
): string[] {
  return validateDetectorAccuracyContracts(contracts, {
    activeDetectorIds,
  }).map((issue) => issue.code);
}

describe("Audit V2 detector accuracy contracts", () => {
  it("validates the complete catalog for every active Audit V2 detector", () => {
    expect(
      validateDetectorAccuracyContracts(detectorAccuracyContracts, {
        activeDetectorIds: getRegisteredAuditV2DetectorIds(),
      }),
    ).toEqual([]);
  });

  it("reports the detector contract status mix", () => {
    expect(
      summarizeDetectorAccuracyContracts(detectorAccuracyContracts, {
        activeDetectorIds: getRegisteredAuditV2DetectorIds(),
      }),
    ).toMatchObject({
      total: 20,
      full: 19,
      partial: 1,
      legacy: 0,
      deprecated: 0,
      validationIssueCount: 0,
    });
  });

  it("valid full contract passes", () => {
    expect(
      validateDetectorAccuracyContracts([makeValidContract()], {
        activeDetectorIds: ["P01-V2"],
      }),
    ).toEqual([]);
  });

  it("valid partial legacy contract passes only with explicit reason and test exemption", () => {
    const partial = makeValidContract({
      legacyContractStatus: "partial",
      statusReason: "Accuracy pack has not been completed yet.",
      testPath: undefined,
      testPathExemptionReason:
        "Temporary exemption while the dedicated detector test is split out.",
    });

    expect(
      validateDetectorAccuracyContracts([partial], {
        activeDetectorIds: ["P01-V2"],
      }),
    ).toEqual([]);
  });

  it("completed Pack 001 admin role contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P08-V2")],
        { activeDetectorIds: ["P08-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 021 webhook signature contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P09-V2")],
        { activeDetectorIds: ["P09-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 005 environment file ignore contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P03-V2")],
        { activeDetectorIds: ["P03-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 011 private route auth contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P04-V2")],
        { activeDetectorIds: ["P04-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 018 server action auth contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P05-V2")],
        { activeDetectorIds: ["P05-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 007 IDOR ownership contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P06-V2")],
        { activeDetectorIds: ["P06-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 008 public exposure contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P02-V2")],
        { activeDetectorIds: ["P02-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 006 rate limit contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P12-V2")],
        { activeDetectorIds: ["P12-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 002 AI prompt injection contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P17-V2")],
        { activeDetectorIds: ["P17-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 003 client-trusted roles contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P10-V2")],
        { activeDetectorIds: ["P10-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 009 open redirect contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P18-V2")],
        { activeDetectorIds: ["P18-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 012 raw error returned contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P13-V2")],
        { activeDetectorIds: ["P13-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 013 raw SQL interpolation contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P19-V2")],
        { activeDetectorIds: ["P19-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 014 SaaS access boundary contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P21-V2")],
        { activeDetectorIds: ["P21-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 015 secrets in source contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P01-V2")],
        { activeDetectorIds: ["P01-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 016 security headers contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P16-V2")],
        { activeDetectorIds: ["P16-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 017 sensitive console log contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P14-V2")],
        { activeDetectorIds: ["P14-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 019 Supabase service role contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P15-V2")],
        { activeDetectorIds: ["P15-V2"] },
      ),
    ).toEqual([]);
  });

  it("completed Pack 020 upload validation contract passes", () => {
    expect(
      validateDetectorAccuracyContracts(
        [getDetectorAccuracyContract("P11-V2")],
        { activeDetectorIds: ["P11-V2"] },
      ),
    ).toEqual([]);
  });

  it("missing external rule ID fails", () => {
    expect(
      issueCodes([makeValidContract({ externalRuleId: "" })]),
    ).toContain("missing_externalRuleId");
  });

  it("duplicate external rule ID fails", () => {
    expect(
      issueCodes(
        [
          makeValidContract({ externalRuleId: "PX1", internalDetectorId: "P01-V2" }),
          makeValidContract({ externalRuleId: "PX1", internalDetectorId: "P02-V2" }),
        ],
        ["P01-V2", "P02-V2"],
      ),
    ).toContain("duplicate_external_rule_id");
  });

  it("duplicate internal detector ID fails", () => {
    expect(
      issueCodes([
        makeValidContract({ externalRuleId: "PX1" }),
        makeValidContract({ externalRuleId: "PX2" }),
      ]),
    ).toContain("duplicate_internal_detector_id");
  });

  it("missing core finding condition fails", () => {
    expect(
      issueCodes([makeValidContract({ coreFindingCondition: "" })]),
    ).toContain("missing_coreFindingCondition");
  });

  it("missing required signals fails", () => {
    expect(issueCodes([makeValidContract({ requiredSignals: [] })])).toContain(
      "missing_requiredSignals",
    );
  });

  it("missing severity logic fails", () => {
    expect(issueCodes([makeValidContract({ severityRules: [] })])).toContain(
      "missing_severityRules",
    );
  });

  it("missing confidence logic fails", () => {
    expect(issueCodes([makeValidContract({ confidenceRules: [] })])).toContain(
      "missing_confidenceRules",
    );
  });

  it("missing evidence requirements fails", () => {
    expect(
      issueCodes([makeValidContract({ evidenceFieldsRequired: [] })]),
    ).toContain("missing_evidenceFieldsRequired");
  });

  it("missing output requirements fails", () => {
    expect(
      issueCodes([makeValidContract({ outputFieldsRequired: [] })]),
    ).toContain("missing_outputFieldsRequired");
  });

  it("missing docs path fails", () => {
    expect(issueCodes([makeValidContract({ docsPath: "" })])).toContain(
      "missing_docs_path",
    );
  });

  it("missing test path fails unless explicitly legacy-exempt", () => {
    expect(
      issueCodes([
        makeValidContract({
          testPath: undefined,
          testPathExemptionReason: undefined,
        }),
      ]),
    ).toContain("missing_test_path");
  });

  it("missing safe-file exclusions fails", () => {
    expect(
      issueCodes([makeValidContract({ safeFileExclusions: [] })]),
    ).toContain("missing_safeFileExclusions");
  });

  it("missing fixture categories fails", () => {
    expect(
      issueCodes([makeValidContract({ fixtureCategoriesRequired: [] })]),
    ).toContain("missing_fixtureCategoriesRequired");
  });

  it("detector marked complete but missing regression policy fails", () => {
    expect(
      issueCodes([makeValidContract({ regressionPolicy: "" })]),
    ).toContain("missing_regression_policy");
  });

  it("contract includes hardcoded user/account/repo/org/installation identifiers fails", () => {
    const syntheticUserId = ["user", "abcdef"].join("_");

    expect(
      issueCodes([
        makeValidContract({
          nonFindingExamples: [
            `Do not special-case ${syntheticUserId} in contracts.`,
          ],
        }),
      ]),
    ).toContain("hardcoded_user_identifier");
  });

  it("overlapping detector without duplicate boundary fails", () => {
    expect(
      issueCodes([
        makeValidContract({
          relatedDetectors: ["P02-V2"],
          duplicateBoundary: "",
        }),
      ]),
    ).toContain("missing_duplicate_boundary");
  });

  it("invalid severity value fails", () => {
    expect(
      issueCodes([
        makeValidContract({
          defaultSeverity: "blocker" as AuditV2Severity,
        }),
      ]),
    ).toContain("invalid_default_severity");
  });

  it("invalid confidence value fails", () => {
    expect(
      issueCodes([
        makeValidContract({
          defaultConfidence: "certain" as AuditV2Confidence,
        }),
      ]),
    ).toContain("invalid_default_confidence");
  });

  it("completed detector without positive/negative/regression fixture references fails", () => {
    expect(
      issueCodes([
        makeValidContract({
          fixtureReferences: {
            positive: [TEST_PATH],
            negative: [TEST_PATH],
          },
        }),
      ]),
    ).toContain("missing_full_fixture_reference");
  });

  it("partial detector without exemption reason fails", () => {
    expect(
      issueCodes([
        makeValidContract({
          legacyContractStatus: "partial",
          statusReason: "",
        }),
      ]),
    ).toContain("missing_status_reason");
  });
});
