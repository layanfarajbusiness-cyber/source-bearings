import { mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import {
  createBaseline,
  createBaselineFromFindings,
  summarizeBaseline,
} from "@procli/quality/baseline/create-baseline";
import {
  compareBaseline,
  compareBaselineFindings,
  getBaselineComparisonSummary,
  hasNewBaselineFindings,
  hasResolvedBaselineFindings,
  isBaselineRegression,
} from "@procli/quality/baseline/compare-baseline";
import {
  getBaselineFindingByFingerprint,
  getBaselineFindingsByRuleId,
  hasLoadedBaseline,
  loadBaseline,
} from "@procli/quality/baseline/load-baseline";
import {
  createProjectFingerprint,
  createProjectFingerprintValue,
} from "@procli/quality/baseline/project-fingerprint";
import {
  writeBaseline,
  writeBaselineFile,
  writeBaselineIfChanged,
} from "@procli/quality/baseline/write-baseline";
import type { Baseline } from "@procli/quality/baseline/baseline.types";
import type { FileContext } from "@procli/quality/context/file-context";
import type { Finding } from "@procli/quality/findings/finding.types";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-baseline-flow-"));
  tempDirs.push(dir);
  return dir;
}

async function ensureDir(path: string): Promise<void> {
  await mkdir(path, {
    recursive: true,
  });
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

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
      overrides.recommendation ?? "Split the component into smaller parts.",
    fingerprint: overrides.fingerprint ?? "finding-fingerprint-1",
    createdAt: overrides.createdAt ?? "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Finding;
}

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    absolutePath:
      overrides.absolutePath ?? "/repo/procli/src/components/Hero.tsx",
    relativePath: overrides.relativePath ?? "src/components/Hero.tsx",
    extension: overrides.extension ?? ".tsx",
    status: overrides.status ?? "ready",
    source: overrides.source ?? "export function Hero() { return <div />; }",
    content: overrides.content ?? "export function Hero() { return <div />; }",
    classification: overrides.classification ?? {
      role: "component",
      roles: ["component"],
      layer: "components",
      runtime: "client",
      language: "typescript-react",
      reasons: ["component file"],
    },
    metrics: overrides.metrics ?? {
      sizeBytes: 42,
      lineCount: 1,
      nonEmptyLineCount: 1,
      importCount: 0,
      exportCount: 1,
      functionCount: 1,
      componentCount: 1,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isIgnored: overrides.isIgnored ?? false,
    isGenerated: overrides.isGenerated ?? false,
    isTestFile: overrides.isTestFile ?? false,
    isClientFile: overrides.isClientFile ?? true,
    isServerFile: overrides.isServerFile ?? false,
    isRouteFile: overrides.isRouteFile ?? false,
    isApiFile: overrides.isApiFile ?? false,
    isConfigFile: overrides.isConfigFile ?? false,
    isEmpty: overrides.isEmpty ?? false,
    errors: overrides.errors ?? [],
    warnings: overrides.warnings ?? [],
    metadata: overrides.metadata ?? {},
    ...overrides,
  } as FileContext;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) =>
      rm(dir, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe("baseline flow", () => {
  test("creates, writes, loads, and compares a baseline end-to-end", async () => {
    const rootPath = await createTempDir();
    const baselinePath = join(rootPath, ".procli/quality/baseline.json");
    await ensureDir(join(rootPath, ".procli/quality"));

    const originalFindings = [
      createFinding({
        ruleId: "B-001",
        ruleName: "Oversized Component",
        severity: "warning",
        filePath: "src/components/Hero.tsx",
        fingerprint: "hero-large",
      }),
      createFinding({
        ruleId: "D-007",
        ruleName: "Missing Schema Validation",
        category: "api",
        severity: "critical",
        filePath: "src/app/api/users/route.ts",
        line: 20,
        column: 3,
        fingerprint: "missing-validation",
      }),
    ];

    const createResult = createBaseline({
      rootPath,
      findings: originalFindings,
      command: "procli quality --baseline",
      baselinePath,
      packageManager: "npm",
      configPath: "procli.quality.json",
    });

    expect(createResult.findingCount).toBe(2);
    expect(createResult.criticalFindings).toBe(1);
    expect(createResult.warningFindings).toBe(1);
    expect(createResult.baseline.findings).toHaveLength(2);

    const writeResult = await writeBaseline({
      baseline: createResult.baseline,
      baselinePath,
      pretty: true,
    });

    expect(writeResult.ok).toBe(true);
    expect(writeResult.status).toBe("written");
    expect(writeResult.baselinePath).toBe(normalizePath(baselinePath));
    expect(writeResult.bytesWritten).toBeGreaterThan(0);

    const loaded = await loadBaseline({
      baselinePath,
    });

    expect(loaded.ok).toBe(true);
    expect(loaded.status).toBe("loaded");
    expect(hasLoadedBaseline(loaded)).toBe(true);
    expect(loaded.findingCount).toBe(2);
    expect(loaded.baseline?.fingerprint).toBe(createResult.baseline.fingerprint);

    const routeFinding = getBaselineFindingsByRuleId(
      loaded.baseline!,
      "D-007",
    )[0];

    expect(routeFinding?.filePath).toBe("src/app/api/users/route.ts");
    expect(
      getBaselineFindingByFingerprint(loaded.baseline!, "hero-large")?.ruleId,
    ).toBe("B-001");

    const currentFindings = [
      createFinding({
        ruleId: "B-001",
        ruleName: "Oversized Component",
        severity: "warning",
        filePath: "src/components/Hero.tsx",
        fingerprint: "hero-large",
      }),
      createFinding({
        ruleId: "E-006",
        ruleName: "Strict Mode Disabled",
        category: "typescript",
        severity: "critical",
        filePath: "tsconfig.json",
        line: 1,
        column: 1,
        fingerprint: "strict-disabled",
      }),
    ];

    const currentBaseline = createBaselineFromFindings(currentFindings, {
      rootPath,
      baselinePath,
    });

    const comparison = compareBaseline(loaded.baseline!, currentBaseline);

    expect(comparison.newFindings).toHaveLength(1);
    expect(comparison.resolvedFindings).toHaveLength(1);
    expect(comparison.unchangedFindings).toHaveLength(1);
    expect(comparison.newFindings[0]?.fingerprint).toBe("strict-disabled");
    expect(comparison.resolvedFindings[0]?.fingerprint).toBe(
      "missing-validation",
    );

    expect(hasNewBaselineFindings(comparison)).toBe(true);
    expect(hasResolvedBaselineFindings(comparison)).toBe(true);
    expect(isBaselineRegression(comparison)).toBe(true);

    const summary = getBaselineComparisonSummary(comparison);

    expect(summary.previousFindingCount).toBe(2);
    expect(summary.currentFindingCount).toBe(2);
    expect(summary.newFindings).toBe(1);
    expect(summary.resolvedFindings).toBe(1);
    expect(summary.unchangedFindings).toBe(1);
    expect(summary.hasRegression).toBe(true);
  });

  test("keeps baseline fingerprints stable across write and reload", async () => {
    const rootPath = await createTempDir();
    const baselinePath = join(rootPath, ".procli/quality/baseline.json");
    await ensureDir(join(rootPath, ".procli/quality"));

    const findings = [
      createFinding({
        ruleId: "A-001",
        ruleName: "Missing README",
        category: "structure",
        severity: "info",
        filePath: "README.md",
        line: 1,
        column: 1,
        fingerprint: "missing-readme",
      }),
    ];

    const firstBaseline = createBaselineFromFindings(findings, {
      rootPath,
      baselinePath,
      packageManager: "pnpm",
    });

    await writeBaselineFile(baselinePath, firstBaseline, {
      pretty: true,
    });

    const loaded = await loadBaseline({
      baselinePath,
    });

    expect(loaded.ok).toBe(true);
    expect(loaded.baseline?.fingerprint).toBe(firstBaseline.fingerprint);
    expect(loaded.baseline?.findings[0]?.fingerprint).toBe("missing-readme");

    const secondBaseline = createBaselineFromFindings(findings, {
      rootPath,
      baselinePath,
      packageManager: "pnpm",
    });

    expect(secondBaseline.fingerprint).toBe(firstBaseline.fingerprint);
    expect(summarizeBaseline(secondBaseline)).toEqual(
      summarizeBaseline(firstBaseline),
    );
  });

  test("writeBaselineIfChanged skips writing when baseline content did not change", async () => {
    const rootPath = await createTempDir();
    const baselinePath = join(rootPath, ".procli/quality/baseline.json");
    await ensureDir(join(rootPath, ".procli/quality"));

    const baseline = createBaselineFromFindings(
      [
        createFinding({
          fingerprint: "same-finding",
        }),
      ],
      {
        rootPath,
        baselinePath,
      },
    );

    const firstWrite = await writeBaselineIfChanged({
      baseline,
      baselinePath,
      pretty: true,
    });

    const firstSource = await readFile(baselinePath, "utf8");

    const secondWrite = await writeBaselineIfChanged({
      baseline,
      baselinePath,
      pretty: true,
    });

    const secondSource = await readFile(baselinePath, "utf8");

    expect(firstWrite.ok).toBe(true);
    expect(firstWrite.status).toBe("written");
    expect(secondWrite.ok).toBe(true);
    expect(secondWrite.status).toBe("unchanged");
    expect(secondSource).toBe(firstSource);
  });

  test("writeBaselineIfChanged writes again when findings change", async () => {
    const rootPath = await createTempDir();
    const baselinePath = join(rootPath, ".procli/quality/baseline.json");
    await ensureDir(join(rootPath, ".procli/quality"));

    const firstBaseline = createBaselineFromFindings(
      [
        createFinding({
          ruleId: "B-001",
          fingerprint: "first",
        }),
      ],
      {
        rootPath,
        baselinePath,
      },
    );

    const secondBaseline = createBaselineFromFindings(
      [
        createFinding({
          ruleId: "B-001",
          fingerprint: "first",
        }),
        createFinding({
          ruleId: "D-007",
          category: "api",
          severity: "critical",
          filePath: "src/app/api/users/route.ts",
          fingerprint: "second",
        }),
      ],
      {
        rootPath,
        baselinePath,
      },
    );

    await writeBaselineIfChanged({
      baseline: firstBaseline,
      baselinePath,
      pretty: true,
    });

    const result = await writeBaselineIfChanged({
      baseline: secondBaseline,
      baselinePath,
      pretty: true,
    });

    const loaded = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("written");
    expect(loaded.ok).toBe(true);
    expect(loaded.findingCount).toBe(2);
    expect(loaded.baseline?.fingerprint).toBe(secondBaseline.fingerprint);
  });

  test("compares baseline findings without requiring full baseline objects", () => {
    const previous = createBaselineFromFindings([
      createFinding({
        ruleId: "A-001",
        severity: "info",
        fingerprint: "resolved",
      }),
      createFinding({
        ruleId: "B-001",
        severity: "warning",
        fingerprint: "unchanged",
      }),
    ]);

    const current = createBaselineFromFindings([
      createFinding({
        ruleId: "B-001",
        severity: "warning",
        fingerprint: "unchanged",
      }),
      createFinding({
        ruleId: "E-006",
        category: "typescript",
        severity: "critical",
        filePath: "tsconfig.json",
        fingerprint: "new",
      }),
    ]);

    const comparison = compareBaselineFindings(
      previous.findings,
      current.findings,
    );

    expect(comparison.summary.previousFindingCount).toBe(2);
    expect(comparison.summary.currentFindingCount).toBe(2);
    expect(comparison.summary.resolvedFindings).toBe(1);
    expect(comparison.summary.newFindings).toBe(1);
    expect(comparison.summary.unchangedFindings).toBe(1);
    expect(comparison.summary.hasRegression).toBe(true);
  });

  test("connects project fingerprint to baseline metadata", () => {
    const files = [
      createFileContext({
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <section />; }",
      }),
      createFileContext({
        filePath: "src/app/api/users/route.ts",
        source: "export async function GET() { return Response.json([]); }",
        classification: {
          role: "route_handler",
          roles: ["route_handler", "api_route"],
          layer: "app",
          runtime: "server",
          language: "typescript",
          reasons: ["route handler"],
        },
        isClientFile: false,
        isServerFile: true,
        isRouteFile: true,
        isApiFile: true,
      }),
    ];

    const findings = [
      createFinding({
        ruleId: "B-001",
        fingerprint: "hero-large",
      }),
      createFinding({
        ruleId: "D-007",
        category: "api",
        severity: "critical",
        filePath: "src/app/api/users/route.ts",
        fingerprint: "missing-validation",
      }),
    ];

    const projectFingerprint = createProjectFingerprint({
      rootPath: "/repo/procli",
      files,
      findings,
      packageManager: "npm",
      lockfileHash: "lock-hash",
      configHash: "config-hash",
    });

    const baselineResult = createBaseline({
      rootPath: "/repo/procli",
      findings,
      packageManager: "npm",
      metadata: {
        projectFingerprint: projectFingerprint.fingerprint,
        lockfileHash: projectFingerprint.lockfileHash,
        configHash: projectFingerprint.configHash,
      },
    });

    expect(projectFingerprint.fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(baselineResult.baseline.metadata.projectFingerprint).toBe(
      projectFingerprint.fingerprint,
    );
    expect(baselineResult.baseline.metadata.lockfileHash).toBe("lock-hash");
    expect(baselineResult.baseline.metadata.configHash).toBe("config-hash");

    expect(
      createProjectFingerprintValue({
        rootPath: "/repo/procli",
        files,
        findings,
        packageManager: "npm",
        lockfileHash: "lock-hash",
        configHash: "config-hash",
      }),
    ).toBe(projectFingerprint.fingerprint);
  });

  test("loaded baseline can be compared against empty current baseline", async () => {
    const rootPath = await createTempDir();
    const baselinePath = join(rootPath, ".procli/quality/baseline.json");
    await ensureDir(join(rootPath, ".procli/quality"));

    const previousBaseline: Baseline = createBaselineFromFindings(
      [
        createFinding({
          ruleId: "B-001",
          fingerprint: "resolved-1",
        }),
        createFinding({
          ruleId: "D-007",
          severity: "critical",
          category: "api",
          filePath: "src/app/api/users/route.ts",
          fingerprint: "resolved-2",
        }),
      ],
      {
        rootPath,
        baselinePath,
      },
    );

    await writeBaselineFile(baselinePath, previousBaseline);

    const loaded = await loadBaseline({
      baselinePath,
    });

    const currentBaseline = createBaselineFromFindings([], {
      rootPath,
      baselinePath,
    });

    const comparison = compareBaseline(loaded.baseline!, currentBaseline);

    expect(comparison.newFindings).toEqual([]);
    expect(comparison.unchangedFindings).toEqual([]);
    expect(comparison.resolvedFindings).toHaveLength(2);
    expect(comparison.summary.hasRegression).toBe(false);
    expect(hasNewBaselineFindings(comparison)).toBe(false);
    expect(hasResolvedBaselineFindings(comparison)).toBe(true);
    expect(isBaselineRegression(comparison)).toBe(false);
  });
});