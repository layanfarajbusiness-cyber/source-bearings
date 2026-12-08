import { describe, expect, it } from "vitest";
import { shouldSkipPath } from "@procli/quality/ignore/should-skip-path";

describe("default quality artifact skip rules", () => {
  it("skips Procli internal artifact folders by default", () => {
    expect(shouldSkipPath(".procli/phase-5/messy-next-app.json").skipped).toBe(true);
    expect(shouldSkipPath(".procli-baselines/quality-phase-1/quality-report.json").skipped).toBe(true);
    expect(shouldSkipPath("quality-evaluation/phase-11-real-repos/01-own-repo/report.json").skipped).toBe(true);
  });

  it("skips nested Procli artifact folders by default", () => {
    expect(shouldSkipPath("packages/app/.procli/report.json").skipped).toBe(true);
    expect(shouldSkipPath("packages/app/.procli-baselines/quality-report.json").skipped).toBe(true);
    expect(shouldSkipPath("packages/app/quality-evaluation/report.json").skipped).toBe(true);
  });

  it("classifies Procli artifact folders as tooling skips", () => {
    expect(shouldSkipPath(".procli/phase-5/messy-next-app.json")).toMatchObject({
      skipped: true,
      kind: "tooling",
    });

    expect(shouldSkipPath(".procli-baselines/quality-phase-1/quality-report.json")).toMatchObject({
      skipped: true,
      kind: "tooling",
    });

    expect(shouldSkipPath("quality-evaluation/phase-11-real-repos/01-own-repo/report.json")).toMatchObject({
      skipped: true,
      kind: "tooling",
    });
  });

  it("does not skip real source files by default", () => {
    expect(shouldSkipPath("src/quality/run-quality-scan.ts").skipped).toBe(false);
    expect(shouldSkipPath("src/audit/command/audit.command.ts").skipped).toBe(false);
  });
});
