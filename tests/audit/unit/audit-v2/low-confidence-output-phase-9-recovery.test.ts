import { describe, expect, it } from "vitest";

import {
  createDetectionResultFromTaintFlow,
  createV2DetectionResult,
} from "@procli/audit/findings/v2-finding-adapter";
import type { DetectionResult } from "@procli/audit/types/pattern";
import type { TaintFlow } from "@procli/audit/flow/taint";

describe("Recovered Phase 9 low-confidence output contract", () => {
  it("keeps unresolved authentication as a visible manual-review result", () => {
    const finding = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Authentication could not be verified",
      filePath: "src/app/api/private/route.ts",
      line: 8,
      severity: "critical",
      confidence: "low",
      whatIsWrong:
        "The route may delegate authentication to an unresolved helper.",
      whyThisHappened:
        "The helper implementation could not be verified from the available project context.",
      whatToDo:
        "Review the imported helper and confirm that it enforces authentication.",
    });

    expect(finding).toMatchObject({
      status: "low_confidence",
      severity: "critical",
      confidence: "low",
      launchBlocking: false,
    });
  });

  it("does not convert low-confidence manual review into a launch blocker", () => {
    const finding = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Authentication requires manual verification",
      filePath: "src/app/api/private/route.ts",
      line: 10,
      severity: "critical",
      confidence: "low",
      launchBlocking: true,
      whatIsWrong:
        "Authentication may exist in an unresolved imported wrapper.",
      whyThisHappened:
        "Static analysis could not inspect the helper implementation.",
      whatToDo:
        "Inspect the helper before treating this as a confirmed vulnerability.",
    });

    expect(finding.status).toBe("low_confidence");
    expect(finding.confidence).toBe("low");
    expect(finding.launchBlocking).toBe(false);
  });

  it("keeps proven vulnerabilities actionable and launch-blocking", () => {
    const finding = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Private route has no authentication",
      filePath: "src/app/api/private/route.ts",
      line: 12,
      severity: "critical",
      confidence: "high",
      whatIsWrong:
        "A private route performs a sensitive operation without authentication.",
      whyThisHappened:
        "No authentication guard exists before the protected operation.",
      whatToDo:
        "Add and verify server-side authentication before the operation.",
    });

    expect(finding).toMatchObject({
      status: "found",
      severity: "critical",
      confidence: "high",
      launchBlocking: true,
    });
  });

  it("honors explicit non-blocking classification for a confirmed finding", () => {
    const finding = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Confirmed but explicitly non-blocking risk",
      filePath: "src/app/api/private/route.ts",
      line: 14,
      severity: "high",
      confidence: "high",
      launchBlocking: false,
      whatIsWrong: "A confirmed risk requires repair.",
      whyThisHappened: "The detector found direct evidence.",
      whatToDo: "Repair and validate the affected route.",
    });

    expect(finding.status).toBe("found");
    expect(finding.launchBlocking).toBe(false);
  });

  it("forces low-confidence taint findings to remain non-blocking", () => {
    const flow: TaintFlow = {
      source: {
        kind: "request_body",
        variable: "body",
        propertyPath: [],
        line: 4,
        text: "const body = await request.json();",
      },
      sink: {
        kind: "database_write",
        variable: "body",
        propertyPath: [],
        line: 9,
        text: "await db.user.update({ data: body });",
      },
      propagations: [],
      riskKind: "unvalidated_write",
      severity: "critical",
      confidence: "low",
    };

    const finding = createDetectionResultFromTaintFlow({
      patternId: "P07-V2",
      patternName: "write-validation-v2",
      title: "Write validation could not be confirmed",
      filePath: "src/app/api/profile/route.ts",
      flow,
      launchBlocking: true,
      whyThisHappened:
        "The available evidence does not prove whether validation occurs.",
      whatToDo:
        "Review the write path and confirm schema validation before persistence.",
    });

    expect(finding).toMatchObject({
      status: "low_confidence",
      confidence: "low",
      launchBlocking: false,
    });
  });

  it("separates confirmed findings from manual-review findings", () => {
    const confirmed = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Confirmed missing authentication",
      filePath: "src/app/api/admin/route.ts",
      line: 5,
      severity: "critical",
      confidence: "high",
      whatIsWrong: "No authentication guard exists.",
      whyThisHappened: "The operation is directly exposed.",
      whatToDo: "Add server-side authentication.",
    });

    const manualReview = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Authentication helper requires review",
      filePath: "src/app/api/projects/route.ts",
      line: 7,
      severity: "critical",
      confidence: "low",
      launchBlocking: true,
      whatIsWrong: "An unresolved helper may provide authentication.",
      whyThisHappened:
        "The helper implementation is outside the verified project context.",
      whatToDo: "Inspect and verify the helper implementation.",
    });

    const findings: DetectionResult[] = [confirmed, manualReview];

    expect(findings.filter((finding) => finding.status === "found")).toEqual([
      confirmed,
    ]);

    expect(
      findings.filter((finding) => finding.status === "low_confidence"),
    ).toEqual([manualReview]);

    expect(findings.filter((finding) => finding.launchBlocking)).toEqual([
      confirmed,
    ]);
  });
});
