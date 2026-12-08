import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import {
  createTrustedEvidenceFromFinding,
  enrichFindingEvidence,
  enrichFindingsEvidence,
  hasTrustedFindingEvidence,
  normalizeTrustedEvidenceItem,
} from "@procli/quality/findings/finding-evidence-quality";

function finding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: "finding-1",
    ruleId: "D-001",
    ruleName: "Fetch without error handling",
    category: "api",
    severity: "warning",
    confidence: "confirmed",
    title: "API request has no visible error handling",
    problem: "fetch call found in client component without error handling.",
    recommendation:
      "Move data access behind a typed API client and add visible loading/error states.",
    filePath: "src/app/page.tsx",
    startLine: 12,
    evidence: [],
    ...overrides,
  } as Finding;
}

describe("finding evidence quality", () => {
  test("creates trusted evidence from a finding when evidence is missing", () => {
    const evidence = createTrustedEvidenceFromFinding(finding());

    expect(evidence).toEqual(
      expect.objectContaining({
        pattern: "API request has no visible error handling",
        reason: "fetch call found in client component without error handling.",
        affectedRole: "API owner / backend developer",
        recommendation:
          "Move data access behind a typed API client and add visible loading/error states.",
        location: {
          filePath: "src/app/page.tsx",
          line: 12,
        },
      }),
    );
  });

  test("normalizes string evidence into trusted structured evidence", () => {
    const evidence = normalizeTrustedEvidenceItem(
      "fetch('/api/orders') without catch handler",
      finding(),
    );

    expect(evidence.pattern).toBe("fetch('/api/orders') without catch handler");
    expect(evidence.reason).toContain("fetch call found");
    expect(evidence.affectedRole).toBe("API owner / backend developer");
    expect(evidence.recommendation).toContain("typed API client");
    expect(evidence.snippet).toBe("fetch('/api/orders') without catch handler");
  });

  test("preserves object evidence while filling missing trust fields", () => {
    const evidence = normalizeTrustedEvidenceItem(
      {
        pattern: "fetch call in client component",
        snippet: "const data = await fetch('/api/orders')",
      },
      finding(),
    );

    expect(evidence.pattern).toBe("fetch call in client component");
    expect(evidence.reason).toContain("fetch call found");
    expect(evidence.affectedRole).toBe("API owner / backend developer");
    expect(evidence.recommendation).toContain("typed API client");
    expect(evidence.snippet).toBe("const data = await fetch('/api/orders')");
  });

  test("enriches a finding with trusted evidence without mutating the original", () => {
    const original = finding({
      evidence: ["fetch('/api/orders')"],
    });

    const enriched = enrichFindingEvidence(original);

    expect(original.evidence).toEqual(["fetch('/api/orders')"]);
    expect(enriched.evidence).toHaveLength(1);
    expect(hasTrustedFindingEvidence(enriched)).toBe(true);
  });

  test("enriches a list of findings deterministically", () => {
    const enriched = enrichFindingsEvidence([
      finding({ id: "one", evidence: [] }),
      finding({ id: "two", category: "ui", evidence: ["button has no label"] }),
    ]);

    expect(enriched).toHaveLength(2);
    expect(enriched.every(hasTrustedFindingEvidence)).toBe(true);
  });
});

describe("evidence semantic classification positive controls", () => {
  test("classifies a real expect call as test evidence", () => {
    const finding = enrichFindingEvidence({
      ruleId: "T-001",
      ruleName: "Testing issue",
      category: "testing",
      severity: "warning",
      confidence: "confirmed",
      maturity: "stable",
      filePath: "src/example.test.ts",
      startLine: 10,
      startColumn: 1,
      title: "Testing issue",
      problem: "A test issue exists.",
      evidence: [
        {
          pattern: "expect(result).toBe(true)",
          snippet: "expect(result).toBe(true)",
        },
      ],
      whyItMatters: "Tests protect behavior.",
      recommendation: "Improve the test.",
      impactAreas: ["testability"],
      relatedFiles: [],
      tags: ["testing"],
      dedupeKey: "T-001:src/example.test.ts",
    });

    expect(finding.evidence[0]?.reason).toContain("test-related");
    expect(finding.evidence[0]?.affectedRole).toBe(
      "Test owner / quality reviewer",
    );
  });

  test("classifies a real useState call as state evidence", () => {
    const finding = enrichFindingEvidence({
      ruleId: "C-001",
      ruleName: "State issue",
      category: "state",
      severity: "warning",
      confidence: "confirmed",
      maturity: "stable",
      filePath: "src/component.tsx",
      startLine: 10,
      startColumn: 1,
      title: "State issue",
      problem: "A state issue exists.",
      evidence: [
        {
          pattern: "const [value, setValue] = useState(false)",
          snippet: "const [value, setValue] = useState(false)",
        },
      ],
      whyItMatters: "State ownership should be clear.",
      recommendation: "Clarify state ownership.",
      impactAreas: ["maintainability"],
      relatedFiles: [],
      tags: ["state"],
      dedupeKey: "C-001:src/component.tsx",
    });

    expect(finding.evidence[0]?.reason).toContain("state-management");
    expect(finding.evidence[0]?.affectedRole).toBe(
      "Frontend owner / component maintainer",
    );
  });
});

describe("evidence semantic classification regressions", () => {
  test("does not classify TypeScript assertion evidence as test evidence", () => {
    const finding = enrichFindingEvidence({
      ruleId: "E-001",
      ruleName: "Explicit any",
      category: "typescript",
      severity: "warning",
      confidence: "confirmed",
      maturity: "stable",
      filePath: "src/example.ts",
      startLine: 10,
      startColumn: 20,
      title: "Explicit any weakens TypeScript safety",
      problem: "Explicit any is used.",
      evidence: [
        {
          pattern: "Detected pattern: assertion.",
          snippet: "Value is asserted as any.",
        },
      ],
      whyItMatters: "Type safety is weakened.",
      recommendation: "Replace any with a specific type.",
      impactAreas: ["maintainability"],
      relatedFiles: [],
      tags: ["typescript"],
      dedupeKey: "E-001:src/example.ts",
    });

    expect(finding.evidence[0]?.reason).not.toContain("test-related");
    expect(finding.evidence[0]?.affectedRole).toBe("TypeScript maintainer");
  });

  test("does not classify a normal variable named context as frontend state evidence", () => {
    const finding = enrichFindingEvidence({
      ruleId: "E-001",
      ruleName: "Explicit any",
      category: "typescript",
      severity: "warning",
      confidence: "confirmed",
      maturity: "stable",
      filePath: "src/example.ts",
      startLine: 10,
      startColumn: 20,
      title: "Explicit any weakens TypeScript safety",
      problem: "Explicit any is used.",
      evidence: [
        {
          pattern: "Statement uses a context argument.",
          snippet: "hasSensitiveData(context, kind as any)",
        },
      ],
      whyItMatters: "Type safety is weakened.",
      recommendation: "Replace any with a specific type.",
      impactAreas: ["maintainability"],
      relatedFiles: [],
      tags: ["typescript"],
      dedupeKey: "E-001:src/example.ts",
    });

    expect(finding.evidence[0]?.reason).not.toContain("state-management");
    expect(finding.evidence[0]?.affectedRole).toBe("TypeScript maintainer");
  });
});
