import { describe, expect, it } from "vitest";

import {
  createV2DetectionResult,
  isLaunchBlocking,
} from "@procli/audit/findings/v2-finding-adapter";

describe("Recovered Phase 9 detector output contract", () => {
  it("classifies unresolved evidence as visible low-confidence review", () => {
    const result = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Authentication requires verification",
      filePath: "src/app/api/private/route.ts",
      line: 8,
      severity: "critical",
      confidence: "low",
      whatIsWrong:
        "The available source does not prove whether authentication is enforced.",
      whyThisHappened:
        "Authentication may be delegated to code that could not be verified.",
      whatToDo: "Review the delegated authentication implementation.",
    });

    expect(result).toMatchObject({
      status: "low_confidence",
      severity: "critical",
      confidence: "low",
      launchBlocking: false,
    });
  });

  it("cannot make low-confidence evidence launch-blocking through an explicit override", () => {
    const result = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Authentication requires verification",
      filePath: "src/app/api/private/route.ts",
      line: 8,
      severity: "critical",
      confidence: "low",
      launchBlocking: true,
      whatIsWrong:
        "The available source does not prove whether authentication is enforced.",
      whyThisHappened:
        "Authentication may be delegated to code that could not be verified.",
      whatToDo: "Review the delegated authentication implementation.",
    });

    expect(result.status).toBe("low_confidence");
    expect(result.launchBlocking).toBe(false);
  });

  it("keeps directly proven critical risks launch-blocking", () => {
    const result = createV2DetectionResult({
      patternId: "P04-V2",
      patternName: "private-route-auth-v2",
      title: "Private route has no authentication",
      filePath: "src/app/api/private/route.ts",
      line: 12,
      severity: "critical",
      confidence: "high",
      whatIsWrong:
        "A sensitive private route is directly reachable without authentication.",
      whyThisHappened:
        "No authentication guard is present before the sensitive operation.",
      whatToDo: "Add verified server-side authentication.",
    });

    expect(result).toMatchObject({
      status: "found",
      severity: "critical",
      confidence: "high",
      launchBlocking: true,
    });
  });

  it("defines low-confidence severity as non-blocking at the shared policy level", () => {
    expect(isLaunchBlocking("critical", "low")).toBe(false);
    expect(isLaunchBlocking("high", "low")).toBe(false);
    expect(isLaunchBlocking("critical", "high")).toBe(true);
    expect(isLaunchBlocking("high", "medium")).toBe(false);
    expect(isLaunchBlocking("warning", "high")).toBe(false);
  });
});
