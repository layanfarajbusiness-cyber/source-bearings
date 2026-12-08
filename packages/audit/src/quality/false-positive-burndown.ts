import type { DetectionResult } from "../types/pattern";
const SUPPRESSED_TEXT_3 = "SUPPRESSED";
const UNPROVEN_TEXT_3 = "UNPROVEN";

const CLEAN_NONFINDING_TEXT = "clean-nonfinding";
const SUPPRESSED_TEXT_2 = SUPPRESSED_TEXT_3;
const UNPROVEN_TEXT_2 = UNPROVEN_TEXT_3;

const FALSE_POSITIVE_BURNDOWN_20_THRESHOLD = 20;
const CONFIRMED_TEXT = "CONFIRMED";
const UNPROVEN_TEXT = UNPROVEN_TEXT_2;
const SUPPRESSED_TEXT = SUPPRESSED_TEXT_2;
const FALSE_POSITIVE = "FALSE_POSITIVE";

export type BurndownAdjudicationState =
  | "CONFIRMED"
  | "LIKELY"
  | "REVIEW"
  | "UNPROVEN"
  | "SUPPRESSED"
  | "FALSE_POSITIVE";

export type BurndownManifestFinding = {
  ruleId: string;
  file: string;
  expectedRuleState?: BurndownAdjudicationState | "GAP";
};

export type BurndownManifestSuppression = {
  ruleId: string;
  file: string;
  expectedRuleState?: "SUPPRESSED";
};

export type BurndownManifestDowngrade = {
  ruleId: string;
  file: string;
  expectedRuleState?: "LIKELY" | "UNPROVEN" | "REVIEW";
};

export type BurndownManifest = {
  repoName: string;
  intendedSafetyProfile: string;
  expectedFindings: BurndownManifestFinding[];
  expectedSuppressions: BurndownManifestSuppression[];
  expectedDowngrades: BurndownManifestDowngrade[];
};

export type BurndownFixtureResult = {
  repoName: string;
  manifest: BurndownManifest;
  findings: DetectionResult[];
};

export type BurndownAdjudication = {
  repoName: string;
  ruleId: string;
  file: string;
  state: BurndownAdjudicationState;
  source: "finding" | "suppression" | "downgrade" | "clean-nonfinding";
  prosecutor: string;
  defender: string;
  judge: string;
};

export type BurndownRuleMetrics = {
  ruleId: string;
  rawFindings: number;
  confirmedFindings: number;
  likelyFindings: number;
  reviewFindings: number;
  unprovenFindings: number;
  falsePositives: number;
  suppressions: number;
  seededRecallExpected: number;
  seededRecallDetected: number;
  precisionEstimate: number | null;
  falsePositiveEstimate: number | null;
  actionRecommendation:
    | "keep confirmed"
    | "downgrade by default"
    | "improve detector"
    | "add suppressor"
    | "keep as review-only"
    | "document as gap";
};

export type BurndownEvaluation = {
  adjudications: BurndownAdjudication[];
  evidenceSize: number;
  confirmedFindings: number;
  confirmedTruePositives: number;
  confirmedFalsePositives: number;
  confirmedPrecisionEstimate: number;
  confirmedFalsePositiveRate: number;
  allFindingCounts: {
    confirmed: number;
    likely: number;
    review: number;
    unproven: number;
    suppressed: number;
    falsePositive: number;
  };
  perceivedNoiseEstimate: number;
  cleanUnexpectedConfirmedHighCritical: number;
  seededRecall: {
    expected: number;
    detected: number;
    passed: boolean;
  };
  coveredRuleFamilies: string[];
  perRule: BurndownRuleMetrics[];
};

const HIGH_RISK_RULES_FOR_CLEAN_NONFINDINGS = [
  "P01-V2",
  "P04-V2",
  "P06-V2",
  "P07-V2",
  "P09-V2",
  "P11-V2",
  "P12-V2",
  "P18-V2",
  "P19-V2",
] as const;

