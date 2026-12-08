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

describe("D-015 plan helper false-positive refinement", () => {
  test("does not flag typed internal archetype detector returning nullable domain object", () => {
    const findings = runRule(
      "src/plan/engine/extractor/detect-archetype.ts",
      `
type ArchetypeMatch = {
  referenceProduct: string;
  archetype: string;
};

export function detectArchetype(text: string): ArchetypeMatch | null {
  if (!text.trim()) return null;

  return {
    referenceProduct: "airbnb",
    archetype: "marketplace",
  };
}
`,
    );

    expect(findings).toHaveLength(0);
  });

  test("does not flag typed internal normalizer returning a domain result object", () => {
    const findings = runRule(
      "src/plan/engine/normalizer/correct-typos.ts",
      `
type CorrectTyposResult = {
  correctedText: string;
  correctionLog: { corrections: string[] };
};

export function correctTypos(text: string): CorrectTyposResult {
  return {
    correctedText: text,
    correctionLog: {
      corrections: [],
    },
  };
}
`,
    );

    expect(findings).toHaveLength(0);
  });

  test("does not flag typed internal category inference returning score object", () => {
    const findings = runRule(
      "src/plan/knowledge/categories/category-inference.ts",
      `
type CategoryInferenceResult = {
  primary: string;
  secondary: string | null;
  isTie: boolean;
};

export function inferCategory(text: string): CategoryInferenceResult {
  return {
    primary: text ? "saas_dashboard" : "unknown",
    secondary: null,
    isTie: false,
  };
}
`,
    );

    expect(findings).toHaveLength(0);
  });

  test("still flags real API route with unclear nullable response", () => {
    const findings = runRule(
      "src/app/api/users/route.ts",
      `
export async function GET() {
  const user = await db.user.findFirst();

  if (!user) return null;

  return {
    user,
  };
}
`,
    );

    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.ruleId).toBe("D-015");
  });
});
