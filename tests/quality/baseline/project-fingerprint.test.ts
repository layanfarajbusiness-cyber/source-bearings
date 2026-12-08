import { describe, expect, test } from "vitest";
import {
  buildProjectFingerprintSummary,
  compareProjectFingerprints,
  createFilesFingerprint,
  createFindingsFingerprint,
  createManifestFingerprint,
  createProjectFingerprint,
  createProjectFingerprintValue,
  getFingerprintValue,
} from "@procli/quality/baseline/project-fingerprint";
import type { FileContext } from "@procli/quality/context/file-context";
import type {
  FileManifest,
  FileManifestEntry,
} from "@procli/quality/discovery/file-manifest.types";
import type { Finding } from "@procli/quality/findings/finding.types";

const PAGE_TEST_SOURCE = "test('page', () => " + "{});";

function createFinding(overrides: Partial<Finding> = {}): Finding {
  return {
    id: overrides.id ?? "B-001",
    ruleId: overrides.ruleId ?? "B-001",
    ruleName: overrides.ruleName ?? "Oversized Component",
    category: overrides.category ?? "ui",
    severity: overrides.severity ?? "warning",
    confidence: overrides.confidence ?? "confirmed",
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    line: overrides.line ?? 12,
    column: overrides.column ?? 5,
    message: overrides.message ?? "Component is too large.",
    fingerprint: overrides.fingerprint ?? "finding-fingerprint-1",
    evidence: overrides.evidence ?? [],
    recommendation: overrides.recommendation,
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

function createManifestEntry(
  overrides: Partial<FileManifestEntry> = {},
): FileManifestEntry {
  return {
    filePath: overrides.filePath ?? "src/components/Hero.tsx",
    absolutePath:
      overrides.absolutePath ?? "/repo/procli/src/components/Hero.tsx",
    relativePath: overrides.relativePath ?? "src/components/Hero.tsx",
    extension: overrides.extension ?? ".tsx",
    status: overrides.status ?? "included",
    sizeBytes: overrides.sizeBytes ?? 42,
    lineCount: overrides.lineCount ?? 1,
    nonEmptyLineCount: overrides.nonEmptyLineCount ?? 1,
    isIgnored: overrides.isIgnored ?? false,
    isGenerated: overrides.isGenerated ?? false,
    isBinary: overrides.isBinary ?? false,
    isTooLarge: overrides.isTooLarge ?? false,
    error: overrides.error,
    ...overrides,
  } as FileManifestEntry;
}

function createManifest(
  entries: FileManifestEntry[] = [createManifestEntry()],
): FileManifest {
  return {
    rootPath: "/repo/procli",
    entries,
    summary: {
      totalFiles: entries.length,
      includedFiles: entries.filter((entry) => entry.status === "included").length,
      skippedFiles: entries.filter((entry) => entry.status === "skipped").length,
      readErrorFiles: entries.filter((entry) => entry.status === "read-error").length,
      generatedFiles: entries.filter((entry) => entry.isGenerated).length,
      binaryFiles: entries.filter((entry) => entry.isBinary).length,
      tooLargeFiles: entries.filter((entry) => entry.isTooLarge).length,
      totalBytes: entries.reduce((sum, entry) => sum + entry.sizeBytes, 0),
      totalLines: entries.reduce((sum, entry) => sum + entry.lineCount, 0),
      totalNonEmptyLines: entries.reduce(
        (sum, entry) => sum + entry.nonEmptyLineCount,
        0,
      ),
    },
  } as FileManifest;
}

describe("project-fingerprint", () => {
  test("creates a deterministic project fingerprint from files and findings", () => {
    const files = [
      createFileContext({
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      }),
      createFileContext({
        filePath: "src/lib/api.ts",
        extension: ".ts",
        source: "export async function getUsers() { return []; }",
        classification: {
          role: "service",
          roles: ["service"],
          layer: "services",
          runtime: "server",
          language: "typescript",
          reasons: ["service file"],
        },
        metrics: {
          sizeBytes: 48,
          lineCount: 1,
          nonEmptyLineCount: 1,
          importCount: 0,
          exportCount: 1,
          functionCount: 1,
          componentCount: 0,
          hookCount: 0,
          typeShapeCount: 0,
        },
        isClientFile: false,
        isServerFile: true,
      }),
    ];

    const findings = [
      createFinding({
        ruleId: "B-001",
        filePath: "src/components/Hero.tsx",
        fingerprint: "finding-1",
      }),
      createFinding({
        ruleId: "D-010",
        filePath: "src/lib/api.ts",
        fingerprint: "finding-2",
      }),
    ];

    const first = createProjectFingerprint({
      rootPath: "/repo/procli",
      files,
      findings,
      packageManager: "npm",
      lockfileHash: "lock-hash",
      configHash: "config-hash",
    });

    const second = createProjectFingerprint({
      rootPath: "/repo/procli",
      files: [...files].reverse(),
      findings: [...findings].reverse(),
      packageManager: "npm",
      lockfileHash: "lock-hash",
      configHash: "config-hash",
    });

    expect(first.fingerprint).toMatch(/^[a-f0-9]{8}$/);
    expect(second.fingerprint).toBe(first.fingerprint);
    expect(first.rootPath).toBe("/repo/procli");
    expect(first.fileCount).toBe(2);
    expect(first.findingCount).toBe(2);
    expect(first.packageManager).toBe("npm");
    expect(first.lockfileHash).toBe("lock-hash");
    expect(first.configHash).toBe("config-hash");
    expect(first.parts.length).toBeGreaterThan(0);
  });

  test("changes fingerprint when file source changes", () => {
    const first = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/components/Hero.tsx",
          source: "export function Hero() { return <div />; }",
        }),
      ],
    });

    const second = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/components/Hero.tsx",
          source: "export function Hero() { return <section />; }",
        }),
      ],
    });

    expect(first).toMatch(/^[a-f0-9]{8}$/);
    expect(second).toMatch(/^[a-f0-9]{8}$/);
    expect(second).not.toBe(first);
  });

  test("can ignore findings when requested", () => {
    const baseInput = {
      rootPath: "/repo/procli",
      files: [createFileContext()],
    };

    const first = createProjectFingerprintValue(
      {
        ...baseInput,
        findings: [
          createFinding({
            ruleId: "B-001",
            fingerprint: "finding-1",
          }),
        ],
      },
      {
        includeFindings: false,
      },
    );

    const second = createProjectFingerprintValue(
      {
        ...baseInput,
        findings: [
          createFinding({
            ruleId: "E-006",
            fingerprint: "different-finding",
          }),
        ],
      },
      {
        includeFindings: false,
      },
    );

    expect(second).toBe(first);
  });

  test("includes findings by default", () => {
    const baseInput = {
      rootPath: "/repo/procli",
      files: [createFileContext()],
    };

    const first = createProjectFingerprintValue({
      ...baseInput,
      findings: [
        createFinding({
          ruleId: "B-001",
          fingerprint: "finding-1",
        }),
      ],
    });

    const second = createProjectFingerprintValue({
      ...baseInput,
      findings: [
        createFinding({
          ruleId: "E-006",
          fingerprint: "different-finding",
        }),
      ],
    });

    expect(second).not.toBe(first);
  });

  test("creates fingerprint from manifest", () => {
    const manifest = createManifest([
      createManifestEntry({
        filePath: "src/components/Hero.tsx",
        sizeBytes: 42,
        lineCount: 1,
      }),
      createManifestEntry({
        filePath: "src/lib/api.ts",
        extension: ".ts",
        sizeBytes: 80,
        lineCount: 4,
      }),
    ]);

    const fingerprint = createManifestFingerprint(manifest);

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);
  });

  test("creates fingerprint from files", () => {
    const fingerprint = createFilesFingerprint([
      createFileContext({
        filePath: "src/components/Hero.tsx",
      }),
      createFileContext({
        filePath: "src/app/page.tsx",
        classification: {
          role: "page",
          roles: ["page"],
          layer: "app",
          runtime: "server",
          language: "typescript-react",
          reasons: ["page file"],
        },
      }),
    ]);

    expect(fingerprint).toMatch(/^[a-f0-9]{8}$/);
  });

  test("creates fingerprint from findings", () => {
    const first = createFindingsFingerprint([
      createFinding({
        ruleId: "B-001",
        filePath: "src/components/Hero.tsx",
        fingerprint: "finding-1",
      }),
      createFinding({
        ruleId: "E-006",
        filePath: "tsconfig.json",
        fingerprint: "finding-2",
      }),
    ]);

    const second = createFindingsFingerprint([
      createFinding({
        ruleId: "E-006",
        filePath: "tsconfig.json",
        fingerprint: "finding-2",
      }),
      createFinding({
        ruleId: "B-001",
        filePath: "src/components/Hero.tsx",
        fingerprint: "finding-1",
      }),
    ]);

    expect(first).toMatch(/^[a-f0-9]{8}$/);
    expect(second).toBe(first);
  });

  test("excludes generated files by default", () => {
    const normalOnly = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/app/page.tsx",
        }),
      ],
    });

    const withGenerated = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/app/page.tsx",
        }),
        createFileContext({
          filePath: "src/generated/types.ts",
          isGenerated: true,
          source: "export type Generated = string;",
        }),
      ],
    });

    expect(withGenerated).toBe(normalOnly);
  });

  test("can include generated files", () => {
    const normalOnly = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        files: [
          createFileContext({
            filePath: "src/app/page.tsx",
          }),
        ],
      },
      {
        includeGeneratedFiles: true,
      },
    );

    const withGenerated = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        files: [
          createFileContext({
            filePath: "src/app/page.tsx",
          }),
          createFileContext({
            filePath: "src/generated/types.ts",
            isGenerated: true,
            source: "export type Generated = string;",
          }),
        ],
      },
      {
        includeGeneratedFiles: true,
      },
    );

    expect(withGenerated).not.toBe(normalOnly);
  });

  test("includes test files by default", () => {
    const withoutTest = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/app/page.tsx",
        }),
      ],
    });

    const withTest = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/app/page.tsx",
        }),
        createFileContext({
          filePath: "tests/page.test.ts",
          isTestFile: true,
          source: PAGE_TEST_SOURCE,
        }),
      ],
    });

    expect(withTest).not.toBe(withoutTest);
  });

  test("can exclude test files", () => {
    const withoutTest = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        files: [
          createFileContext({
            filePath: "src/app/page.tsx",
          }),
        ],
      },
      {
        includeTestFiles: false,
      },
    );

    const withTest = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        files: [
          createFileContext({
            filePath: "src/app/page.tsx",
          }),
          createFileContext({
            filePath: "tests/page.test.ts",
            isTestFile: true,
            source: PAGE_TEST_SOURCE,
          }),
        ],
      },
      {
        includeTestFiles: false,
      },
    );

    expect(withTest).toBe(withoutTest);
  });

  test("excludes ignored and read-error files", () => {
    const clean = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/app/page.tsx",
        }),
      ],
    });

    const withIgnoredAndErrored = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [
        createFileContext({
          filePath: "src/app/page.tsx",
        }),
        createFileContext({
          filePath: "ignored.ts",
          isIgnored: true,
          source: "ignored",
        }),
        createFileContext({
          filePath: "broken.ts",
          status: "read-error",
          source: "broken",
        }),
      ],
    });

    expect(withIgnoredAndErrored).toBe(clean);
  });

  test("uses manifest entries when file contexts are not provided", () => {
    const manifest = createManifest([
      createManifestEntry({
        filePath: "src/app/page.tsx",
        sizeBytes: 10,
      }),
      createManifestEntry({
        filePath: "src/generated/types.ts",
        isGenerated: true,
        sizeBytes: 99,
      }),
    ]);

    const fingerprint = createProjectFingerprint({
      rootPath: "/repo/procli",
      manifest,
    });

    expect(fingerprint.fileCount).toBe(1);
    expect(fingerprint.parts.some((part) => part.key.includes("generated"))).toBe(
      false,
    );
  });

  test("can include generated manifest entries", () => {
    const manifest = createManifest([
      createManifestEntry({
        filePath: "src/app/page.tsx",
        sizeBytes: 10,
      }),
      createManifestEntry({
        filePath: "src/generated/types.ts",
        isGenerated: true,
        sizeBytes: 99,
      }),
    ]);

    const fingerprint = createProjectFingerprint(
      {
        rootPath: "/repo/procli",
        manifest,
      },
      {
        includeGeneratedFiles: true,
      },
    );

    expect(fingerprint.fileCount).toBe(2);
  });

  test("does not include timestamps unless enabled", () => {
    const first = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        manifest: createManifest([
          createManifestEntry({
            filePath: "src/app/page.tsx",
            modifiedAt: "2026-01-01T00:00:00.000Z",
          } as Partial<FileManifestEntry>),
        ]),
      },
      {
        includeTimestamps: false,
      },
    );

    const second = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        manifest: createManifest([
          createManifestEntry({
            filePath: "src/app/page.tsx",
            modifiedAt: "2026-02-01T00:00:00.000Z",
          } as Partial<FileManifestEntry>),
        ]),
      },
      {
        includeTimestamps: false,
      },
    );

    expect(second).toBe(first);
  });

  test("includes timestamps when enabled", () => {
    const first = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        manifest: createManifest([
          createManifestEntry({
            filePath: "src/app/page.tsx",
            modifiedAt: "2026-01-01T00:00:00.000Z",
          } as Partial<FileManifestEntry>),
        ]),
      },
      {
        includeTimestamps: true,
      },
    );

    const second = createProjectFingerprintValue(
      {
        rootPath: "/repo/procli",
        manifest: createManifest([
          createManifestEntry({
            filePath: "src/app/page.tsx",
            modifiedAt: "2026-02-01T00:00:00.000Z",
          } as Partial<FileManifestEntry>),
        ]),
      },
      {
        includeTimestamps: true,
      },
    );

    expect(second).not.toBe(first);
  });

  test("includes profile signal when provided", () => {
    const withoutProfile = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [createFileContext()],
    });

    const withProfile = createProjectFingerprintValue({
      rootPath: "/repo/procli",
      files: [createFileContext()],
      profile: {
        ecosystem: "node",
        framework: "next",
        frameworks: ["next", "react"],
        architectureStyle: "app-router",
        packageManager: "npm",
        typescript: {
          enabled: true,
          strict: true,
        },
        monorepo: {
          enabled: false,
        },
      } as never,
    });

    expect(withProfile).not.toBe(withoutProfile);
  });

  test("compares project fingerprints", () => {
    const fingerprint = createProjectFingerprint({
      rootPath: "/repo/procli",
      files: [createFileContext()],
    });

    expect(compareProjectFingerprints(fingerprint, fingerprint.fingerprint)).toBe(
      true,
    );

    expect(compareProjectFingerprints(fingerprint, "different")).toBe(false);
    expect(compareProjectFingerprints(undefined, fingerprint)).toBe(false);
  });

  test("gets fingerprint value", () => {
    const fingerprint = createProjectFingerprint({
      rootPath: "/repo/procli",
      files: [createFileContext()],
    });

    expect(getFingerprintValue(fingerprint)).toBe(fingerprint.fingerprint);
    expect(getFingerprintValue(fingerprint.fingerprint)).toBe(
      fingerprint.fingerprint,
    );
    expect(getFingerprintValue("   ")).toBeUndefined();
    expect(getFingerprintValue(undefined)).toBeUndefined();
  });

  test("builds readable project fingerprint summary", () => {
    const fingerprint = createProjectFingerprint({
      rootPath: "/repo/procli",
      files: [createFileContext()],
      findings: [createFinding()],
      packageManager: "npm",
      lockfileHash: "lock-hash",
      configHash: "config-hash",
    });

    const summary = buildProjectFingerprintSummary(fingerprint);

    expect(summary).toContain(`Fingerprint: ${fingerprint.fingerprint}.`);
    expect(summary).toContain("Files: 1.");
    expect(summary).toContain("Findings: 1.");
    expect(summary).toContain("Package manager: npm.");
    expect(summary).toContain("Lockfile: lock-hash.");
    expect(summary).toContain("Config: config-hash.");
  });
});
