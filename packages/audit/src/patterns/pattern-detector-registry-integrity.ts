import { existsSync, readdirSync, readFileSync } from "fs";
import path from "path";
import {
  detectorAccuracyContracts,
  summarizeDetectorAccuracyContracts,
  validateDetectorAccuracyContracts,
  type DetectorAccuracyContract,
  type DetectorContractStatus,
} from "./detector-accuracy-contract";
import { getRegisteredAuditV2DetectorIds } from "./pattern-detector-registry";
import {
  auditV2PatternRegistry,
  expectedAuditV2PatternIds,
  type AuditV2PatternContract,
  type AuditV2PatternId,
} from "./pattern-registry";

export type RegistryIntegrityIssueCode =
  | "benchmark_gate_missing_reference"
  | "contract_metadata_drift"
  | "contract_validation_issue"
  | "detector_without_pattern_contract"
  | "duplicate_contract_external_rule_id"
  | "duplicate_contract_internal_detector_id"
  | "duplicate_detector_implementation_id"
  | "duplicate_registry_pattern_id"
  | "duplicate_registered_detector_id"
  | "duplicate_stable_finding_id"
  | "finding_evidence_missing_rule_id"
  | "finding_output_field_missing"
  | "finding_rule_id_mismatch"
  | "hardcoded_user_identifier"
  | "implementation_missing_pattern_id"
  | "implementation_not_registered"
  | "missing_accuracy_contract"
  | "missing_benchmark_gate"
  | "missing_completed_pack_document"
  | "missing_completed_pack_test"
  | "missing_detector_implementation"
  | "missing_detector_registration"
  | "missing_output_field_requirement"
  | "missing_pattern_registry_entry"
  | "missing_reporting_metadata"
  | "missing_safe_file_policy"
  | "missing_scan_execution_gate"
  | "missing_scan_execution_reference"
  | "missing_stable_finding_id_strategy"
  | "orphan_detector_implementation"
  | "phantom_accuracy_contract"
  | "placeholder_partial_status_reason"
  | "unexpected_detector_registration"
  | "unexpected_pattern_registry_entry";

export type RegistryIntegrityIssue = {
  code: RegistryIntegrityIssueCode;
  patternId?: string;
  path?: string;
  message: string;
};

export type DetectorImplementationReference = {
  path: string;
  exportName?: string;
  patternId?: AuditV2PatternId;
  helperOnlyReason?: string;
};

export type IntegrityFileReference = {
  name: string;
  path: string;
  content: string;
  requiredText?: string[];
  requiredPatternIds?: AuditV2PatternId[];
};

export type FindingOutputSample = {
  patternId: AuditV2PatternId;
  stableFindingId?: string;
  evidence?: string;
  output?: Record<string, unknown>;
};

export type PatternDetectorRegistryIntegrityModel = {
  rootDir: string;
  expectedPatternIds: AuditV2PatternId[];
  registryPatterns: AuditV2PatternContract[];
  registeredDetectorIds: AuditV2PatternId[];
  detectorImplementations: DetectorImplementationReference[];
  contracts: DetectorAccuracyContract[];
  documents: IntegrityFileReference[];
  reportingMetadataSurfaces: IntegrityFileReference[];
  scanExecutionGates: IntegrityFileReference[];
  benchmarkGates: IntegrityFileReference[];
  findingSamples: FindingOutputSample[];
  identifierScanTexts: string[];
};

export type RegistryIntegrityCoverageSummary = {
  covered: number;
  total: number;
  missing: string[];
};

export type PatternDetectorRegistryIntegritySummary = {
  totalRegisteredDetectors: number;
  activeExecutableCount: number;
  totalContracts: number;
  full: number;
  partial: number;
  legacy: number;
  deprecated: number;
  docsCoverage: RegistryIntegrityCoverageSummary;
  testCoverage: RegistryIntegrityCoverageSummary;
  orphanDetectors: string[];
  phantomRegistryEntries: string[];
  duplicateIdIssues: string[];
  metadataDriftIssues: string[];
  validationIssueCount: number;
};

export const completedRuleAccuracyPackPatternIds: AuditV2PatternId[] = [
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
];

