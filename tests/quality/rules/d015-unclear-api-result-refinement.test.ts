import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { d015UnclearApiResult } from "@procli/quality/rules/api/d015-unclear-api-result";

function runRule(filePath: string, source: string) {
  return d015UnclearApiResult.detect({
    parsedFiles: [
      {
        ok: true,
        filePath,
        source,
        language: "typescript",
        roles: ["utility"],
      },
    ],
  });
}

describe("D-015 unclear API result refinement", () => {
  test("does not flag typed internal helper returning nullable domain object", () => {
    const findings = runRule(
      "src/plan/engine/extractor/detect-archetype.ts",
      `
type ArchetypeMatch = { referenceProduct: string };

export function detectArchetype(text: string): ArchetypeMatch | null {
  if (!text.trim()) return null;

  return {
    referenceProduct: "airbnb",
  };
}
`,
    );

    expect(findings).toHaveLength(0);
  });

  test("does not flag typed internal helper returning a question string", () => {
    const findings = runRule(
      "src/plan/engine/session/select-questions.ts",
      `
type BelowThresholdSignal = { primitive: "PAYMENT" | "AUTH" };

function questionForPrimitive(signal: BelowThresholdSignal): string {
  switch (signal.primitive) {
    case "PAYMENT":
      return "Payment: will anything cost money now or later?";
    case "AUTH":
      return "Will users have accounts?";
  }
}
`,
    );

    expect(findings).toHaveLength(0);
  });

  test("does not flag typed detector helper when scan root removes src/audit prefix", () => {
    const findings = runRule(
      "patterns/secret-in-source-v2.ts",
      `
type Detection = {
  confidence: "high" | "medium" | "low";
  evidence: string;
};

function detectLine(line: string): Detection | null {
  if (line.includes("process.env.")) return null;

  if (line.includes("secret")) {
    return {
      confidence: "high",
      evidence: line,
    };
  }

  return null;
}
`,
    );

    expect(findings).toHaveLength(0);
  });

  test("does not flag typed reporting mapper when scan root removes src/audit prefix", () => {
    const findings = runRule(
      "reporting/finding-group-narratives.ts",
      `
type Group = {
  file: string;
  launchBlockingCount: number;
};

type Narrative = Group & {
  riskNarrative: string;
};

export function enrichFindingGroups(
  groups: Group[],
): Narrative[] {
  return groups.map((group) => ({
    ...group,
    riskNarrative: buildRiskNarrative(group),
  }));
}

function buildRiskNarrative(group: Group): string {
  if (group.launchBlockingCount > 0) {
    return \`\${group.file} has launch-blocking risks.\`;
  }

  return \`\${group.file} has non-blocking risks.\`;
}
`,
    );

    expect(findings).toHaveLength(0);
  });

  test("does not flag the real secret detector as an API result boundary", () => {
    const source = readFileSync(
      "packages/audit/src/patterns/secret-in-source-v2.ts",
      "utf8",
    );

    const findings = runRule("patterns/secret-in-source-v2.ts", source);

    expect(findings).toHaveLength(0);
  });

  test("does not flag the real finding-group narrative mapper as an API boundary", () => {
    const source = readFileSync(
      "packages/audit/src/reporting/finding-group-narratives.ts",
      "utf8",
    );

    const findings = runRule("reporting/finding-group-narratives.ts", source);

    expect(findings).toHaveLength(0);
  });

  test("still flags real API route returning unclear response shape", () => {
    const findings = runRule(
      "src/app/api/items/route.ts",
      `
export async function GET() {
  const data = await fetch("https://example.com/items");
  if (!data) return null;

  return Response.json({
    data,
  });
}
`,
    );

    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.ruleId).toBe("D-015");
  });
});
