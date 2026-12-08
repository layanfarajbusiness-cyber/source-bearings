import { describe, expect, test } from "vitest";
import {
  buildNpmAuditSummary,
  hasLaunchBlockingDependencyRisk,
  normalizeSeverity,
  parseNpmAuditJson,
  parseNpmAuditV1,
  parseNpmAuditV1Advisory,
  parseNpmAuditV2,
  parseNpmAuditV2Vulnerability,
  severityScore,
} from "@procli/audit/dependencies/npm-audit-parser";

describe("audit-v2 npm audit parser", () => {
  test("parses npm audit v2 vulnerabilities", () => {
    const result = parseNpmAuditJson({
      auditReportVersion: 2,
      vulnerabilities: {
        lodash: {
          name: "lodash",
          severity: "high",
          isDirect: true,
          via: [
            {
              source: 1106913,
              name: "lodash",
              dependency: "lodash",
              title: "Prototype Pollution in lodash",
              url: "https://github.com/advisories/GHSA-test",
              severity: "high",
              range: "<4.17.21",
              patched_versions: ">=4.17.21",
            },
          ],
          effects: [],
          range: "<4.17.21",
          nodes: ["node_modules/lodash"],
          fixAvailable: {
            name: "lodash",
            version: "4.17.21",
            isSemVerMajor: false,
          },
        },
      },
    });

    expect(result.auditReportVersion).toBe(2);
    expect(result.advisories).toHaveLength(1);
    expect(result.advisories[0]).toMatchObject({
      packageName: "lodash",
      severity: "high",
      title: "Prototype Pollution in lodash",
      url: "https://github.com/advisories/GHSA-test",
      range: "<4.17.21",
      vulnerableVersions: "<4.17.21",
      patchedVersions: ">=4.17.21",
      via: ["Prototype Pollution in lodash"],
      effects: [],
      nodes: ["node_modules/lodash"],
      isDirect: true,
      fixAvailable: true,
      fixName: "lodash",
      fixVersion: "4.17.21",
      isBreakingFix: false,
    });

    expect(result.summary).toMatchObject({
      total: 1,
      high: 1,
      direct: 1,
      fixable: 1,
      breakingFixes: 0,
    });
  });

  test("parses npm audit v2 string via items for transitive vulnerabilities", () => {
    const result = parseNpmAuditJson({
      auditReportVersion: 2,
      vulnerabilities: {
        "some-parent": {
          name: "some-parent",
          severity: "moderate",
          isDirect: false,
          via: ["child-package"],
          effects: ["another-package"],
          range: "1.0.0 - 1.2.0",
          nodes: ["node_modules/some-parent"],
          fixAvailable: false,
        },
      },
    });

    expect(result.advisories).toHaveLength(1);
    expect(result.advisories[0]).toMatchObject({
      packageName: "some-parent",
      severity: "moderate",
      title: "Vulnerability in some-parent",
      via: ["child-package"],
      effects: ["another-package"],
      nodes: ["node_modules/some-parent"],
      isDirect: false,
      fixAvailable: false,
    });

    expect(result.summary).toMatchObject({
      total: 1,
      moderate: 1,
      transitive: 1,
      fixable: 0,
    });
  });

  test("uses strongest via advisory when vulnerability severity is missing", () => {
    const advisory = parseNpmAuditV2Vulnerability("pkg", {
      isDirect: true,
      via: [
        {
          title: "Low issue",
          severity: "low",
        },
        {
          title: "Critical issue",
          severity: "critical",
          url: "https://example.com/critical",
        },
      ],
      fixAvailable: true,
    });

    expect(advisory).toMatchObject({
      packageName: "pkg",
      severity: "critical",
      title: "Critical issue",
      url: "https://example.com/critical",
      fixAvailable: true,
    });
  });

  test("parses npm audit v1 advisories", () => {
    const result = parseNpmAuditJson({
      auditReportVersion: 1,
      advisories: {
        "100": {
          module_name: "minimist",
          title: "Prototype Pollution in minimist",
          severity: "critical",
          url: "https://github.com/advisories/GHSA-test",
          vulnerable_versions: "<1.2.6",
          patched_versions: ">=1.2.6",
          range: "<1.2.6",
          fix_available: true,
        },
      },
    });

    expect(result.auditReportVersion).toBe(1);
    expect(result.advisories).toHaveLength(1);
    expect(result.advisories[0]).toMatchObject({
      packageName: "minimist",
      severity: "critical",
      title: "Prototype Pollution in minimist",
      url: "https://github.com/advisories/GHSA-test",
      vulnerableVersions: "<1.2.6",
      patchedVersions: ">=1.2.6",
      range: "<1.2.6",
      fixAvailable: true,
    });

    expect(result.summary).toMatchObject({
      total: 1,
      critical: 1,
      fixable: 1,
    });
  });

  test("parses v1 advisory directly with fallback package name", () => {
    const advisory = parseNpmAuditV1Advisory("fallback-package", {
      severity: "high",
      overview: "Unsafe parser behavior",
      fix_available: false,
    });

    expect(advisory).toMatchObject({
      packageName: "fallback-package",
      severity: "high",
      title: "Unsafe parser behavior",
      fixAvailable: false,
    });
  });

  test("returns null for invalid v1 and v2 advisory entries", () => {
    expect(parseNpmAuditV2Vulnerability("pkg", null)).toBeNull();
    expect(parseNpmAuditV2Vulnerability("pkg", "bad")).toBeNull();
    expect(parseNpmAuditV1Advisory("pkg", null)).toBeNull();
    expect(parseNpmAuditV1Advisory("pkg", "bad")).toBeNull();
  });

  test("returns empty result for invalid JSON string", () => {
    const result = parseNpmAuditJson("{not-valid-json");

    expect(result).toEqual({
      auditReportVersion: undefined,
      advisories: [],
      summary: {
        total: 0,
        info: 0,
        low: 0,
        moderate: 0,
        high: 0,
        critical: 0,
        direct: 0,
        transitive: 0,
        fixable: 0,
        breakingFixes: 0,
      },
    });
  });

  test("returns empty result for unknown audit shape", () => {
    const result = parseNpmAuditJson({
      auditReportVersion: 99,
      random: true,
    });

    expect(result).toMatchObject({
      auditReportVersion: 99,
      advisories: [],
    });
    expect(result.summary.total).toBe(0);
  });

  test("sorts advisories by severity, directness, package, and title", () => {
    const result = parseNpmAuditV2(
      {
        vulnerabilities: {
          beta: {
            severity: "high",
            isDirect: false,
            via: [{ title: "Beta issue", severity: "high" }],
            fixAvailable: true,
          },
          alpha: {
            severity: "critical",
            isDirect: false,
            via: [{ title: "Alpha issue", severity: "critical" }],
            fixAvailable: true,
          },
          gamma: {
            severity: "high",
            isDirect: true,
            via: [{ title: "Gamma issue", severity: "high" }],
            fixAvailable: true,
          },
        },
      },
      2,
    );

    expect(result.advisories.map((advisory) => advisory.packageName)).toEqual([
      "alpha",
      "gamma",
      "beta",
    ]);
  });

  test("parses boolean fixAvailable", () => {
    const fixed = parseNpmAuditV2Vulnerability("fixed", {
      severity: "high",
      isDirect: true,
      via: [],
      fixAvailable: true,
    });

    const notFixed = parseNpmAuditV2Vulnerability("not-fixed", {
      severity: "high",
      isDirect: true,
      via: [],
      fixAvailable: false,
    });

    expect(fixed).toMatchObject({
      fixAvailable: true,
    });

    expect(notFixed).toMatchObject({
      fixAvailable: false,
    });
  });

  test("parses SemVer major fix metadata", () => {
    const advisory = parseNpmAuditV2Vulnerability("vite", {
      severity: "high",
      isDirect: true,
      via: [
        {
          title: "Vite dev server vulnerability",
          severity: "high",
        },
      ],
      fixAvailable: {
        name: "vite",
        version: "8.0.0",
        isSemVerMajor: true,
      },
    });

    expect(advisory).toMatchObject({
      packageName: "vite",
      fixAvailable: true,
      fixName: "vite",
      fixVersion: "8.0.0",
      isBreakingFix: true,
    });
  });

  test("builds npm audit summary", () => {
    const summary = buildNpmAuditSummary([
      {
        packageName: "a",
        severity: "critical",
        title: "a",
        via: [],
        effects: [],
        nodes: [],
        isDirect: true,
        fixAvailable: true,
      },
      {
        packageName: "b",
        severity: "high",
        title: "b",
        via: [],
        effects: [],
        nodes: [],
        isDirect: false,
        fixAvailable: false,
        isBreakingFix: true,
      },
      {
        packageName: "c",
        severity: "moderate",
        title: "c",
        via: [],
        effects: [],
        nodes: [],
        isDirect: true,
        fixAvailable: true,
      },
      {
        packageName: "d",
        severity: "low",
        title: "d",
        via: [],
        effects: [],
        nodes: [],
        isDirect: false,
        fixAvailable: false,
      },
      {
        packageName: "e",
        severity: "info",
        title: "e",
        via: [],
        effects: [],
        nodes: [],
        isDirect: false,
        fixAvailable: false,
      },
    ]);

    expect(summary).toEqual({
      total: 5,
      info: 1,
      low: 1,
      moderate: 1,
      high: 1,
      critical: 1,
      direct: 2,
      transitive: 3,
      fixable: 2,
      breakingFixes: 1,
    });
  });

  test("normalizes severity safely", () => {
    expect(normalizeSeverity("critical")).toBe("critical");
    expect(normalizeSeverity("HIGH")).toBe("high");
    expect(normalizeSeverity("moderate")).toBe("moderate");
    expect(normalizeSeverity("low")).toBe("low");
    expect(normalizeSeverity("info")).toBe("info");
    expect(normalizeSeverity("unknown")).toBe("info");
  });

  test("scores severity in expected order", () => {
    expect(severityScore("critical")).toBeGreaterThan(severityScore("high"));
    expect(severityScore("high")).toBeGreaterThan(severityScore("moderate"));
    expect(severityScore("moderate")).toBeGreaterThan(severityScore("low"));
    expect(severityScore("low")).toBeGreaterThan(severityScore("info"));
  });

  test("detects launch-blocking dependency risk", () => {
    const criticalTransitive = parseNpmAuditJson({
      vulnerabilities: {
        transitive: {
          severity: "critical",
          isDirect: false,
          via: [{ title: "Critical transitive", severity: "critical" }],
          fixAvailable: true,
        },
      },
    });

    const highDirect = parseNpmAuditJson({
      vulnerabilities: {
        direct: {
          severity: "high",
          isDirect: true,
          via: [{ title: "High direct", severity: "high" }],
          fixAvailable: true,
        },
      },
    });

    const highTransitive = parseNpmAuditJson({
      vulnerabilities: {
        transitive: {
          severity: "high",
          isDirect: false,
          via: [{ title: "High transitive", severity: "high" }],
          fixAvailable: true,
        },
      },
    });

    expect(hasLaunchBlockingDependencyRisk(criticalTransitive)).toBe(true);
    expect(hasLaunchBlockingDependencyRisk(highDirect)).toBe(true);
    expect(hasLaunchBlockingDependencyRisk(highTransitive)).toBe(false);
  });

  test("handles empty or non-object input", () => {
    expect(parseNpmAuditJson(null).advisories).toEqual([]);
    expect(parseNpmAuditJson(undefined).advisories).toEqual([]);
    expect(parseNpmAuditJson([]).advisories).toEqual([]);
    expect(parseNpmAuditJson("[]").advisories).toEqual([]);
  });
});