const REQUIRED_OUTPUT_FIELDS = [
  "ruleId",
  "patternId",
  "title",
  "severity",
  "confidence",
  "file",
  "line",
  "problem",
  "evidence",
  "recommendation",
];

const REQUIRED_SAFE_FILE_POLICIES = [
  /docs?/i,
  /tests?/i,
  /fixtures?/i,
  /generated/i,
];

const PLACEHOLDER_STATUS_REASON_RE =
  /\b(?:todo|tbd|placeholder|fake|fixme|xxx)\b/i;

const HARDCODED_USER_IDENTIFIER_RE =
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\b(?:user|account|org|organization|repo|repository|installation|customer)_[A-Za-z0-9_-]{6,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i;

export function buildPatternDetectorRegistryIntegrityModel(
  rootDir = process.cwd(),
): PatternDetectorRegistryIntegrityModel {
  const contracts = detectorAccuracyContracts;
  const documents = buildDocumentReferences(rootDir, contracts);

  return {
    rootDir,
    expectedPatternIds: expectedAuditV2PatternIds,
    registryPatterns: auditV2PatternRegistry,
    registeredDetectorIds: getRegisteredAuditV2DetectorIds(),
    detectorImplementations: discoverDetectorImplementations(rootDir),
    contracts,
    documents,
    reportingMetadataSurfaces: [
      fileReference(rootDir, "Audit V2 pattern registry", "packages/audit/src/patterns/pattern-registry.ts", {
        requiredPatternIds: expectedAuditV2PatternIds,
      }),
      fileReference(
        rootDir,
        "Audit finding group narratives",
        "packages/audit/src/reporting/finding-group-narratives.ts",
        { requiredPatternIds: expectedAuditV2PatternIds },
      ),
    ],
    scanExecutionGates: [
      fileReference(rootDir, "Audit V2 contract runner", "packages/audit/src/contract-runner.ts", {
        requiredText: ["auditV2PatternDetectors", "getRegisteredAuditV2DetectorIds"],
      }),
    ],
    benchmarkGates: [
      fileReference(
        rootDir,
        "All detector benchmark gate",
        "tests/audit/benchmarks/audit-v2/all-17-contract-detectors-benchmark.test.ts",
        {
          requiredText: [
            "auditV2PatternDetectors",
            "getRegisteredAuditV2DetectorIds",
            "expectedAuditV2PatternIds",
          ],
        },
      ),
      fileReference(
        rootDir,
        "Realistic SaaS benchmark gate",
        "tests/audit/benchmarks/audit-v2/realistic-saas-17-pattern-benchmark.test.ts",
        { requiredText: ["expectedAuditV2PatternIds"] },
      ),
    ],
    findingSamples: [],
    identifierScanTexts: [],
  };
}

export function validatePatternDetectorRegistryIntegrity(
  model: PatternDetectorRegistryIntegrityModel =
    buildPatternDetectorRegistryIntegrityModel(),
): RegistryIntegrityIssue[] {
  const issues: RegistryIntegrityIssue[] = [];
  const expectedIds = new Set(model.expectedPatternIds);
  const registryIds = model.registryPatterns.map((pattern) => pattern.patternId);
  const registeredIds = model.registeredDetectorIds;
  const implementationIds = model.detectorImplementations
    .filter((implementation) => !implementation.helperOnlyReason)
    .map((implementation) => implementation.patternId)
    .filter(isPresent);
  const contractIds = model.contracts.map((contract) => contract.internalDetectorId);

  pushDuplicateIssues(issues, registryIds, "duplicate_registry_pattern_id");
  pushDuplicateIssues(issues, registeredIds, "duplicate_registered_detector_id");
  pushDuplicateIssues(
    issues,
    implementationIds,
    "duplicate_detector_implementation_id",
  );
  pushDuplicateIssues(
    issues,
    contractIds,
    "duplicate_contract_internal_detector_id",
  );
  pushDuplicateIssues(
    issues,
    model.contracts.map((contract) => contract.externalRuleId),
    "duplicate_contract_external_rule_id",
  );

  validateExpectedCatalogCoverage(model, issues);
  validateImplementationCoverage(model, issues, expectedIds);
  validateContractCoverage(model, issues, expectedIds);
  validateCompletedPacks(model, issues);
  validateReportingMetadata(model, issues);
  validateScanExecutionGates(model.scanExecutionGates, issues);
  validateBenchmarkGates(model.benchmarkGates, issues);
  validateFindingSamples(model, issues);
  validateIdentifierScanTexts(model, issues);

  return issues;
}

export function summarizePatternDetectorRegistryIntegrity(
  model: PatternDetectorRegistryIntegrityModel =
    buildPatternDetectorRegistryIntegrityModel(),
): PatternDetectorRegistryIntegritySummary {
  const issues = validatePatternDetectorRegistryIntegrity(model);
  const contractSummary = summarizeDetectorAccuracyContracts(model.contracts, {
    activeDetectorIds: model.expectedPatternIds,
    rootDir: model.rootDir,
  });
  const implementationIds = new Set(
    model.detectorImplementations
      .filter((implementation) => !implementation.helperOnlyReason)
      .map((implementation) => implementation.patternId)
      .filter(isPresent),
  );
  const activeExecutableCount = model.registeredDetectorIds.filter((patternId) =>
    implementationIds.has(patternId),
  ).length;
  const docsCoverage = coverageFor(model.contracts, model.documents, "docsPath");
  const testCoverage = coverageFor(model.contracts, model.documents, "testPath");
  const orphanDetectors = issues
    .filter((issue) => issue.code === "orphan_detector_implementation")
    .map((issue) => issue.patternId ?? issue.path ?? issue.message);
  const phantomRegistryEntries = issues
    .filter(
      (issue) =>
        issue.code === "unexpected_pattern_registry_entry" ||
        issue.code === "unexpected_detector_registration" ||
        issue.code === "phantom_accuracy_contract",
    )
    .map((issue) => issue.patternId ?? issue.path ?? issue.message);

  return {
    totalRegisteredDetectors: model.registeredDetectorIds.length,
    activeExecutableCount,
    totalContracts: contractSummary.total,
    full: contractSummary.full,
    partial: contractSummary.partial,
    legacy: contractSummary.legacy,
    deprecated: contractSummary.deprecated,
    docsCoverage,
    testCoverage,
    orphanDetectors,
    phantomRegistryEntries,
    duplicateIdIssues: issues
      .filter((issue) => issue.code.includes("duplicate"))
      .map((issue) => issue.message),
    metadataDriftIssues: issues
      .filter((issue) => issue.code.includes("metadata"))
      .map((issue) => issue.message),
    validationIssueCount: issues.length,
  };
}

function validateExpectedCatalogCoverage(
  model: PatternDetectorRegistryIntegrityModel,
  issues: RegistryIntegrityIssue[],
): void {
  const registryIds = new Set(model.registryPatterns.map((pattern) => pattern.patternId));
  const registeredIds = new Set(model.registeredDetectorIds);
  const implementationIds = new Set(
    model.detectorImplementations
      .filter((implementation) => !implementation.helperOnlyReason)
      .map((implementation) => implementation.patternId)
      .filter(isPresent),
  );
  const contractIds = new Set(
    model.contracts.map((contract) => contract.internalDetectorId),
  );

  for (const patternId of model.expectedPatternIds) {
    if (!registryIds.has(patternId)) {
      pushIssue(issues, "missing_pattern_registry_entry", patternId);
    }

    if (!registeredIds.has(patternId)) {
      pushIssue(issues, "missing_detector_registration", patternId);
    }

    if (!implementationIds.has(patternId)) {
      pushIssue(issues, "missing_detector_implementation", patternId);
    }

    if (!contractIds.has(patternId)) {
      pushIssue(issues, "missing_accuracy_contract", patternId);
    }
  }

  for (const pattern of model.registryPatterns) {
    if (!model.expectedPatternIds.includes(pattern.patternId)) {
      pushIssue(
        issues,
        "unexpected_pattern_registry_entry",
        pattern.patternId,
      );
    }
  }

  for (const patternId of model.registeredDetectorIds) {
    if (!model.expectedPatternIds.includes(patternId)) {
      pushIssue(issues, "unexpected_detector_registration", patternId);
    }

    if (!registryIds.has(patternId)) {
      pushIssue(issues, "detector_without_pattern_contract", patternId);
    }
  }
}

function validateImplementationCoverage(
  model: PatternDetectorRegistryIntegrityModel,
  issues: RegistryIntegrityIssue[],
  expectedIds: Set<AuditV2PatternId>,
): void {
  const registeredIds = new Set(model.registeredDetectorIds);

  for (const implementation of model.detectorImplementations) {
    if (implementation.helperOnlyReason) {
      if (!hasText(implementation.helperOnlyReason)) {
        issues.push({
          code: "implementation_missing_pattern_id",
          path: implementation.path,
          message:
            "Helper-only detector-like files must explain why they are not registered.",
        });
      }
      continue;
    }

    if (!implementation.patternId) {
      issues.push({
        code: "implementation_missing_pattern_id",
        path: implementation.path,
        message: "Detector implementation is missing a patternId declaration.",
      });
      continue;
    }

    if (!expectedIds.has(implementation.patternId)) {
      issues.push({
        code: "orphan_detector_implementation",
        patternId: implementation.patternId,
        path: implementation.path,
        message: `Detector implementation ${implementation.path} is not part of the expected Audit V2 catalog.`,
      });
      continue;
    }

    if (!registeredIds.has(implementation.patternId)) {
      issues.push({
        code: "implementation_not_registered",
        patternId: implementation.patternId,
        path: implementation.path,
        message: `Detector implementation ${implementation.path} is not registered for execution.`,
      });
    }
  }
}

function validateContractCoverage(
  model: PatternDetectorRegistryIntegrityModel,
  issues: RegistryIntegrityIssue[],
  expectedIds: Set<AuditV2PatternId>,
): void {
  const registryById = new Map(
    model.registryPatterns.map((pattern) => [pattern.patternId, pattern]),
  );

  for (const validationIssue of validateDetectorAccuracyContracts(model.contracts, {
    activeDetectorIds: model.expectedPatternIds,
    rootDir: model.rootDir,
  })) {
    issues.push({
      code: "contract_validation_issue",
      patternId: validationIssue.contractId,
      message: `${validationIssue.code}: ${validationIssue.message}`,
    });
  }

  for (const contract of model.contracts) {
    if (!expectedIds.has(contract.internalDetectorId)) {
      issues.push({
        code: "phantom_accuracy_contract",
        patternId: contract.internalDetectorId,
        message: `Accuracy contract ${contract.internalDetectorId} is not part of the expected Audit V2 catalog.`,
      });
      continue;
    }

    const pattern = registryById.get(contract.internalDetectorId);

    if (pattern) {
      if (
        contract.name !== pattern.patternName ||
        contract.defaultSeverity !== pattern.severity
      ) {
        issues.push({
          code: "contract_metadata_drift",
          patternId: contract.internalDetectorId,
          message: `Contract metadata for ${contract.internalDetectorId} does not match the pattern registry.`,
        });
      }
    }

    validateContractOutputFields(contract, issues);
    validateContractSafeFiles(contract, issues);
    validateStableFindingIdStrategy(contract, issues);
    validatePartialStatusReason(contract, issues);
  }
}

function validateCompletedPacks(
  model: PatternDetectorRegistryIntegrityModel,
  issues: RegistryIntegrityIssue[],
): void {
  const registeredIds = new Set(model.registeredDetectorIds);
  const implementationIds = new Set(
    model.detectorImplementations
      .filter((implementation) => !implementation.helperOnlyReason)
      .map((implementation) => implementation.patternId)
      .filter(isPresent),
  );
  const contractsById = new Map(
    model.contracts.map((contract) => [contract.internalDetectorId, contract]),
  );
  const documentsByPath = new Map(
    model.documents.map((document) => [normalizePath(document.path), document]),
  );

  for (const patternId of completedRuleAccuracyPackPatternIds) {
    const contract = contractsById.get(patternId);

    if (!registeredIds.has(patternId)) {
      pushIssue(issues, "missing_detector_registration", patternId);
    }

    if (!implementationIds.has(patternId)) {
      pushIssue(issues, "missing_detector_implementation", patternId);
    }

    if (!contract || contract.legacyContractStatus !== "full") {
      issues.push({
        code: "missing_accuracy_contract",
        patternId,
        message: `Completed accuracy pack ${patternId} must have a full detector contract.`,
      });
      continue;
    }

    const docs = documentsByPath.get(normalizePath(contract.docsPath));
    if (!docs || !docs.content.includes(patternId)) {
      issues.push({
        code: "missing_completed_pack_document",
        patternId,
        path: contract.docsPath,
        message: `Completed accuracy pack ${patternId} must have dedicated documentation that names the detector ID.`,
      });
    }

    const testPath = contract.testPath;
    const tests = testPath
      ? documentsByPath.get(normalizePath(testPath))
      : undefined;

    if (!tests || !tests.content.includes(patternId)) {
      issues.push({
        code: "missing_completed_pack_test",
        patternId,
        path: testPath,
        message: `Completed accuracy pack ${patternId} must have tests that name the detector ID.`,
      });
    }
  }
}

function validateReportingMetadata(
  model: PatternDetectorRegistryIntegrityModel,
  issues: RegistryIntegrityIssue[],
): void {
  for (const surface of model.reportingMetadataSurfaces) {
    for (const patternId of surface.requiredPatternIds ?? []) {
      if (!surface.content.includes(patternId)) {
        issues.push({
          code: "missing_reporting_metadata",
          patternId,
          path: surface.path,
          message: `${surface.name} does not mention ${patternId}.`,
        });
      }
    }
  }
}

function validateScanExecutionGates(
  gates: IntegrityFileReference[],
  issues: RegistryIntegrityIssue[],
): void {
  if (gates.length === 0) {
    issues.push({
      code: "missing_scan_execution_gate",
      message: "Registry integrity must include at least one scan execution gate.",
    });
    return;
  }

  for (const gate of gates) {
    for (const requiredText of gate.requiredText ?? []) {
      if (!gate.content.includes(requiredText)) {
        issues.push({
          code: "missing_scan_execution_reference",
          path: gate.path,
          message: `${gate.name} does not reference ${requiredText}.`,
        });
      }
    }
  }
}

function validateBenchmarkGates(
  gates: IntegrityFileReference[],
  issues: RegistryIntegrityIssue[],
): void {
  if (gates.length === 0) {
    issues.push({
      code: "missing_benchmark_gate",
      message: "Registry integrity must include at least one benchmark gate.",
    });
    return;
  }

  for (const gate of gates) {
    for (const requiredText of gate.requiredText ?? []) {
      if (!gate.content.includes(requiredText)) {
        issues.push({
          code: "benchmark_gate_missing_reference",
          path: gate.path,
          message: `${gate.name} does not reference ${requiredText}.`,
        });
      }
    }
  }
}

function validateFindingSamples(
  model: PatternDetectorRegistryIntegrityModel,
  issues: RegistryIntegrityIssue[],
): void {
  const contractsById = new Map(
    model.contracts.map((contract) => [contract.internalDetectorId, contract]),
  );
  const stableIds = new Map<string, FindingOutputSample[]>();

  for (const sample of model.findingSamples) {
    const contract = contractsById.get(sample.patternId);
    if (!contract) continue;

    if (sample.stableFindingId) {
      const existing = stableIds.get(sample.stableFindingId) ?? [];
      existing.push(sample);
      stableIds.set(sample.stableFindingId, existing);
    }

    const ruleId = sample.output?.ruleId;
    if (ruleId !== undefined && ruleId !== contract.externalRuleId) {
      issues.push({
        code: "finding_rule_id_mismatch",
        patternId: sample.patternId,
        message: `Finding sample for ${sample.patternId} emits ${String(
          ruleId,
        )} instead of ${contract.externalRuleId}.`,
      });
    }

    if (
      sample.evidence &&
      !sample.evidence.includes(contract.externalRuleId)
    ) {
      issues.push({
        code: "finding_evidence_missing_rule_id",
        patternId: sample.patternId,
        message: `Finding sample for ${sample.patternId} does not include the declared external rule ID in evidence.`,
      });
    }

    if (sample.output) {
      for (const field of contract.outputFieldsRequired) {
        if (!(field in sample.output)) {
          issues.push({
            code: "finding_output_field_missing",
            patternId: sample.patternId,
            message: `Finding sample for ${sample.patternId} is missing output field ${field}.`,
          });
        }
      }
    }
  }

  for (const [stableFindingId, samples] of stableIds) {
    if (samples.length > 1) {
      issues.push({
        code: "duplicate_stable_finding_id",
        patternId: samples.map((sample) => sample.patternId).join(", "),
        message: `Stable finding ID ${stableFindingId} is used by multiple samples.`,
      });
    }
  }
}

function validateIdentifierScanTexts(
  model: PatternDetectorRegistryIntegrityModel,
  issues: RegistryIntegrityIssue[],
): void {
  const texts = [
    JSON.stringify(model.contracts),
    ...model.identifierScanTexts,
  ];

  for (const text of texts) {
    if (HARDCODED_USER_IDENTIFIER_RE.test(text)) {
      issues.push({
        code: "hardcoded_user_identifier",
        message:
          "Registry integrity inputs must not contain hardcoded user-specific emails, account IDs, organization IDs, repository IDs, or installation IDs.",
      });
      return;
    }
  }
}

function validateContractOutputFields(
  contract: DetectorAccuracyContract,
  issues: RegistryIntegrityIssue[],
): void {
  for (const field of REQUIRED_OUTPUT_FIELDS) {
    if (!contract.outputFieldsRequired.includes(field)) {
      issues.push({
        code: "missing_output_field_requirement",
        patternId: contract.internalDetectorId,
        message: `Contract ${contract.internalDetectorId} must require output field ${field}.`,
      });
    }
  }
}

function validateContractSafeFiles(
  contract: DetectorAccuracyContract,
  issues: RegistryIntegrityIssue[],
): void {
  const safeFileText = contract.safeFileExclusions.join("\n");

  for (const requiredPolicy of REQUIRED_SAFE_FILE_POLICIES) {
    if (!requiredPolicy.test(safeFileText)) {
      issues.push({
        code: "missing_safe_file_policy",
        patternId: contract.internalDetectorId,
        message: `Contract ${contract.internalDetectorId} is missing a baseline safe-file policy for ${requiredPolicy.source}.`,
      });
    }
  }
}

function validateStableFindingIdStrategy(
  contract: DetectorAccuracyContract,
  issues: RegistryIntegrityIssue[],
): void {
  const strategy = contract.stableFindingIdStrategy;

  if (
    !hasText(strategy) ||
    !/detector|pattern/i.test(strategy) ||
    !/file|line|evidence/i.test(strategy)
  ) {
    issues.push({
      code: "missing_stable_finding_id_strategy",
      patternId: contract.internalDetectorId,
      message: `Contract ${contract.internalDetectorId} must define a stable finding ID strategy tied to detector and location or evidence.`,
    });
  }
}

function validatePartialStatusReason(
  contract: DetectorAccuracyContract,
  issues: RegistryIntegrityIssue[],
): void {
  if (contract.legacyContractStatus === "full") return;

  const reason = contract.statusReason ?? "";
  if (reason.trim().length < 20 || PLACEHOLDER_STATUS_REASON_RE.test(reason)) {
    issues.push({
      code: "placeholder_partial_status_reason",
      patternId: contract.internalDetectorId,
      message: `Contract ${contract.internalDetectorId} must have a meaningful ${contract.legacyContractStatus} status reason.`,
    });
  }
}

function buildDocumentReferences(
  rootDir: string,
  contracts: DetectorAccuracyContract[],
): IntegrityFileReference[] {
  const paths = new Set<string>();

  for (const contract of contracts) {
    if (contract.docsPath) paths.add(contract.docsPath);
    if (contract.testPath) paths.add(contract.testPath);

    for (const references of Object.values(contract.fixtureReferences)) {
      for (const reference of references ?? []) {
        paths.add(reference);
      }
    }
  }

  return [...paths].map((filePath) =>
    fileReference(rootDir, filePath, filePath),
  );
}

function discoverDetectorImplementations(
  rootDir: string,
): DetectorImplementationReference[] {
  const patternsDir = path.resolve(rootDir, "packages/audit/src/patterns");
  if (!existsSync(patternsDir)) return [];

  return readdirSync(patternsDir)
    .filter((fileName) => fileName.endsWith(".ts"))
    .map((fileName) => {
      const absolutePath = path.join(patternsDir, fileName);
      const content = readFileSync(absolutePath, "utf8");
      const match = content.match(
        /export const\s+(\w+):\s+AuditV2PatternDetector\s*=\s*{[\s\S]*?patternId:\s*([^,\n]+)/,
      );

      if (!match) return undefined;

      return {
        path: normalizePath(path.relative(rootDir, absolutePath)),
        exportName: match[1],
        patternId: resolvePatternId(match[2], content),
      };
    })
    .filter(isPresent);
}

function resolvePatternId(
  rawPatternId: string,
  content: string,
): AuditV2PatternId | undefined {
  const literal = rawPatternId.match(/["'](P\d{2}-V2)["']/);
  if (literal) return literal[1] as AuditV2PatternId;

  const identifier = rawPatternId.trim().match(/^([A-Z0-9_]+)\b/);
  if (!identifier) return undefined;

  const constPattern = new RegExp(
    `const\\s+${identifier[1]}\\s*=\\s*["'](P\\d{2}-V2)["']`,
  );
  const constMatch = content.match(constPattern);

  return constMatch?.[1] as AuditV2PatternId | undefined;
}

function fileReference(
  rootDir: string,
  name: string,
  filePath: string,
  options: Pick<IntegrityFileReference, "requiredText" | "requiredPatternIds"> = {},
): IntegrityFileReference {
  return {
    name,
    path: normalizePath(filePath),
    content: readIfExists(path.resolve(rootDir, filePath)),
    ...options,
  };
}

function coverageFor(
  contracts: DetectorAccuracyContract[],
  documents: IntegrityFileReference[],
  field: "docsPath" | "testPath",
): RegistryIntegrityCoverageSummary {
  const documentsByPath = new Map(
    documents.map((document) => [normalizePath(document.path), document]),
  );
  const missing = contracts
    .map((contract) => contract[field])
    .filter(isPresent)
    .filter((filePath) => {
      const document = documentsByPath.get(normalizePath(filePath));
      return !document || document.content.length === 0;
    });

  return {
    covered: contracts.length - missing.length,
    total: contracts.length,
    missing,
  };
}

function pushDuplicateIssues(
  issues: RegistryIntegrityIssue[],
  values: string[],
  code: RegistryIntegrityIssueCode,
): void {
  const counts = new Map<string, number>();

  for (const value of values) {
    if (!hasText(value)) continue;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }

  for (const [value, count] of counts) {
    if (count > 1) {
      issues.push({
        code,
        patternId: value,
        message: `Duplicate registry integrity value ${value} appears ${count} times.`,
      });
    }
  }
}

function pushIssue(
  issues: RegistryIntegrityIssue[],
  code: RegistryIntegrityIssueCode,
  patternId: string,
): void {
  issues.push({
    code,
    patternId,
    message: `${code} for ${patternId}.`,
  });
}

function readIfExists(filePath: string): string {
  if (!existsSync(filePath)) return "";
  return readFileSync(filePath, "utf8");
}

function normalizePath(filePath: string | undefined): string {
  return (filePath ?? "").replace(/\\/g, "/");
}

function hasText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPresent<T>(value: T | undefined | null): value is T {
  return value !== undefined && value !== null;
}

export function detectorContractStatusCounts(
  contracts: DetectorAccuracyContract[],
): Record<DetectorContractStatus, number> {
  return contracts.reduce(
    (counts, contract) => {
      counts[contract.legacyContractStatus] += 1;
      return counts;
    },
    { full: 0, partial: 0, legacy: 0, deprecated: 0 },
  );
}
