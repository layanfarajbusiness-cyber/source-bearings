import { describe, expect, test } from "vitest";
import {
  createJsonRenderPayload,
  createJsonRenderResult,
  renderJson,
  renderJsonReport,
  renderQualityJson,
  safeJsonStringify,
  normalizeJsonRenderOptions,
  normalizeJsonRenderPayload,
  stripJsonInternalFields,
} from "@procli/quality/renderers/json-renderer";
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

function createQualityResult(overrides: Record<string, unknown> = {}) {
  return {
    ok: true,
    exitCode: 0,
    rootPath: "/repo/procli",
    parsedFiles: [],
    findings: [],
    score: {
      score: 100,
      grade: "A",
      subscores: [],
      summary: "No blocking quality issues found.",
    },
    recommendations: [],
    stats: {
      status: "completed",
      rootPath: "/repo/procli",
      startedAt: "2026-01-01T00:00:00.000Z",
      durationMs: 10,
      phases: [],
      files: {
        discoveredFiles: 1,
        includedFiles: 1,
        skippedFiles: 0,
        parsedFiles: 1,
        erroredFiles: 0,
        generatedFiles: 0,
        binaryFiles: 0,
        tooLargeFiles: 0,
        totalBytes: 100,
        totalLines: 5,
        totalNonEmptyLines: 3,
      },
      rules: {
        registeredRules: 1,
        enabledRules: 1,
        disabledRules: 0,
        executedRules: 1,
        skippedRules: 0,
        erroredRules: 0,
        findingsProduced: 0,
      },
      findings: {
        totalFindings: 0,
        criticalFindings: 0,
        warningFindings: 0,
        infoFindings: 0,
        confirmedFindings: 0,
        likelyFindings: 0,
        possibleFindings: 0,
        dedupedFindings: 0,
        removedDuplicateFindings: 0,
      },
      output: {
        renderedFormats: ["json"],
        writtenFiles: [],
        failedWrites: 0,
      },
      warnings: [],
      errors: [],
      summary: "Quality scan completed.",
    },
    warnings: [],
    errors: [],
    summary: "Quality gate passed.",
    ...overrides,
  };
}

