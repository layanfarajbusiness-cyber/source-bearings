import { describe, expect, test } from "vitest";

import { d007MissingSchemaValidation } from "@procli/quality/rules/api/d007-missing-schema-validation";
import { d015UnclearApiResult } from "@procli/quality/rules/api/d015-unclear-api-result";
import { x009InconsistentEnvironmentVariableAccess } from "@procli/quality/rules/cross-file/x009-inconsistent-environment-variable-access";

type ParsedFile = {
  ok: true;
  filePath: string;
  source: string;
  language: "typescript";
  roles: string[];
};

function parsedFile(
  filePath: string,
  source: string,
  roles: string[] = ["utility"],
): ParsedFile {
  return {
    ok: true,
    filePath,
    source,
    language: "typescript",
    roles,
  };
}

function runSingleFileRule(
  rule: {
    detect(context: unknown): unknown[];
  },
  filePath: string,
  source: string,
): unknown[] {
  return rule.detect({
    parsedFiles: [parsedFile(filePath, source)],
  });
}

function crossFileContext(
  files: Array<{ filePath: string; source: string }>,
): unknown {
  return {
    files: files.map(({ filePath, source }) => ({
      path: filePath,
      relativePath: filePath,
      source,
      content: source,
      text: source,
      size: source.length,
      lineCount: source.split("\n").length,
      extension: ".ts",
    })),
  };
}

describe("src/audit quality dogfooding false-positive regressions", () => {
  test("D-007 ignores API input terminology inside guidance strings", () => {
    const source = `
type DetectionResult = {
  file: string;
};

type FixGuidance = {
  objective: string;
  steps: string[];
};

function buildWriteValidationGuidance(
  finding: DetectionResult,
): FixGuidance {
  return {
    objective:
      "Ensure untrusted input is validated before database writes.",
    steps: [
      "Find database reads using params.id, body.id, or searchParams id.",
      "Locate request.json(), formData(), params, searchParams, or headers.",
      "Define a strict schema for accepted fields and types.",
      finding.file,
    ],
  };
}
`;

    const findings = runSingleFileRule(
      d007MissingSchemaValidation,
      "src/audit/findings/fix-guidance-builder.ts",
      source,
    );

    expect(findings).toHaveLength(0);
  });

  test("D-007 does not abort when a non-executable file appears before a real route", () => {
    const documentation = parsedFile("docs/api-guidance.md", "# API guidance");

    const route = parsedFile(
      "src/app/api/items/route.ts",
      `
export async function POST(request: Request) {
  const body = await request.json();

  return Response.json({
    id: body.id,
  });
}
`,
    );

    const findings = d007MissingSchemaValidation.detect({
      parsedFiles: [documentation, route],
    } as never);

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some(
        (finding) =>
          typeof finding === "object" &&
          finding !== null &&
          "filePath" in finding &&
          finding.filePath === "src/app/api/items/route.ts",
      ),
    ).toBe(true);
  });

  test("D-007 still flags a real route that reads request input without schema validation", () => {
    const source = `
export async function POST(request: Request) {
  const body = await request.json();

  return Response.json({
    id: body.id,
  });
}
`;

    const findings = runSingleFileRule(
      d007MissingSchemaValidation,
      "src/app/api/items/route.ts",
      source,
    );

    expect(findings.length).toBeGreaterThan(0);
  });

  test("D-015 ignores a typed private detector helper returning object or null", () => {
    const source = `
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
`;

    const findings = runSingleFileRule(
      d015UnclearApiResult,
      "src/audit/patterns/secret-in-source-v2.ts",
      source,
    );

    expect(findings).toHaveLength(0);
  });

  test("D-015 ignores typed internal mapping and narrative helpers", () => {
    const source = `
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
  return groups.map((group) => {
    return {
      ...group,
      riskNarrative: buildRiskNarrative(group),
    };
  });
}

function buildRiskNarrative(group: Group): string {
  if (group.launchBlockingCount > 0) {
    return \`\${group.file} has launch-blocking risks.\`;
  }

  return \`\${group.file} has non-blocking risks.\`;
}
`;

    const findings = runSingleFileRule(
      d015UnclearApiResult,
      "src/audit/reporting/finding-group-narratives.ts",
      source,
    );

    expect(findings).toHaveLength(0);
  });

  test("D-015 still flags a real API route with an unclear nullable result", () => {
    const source = `
export async function GET() {
  const response = await fetch("https://example.com/items");

  if (!response.ok) {
    return null;
  }

  return {
    items: await response.json(),
  };
}
`;

    const findings = runSingleFileRule(
      d015UnclearApiResult,
      "src/app/api/items/route.ts",
      source,
    );

    expect(findings.length).toBeGreaterThan(0);
  });

  test("X-009 ignores process.env examples inside comments", () => {
    const source = `
/**
 * Recognized examples:
 *
 * - if (process.env.NODE_ENV !== "production")
 * - if ("production" !== process.env.NODE_ENV)
 */
export function isProductionReachable(): boolean {
  return true;
}
`;

    const findings = x009InconsistentEnvironmentVariableAccess.detect(
      crossFileContext([
        {
          filePath: "src/audit/flow/production-reachability.ts",
          source,
        },
      ]) as never,
    );

    expect(findings).toHaveLength(0);
  });

  test("X-009 still flags real non-central environment access", () => {
    const source = `
export function currentEnvironment(): string | undefined {
  return process.env.NODE_ENV;
}
`;

    const findings = x009InconsistentEnvironmentVariableAccess.detect(
      crossFileContext([
        {
          filePath: "src/services/runtime-mode.ts",
          source,
        },
      ]) as never,
    );

    expect(findings.length).toBeGreaterThan(0);
  });
});