export function evaluateFalsePositiveBurndown(
  fixtureResults: readonly BurndownFixtureResult[],
): BurndownEvaluation {
  const adjudications: BurndownAdjudication[] = [];
  const perRule = new Map<string, MutableRuleMetrics>();

  for (const fixture of fixtureResults) {
    const expectedConfirmed = fixture.manifest.expectedFindings.filter(
      (expected) =>
        (expected.expectedRuleState ?? CONFIRMED_TEXT) === CONFIRMED_TEXT,
    );

    for (const expected of fixture.manifest.expectedFindings) {
      const state = expected.expectedRuleState ?? CONFIRMED_TEXT;
      const actual = findFinding(fixture.findings, expected.ruleId, expected.file);
      const rule = mutableRule(perRule, expected.ruleId);

      if (state === CONFIRMED_TEXT) {
        rule.seededRecallExpected += 1;
        if (actual) rule.seededRecallDetected += 1;
      }

      if (!actual) {
        adjudications.push({
          repoName: fixture.repoName,
          ruleId: expected.ruleId,
          file: expected.file,
          state: state === CONFIRMED_TEXT ? UNPROVEN_TEXT : normalizeState(state),
          source: "finding",
          prosecutor: "Expected seeded issue was declared in the fixture manifest.",
          defender: "No matching engine finding was produced for this manifest expectation.",
          judge: "Classified as unproven for this run because the expected finding was absent.",
        });
        continue;
      }

      const judged = adjudicateFinding({
        repoName: fixture.repoName,
        finding: actual,
        expectedState: normalizeState(state),
        expectedConfirmed,
      });
      adjudications.push(judged);
    }

    for (const downgrade of fixture.manifest.expectedDowngrades) {
      const actual = findFinding(fixture.findings, downgrade.ruleId, downgrade.file);
      const state = downgrade.expectedRuleState ?? "LIKELY";

      adjudications.push({
        repoName: fixture.repoName,
        ruleId: downgrade.ruleId,
        file: downgrade.file,
        state,
        source: "downgrade",
        prosecutor: actual
          ? "The engine produced a reviewable finding for this downgrade case."
          : "The fixture marks this case as not strongly confirmed.",
        defender:
          "Manifest evidence says context is incomplete enough to avoid confirmed high/critical treatment.",
        judge: `Classified as ${state} because the fixture expects a downgraded outcome.`,
      });
    }

    for (const suppression of fixture.manifest.expectedSuppressions) {
      const actual = findFinding(
        fixture.findings,
        suppression.ruleId,
        suppression.file,
      );
      const suppressed = !actual || !isUserFacingConfirmedHighCritical(actual);
      const state: BurndownAdjudicationState = suppressed
        ? SUPPRESSED_TEXT
        : FALSE_POSITIVE;

      adjudications.push({
        repoName: fixture.repoName,
        ruleId: suppression.ruleId,
        file: suppression.file,
        state,
        source: "suppression",
        prosecutor: actual
          ? "The detector still produced a finding for a fixture with a declared safe pattern."
          : "No user-facing confirmed finding was produced.",
        defender:
          "The fixture manifest declares a valid safe pattern/control should suppress confirmed treatment.",
        judge: suppressed
          ? "Classified as suppressed because no confirmed high/critical finding remains."
          : "Classified as false positive because a confirmed high/critical finding survived a declared safe control.",
      });
    }

    for (const finding of fixture.findings) {
      const rule = mutableRule(perRule, finding.patternId);
      rule.rawFindings += 1;

      const alreadyExpected =
        fixture.manifest.expectedFindings.some(
          (expected) =>
            expected.ruleId === finding.patternId && expected.file === finding.file,
        ) ||
        fixture.manifest.expectedDowngrades.some(
          (expected) =>
            expected.ruleId === finding.patternId && expected.file === finding.file,
        );

      if (alreadyExpected) continue;

      if (isUserFacingConfirmedHighCritical(finding)) {
        adjudications.push(
          adjudicateFinding({
            repoName: fixture.repoName,
            finding,
            expectedState: FALSE_POSITIVE,
            expectedConfirmed,
          }),
        );
      }
    }

    if (fixture.manifest.intendedSafetyProfile === "clean-messy") {
      for (const ruleId of HIGH_RISK_RULES_FOR_CLEAN_NONFINDINGS) {
        const hasConfirmed = fixture.findings.some(
          (finding) =>
            finding.patternId === ruleId &&
            isUserFacingConfirmedHighCritical(finding),
        );

        adjudications.push({
          repoName: fixture.repoName,
          ruleId,
          file: "*",
          state: hasConfirmed ? FALSE_POSITIVE : SUPPRESSED_TEXT,
          source: CLEAN_NONFINDING_TEXT,
          prosecutor: hasConfirmed
            ? "A clean fixture produced a confirmed high/critical finding."
            : "No confirmed high/critical finding was produced for this clean fixture and rule family.",
          defender:
            "Clean generated fixtures are adjudicated as non-finding controls for the high-risk rule family.",
          judge: hasConfirmed
            ? "Classified as false positive because the clean fixture should not produce confirmed high/critical output."
            : "Classified as suppressed/non-finding evidence for this rule family.",
        });
      }
    }
  }

  for (const adjudication of adjudications) {
    const rule = mutableRule(perRule, adjudication.ruleId);
    switch (adjudication.state) {
      case CONFIRMED_TEXT:
        rule.confirmedFindings += 1;
        break;
      case "LIKELY":
        rule.likelyFindings += 1;
        break;
      case "REVIEW":
        rule.reviewFindings += 1;
        break;
      case UNPROVEN_TEXT:
        rule.unprovenFindings += 1;
        break;
      case SUPPRESSED_TEXT:
        rule.suppressions += 1;
        break;
      case FALSE_POSITIVE:
        rule.falsePositives += 1;
        break;
    }
  }

  const confirmedTruePositives = adjudications.filter(
    (item) => item.state === CONFIRMED_TEXT,
  ).length;
  const confirmedFalsePositives = adjudications.filter(
    (item) => item.state === FALSE_POSITIVE,
  ).length;
  const confirmedFindings = confirmedTruePositives + confirmedFalsePositives;
  const likely = adjudications.filter((item) => item.state === "LIKELY").length;
  const review = adjudications.filter((item) => item.state === "REVIEW").length;
  const unproven = adjudications.filter((item) => item.state === UNPROVEN_TEXT).length;
  const suppressed = adjudications.filter(
    (item) => item.state === SUPPRESSED_TEXT,
  ).length;
  const noisy = confirmedFalsePositives + likely + review + unproven;
  const allFindingDenominator =
    confirmedTruePositives + confirmedFalsePositives + likely + review + unproven;
  const seededExpected = sum([...perRule.values()], "seededRecallExpected");
  const seededDetected = sum([...perRule.values()], "seededRecallDetected");

  return {
    adjudications,
    evidenceSize: adjudications.length,
    confirmedFindings,
    confirmedTruePositives,
    confirmedFalsePositives,
    confirmedPrecisionEstimate: ratio(
      confirmedTruePositives,
      confirmedFindings,
      1,
    ),
    confirmedFalsePositiveRate: ratio(
      confirmedFalsePositives,
      confirmedFindings,
      0,
    ),
    allFindingCounts: {
      confirmed: confirmedTruePositives,
      likely,
      review,
      unproven,
      suppressed,
      falsePositive: confirmedFalsePositives,
    },
    perceivedNoiseEstimate: ratio(noisy, allFindingDenominator, 0),
    cleanUnexpectedConfirmedHighCritical: adjudications.filter(
      (item) =>
        item.source === CLEAN_NONFINDING_TEXT && item.state === FALSE_POSITIVE,
    ).length,
    seededRecall: {
      expected: seededExpected,
      detected: seededDetected,
      passed: seededExpected > 0 && seededExpected === seededDetected,
    },
    coveredRuleFamilies: [...perRule.keys()].sort(),
    perRule: [...perRule.values()]
      .map(finalizeRuleMetrics)
      .sort((a, b) => a.ruleId.localeCompare(b.ruleId)),
  };
}

