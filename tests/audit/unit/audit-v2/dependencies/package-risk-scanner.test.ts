import { describe, expect, test } from "vitest";
import {
  buildPackageRiskSummary,
  buildRisksForAdvisory,
  findPackageLine,
  isLaunchBlockingPackageRisk,
  mapAuditSeverity,
  packageAuditHasLaunchBlockingRisk,
  parsePackageDependencies,
  scanPackageRisks,
} from "@procli/audit/dependencies/package-risk-scanner";

describe("audit-v2 package risk scanner", () => {
  test("parses dependencies from package.json", () => {
    const dependencies = parsePackageDependencies(`{
      "dependencies": {
        "lodash": "^4.17.20",
        "axios": "^1.0.0"
      },
      "devDependencies": {
        "vitest": "^4.0.0"
      },
      "peerDependencies": {
        "react": "^18.0.0"
      },
      "optionalDependencies": {
        "sharp": "^0.33.0"
      }
    }`);

    expect(dependencies).toEqual([
      {
        packageName: "axios",
        versionRange: "^1.0.0",
        kind: "dependency",
      },
      {
        packageName: "lodash",
        versionRange: "^4.17.20",
        kind: "dependency",
      },
      {
        packageName: "react",
        versionRange: "^18.0.0",
        kind: "peerDependency",
      },
      {
        packageName: "sharp",
        versionRange: "^0.33.0",
        kind: "optionalDependency",
      },
      {
        packageName: "vitest",
        versionRange: "^4.0.0",
        kind: "devDependency",
      },
    ]);
  });

  test("returns empty dependency list for invalid package json", () => {
    expect(parsePackageDependencies("{bad-json")).toEqual([]);
    expect(parsePackageDependencies("[]")).toEqual([]);
  });

  test("detects critical vulnerability from npm audit json", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "lodash": "^4.17.20"
          }
        }`,
      },
      npmAuditJson: {
        auditReportVersion: 2,
        vulnerabilities: {
          lodash: {
            severity: "critical",
            isDirect: true,
            via: [
              {
                title: "Prototype Pollution in lodash",
                severity: "critical",
                url: "https://github.com/advisories/GHSA-test",
                range: "<4.17.21",
                patched_versions: ">=4.17.21",
              },
            ],
            range: "<4.17.21",
            nodes: ["node_modules/lodash"],
            fixAvailable: {
              name: "lodash",
              version: "4.17.21",
              isSemVerMajor: false,
            },
          },
        },
      },
    });

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "critical_vulnerability",
      packageName: "lodash",
      severity: "critical",
      confidence: "high",
      direct: true,
      fixAvailable: true,
      breakingFix: false,
      title: "Prototype Pollution in lodash",
      line: 3,
    });

    expect(result.summary).toMatchObject({
      dependencyCount: 1,
      riskCount: 1,
      criticalCount: 1,
      launchBlockingCount: 1,
      fixableCount: 1,
    });

    expect(packageAuditHasLaunchBlockingRisk(result)).toBe(true);
  });

  test("detects high direct vulnerability as launch blocking", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "axios": "^1.0.0"
          }
        }`,
      },
      npmAuditJson: {
        vulnerabilities: {
          axios: {
            severity: "high",
            isDirect: true,
            via: [
              {
                title: "SSRF in axios",
                severity: "high",
                patched_versions: ">=1.6.0",
              },
            ],
            fixAvailable: true,
          },
        },
      },
    });

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "high_direct_vulnerability",
      packageName: "axios",
      severity: "high",
      direct: true,
      launchBlocking: undefined,
    });

    expect(isLaunchBlockingPackageRisk(result.risks[0]!)).toBe(true);
    expect(result.summary.launchBlockingCount).toBe(1);
  });

  test("maps high transitive vulnerability to warning", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "parent": "^1.0.0"
          }
        }`,
      },
      npmAuditJson: {
        vulnerabilities: {
          child: {
            severity: "high",
            isDirect: false,
            via: [
              {
                title: "High transitive issue",
                severity: "high",
              },
            ],
            fixAvailable: true,
          },
        },
      },
    });

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "known_vulnerability",
      packageName: "child",
      severity: "warning",
      direct: false,
    });

    expect(isLaunchBlockingPackageRisk(result.risks[0]!)).toBe(false);
  });

  test("adds breaking security fix risk when npm audit reports SemVer major fix", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "vite": "^5.0.0"
          }
        }`,
      },
      npmAuditJson: {
        vulnerabilities: {
          vite: {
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
          },
        },
      },
    });

    expect(result.risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining([
        "high_direct_vulnerability",
        "breaking_security_fix",
      ]),
    );

    expect(result.summary.breakingFixCount).toBe(1);
  });

  test("adds unfixable vulnerability risk when no automatic fix exists", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "old-package": "^1.0.0"
          }
        }`,
      },
      npmAuditJson: {
        vulnerabilities: {
          "old-package": {
            severity: "critical",
            isDirect: true,
            via: [
              {
                title: "Critical unfixable issue",
                severity: "critical",
              },
            ],
            fixAvailable: false,
          },
        },
      },
    });

    expect(result.risks.map((risk) => risk.kind)).toEqual(
      expect.arrayContaining([
        "critical_vulnerability",
        "unfixable_vulnerability",
      ]),
    );

    expect(
      result.risks.find((risk) => risk.kind === "unfixable_vulnerability"),
    ).toMatchObject({
      severity: "high",
      fixAvailable: false,
    });
  });

  test("adds low-confidence signal for security-sensitive package without audit advisory", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "jsonwebtoken": "^9.0.0"
          }
        }`,
      },
      npmAuditJson: {
        vulnerabilities: {},
      },
    });

    expect(result.risks).toHaveLength(1);
    expect(result.risks[0]).toMatchObject({
      kind: "risky_security_package",
      packageName: "jsonwebtoken",
      severity: "info",
      confidence: "low",
      direct: true,
      fixAvailable: false,
    });

    expect(result.summary.launchBlockingCount).toBe(0);
  });

  test("does not add risky package signal when audit risk already exists", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "lodash": "^4.17.20"
          }
        }`,
      },
      npmAuditJson: {
        vulnerabilities: {
          lodash: {
            severity: "high",
            isDirect: true,
            via: [
              {
                title: "Prototype Pollution in lodash",
                severity: "high",
              },
            ],
            fixAvailable: true,
          },
        },
      },
    });

    expect(result.risks.map((risk) => risk.kind)).toEqual([
      "high_direct_vulnerability",
    ]);
  });

  test("builds risks directly from advisory", () => {
    const risks = buildRisksForAdvisory(
      {
        packageName: "minimist",
        severity: "critical",
        title: "Prototype Pollution in minimist",
        range: "<1.2.6",
        patchedVersions: ">=1.2.6",
        via: ["Prototype Pollution in minimist"],
        effects: [],
        nodes: ["node_modules/minimist"],
        isDirect: true,
        fixAvailable: true,
      },
      {
        path: "package.json",
        content: `{
          "dependencies": {
            "minimist": "^1.2.5"
          }
        }`,
      },
    );

    expect(risks).toHaveLength(1);
    expect(risks[0]).toMatchObject({
      kind: "critical_vulnerability",
      packageName: "minimist",
      severity: "critical",
      direct: true,
      fixAvailable: true,
      line: 3,
    });

    expect(risks[0]?.text).toContain("Patched: >=1.2.6");
  });

  test("builds package risk summary", () => {
    const summary = buildPackageRiskSummary({
      dependencies: [
        {
          packageName: "a",
          versionRange: "^1.0.0",
          kind: "dependency",
        },
        {
          packageName: "b",
          versionRange: "^1.0.0",
          kind: "devDependency",
        },
      ],
      risks: [
        {
          kind: "critical_vulnerability",
          packageName: "a",
          severity: "critical",
          confidence: "high",
          direct: true,
          fixAvailable: true,
          breakingFix: false,
          title: "a",
          line: 1,
          text: "a",
          reason: "a",
        },
        {
          kind: "breaking_security_fix",
          packageName: "b",
          severity: "warning",
          confidence: "high",
          direct: false,
          fixAvailable: true,
          breakingFix: true,
          title: "b",
          line: 2,
          text: "b",
          reason: "b",
        },
        {
          kind: "risky_security_package",
          packageName: "c",
          severity: "info",
          confidence: "low",
          direct: true,
          fixAvailable: false,
          breakingFix: false,
          title: "c",
          line: 3,
          text: "c",
          reason: "c",
        },
      ],
    });

    expect(summary).toEqual({
      dependencyCount: 2,
      riskCount: 3,
      criticalCount: 1,
      highCount: 0,
      warningCount: 1,
      infoCount: 1,
      launchBlockingCount: 1,
      fixableCount: 2,
      breakingFixCount: 1,
    });
  });

  test("finds package line in package json", () => {
    const content = `{
      "dependencies": {
        "react": "^18.0.0",
        "lodash": "^4.17.20"
      }
    }`;

    expect(findPackageLine(content, "react")).toBe(3);
    expect(findPackageLine(content, "lodash")).toBe(4);
    expect(findPackageLine(content, "missing")).toBe(1);
  });

  test("maps audit severity for direct and transitive packages", () => {
    expect(mapAuditSeverity("critical", false)).toBe("critical");
    expect(mapAuditSeverity("critical", true)).toBe("critical");
    expect(mapAuditSeverity("high", true)).toBe("high");
    expect(mapAuditSeverity("high", false)).toBe("warning");
    expect(mapAuditSeverity("moderate", true)).toBe("warning");
    expect(mapAuditSeverity("low", true)).toBe("info");
    expect(mapAuditSeverity("info", true)).toBe("info");
  });

  test("identifies launch blocking package risks", () => {
    expect(
      isLaunchBlockingPackageRisk({
        kind: "critical_vulnerability",
        packageName: "a",
        severity: "critical",
        confidence: "high",
        direct: false,
        fixAvailable: true,
        breakingFix: false,
        title: "a",
        line: 1,
        text: "a",
        reason: "a",
      }),
    ).toBe(true);

    expect(
      isLaunchBlockingPackageRisk({
        kind: "high_direct_vulnerability",
        packageName: "b",
        severity: "high",
        confidence: "high",
        direct: true,
        fixAvailable: true,
        breakingFix: false,
        title: "b",
        line: 1,
        text: "b",
        reason: "b",
      }),
    ).toBe(true);

    expect(
      isLaunchBlockingPackageRisk({
        kind: "known_vulnerability",
        packageName: "c",
        severity: "warning",
        confidence: "high",
        direct: false,
        fixAvailable: true,
        breakingFix: false,
        title: "c",
        line: 1,
        text: "c",
        reason: "c",
      }),
    ).toBe(false);
  });

  test("handles package json without npm audit json", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "react": "^18.0.0"
          }
        }`,
      },
    });

    expect(result.dependencies).toHaveLength(1);
    expect(result.audit.advisories).toEqual([]);
    expect(result.risks).toEqual([]);
    expect(result.summary).toMatchObject({
      dependencyCount: 1,
      riskCount: 0,
      launchBlockingCount: 0,
    });
  });

  test("sorts risks by severity, directness, package, and kind", () => {
    const result = scanPackageRisks({
      manifest: {
        path: "package.json",
        content: `{
          "dependencies": {
            "alpha": "^1.0.0",
            "beta": "^1.0.0",
            "gamma": "^1.0.0"
          }
        }`,
      },
      npmAuditJson: {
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
    });

    expect(result.risks.map((risk) => risk.packageName)).toEqual([
      "alpha",
      "gamma",
      "beta",
    ]);
  });
});
