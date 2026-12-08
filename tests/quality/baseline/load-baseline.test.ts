import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, expect, test, afterEach } from "vitest";
import {
  createEmptyBaseline,
  getBaselineFindingByFingerprint,
  getBaselineFindingsByRuleId,
  getLoadedBaselineFindingCount,
  hasLoadedBaseline,
  loadBaseline,
  loadBaselineIfExists,
  normalizeBaseline,
  normalizeLoadedBaseline,
  parseBaselineSource,
  resolveBaselinePath,
  validateBaselineShape,
} from "@procli/quality/baseline/load-baseline";
import type { Baseline } from "@procli/quality/baseline/baseline.types";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-load-baseline-"));
  tempDirs.push(dir);
  return dir;
}

async function writeJsonFile(
  dir: string,
  fileName: string,
  value: unknown,
): Promise<string> {
  const filePath = join(dir, fileName);
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  return filePath;
}

function createBaselineFixture(overrides: Partial<Baseline> = {}): Baseline {
  return {
    version: "1",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    fingerprint: "baseline-fingerprint",
    metadata: {
      rootPath: "/repo/procli",
      baselinePath: ".procli/quality/baseline.json",
      generatedAt: "2026-01-02T00:00:00.000Z",
      findingCount: 2,
      fileCount: 2,
      packageManager: "npm",
    },
    findings: [
      {
        ruleId: "B-001",
        ruleName: "Oversized Component",
        severity: "warning",
        confidence: "confirmed",
        filePath: "src/components/Hero.tsx",
        line: 12,
        column: 5,
        message: "Component is too large.",
        fingerprint: "finding-1",
      },
      {
        ruleId: "E-006",
        ruleName: "Strict Mode Disabled",
        severity: "critical",
        confidence: "likely",
        filePath: "tsconfig.json",
        line: 1,
        column: 1,
        message: "TypeScript strict mode is disabled.",
        fingerprint: "finding-2",
      },
    ],
    ...overrides,
  };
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

describe("load-baseline", () => {
  test("loads a valid baseline from disk", async () => {
    const dir = await createTempDir();
    const baseline = createBaselineFixture();
    const baselinePath = await writeJsonFile(dir, "baseline.json", baseline);

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("loaded");
    expect(result.baselinePath).toBe(resolveBaselinePath(baselinePath));
    expect(result.baseline?.version).toBe("1");
    expect(result.baseline?.fingerprint).toBe("baseline-fingerprint");
    expect(result.findingCount).toBe(2);
    expect(result.fingerprint).toBe("baseline-fingerprint");
    expect(result.warnings).toEqual([]);
  });

  test("normalizes loaded baseline findings", async () => {
    const dir = await createTempDir();
    const baseline = createBaselineFixture({
      findings: [
        {
          ruleId: "B-001",
          severity: "warning",
          confidence: "confirmed",
          filePath: "./src/components/Hero.tsx",
          line: 12,
          column: 5,
          message: "Component is too large.",
          fingerprint: "finding-1",
        },
        {
          ruleId: "A-001",
          severity: "info",
          confidence: "possible",
          filePath: "./README.md",
          line: 1,
          column: 1,
          message: "Missing README details.",
          fingerprint: "finding-0",
        },
      ],
    } as Partial<Baseline>);

    const baselinePath = await writeJsonFile(dir, "baseline.json", baseline);

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(true);
    expect(result.baseline?.findings).toHaveLength(2);
    expect(result.baseline?.findings[0]?.ruleId).toBe("B-001");
    expect(result.baseline?.findings[0]?.filePath).toBe("src/components/Hero.tsx");
    expect(result.baseline?.findings[1]?.filePath).toBe("README.md");
  });

  test("returns not-found when baseline file does not exist", async () => {
    const dir = await createTempDir();
    const missingPath = join(dir, "missing-baseline.json");

    const result = await loadBaseline({
      baselinePath: missingPath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("not-found");
    expect(result.baseline).toBeUndefined();
    expect(result.findingCount).toBe(0);
    expect(result.error).toContain("ENOENT");
  });

  test("loadBaselineIfExists returns undefined for missing file", async () => {
    const dir = await createTempDir();
    const missingPath = join(dir, "missing-baseline.json");

    const result = await loadBaselineIfExists(missingPath);

    expect(result).toBeUndefined();
  });

  test("loadBaselineIfExists returns result when file exists", async () => {
    const dir = await createTempDir();
    const baselinePath = await writeJsonFile(
      dir,
      "baseline.json",
      createBaselineFixture(),
    );

    const result = await loadBaselineIfExists(baselinePath);

    expect(result?.ok).toBe(true);
    expect(result?.status).toBe("loaded");
    expect(result?.findingCount).toBe(2);
  });

  test("returns parse-error for invalid JSON", async () => {
    const dir = await createTempDir();
    const baselinePath = join(dir, "baseline.json");
    await writeFile(baselinePath, "{ invalid json", "utf8");

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toContain("Failed to parse baseline JSON");
    expect(result.findingCount).toBe(0);
  });

  test("returns parse-error for empty file by default", async () => {
    const dir = await createTempDir();
    const baselinePath = join(dir, "baseline.json");
    await writeFile(baselinePath, "   \n", "utf8");

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.error).toBe("Baseline file is empty.");
  });

  test("loads empty baseline when allowEmpty is true", async () => {
    const dir = await createTempDir();
    const baselinePath = join(dir, "baseline.json");
    await writeFile(baselinePath, "", "utf8");

    const result = await loadBaseline(
      {
        baselinePath,
        rootPath: "/repo/procli",
      },
      {
        allowEmpty: true,
      },
    );

    expect(result.ok).toBe(true);
    expect(result.status).toBe("loaded");
    expect(result.baseline?.findings).toEqual([]);
    expect(result.baseline?.metadata.rootPath).toBe("/repo/procli");
    expect(result.findingCount).toBe(0);
    expect(result.warnings).toContain(
      "Baseline file is empty. Loaded an empty baseline.",
    );
  });

  test("returns invalid-shape when parsed baseline is not an object", async () => {
    const dir = await createTempDir();
    const baselinePath = await writeJsonFile(dir, "baseline.json", []);

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("invalid-shape");
    expect(result.error).toBe("Baseline must be a JSON object.");
  });

  test("returns invalid-shape when findings is not an array", async () => {
    const dir = await createTempDir();
    const baselinePath = await writeJsonFile(dir, "baseline.json", {
      version: "1",
      metadata: {},
      findings: {},
    });

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("invalid-shape");
    expect(result.error).toBe("Baseline findings must be an array.");
  });

  test("returns invalid-shape when metadata is not an object", async () => {
    const dir = await createTempDir();
    const baselinePath = await writeJsonFile(dir, "baseline.json", {
      version: "1",
      metadata: "bad",
      findings: [],
    });

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("invalid-shape");
    expect(result.error).toBe("Baseline metadata must be an object when provided.");
  });

  test("collects warnings for weak but loadable baseline shape", async () => {
    const dir = await createTempDir();
    const baselinePath = await writeJsonFile(dir, "baseline.json", {
      metadata: {
        rootPath: "/repo/procli",
      },
      findings: [
        {
          filePath: "src/app/page.tsx",
          message: "Missing rule id and fingerprint.",
        },
      ],
    });

    const result = await loadBaseline({
      baselinePath,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("loaded");
    expect(result.warnings).toContain(
      "Baseline version is missing or not a string.",
    );
    expect(result.warnings).toContain(
      "Baseline fingerprint is missing or not a string.",
    );
    expect(result.warnings).toContain(
      "Finding at index 0 has no fingerprint.",
    );
    expect(result.warnings).toContain("Finding at index 0 has no ruleId.");
    expect(result.baseline?.findings[0]?.ruleId).toBe("unknown");
    expect(result.baseline?.findings[0]?.fingerprint).toMatch(/^[a-f0-9]{8}$/);
  });

  test("parseBaselineSource parses valid JSON", () => {
    const parsed = parseBaselineSource(
      JSON.stringify(createBaselineFixture()),
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("loaded");
    expect(parsed.value).toMatchObject({
      version: "1",
      fingerprint: "baseline-fingerprint",
    });
    expect(parsed.warnings).toEqual([]);
  });

  test("parseBaselineSource handles BOM", () => {
    const parsed = parseBaselineSource(
      `\uFEFF${JSON.stringify(createBaselineFixture())}`,
    );

    expect(parsed.ok).toBe(true);
    expect(parsed.status).toBe("loaded");
  });

  test("parseBaselineSource returns parse-error for invalid JSON", () => {
    const parsed = parseBaselineSource("{ nope");

    expect(parsed.ok).toBe(false);
    expect(parsed.status).toBe("parse-error");
    expect(parsed.error).toContain("Failed to parse baseline JSON");
  });

  test("validateBaselineShape validates strong shape", () => {
    const validation = validateBaselineShape(createBaselineFixture());

    expect(validation.ok).toBe(true);
    expect(validation.warnings).toEqual([]);
  });

  test("validateBaselineShape rejects non-object value", () => {
    const validation = validateBaselineShape(null);

    expect(validation.ok).toBe(false);
    expect(validation.error).toBe("Baseline must be a JSON object.");
  });

  test("normalizeLoadedBaseline returns baseline for valid object", () => {
    const baseline = normalizeLoadedBaseline(createBaselineFixture(), {
      baselinePath: ".procli/quality/baseline.json",
      rootPath: "/repo/procli",
    });

    expect(baseline).toBeDefined();
    expect(baseline?.metadata.rootPath).toBe("/repo/procli");
    expect(baseline?.metadata.baselinePath).toBe(".procli/quality/baseline.json");
    expect(baseline?.findings).toHaveLength(2);
  });

  test("normalizeLoadedBaseline returns undefined for invalid object", () => {
    const baseline = normalizeLoadedBaseline({
      findings: {},
    });

    expect(baseline).toBeUndefined();
  });

  test("normalizeBaseline fills missing baseline defaults", () => {
    const baseline = normalizeBaseline(
      {
        metadata: {},
        findings: [],
      } as unknown as Baseline,
      {
        rootPath: "/repo/procli",
        baselinePath: ".procli/quality/baseline.json",
      },
    );

    expect(baseline.version).toBe("1");
    expect(baseline.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(baseline.updatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(baseline.fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(baseline.metadata.rootPath).toBe("/repo/procli");
    expect(baseline.metadata.baselinePath).toBe(".procli/quality/baseline.json");
    expect(baseline.findings).toEqual([]);
  });

  test("createEmptyBaseline creates a normalized empty baseline", () => {
    const baseline = createEmptyBaseline({
      rootPath: "/repo/procli",
      baselinePath: ".procli/quality/baseline.json",
    });

    expect(baseline.version).toBe("1");
    expect(baseline.findings).toEqual([]);
    expect(baseline.metadata.rootPath).toBe("/repo/procli");
    expect(baseline.metadata.baselinePath).toBe(".procli/quality/baseline.json");
    expect(baseline.fingerprint).toMatch(/^[a-f0-9]{8}$/);
  });

  test("resolveBaselinePath resolves relative path from root", () => {
    const resolved = resolveBaselinePath(
      ".procli/quality/baseline.json",
      "/repo/procli",
    );

    expect(resolved).toBe("/repo/procli/.procli/quality/baseline.json");
  });

  test("getLoadedBaselineFindingCount uses loaded baseline when present", async () => {
    const dir = await createTempDir();
    const baselinePath = await writeJsonFile(
      dir,
      "baseline.json",
      createBaselineFixture(),
    );

    const result = await loadBaseline({
      baselinePath,
    });

    expect(getLoadedBaselineFindingCount(result)).toBe(2);
    expect(hasLoadedBaseline(result)).toBe(true);
  });

  test("getLoadedBaselineFindingCount falls back to result count", () => {
    expect(
      getLoadedBaselineFindingCount({
        ok: false,
        status: "not-found",
        baselinePath: "missing.json",
        findingCount: 7,
        warnings: [],
      }),
    ).toBe(7);
  });

  test("finds baseline findings by rule id", () => {
    const baseline = createBaselineFixture();

    const findings = getBaselineFindingsByRuleId(baseline, "B-001");

    expect(findings).toHaveLength(1);
    expect(findings[0]?.fingerprint).toBe("finding-1");
  });

  test("finds baseline finding by fingerprint", () => {
    const baseline = createBaselineFixture();

    const finding = getBaselineFindingByFingerprint(baseline, "finding-2");

    expect(finding?.ruleId).toBe("E-006");
    expect(finding?.severity).toBe("critical");
  });
});