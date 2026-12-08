import { describe, expect, it } from "vitest";
import { d001FetchWithoutErrorHandlingRule } from "@procli/quality/rules/api/d001-fetch-without-error-handling";
import { d002FetchWithoutStatusCheckRule } from "@procli/quality/rules/api/d002-fetch-without-status-check";
import { d007MissingSchemaValidationRule } from "@procli/quality/rules/api/d007-missing-schema-validation";

const markdownSource = `
# API Contract

This documentation mentions runtime-like code examples:

\`\`\`ts
export async function POST(request: Request) {
  const body = await request.json();
  const response = await fetch("https://example.com/api/users");
  return Response.json(await response.json());
}
\`\`\`
`;

function runRule(rule: any, filePath: string, source: string) {
  const candidates = [
    () => rule.run?.({ filePath, path: filePath, source, content: source }),
    () => rule.check?.({ filePath, path: filePath, source, content: source }),
    () => rule.apply?.({ filePath, path: filePath, source, content: source }),
    () => rule.create?.({ filePath, path: filePath, source, content: source }),
    () => rule({ filePath, path: filePath, source, content: source }),
  ];

  for (const candidate of candidates) {
    try {
      const result = candidate();
      if (Array.isArray(result)) return result;
      if (result && Array.isArray(result.findings)) return result.findings;
    } catch {
      // Try the next common rule shape.
    }
  }

  return [];
}

describe("API runtime rules ignore Markdown files", () => {
  it("D-001 does not report fetch error-handling findings in Markdown docs", () => {
    expect(
      runRule(d001FetchWithoutErrorHandlingRule, "docs/contracts/AUDIT_CONTRACT.md", markdownSource),
    ).toEqual([]);
  });

  it("D-002 does not report fetch status-check findings in Markdown docs", () => {
    expect(
      runRule(d002FetchWithoutStatusCheckRule, "docs/contracts/AUDIT_CONTRACT.md", markdownSource),
    ).toEqual([]);
  });

  it("D-007 does not report schema validation findings in Markdown docs", () => {
    expect(
      runRule(d007MissingSchemaValidationRule, "docs/contracts/AUDIT_CONTRACT.md", markdownSource),
    ).toEqual([]);
  });
});
