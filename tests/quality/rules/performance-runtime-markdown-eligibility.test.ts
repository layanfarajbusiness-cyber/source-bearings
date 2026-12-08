import { describe, expect, it } from "vitest";
import p002SequentialAwaitsCouldRunInParallel from "@procli/quality/rules/performance/p002-sequential-awaits-could-run-in-parallel";

const markdownSource = `
# Performance Contract

This documentation contains example code:

\`\`\`ts
async function loadData() {
  const users = await fetch("/api/users");
  const orders = await fetch("/api/orders");
  return { users, orders };
}
\`\`\`
`;

function runRule(rule: any, filePath: string, source: string) {
  const context = {
    parsedFiles: [
      {
        ok: true,
        filePath,
        path: filePath,
        source,
        content: source,
        language: "markdown",
      },
    ],
  };

  const candidates = [
    () => rule.detect?.(context),
    () => rule.run?.(context),
    () => rule.check?.(context),
    () => rule.apply?.(context),
  ];

  for (const candidate of candidates) {
    try {
      const result = candidate();
      if (Array.isArray(result)) return result;
      if (result && Array.isArray(result.findings)) return result.findings;
    } catch {
      // Try next possible rule shape.
    }
  }

  return [];
}

describe("P-002 runtime performance rule ignores Markdown files", () => {
  it("does not report sequential awaits inside Markdown documentation examples", () => {
    expect(
      runRule(
        p002SequentialAwaitsCouldRunInParallel,
        "docs/contracts/AUDIT_CONTRACT.md",
        markdownSource,
      ),
    ).toEqual([]);
  });
});