export function classifyFindingForBurndown(
  finding: DetectionResult,
): BurndownAdjudicationState {
  if (finding.status === "low_confidence" || finding.confidence === "low") {
    return UNPROVEN_TEXT;
  }

  if (finding.patternId === "P16-V2" || finding.severity === "warning") {
    return "REVIEW";
  }

  if (finding.confidence === "medium") {
    return "LIKELY";
  }

  if (isUserFacingConfirmedHighCritical(finding)) {
    return hasConfirmedEvidenceContract(finding) ? CONFIRMED_TEXT : "LIKELY";
  }

  return "REVIEW";
}

export function isUserFacingConfirmedHighCritical(
  finding: DetectionResult,
): boolean {
  return (
    finding.status === "found" &&
    finding.confidence === "high" &&
    (finding.severity === "critical" || finding.severity === "high")
  );
}

export function hasConfirmedEvidenceContract(finding: DetectionResult): boolean {
  const note = finding.note ?? "";
  const guidance = finding.whatToDo ?? "";

  return (
    finding.file.trim().length > 0 &&
    finding.line > 0 &&
    note.trim().length >= FALSE_POSITIVE_BURNDOWN_20_THRESHOLD &&
    finding.whatIsWrong.trim().length >= FALSE_POSITIVE_BURNDOWN_20_THRESHOLD &&
    finding.whyThisHappened.trim().length >= FALSE_POSITIVE_BURNDOWN_20_THRESHOLD &&
    guidance.trim().length >= FALSE_POSITIVE_BURNDOWN_20_THRESHOLD &&
    /Limitations:/i.test(guidance) &&
    evidenceNamesRiskAndControl(finding)
  );
}