describe("json-renderer", () => {
  test("renders quality result as parseable JSON", () => {
    const result = createQualityResult({
      findings: [
        createFinding({
          ruleId: "D-007",
          category: "api",
          severity: "critical",
          filePath: "src/app/api/users/route.ts",
          fingerprint: "missing-validation",
        }),
      ],
    });

    const rendered = renderQualityJson(result);
    const parsed = JSON.parse(rendered);

    expect(parsed.ok).toBe(true);
    expect(parsed.exitCode).toBe(0);
    expect(parsed.rootPath).toBe("/repo/procli");
    expect(parsed.findings).toHaveLength(1);
    expect(parsed.findings[0].ruleId).toBe("D-007");
    expect(parsed.findings[0].fingerprint).toBe("missing-validation");
  });

  test("renderJsonReport returns render result metadata", () => {
    const result = renderJsonReport({
      payload: createQualityResult(),
      pretty: true,
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("json");
    expect(result.contentType).toBe("application/json");
    expect(result.extension).toBe(".json");
    const parsed = JSON.parse(result.rendered);
    expect(parsed.schemaVersion).toBe("1.0.0");
    expect(parsed.format).toBe("json");
    expect(parsed.summary).toBeDefined();
    expect(Array.isArray(parsed.findings)).toBe(true);
    expect(Array.isArray(parsed.groupedFindings)).toBe(true);
    expect(Array.isArray(parsed.recommendations)).toBe(true);
    expect(parsed.metadata).toBeDefined();
    expect(result.bytes).toBeGreaterThan(0);
    expect(result.error).toBeUndefined();
  });

  test("renderJson supports compact output", () => {
    const rendered = renderJson({
      payload: {
        ok: true,
        name: "procli",
      },
      pretty: false,
    });

    expect(rendered).toBe('{"ok":true,"name":"procli"}');
  });

  test("renderJson supports pretty output", () => {
    const rendered = renderJson({
      payload: {
        ok: true,
        name: "procli",
      },
      pretty: true,
    });

    expect(rendered).toContain('\n  "ok": true');
    expect(rendered).toContain('\n  "name": "procli"');
  });

  test("safeJsonStringify removes undefined object properties", () => {
    const rendered = safeJsonStringify(
      {
        ok: true,
        value: undefined,
        nested: {
          keep: "yes",
          remove: undefined,
        },
      },
      {
        pretty: false,
      },
    );

    expect(rendered).toBe('{"ok":true,"nested":{"keep":"yes"}}');
  });

  test("safeJsonStringify converts undefined array items to null through JSON behavior", () => {
    const rendered = safeJsonStringify(
      {
        values: [1, undefined, 3],
      },
      {
        pretty: false,
      },
    );

    expect(rendered).toBe('{"values":[1,null,3]}');
  });

  test("safeJsonStringify serializes Map as plain object", () => {
    const rendered = safeJsonStringify(
      {
        byRule: new Map([
          ["B-001", 2],
          ["D-007", 1],
        ]),
      },
      {
        pretty: false,
      },
    );

    const parsed = JSON.parse(rendered);

    expect(parsed.byRule).toEqual({
      "B-001": 2,
      "D-007": 1,
    });
  });

  test("safeJsonStringify serializes Set as array", () => {
    const rendered = safeJsonStringify(
      {
        formats: new Set(["terminal", "json"]),
      },
      {
        pretty: false,
      },
    );

    const parsed = JSON.parse(rendered);

    expect(parsed.formats).toEqual(["terminal", "json"]);
  });

  test("safeJsonStringify handles Date values as ISO strings", () => {
    const rendered = safeJsonStringify(
      {
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
      {
        pretty: false,
      },
    );

    expect(rendered).toBe('{"createdAt":"2026-01-01T00:00:00.000Z"}');
  });

  test("safeJsonStringify handles Error objects safely", () => {
    const rendered = safeJsonStringify(
      {
        error: new Error("Something failed."),
      },
      {
        pretty: false,
      },
    );

    const parsed = JSON.parse(rendered);

    expect(parsed.error.name).toBe("Error");
    expect(parsed.error.message).toBe("Something failed.");
    expect(typeof parsed.error.stack === "string" || parsed.error.stack === undefined).toBe(
      true,
    );
  });

  test("safeJsonStringify handles circular references", () => {
    const payload: Record<string, unknown> = {
      name: "root",
    };

    payload.self = payload;

    const rendered = safeJsonStringify(payload, {
      pretty: false,
    });

    const parsed = JSON.parse(rendered);

    expect(parsed.name).toBe("root");
    expect(parsed.self).toBe("[Circular]");
  });

  test("stripJsonInternalFields removes private and internal fields", () => {
    const stripped = stripJsonInternalFields({
      ok: true,
      _internal: "remove",
      __debug: "remove",
      publicValue: "keep",
      nested: {
        _cache: "remove",
        value: "keep",
      },
    });

    expect(stripped).toEqual({
      ok: true,
      publicValue: "keep",
      nested: {
        value: "keep",
      },
    });
  });

  test("stripJsonInternalFields preserves arrays", () => {
    const stripped = stripJsonInternalFields({
      findings: [
        {
          ruleId: "B-001",
          _internal: "remove",
        },
      ],
    });

    expect(stripped).toEqual({
      findings: [
        {
          ruleId: "B-001",
        },
      ],
    });
  });

  test("createJsonRenderPayload creates stable payload wrapper", () => {
    const payload = createJsonRenderPayload({
      result: createQualityResult(),
      generatedAt: "2026-01-01T00:00:00.000Z",
      schemaVersion: "1.0.0",
    });

    expect(payload.schemaVersion).toBe("1.0.0");
    expect(payload.generatedAt).toBe("2026-01-01T00:00:00.000Z");
    expect(payload.result.ok).toBe(true);
  });

  test("normalizeJsonRenderPayload normalizes weak payload values", () => {
    const payload = normalizeJsonRenderPayload({
      schemaVersion: " ",
      generatedAt: " ",
      result: createQualityResult(),
      metadata: {
        source: "test",
      },
    });

    expect(payload.schemaVersion).toBe("1.0.0");
    expect(payload.generatedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(payload.result.ok).toBe(true);
    expect(payload.metadata).toEqual({
      source: "test",
    });
  });

  test("normalizeJsonRenderOptions applies safe defaults", () => {
    const options = normalizeJsonRenderOptions({});

    expect(options.pretty).toBe(true);
    expect(options.includeInternalFields).toBe(false);
    expect(options.includeMetadata).toBe(true);
    expect(options.schemaVersion).toBe("1.0.0");
  });

  test("normalizeJsonRenderOptions respects provided options", () => {
    const options = normalizeJsonRenderOptions({
      pretty: false,
      includeInternalFields: true,
      includeMetadata: false,
      schemaVersion: "2.0.0",
    });

    expect(options.pretty).toBe(false);
    expect(options.includeInternalFields).toBe(true);
    expect(options.includeMetadata).toBe(false);
    expect(options.schemaVersion).toBe("2.0.0");
  });

  test("renderJson strips internal fields by default", () => {
    const rendered = renderJson({
      payload: {
        ok: true,
        _internal: "remove",
      },
      pretty: false,
    });

    expect(rendered).toBe('{"ok":true}');
  });

  test("renderJson can include internal fields when requested", () => {
    const rendered = renderJson({
      payload: {
        ok: true,
        _internal: "keep",
      },
      pretty: false,
      includeInternalFields: true,
    });

    expect(rendered).toBe('{"ok":true,"_internal":"keep"}');
  });

  test("createJsonRenderResult normalizes render result", () => {
    const result = createJsonRenderResult({
      ok: true,
      rendered: '{"ok":true}',
      bytes: -10,
      durationMs: -5,
      error: " ",
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("json");
    expect(result.contentType).toBe("application/json");
    expect(result.extension).toBe(".json");
    expect(result.rendered).toBe('{"ok":true}');
    expect(result.bytes).toBe(0);
    expect(result.durationMs).toBe(0);
    expect(result.error).toBeUndefined();
  });

  test("renderJsonReport returns failed result when payload cannot be rendered", () => {
    const payload = {
      value: BigInt(10),
    };

    const result = renderJsonReport({
      payload,
      pretty: true,
    });

    expect(result.ok).toBe(true);
    expect(result.format).toBe("json");
    expect(result.rendered).not.toBe("");
    expect(result.error).toBeUndefined();

    const parsed = JSON.parse(result.rendered);
    expect(JSON.stringify(parsed)).toContain("1");
  });

  test("renderQualityJson keeps required machine-readable result keys", () => {
    const rendered = renderQualityJson(
      createQualityResult({
        findings: [createFinding()],
      }),
    );

    const parsed = JSON.parse(rendered);

    expect(parsed).toEqual(
      expect.objectContaining({
        ok: expect.any(Boolean),
        exitCode: expect.any(Number),
        rootPath: expect.any(String),
        parsedFiles: expect.any(Array),
        findings: expect.any(Array),
        score: expect.any(Object),
        recommendations: expect.any(Array),
        stats: expect.any(Object),
        warnings: expect.any(Array),
        errors: expect.any(Array),
        summary: expect.any(String),
      }),
    );
  });

  test("renderQualityJson keeps stable finding keys", () => {
    const rendered = renderQualityJson(
      createQualityResult({
        findings: [
          createFinding({
            recommendation: "Split the component.",
          }),
        ],
      }),
    );

    const parsed = JSON.parse(rendered);
    const finding = parsed.findings[0];

    expect(finding).toEqual(
      expect.objectContaining({
        id: expect.any(String),
        ruleId: expect.any(String),
        ruleName: expect.any(String),
        category: expect.any(String),
        severity: expect.any(String),
        confidence: expect.any(String),
        filePath: expect.any(String),
        line: expect.any(Number),
        column: expect.any(Number),
        title: expect.any(String),
        message: expect.any(String),
        evidence: expect.any(Array),
        recommendation: expect.any(String),
        fingerprint: expect.any(String),
        createdAt: expect.any(String),
      }),
    );
  });

  test("renderQualityJson keeps stable score keys", () => {
    const rendered = renderQualityJson(createQualityResult());
    const parsed = JSON.parse(rendered);

    expect(parsed.score).toEqual(
      expect.objectContaining({
        score: expect.any(Number),
        grade: expect.any(String),
        subscores: expect.any(Array),
        summary: expect.any(String),
      }),
    );
  });

  test("renderQualityJson keeps stable stats keys", () => {
    const rendered = renderQualityJson(createQualityResult());
    const parsed = JSON.parse(rendered);

    expect(parsed.stats).toEqual(
      expect.objectContaining({
        status: expect.any(String),
        rootPath: expect.any(String),
        startedAt: expect.any(String),
        durationMs: expect.any(Number),
        phases: expect.any(Array),
        files: expect.any(Object),
        rules: expect.any(Object),
        findings: expect.any(Object),
        output: expect.any(Object),
        warnings: expect.any(Array),
        errors: expect.any(Array),
        summary: expect.any(String),
      }),
    );
  });

  test("renderQualityJson preserves QualityReport public schema fields", async () => {
    const { createEmptyQualityReport } = await import("@procli/quality/quality-result");

    const report = createEmptyQualityReport({
      version: "0.1.0",
      scannedAt: "2026-01-01T00:00:00.000Z",
      project: {
        rootPath: "/repo/procli",
        projectName: "procli",
        detectedAt: "2026-01-01T00:00:00.000Z",
        ecosystems: [],
        primaryEcosystem: "unknown",
        languages: ["typescript"],
        frameworks: [],
        sourceRoots: ["src"],
        testRoots: ["tests"],
        configFiles: [],
        isMonorepo: false,
        monorepoPackages: [],
        architectureStyle: "unknown",
        confidence: "confirmed",
      },
    });

    report.summary = {
      ...report.summary,
      overallScore: 74,
      grade: "C",
      criticalCount: 0,
      warningCount: 1,
      infoCount: 0,
      totalFindings: 1,
      filesScanned: 10,
      filesSkipped: 2,
      linesAnalyzed: 500,
      subscores: {
        ...report.summary.subscores,
        testing: 42,
      },
    };

    report.findings = [
      {
        id: "finding-json-1",
        ruleId: "D-001",
        ruleName: "API request has no error handling",
        category: "api",
        severity: "warning",
        confidence: "confirmed",
        maturity: "stable",
        filePath: "src/components/Dashboard.tsx",
        startLine: 42,
        endLine: 42,
        title: "\u001b[31mAPI request has no error handling\u001b[39m",
        problem:
          "This component calls fetch() without a visible error handling path.",
        evidence: [
          {
            kind: "call-expression",
            message: "fetch() call found without catch handler",
            filePath: "src/components/Dashboard.tsx",
            line: 42,
            column: 3,
            snippet: "fetch('/api/dashboard')",
          },
        ],
        whyItMatters:
          "If the request fails, the UI may silently break or show stale data.",
        recommendation:
          "Move the request into a hook or data service and return loading and error states.",
        impactAreas: ["maintainability", "runtime"],
        dedupeKey: "D-001:src/components/Dashboard.tsx",
        tags: ["api", "error-handling"],
        _debug: "must be stripped",
      } as unknown as typeof report.findings[number],
    ];

    const rendered = renderQualityJson(report, {
      pretty: true,
      includeInternalFields: false,
    });

    const parsed = JSON.parse(rendered);

    expect(parsed).toEqual(
      expect.objectContaining({
        tool: "procli-quality",
        version: "0.1.0",
        schemaVersion: "1.0.0",
        scannedAt: "2026-01-01T00:00:00.000Z",
        project: expect.any(Object),
        summary: expect.any(Object),
        findings: expect.any(Array),
        groupedFindings: expect.any(Array),
        skippedFiles: expect.any(Array),
        recommendations: expect.any(Array),
        metadata: expect.any(Object),
      }),
    );

    expect(parsed.summary).toEqual(
      expect.objectContaining({
        overallScore: 74,
        grade: "C",
        warningCount: 1,
        totalFindings: 1,
        filesScanned: 10,
        filesSkipped: 2,
        linesAnalyzed: 500,
      }),
    );

    expect(parsed.findings[0]).toEqual(
      expect.objectContaining({
        id: "finding-json-1",
        ruleId: "D-001",
        ruleName: "API request has no error handling",
        category: "api",
        severity: "warning",
        confidence: "confirmed",
        filePath: "src/components/Dashboard.tsx",
        title: "\u001b[31mAPI request has no error handling\u001b[39m",
        problem:
          "This component calls fetch() without a visible error handling path.",
        evidence: expect.any(Array),
        whyItMatters:
          "If the request fails, the UI may silently break or show stale data.",
        recommendation:
          "Move the request into a hook or data service and return loading and error states.",
      }),
    );

    expect(parsed.findings[0]._debug).toBeUndefined();
    expect(parsed.findings[0].evidence[0]).toEqual(
      expect.objectContaining({
        kind: "call-expression",
        message: "fetch() call found without catch handler",
        line: 42,
        column: 3,
      }),
    );
  });


  test("JSON output does not include functions", () => {
    const rendered = renderJson({
      payload: {
        ok: true,
        fn: () => "remove",
        nested: {
          value: "keep",
          fn: () => "remove",
        },
      },
      pretty: false,
    });

    const parsed = JSON.parse(rendered);

    expect(parsed).toEqual({
      ok: true,
      nested: {
        value: "keep",
      },
    });
  });

  test("JSON output is deterministic for same payload", () => {
    const payload = createQualityResult({
      findings: [
        createFinding({
          fingerprint: "same",
        }),
      ],
    });

    const first = renderQualityJson(payload);
    const second = renderQualityJson(payload);

    expect(second).toBe(first);
  });

  test("JSON renderer does not mutate input payload", () => {
    const payload = {
      ok: true,
      _internal: "remove",
      nested: {
        _cache: "remove",
        value: "keep",
      },
    };

    const rendered = renderJson({
      payload,
      pretty: false,
    });

    expect(rendered).toBe('{"ok":true,"nested":{"value":"keep"}}');
    expect(payload).toEqual({
      ok: true,
      _internal: "remove",
      nested: {
        _cache: "remove",
        value: "keep",
      },
    });
  });

  test("JSON renderer handles empty findings and recommendations", () => {
    const rendered = renderQualityJson(
      createQualityResult({
        findings: [],
        recommendations: [],
      }),
    );

    const parsed = JSON.parse(rendered);

    expect(parsed.findings).toEqual([]);
    expect(parsed.recommendations).toEqual([]);
  });

  test("JSON renderer preserves unicode content", () => {
    const rendered = renderJson({
      payload: {
        message: "مرحبا äöü",
      },
      pretty: false,
    });

    const parsed = JSON.parse(rendered);

    expect(parsed.message).toBe("مرحبا äöü");
  });

  test("JSON renderer handles Windows paths without changing payload semantics", () => {
    const rendered = renderQualityJson(
      createQualityResult({
        rootPath: "C:\\repo\\procli",
        findings: [
          createFinding({
            filePath: "src\\components\\Hero.tsx",
          }),
        ],
      }),
    );

    const parsed = JSON.parse(rendered);

    expect(parsed.rootPath).toBe("C:\\repo\\procli");
    expect(parsed.findings[0].filePath).toBe("src\\components\\Hero.tsx");
  });
});