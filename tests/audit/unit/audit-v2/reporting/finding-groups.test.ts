import { describe, expect, it } from "vitest";
import {
  groupAuditFindings,
  type AuditFindingGroup,
} from "@procli/audit/reporting/finding-groups";
import type { DetectionResult } from "@procli/audit/types/pattern";

function finding(
  overrides: Partial<DetectionResult> &
    Pick<DetectionResult, "patternId" | "file" | "line">,
): DetectionResult {
  return {
    patternId: overrides.patternId,
    patternName: overrides.patternName ?? overrides.patternId,
    status: overrides.status ?? "found",
    severity: overrides.severity ?? "high",
    confidence: overrides.confidence ?? "high",
    title: overrides.title ?? overrides.patternName ?? overrides.patternId,
    file: overrides.file,
    line: overrides.line,
    whatIsWrong: overrides.whatIsWrong ?? "wrong",
    whyThisHappened: overrides.whyThisHappened ?? "why",
    whatToDo: overrides.whatToDo ?? "fix",
    launchBlocking: overrides.launchBlocking ?? true,
    note: overrides.note,
  };
}

describe("groupAuditFindings", () => {
  it("groups multiple findings by file without deleting raw finding meaning", () => {
    const groups = groupAuditFindings([
      finding({
        patternId: "P04-V2",
        file: "src/app/api/billing/checkout/route.ts",
        line: 1,
        severity: "high",
      }),
      finding({
        patternId: "P10-V2",
        file: "src/app/api/billing/checkout/route.ts",
        line: 4,
        severity: "critical",
      }),
      finding({
        patternId: "P12-V2",
        file: "src/app/api/billing/checkout/route.ts",
        line: 5,
        severity: "high",
      }),
    ]);

    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject<Partial<AuditFindingGroup>>({
      file: "src/app/api/billing/checkout/route.ts",
      totalFindings: 3,
      launchBlockingCount: 3,
      highestSeverity: "critical",
      highestConfidence: "high",
      patternIds: ["P04-V2", "P10-V2", "P12-V2"],
      lines: [1, 4, 5],
    });

    expect(groups[0]?.primaryFinding.patternId).toBe("P10-V2");
    expect(groups[0]?.summary).toContain("3 risks");
  });

  it("orders grouped files by highest severity, blocking count, finding count, then file", () => {
    const groups = groupAuditFindings([
      finding({
        patternId: "P16-V2",
        file: "next.config.ts",
        line: 1,
        severity: "warning",
        launchBlocking: false,
      }),
      finding({
        patternId: "P01-V2",
        file: "src/lib/secrets.ts",
        line: 1,
        severity: "critical",
      }),
      finding({
        patternId: "P04-V2",
        file: "src/app/api/admin/users/route.ts",
        line: 1,
        severity: "high",
      }),
      finding({
        patternId: "P07-V2",
        file: "src/app/api/admin/users/route.ts",
        line: 4,
        severity: "high",
      }),
    ]);

    expect(groups.map((group) => group.file)).toEqual([
      "src/lib/secrets.ts",
      "src/app/api/admin/users/route.ts",
      "next.config.ts",
    ]);
  });

  it("returns an empty group list for clean audit results", () => {
    expect(groupAuditFindings([])).toEqual([]);
  });
});