function evidenceNamesRiskAndControl(finding: DetectionResult): boolean {
  const text = [
    finding.patternId,
    finding.patternName,
    finding.title,
    finding.whatIsWrong,
    finding.note ?? "",
  ].join("\n");

  if (/P18-V2/.test(finding.patternId)) {
    return /user-controlled|request-controlled/i.test(text) &&
      /redirect/i.test(text) &&
      /allowlist|same-origin|internal-path|guard/i.test(text);
  }

  if (/P19-V2/.test(finding.patternId)) {
    return /Source line/i.test(text) && /Sink line/i.test(text);
  }

  if (/P09-V2/.test(finding.patternId)) {
    return /signature/i.test(text) && /before|without|missing|no real/i.test(text);
  }

  if (/P11-V2/.test(finding.patternId)) {
    return /type|size|upload/i.test(text);
  }

  if (/P12-V2/.test(finding.patternId)) {
    return /rate-limit|quota|abuse|before|without/i.test(text);
  }

  if (/P01-V2/.test(finding.patternId)) {
    return /secret|credential|api[_ -]?key|token|redacted|hardcoded/i.test(
      text,
    );
  }

  return /without|missing|no visible|not detected|unsafe|request-controlled|user-controlled|source line|sink line/i.test(
    text,
  );
}

function adjudicateFinding(input: {
  repoName: string;
  finding: DetectionResult;
  expectedState: BurndownAdjudicationState;
  expectedConfirmed: readonly BurndownManifestFinding[];
}): BurndownAdjudication {
  const baselineState = classifyFindingForBurndown(input.finding);
  const expectedConfirmed = input.expectedConfirmed.some(
    (expected) =>
      expected.ruleId === input.finding.patternId &&
      expected.file === input.finding.file,
  );
  const state =
    input.expectedState === FALSE_POSITIVE
      ? FALSE_POSITIVE
      : expectedConfirmed
        ? baselineState
        : input.expectedState;

  return {
    repoName: input.repoName,
    ruleId: input.finding.patternId,
    file: input.finding.file,
    state,
    source: "finding",
    prosecutor: [
      `Finding at ${input.finding.file}:${input.finding.line}.`,
      input.finding.note ?? input.finding.whatIsWrong,
    ].join(" "),
    defender:
      "Checked manifest safe patterns, downgrade expectations, confidence, and whether the evidence contract is complete.",
    judge:
      state === CONFIRMED_TEXT
        ? "Classified as CONFIRMED because the fixture expected the issue and the finding has high-confidence evidence."
        : `Classified as ${state} because the finding did not satisfy confirmed-user-facing criteria or was not an expected confirmed seed.`,
  };
}

function normalizeState(
  state: BurndownAdjudicationState | "GAP",
): BurndownAdjudicationState {
  return state === "GAP" ? UNPROVEN_TEXT : state;
}

type MutableRuleMetrics = Omit<
  BurndownRuleMetrics,
  "precisionEstimate" | "falsePositiveEstimate" | "actionRecommendation"
>;

function mutableRule(
  rules: Map<string, MutableRuleMetrics>,
  ruleId: string,
): MutableRuleMetrics {
  const existing = rules.get(ruleId);
  if (existing) return existing;

  const created: MutableRuleMetrics = {
    ruleId,
    rawFindings: 0,
    confirmedFindings: 0,
    likelyFindings: 0,
    reviewFindings: 0,
    unprovenFindings: 0,
    falsePositives: 0,
    suppressions: 0,
    seededRecallExpected: 0,
    seededRecallDetected: 0,
  };
  rules.set(ruleId, created);
  return created;
}

function finalizeRuleMetrics(rule: MutableRuleMetrics): BurndownRuleMetrics {
  const denominator = rule.confirmedFindings + rule.falsePositives;
  const falsePositiveEstimate =
    denominator > 0 ? rule.falsePositives / denominator : null;
  const precisionEstimate =
    denominator > 0 ? rule.confirmedFindings / denominator : null;

  return {
    ...rule,
    precisionEstimate,
    falsePositiveEstimate,
    actionRecommendation: recommendRuleAction(rule, falsePositiveEstimate),
  };
}

function recommendRuleAction(
  rule: MutableRuleMetrics,
  falsePositiveEstimate: number | null,
): BurndownRuleMetrics["actionRecommendation"] {
  if (rule.seededRecallExpected > rule.seededRecallDetected) {
    return "improve detector";
  }

  if (falsePositiveEstimate !== null && falsePositiveEstimate > 0.1) {
    return rule.suppressions > 0 ? "add suppressor" : "downgrade by default";
  }

  if (rule.confirmedFindings === 0 && rule.reviewFindings > 0) {
    return "keep as review-only";
  }

  if (rule.confirmedFindings === 0 && rule.seededRecallExpected === 0) {
    return "document as gap";
  }

  return "keep confirmed";
}

function findFinding(
  findings: readonly DetectionResult[],
  ruleId: string,
  file: string,
): DetectionResult | undefined {
  return findings.find(
    (finding) => finding.patternId === ruleId && finding.file === file,
  );
}

function ratio(numerator: number, denominator: number, fallback: number): number {
  if (denominator <= 0) return fallback;
  return numerator / denominator;
}

function sum(
  rules: readonly MutableRuleMetrics[],
  key: "seededRecallExpected" | "seededRecallDetected",
): number {
  return rules.reduce((total, rule) => total + rule[key], 0);
}
