import { describe, expect, it } from "vitest";
import { calibrateAuditFinding } from "@procli/audit/calibration/finding-calibration";

describe("Audit V2 severity and confidence calibration", () => {
  it("keeps critical impact separate from weak textual confidence", () => {
    const result = calibrateAuditFinding({
      patternId: "P08-V2",
      severity: "critical",
      confidence: "high",
      status: "found",
      filePath: "src/app/api/admin/users/route.ts",
      evidence: [
        "Evidence:",
        "Admin-looking operation exists but no visible admin role check was proven before it.",
        "Confidence:",
        "Confidence is based on admin route/function context plus the absence of a trusted role-check identity.",
      ].join("\n"),
    });

    expect(result.severity).toBe("critical");
    expect(result.confidence).toBe("medium");
    expect(result.launchBlocking).toBe(false);
    expect(result.severityReason).toContain("Critical impact");
    expect(result.confidenceReason.toLowerCase()).toContain("medium");
  });

  it("allows high confidence only when strong evidence has no material uncertainty", () => {
    const result = calibrateAuditFinding({
      patternId: "P10-V2",
      severity: "critical",
      confidence: "high",
      status: "found",
      filePath: "src/app/api/billing/route.ts",
      evidence: [
        "Evidence:",
        "Source line 3: const body = await request.json()",
        "Source classification: request JSON body",
        "Sink line 7: if (body.plan === 'pro')",
        "Confidence:",
        "high confidence because a user-controlled plan value reaches an entitlement decision.",
      ].join("\n"),
    });

    expect(result.confidence).toBe("high");
    expect(result.uncertainty).toEqual([]);
    expect(result.launchBlocking).toBe(true);
  });

  it("downgrades unresolved or partial path evidence instead of overstating certainty", () => {
    const result = calibrateAuditFinding({
      patternId: "P12-V2",
      severity: "high",
      confidence: "high",
      status: "found",
      filePath: "src/app/api/ai/route.ts",
      evidence: [
        "Evidence:",
        "Sink line 9: openai.chat.completions.create({ messages })",
        "Path analysis was partial because a callback boundary was reached.",
        "Semantic resolution was unresolved for an imported rate-limit helper.",
      ].join("\n"),
    });

    expect(result.confidence).toBe("low");
    expect(result.launchBlocking).toBe(false);
    expect(result.uncertainty).toEqual(
      expect.arrayContaining([
        "path analysis was partial",
        "symbol or module resolution was unresolved",
      ]),
    );
  });

  it("reduces framework-specific fast-path findings when project context is missing", () => {
    const result = calibrateAuditFinding({
      patternId: "P02-V2",
      severity: "critical",
      confidence: "high",
      status: "found",
      filePath: ".env.local",
      evidence: [
        "Evidence:",
        "NEXT_PUBLIC_OPENAI_KEY=<redacted>",
        "Framework context: fast path; no project-wide framework model was available.",
        "Confidence:",
        "Confidence is based on a risky NEXT_PUBLIC variable name in a proven or fast-path Next.js public runtime convention.",
      ].join("\n"),
    });

    expect(result.severity).toBe("critical");
    expect(result.confidence).toBe("medium");
    expect(result.uncertainty).toEqual(
      expect.arrayContaining([
        "fast-path analysis without full project proof",
        "no project-wide framework or semantic model was available",
      ]),
    );
  });

  it("never lets low-confidence detector status become launch-blocking", () => {
    const result = calibrateAuditFinding({
      patternId: "P01-V2",
      severity: "critical",
      confidence: "medium",
      status: "low_confidence",
      filePath: "src/lib/example.ts",
      evidence: "Example key appears inside a comment-only snippet.",
    });

    expect(result.confidence).toBe("low");
    expect(result.launchBlocking).toBe(false);
    expect(result.uncertainty).toContain("detector marked the finding low-confidence");
  });
});
