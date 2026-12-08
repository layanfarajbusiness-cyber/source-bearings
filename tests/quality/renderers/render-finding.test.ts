import { describe, expect, test } from "vitest";
import {
  createRenderedFinding,
  createRenderedFindingGroup,
  formatFindingLocation,
  formatFindingSeverity,
  formatFindingConfidence,
  formatFindingEvidence,
  formatFindingRecommendation,
  getRenderedFindingSummary,
  normalizeRenderedFinding,
  renderFinding,
  renderFindingGroup,
  renderFindings,
  renderFindingsCompact,
  renderFindingsDetailed,
} from "@procli/quality/renderers/render-findings";
import type { Finding } from "@procli/quality/findings/finding.types";

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001:src/components/Hero.tsx:12:5:abc123",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    title: overrides.title ?? "Oversized component",
    message: overrides.message ?? "Component is too large.",
    evidence: overrides.evidence ?? [],
    recommendation:
      overrides.recommendation ?? "Split the component into smaller focused components.",
    fingerprint: overrides.fingerprint ?? "fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

describe("render-findings", () => {
  test("renders a single finding", () => {
    const rendered = renderFinding(
      createFinding({
        ruleId: "B-001",
        ruleName: "Oversized Component",
        severity: "warning",
        confidence: "confirmed",
        filePath: "src/components/Hero.tsx",
        line: 12,
        column: 5,
        title: "Oversized component",
        message: "Component is too large.",
      }),
    );

    expect(rendered).toContain("Oversized component");
    expect(rendered).toContain("B-001");
    expect(rendered).toContain("warning");
    expect(rendered).toContain("confirmed");
    expect(rendered).toContain("src/components/Hero.tsx:12:5");
    expect(rendered).toContain("Component is too large.");
  });

  test("renders finding with recommendation", () => {
    const rendered = renderFinding(
      createFinding({
        recommendation: "Split the component into smaller focused components.",
      }),
    );

    expect(rendered).toContain("Recommendation");
    expect(rendered).toContain("Split the component");
  });

  test("renders finding without recommendation safely", () => {
    const rendered = renderFinding(
      createFinding({
        recommendation: undefined,
      }),
    );

    expect(rendered).toContain("Oversized component");
    expect(rendered).not.toContain("undefined");
  });

  test("renders finding evidence", () => {
    const rendered = renderFinding(
      createFinding({
        evidence: [
          {
            kind: "source",
            message: "Component has too many responsibilities.",
            filePath: "src/components/Hero.tsx",
            line: 12,
            column: 5,
            snippet: "export function Hero() {}",
          },
          {
            kind: "text",
            message: "Multiple state and API concerns detected.",
          },
        ],
      }),
      {
        includeEvidence: true,
      },
    );

    expect(rendered).toContain("Evidence");
    expect(rendered).toContain("Component has too many responsibilities.");
    expect(rendered).toContain("export function Hero() {}");
    expect(rendered).toContain("Multiple state and API concerns detected.");
  });

  test("can hide evidence", () => {
    const rendered = renderFinding(
      createFinding({
        evidence: [
          {
            kind: "text",
            message: "Hidden evidence.",
          },
        ],
      }),
      {
        includeEvidence: false,
      },
    );

    expect(rendered).not.toContain("Hidden evidence.");
  });

  test("renders compact finding", () => {
    const rendered = renderFinding(
      createFinding({
        ruleId: "D-007",
        severity: "critical",
        filePath: "src/app/api/users/route.ts",
        line: 20,
        column: 3,
        title: "Missing schema validation",
      }),
      {
        mode: "compact",
      },
    );

    expect(rendered).toContain("critical");
    expect(rendered).toContain("D-007");
    expect(rendered).toContain("Missing schema validation");
    expect(rendered).toContain("src/app/api/users/route.ts:20:3");
  });

  test("renders detailed finding", () => {
    const rendered = renderFinding(
      createFinding({
        ruleId: "D-007",
        ruleName: "Missing Schema Validation",
        category: "api",
        severity: "critical",
        confidence: "confirmed",
        filePath: "src/app/api/users/route.ts",
        line: 20,
        column: 3,
        title: "Missing schema validation",
        message: "Route handler reads request body without schema validation.",
        recommendation: "Validate request bodies with zod before use.",
      }),
      {
        mode: "detailed",
      },
    );

    expect(rendered).toContain("Missing schema validation");
    expect(rendered).toContain("Missing Schema Validation");
    expect(rendered).toContain("api");
    expect(rendered).toContain("Route handler reads request body");
    expect(rendered).toContain("Validate request bodies");
  });

  test("renders many findings", () => {
    const rendered = renderFindings([
      createFinding({
        ruleId: "D-007",
        severity: "critical",
        title: "Missing validation",
        fingerprint: "one",
      }),
      createFinding({
        ruleId: "B-001",
        severity: "warning",
        title: "Large component",
        fingerprint: "two",
      }),
    ]);

    expect(rendered).toContain("Missing validation");
    expect(rendered).toContain("Large component");
    expect(rendered).toContain("D-007");
    expect(rendered).toContain("B-001");
  });

  test("renders empty findings list", () => {
    const rendered = renderFindings([]);

    expect(rendered).toContain("No findings");
  });

  test("renderFindingsCompact uses compact mode for every finding", () => {
    const rendered = renderFindingsCompact([
      createFinding({
        ruleId: "D-007",
        title: "Missing validation",
      }),
    ]);

    expect(rendered).toContain("Missing validation");
    expect(rendered).toContain("D-007");
    expect(rendered.length).toBeGreaterThan(0);
  });

  test("renderFindingsDetailed uses detailed mode for every finding", () => {
    const rendered = renderFindingsDetailed([
      createFinding({
        ruleId: "D-007",
        title: "Missing validation",
        message: "Route body is not validated.",
        recommendation: "Add schema validation.",
      }),
    ]);

    expect(rendered).toContain("Missing validation");
    expect(rendered).toContain("Route body is not validated.");
    expect(rendered).toContain("Add schema validation.");
  });

  test("limits rendered findings when maxFindings is provided", () => {
    const rendered = renderFindings(
      [
        createFinding({
          title: "First",
          fingerprint: "first",
        }),
        createFinding({
          title: "Second",
          fingerprint: "second",
        }),
        createFinding({
          title: "Third",
          fingerprint: "third",
        }),
      ],
      {
        maxFindings: 2,
      },
    );

    expect(rendered).toContain("First");
    expect(rendered).toContain("Second");
    expect(rendered).not.toContain("Third");
    expect(rendered).toContain("1 more");
  });

  test("sorts findings before rendering by default", () => {
    const rendered = renderFindings([
      createFinding({
        severity: "info",
        title: "Info finding",
        fingerprint: "info",
      }),
      createFinding({
        severity: "critical",
        title: "Critical finding",
        fingerprint: "critical",
      }),
    ]);

    expect(rendered.indexOf("Critical finding")).toBeLessThan(
      rendered.indexOf("Info finding"),
    );
  });

  test("can preserve input order while rendering", () => {
    const rendered = renderFindings(
      [
        createFinding({
          severity: "info",
          title: "Info finding",
          fingerprint: "info",
        }),
        createFinding({
          severity: "critical",
          title: "Critical finding",
          fingerprint: "critical",
        }),
      ],
      {
        sort: false,
      },
    );

    expect(rendered.indexOf("Info finding")).toBeLessThan(
      rendered.indexOf("Critical finding"),
    );
  });

  test("formats finding location", () => {
    expect(
      formatFindingLocation(
        createFinding({
          filePath: "./src\\components\\Hero.tsx",
          line: 12,
          column: 5,
        }),
      ),
    ).toBe("src/components/Hero.tsx:12:5");
  });

  test("formats finding location with missing line and column safely", () => {
    expect(
      formatFindingLocation(
        createFinding({
          filePath: "src/lib/api.ts",
          line: undefined,
          column: undefined,
        }),
      ),
    ).toBe("src/lib/api.ts:1:1");
  });

  test("formats severity labels", () => {
    expect(formatFindingSeverity("critical")).toContain("critical");
    expect(formatFindingSeverity("warning")).toContain("warning");
    expect(formatFindingSeverity("info")).toContain("info");
    expect(formatFindingSeverity("bad-value")).toContain("warning");
  });

  test("formats confidence labels", () => {
    expect(formatFindingConfidence("confirmed")).toContain("confirmed");
    expect(formatFindingConfidence("likely")).toContain("likely");
    expect(formatFindingConfidence("possible")).toContain("possible");
    expect(formatFindingConfidence("bad-value")).toContain("possible");
  });

  test("formats evidence list", () => {
    const rendered = formatFindingEvidence([
      {
        kind: "source",
        message: "Source evidence.",
        filePath: "./src\\lib\\api.ts",
        line: 10,
        column: 2,
        snippet: "fetch('/api/users')",
      },
      {
        kind: "text",
        message: "Text evidence.",
      },
    ]);

    expect(rendered).toContain("Source evidence.");
    expect(rendered).toContain("src/lib/api.ts:10:2");
    expect(rendered).toContain("fetch('/api/users')");
    expect(rendered).toContain("Text evidence.");
  });

  test("formats empty evidence safely", () => {
    expect(formatFindingEvidence([])).toBe("");
    expect(formatFindingEvidence(undefined)).toBe("");
  });

  test("formats recommendation", () => {
    expect(
      formatFindingRecommendation(
        "Validate request body with a schema before using it.",
      ),
    ).toContain("Validate request body");
  });

  test("formats blank recommendation safely", () => {
    expect(formatFindingRecommendation("")).toBe("");
    expect(formatFindingRecommendation(undefined)).toBe("");
  });

  test("creates rendered finding object", () => {
    const finding = createFinding({
      ruleId: "D-007",
      title: "Missing validation",
    });

    const rendered = createRenderedFinding({
      finding,
      index: 1,
      rendered: "Rendered finding",
      mode: "detailed",
    });

    expect(rendered.finding).toBe(finding);
    expect(rendered.index).toBe(1);
    expect(rendered.rendered).toBe("Rendered finding");
    expect(rendered.mode).toBe("detailed");
    expect(rendered.ruleId).toBe("D-007");
    expect(rendered.title).toBe("Missing validation");
  });

  test("normalizes rendered finding", () => {
    const finding = createFinding({
      filePath: "./src\\components\\Hero.tsx",
    });

    const rendered = normalizeRenderedFinding({
      finding,
      index: -1,
      rendered: " Rendered finding ",
      mode: "bad-mode",
      ruleId: " B-001 ",
      title: " Oversized component ",
      filePath: "./src\\components\\Hero.tsx",
      severity: "high",
      confidence: "certain",
    });

    expect(rendered.finding).toBe(finding);
    expect(rendered.index).toBe(0);
    expect(rendered.rendered).toBe("Rendered finding");
    expect(rendered.mode).toBe("detailed");
    expect(rendered.ruleId).toBe("B-001");
    expect(rendered.title).toBe("Oversized component");
    expect(rendered.filePath).toBe("src/components/Hero.tsx");
    expect(rendered.severity).toBe("warning");
    expect(rendered.confidence).toBe("possible");
  });

  test("creates rendered finding group", () => {
    const group = createRenderedFindingGroup({
      key: "critical",
      label: "Critical",
      findings: [
        createFinding({
          severity: "critical",
          fingerprint: "one",
        }),
      ],
      rendered: "Critical findings",
    });

    expect(group.key).toBe("critical");
    expect(group.label).toBe("Critical");
    expect(group.count).toBe(1);
    expect(group.findings).toHaveLength(1);
    expect(group.rendered).toBe("Critical findings");
  });

  test("renders finding group", () => {
    const rendered = renderFindingGroup({
      key: "api",
      label: "API",
      findings: [
        createFinding({
          ruleId: "D-007",
          category: "api",
          title: "Missing validation",
        }),
      ],
    });

    expect(rendered).toContain("API");
    expect(rendered).toContain("Missing validation");
    expect(rendered).toContain("D-007");
  });

  test("renders grouped findings", () => {
    const rendered = renderFindings(
      [
        createFinding({
          category: "api",
          ruleId: "D-007",
          title: "Missing validation",
          fingerprint: "api",
        }),
        createFinding({
          category: "ui",
          ruleId: "B-001",
          title: "Large component",
          fingerprint: "ui",
        }),
      ],
      {
        groupBy: "category",
      },
    );

    expect(rendered).toContain("api");
    expect(rendered).toContain("ui");
    expect(rendered).toContain("Missing validation");
    expect(rendered).toContain("Large component");
  });

  test("renders grouped findings by severity", () => {
    const rendered = renderFindings(
      [
        createFinding({
          severity: "critical",
          title: "Critical issue",
          fingerprint: "critical",
        }),
        createFinding({
          severity: "warning",
          title: "Warning issue",
          fingerprint: "warning",
        }),
      ],
      {
        groupBy: "severity",
      },
    );

    expect(rendered).toContain("critical");
    expect(rendered).toContain("warning");
    expect(rendered).toContain("Critical issue");
    expect(rendered).toContain("Warning issue");
  });

  test("gets rendered finding summary", () => {
    const summary = getRenderedFindingSummary([
      createRenderedFinding({
        finding: createFinding({
          severity: "critical",
          confidence: "confirmed",
          category: "api",
        }),
        index: 0,
        rendered: "Critical",
        mode: "compact",
      }),
      createRenderedFinding({
        finding: createFinding({
          severity: "warning",
          confidence: "likely",
          category: "ui",
        }),
        index: 1,
        rendered: "Warning",
        mode: "compact",
      }),
      createRenderedFinding({
        finding: createFinding({
          severity: "info",
          confidence: "possible",
          category: "structure",
        }),
        index: 2,
        rendered: "Info",
        mode: "compact",
      }),
    ]);

    expect(summary.totalRendered).toBe(3);
    expect(summary.criticalRendered).toBe(1);
    expect(summary.warningRendered).toBe(1);
    expect(summary.infoRendered).toBe(1);
    expect(summary.confirmedRendered).toBe(1);
    expect(summary.likelyRendered).toBe(1);
    expect(summary.possibleRendered).toBe(1);
    expect(summary.byCategory.api).toBe(1);
    expect(summary.byCategory.ui).toBe(1);
    expect(summary.byCategory.structure).toBe(1);
  });

  test("summary handles empty rendered findings", () => {
    const summary = getRenderedFindingSummary([]);

    expect(summary.totalRendered).toBe(0);
    expect(summary.criticalRendered).toBe(0);
    expect(summary.warningRendered).toBe(0);
    expect(summary.infoRendered).toBe(0);
    expect(summary.byCategory).toEqual({});
  });

  test("handles Windows paths while rendering", () => {
    const rendered = renderFinding(
      createFinding({
        filePath: "src\\components\\Hero.tsx",
        line: 12,
        column: 5,
      }),
    );

    expect(rendered).toContain("src/components/Hero.tsx:12:5");
  });

  test("handles blank fields safely", () => {
    const rendered = renderFinding(
      createFinding({
        ruleId: "",
        ruleName: "",
        category: "",
        title: "",
        message: "",
        filePath: "",
        recommendation: "",
      }),
    );

    expect(rendered).toContain("unknown");
    expect(rendered).not.toContain("undefined");
    expect(rendered).not.toContain("null");
  });

  test("does not mutate input finding while rendering", () => {
    const finding = createFinding({
      filePath: "./src\\components\\Hero.tsx",
      recommendation: "Split component.",
    });

    const rendered = renderFinding(finding);

    expect(rendered).toContain("src/components/Hero.tsx");
    expect(finding.filePath).toBe("./src\\components\\Hero.tsx");
  });

  test("does not mutate input findings list while rendering many findings", () => {
    const findings = [
      createFinding({
        severity: "info",
        title: "Info",
        fingerprint: "info",
      }),
      createFinding({
        severity: "critical",
        title: "Critical",
        fingerprint: "critical",
      }),
    ];

    const rendered = renderFindings(findings);

    expect(rendered.indexOf("Critical")).toBeLessThan(rendered.indexOf("Info"));
    expect(findings.map((finding) => finding.title)).toEqual(["Info", "Critical"]);
  });
});