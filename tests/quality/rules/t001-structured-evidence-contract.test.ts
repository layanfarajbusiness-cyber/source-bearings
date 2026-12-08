import { describe, expect, it } from "vitest";
import { t001MissingTestCoverageDetector } from "@procli/quality/rules/testing/t001-missing-test-coverage";

describe("T-001 structured evidence contract", () => {
  it("preserves matching-signal evidence as an object instead of stringifying it", () => {
    const findings = t001MissingTestCoverageDetector.detect({
      files: [
        {
          filePath: "src/components/Button.tsx",
          path: "src/components/Button.tsx",
          source: "export function Button() { return <button />; }",
          isGenerated: false,
          isIgnored: false,
          isTestFile: false,
        },
      ],
    });

    expect(findings).toHaveLength(1);

    const evidence = findings[0]?.evidence?.[0];

    expect(typeof evidence).toBe("object");
    expect(JSON.stringify(evidence)).not.toContain("{\\\"pattern\\\"");

    expect(JSON.stringify(evidence)).toContain(
      "No matching test was found for src/components/Button.tsx",
    );
    expect(JSON.stringify(evidence)).toContain("Expected nearby test paths checked");
    expect(JSON.stringify(evidence)).toContain("src/components/Button.test.tsx");
    expect(JSON.stringify(evidence)).toContain("Matching signals checked");
    expect(JSON.stringify(evidence)).toContain("source stem");
    expect(JSON.stringify(evidence)).toContain("compact path");
    expect(JSON.stringify(evidence)).toContain("import references");
  });
});
