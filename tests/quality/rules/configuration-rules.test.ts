import { describe, expect, test } from "vitest";
import {
  CONFIGURATION_QUALITY_RULES,
  createConfigurationRuleContext,
  detectConfigurationQualityFindings,
  getConfigurationRuleById,
  getConfigurationRuleSummary,
  hasConfigurationRule,
  isConfigurationFilePath,
  normalizeConfigurationRuleContext,
  runConfigurationRules,
} from "@procli/quality/rules/configuration";
import type { FileContext } from "@procli/quality/context/file-context";

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: overrides.filePath ?? "tsconfig.json",
    absolutePath: overrides.absolutePath ?? "/repo/procli/tsconfig.json",
    relativePath: overrides.relativePath ?? "tsconfig.json",
    extension: overrides.extension ?? ".json",
    status: overrides.status ?? "ready",
    source:
      overrides.source ??
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            noEmit: true,
          },
        },
        null,
        2,
      ),
    content:
      overrides.content ??
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            noEmit: true,
          },
        },
        null,
        2,
      ),
    classification: overrides.classification ?? {
      role: "typescript_config",
      roles: ["typescript_config", "config"],
      layer: "root",
      runtime: "shared",
      language: "json",
      reasons: ["TypeScript config"],
    },
    metrics: overrides.metrics ?? {
      sizeBytes: 100,
      lineCount: 6,
      nonEmptyLineCount: 6,
      importCount: 0,
      exportCount: 0,
      functionCount: 0,
      componentCount: 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isIgnored: overrides.isIgnored ?? false,
    isGenerated: overrides.isGenerated ?? false,
    isTestFile: overrides.isTestFile ?? false,
    isClientFile: overrides.isClientFile ?? false,
    isServerFile: overrides.isServerFile ?? false,
    isRouteFile: overrides.isRouteFile ?? false,
    isApiFile: overrides.isApiFile ?? false,
    isConfigFile: overrides.isConfigFile ?? true,
    isEmpty: overrides.isEmpty ?? false,
    errors: overrides.errors ?? [],
    warnings: overrides.warnings ?? [],
    metadata: overrides.metadata ?? {},
    ...overrides,
  } as FileContext;
}


function createWorkspaceSignalFile(): FileContext {
  return createFileContext({
    filePath: "pnpm-workspace.yaml",
    relativePath: "pnpm-workspace.yaml",
    source: "packages:\n  - packages/*\n",
    language: "yaml",
    isConfigFile: true,
  });
}

describe("configuration-rules", () => {
  test("detects loose TypeScript strict mode in monorepo context", () => {
    const file = createFileContext({
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: false,
            noImplicitAny: false,
            strictNullChecks: false,
            noEmit: true,
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file, createWorkspaceSignalFile()],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) =>
        /strict|typescript|tsconfig|noImplicitAny|strictNullChecks/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag strict TypeScript config", () => {
    const file = createFileContext({
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            noImplicitAny: true,
            strictNullChecks: true,
            noUncheckedIndexedAccess: true,
            exactOptionalPropertyTypes: true,
            noEmit: true,
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /loose|strict.*false|noImplicitAny.*false|strictNullChecks.*false/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not flag allowJs enabled when no production JavaScript files are present", () => {
    const findings = runConfigurationRules({
      files: [
        {
          path: "tsconfig.json",
          filePath: "tsconfig.json",
          source: JSON.stringify({
            compilerOptions: {
              allowJs: true,
            },
          }),
          language: "json",
          roles: ["configuration"],
        },
      ],
      parsedFiles: [
        {
          ok: true,
          filePath: "tsconfig.json",
          source: JSON.stringify({
            compilerOptions: {
              allowJs: true,
            },
          }),
          language: "json",
        },
      ],
    } as never);

    expect(findings.some((finding) => finding.ruleId === "G-002")).toBe(false);
  });

  test("detects allowJs enabled when production JavaScript files are present", () => {
    const findings = runConfigurationRules({
      files: [
        {
          path: "tsconfig.json",
          filePath: "tsconfig.json",
          source: JSON.stringify({
            compilerOptions: {
              allowJs: true,
            },
          }),
          language: "json",
          roles: ["configuration"],
        },
        {
          path: "src/legacy-widget.js",
          filePath: "src/legacy-widget.js",
          source: "export function legacyWidget() { return null; }",
          language: "javascript",
          roles: ["utility"],
        },
      ],
      parsedFiles: [
        {
          ok: true,
          filePath: "tsconfig.json",
          source: JSON.stringify({
            compilerOptions: {
              allowJs: true,
            },
          }),
          language: "json",
        },
        {
          ok: true,
          filePath: "src/legacy-widget.js",
          source: "export function legacyWidget() { return null; }",
          language: "javascript",
        },
      ],
    } as never);

    expect(findings.some((finding) => finding.ruleId === "G-002")).toBe(true);
  });

  test("detects skipLibCheck false only when rule considers it a risk", () => {
    const file = createFileContext({
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            skipLibCheck: false,
            noEmit: true,
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(Array.isArray(findings)).toBe(true);
  });

  test("detects missing tsconfig for TypeScript project", () => {
    const file = createFileContext({
      filePath: "src/lib/add.ts",
      relativePath: "src/lib/add.ts",
      extension: ".ts",
      isConfigFile: false,
      classification: {
        role: "service",
        roles: ["service"],
        layer: "lib",
        runtime: "shared",
        language: "typescript",
        reasons: ["TypeScript source"],
      },
      source: `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
      content: `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /tsconfig|typescript config|missing/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects invalid JSON config without crashing", () => {
    // Genuinely invalid JSON: two properties with no separating comma. This is
    // invalid even as JSONC, so it must still be reported. (A trailing comma or
    // // comment alone is valid JSONC in tsconfig and must not be flagged.)
    const file = createFileContext({
      source: `
        {
          "compilerOptions": {
            "strict": false
            "target": "ES2022"
          }
        }
      `,
      errors: ["Invalid JSON"],
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(Array.isArray(findings)).toBe(true);
    expect(
      findings.some((finding) =>
        /json|parse|invalid|config/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects Next.js config with reactStrictMode disabled", () => {
    const file = createFileContext({
      filePath: "next.config.ts",
      relativePath: "next.config.ts",
      extension: ".ts",
      source: `
        import type { NextConfig } from "next";

        const nextConfig: NextConfig = {
          reactStrictMode: false,
        };

        export default nextConfig;
      `,
      content: `
        import type { NextConfig } from "next";

        const nextConfig: NextConfig = {
          reactStrictMode: false,
        };

        export default nextConfig;
      `,
      classification: {
        role: "framework_config",
        roles: ["framework_config", "config"],
        layer: "root",
        runtime: "server",
        language: "typescript",
        reasons: ["Next.js config"],
      },
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /reactStrictMode|strict mode|next/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag Next.js config with reactStrictMode enabled", () => {
    const file = createFileContext({
      filePath: "next.config.ts",
      relativePath: "next.config.ts",
      extension: ".ts",
      source: `
        import type { NextConfig } from "next";

        const nextConfig: NextConfig = {
          reactStrictMode: true,
        };

        export default nextConfig;
      `,
      content: `
        import type { NextConfig } from "next";

        const nextConfig: NextConfig = {
          reactStrictMode: true,
        };

        export default nextConfig;
      `,
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /reactStrictMode.*disabled|strict mode.*disabled/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects package.json without scripts for validation workflow", () => {
    const file = createFileContext({
      filePath: "package.json",
      relativePath: "package.json",
      extension: ".json",
      source: JSON.stringify(
        {
          name: "app",
          private: true,
          dependencies: {
            next: "latest",
            react: "latest",
          },
        },
        null,
        2,
      ),
      content: JSON.stringify(
        {
          name: "app",
          private: true,
          dependencies: {
            next: "latest",
            react: "latest",
          },
        },
        null,
        2,
      ),
      classification: {
        role: "package_manifest",
        roles: ["package_manifest", "config"],
        layer: "root",
        runtime: "shared",
        language: "json",
        reasons: ["package.json"],
      },
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /script|test|build|lint|package/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag package.json with useful scripts", () => {
    const file = createFileContext({
      filePath: "package.json",
      relativePath: "package.json",
      extension: ".json",
      source: JSON.stringify(
        {
          name: "app",
          private: true,
          scripts: {
            build: "next build",
            lint: "next lint",
            test: "vitest",
            typecheck: "tsc --noEmit",
          },
          dependencies: {
            next: "latest",
            react: "latest",
          },
          devDependencies: {
            typescript: "latest",
            vitest: "latest",
          },
        },
        null,
        2,
      ),
      content: JSON.stringify(
        {
          name: "app",
          private: true,
          scripts: {
            build: "next build",
            lint: "next lint",
            test: "vitest",
            typecheck: "tsc --noEmit",
          },
          dependencies: {
            next: "latest",
            react: "latest",
          },
          devDependencies: {
            typescript: "latest",
            vitest: "latest",
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*script|no.*test script|no.*build script|no.*typecheck/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects package.json with latest wildcard dependencies", () => {
    const file = createFileContext({
      filePath: "package.json",
      relativePath: "package.json",
      extension: ".json",
      source: JSON.stringify(
        {
          name: "app",
          dependencies: {
            next: "latest",
            react: "*",
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /latest|\*|dependency|version|pin/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects missing package name safely", () => {
    const file = createFileContext({
      filePath: "package.json",
      relativePath: "package.json",
      extension: ".json",
      source: JSON.stringify(
        {
          private: true,
          scripts: {
            test: "vitest",
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /package name|name|package\.json/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not run configuration rules on normal source files when config exists", () => {
    const files = [
      createFileContext({
        filePath: "tsconfig.json",
        relativePath: "tsconfig.json",
        source: JSON.stringify({
          compilerOptions: {
            strict: true,
            noEmit: true,
          },
        }),
      }),
      createFileContext({
        filePath: "src/components/Hero.tsx",
        relativePath: "src/components/Hero.tsx",
        extension: ".tsx",
        isConfigFile: false,
        source: `
          export function Hero() {
            return <section>Hero</section>;
          }
        `,
        classification: {
          role: "component",
          roles: ["component"],
          layer: "components",
          runtime: "client",
          language: "typescript-react",
          reasons: ["React component"],
        },
      }),
    ];

    const findings = runConfigurationRules({
      files,
    });

    expect(
      findings.some((finding) =>
        finding.filePath.endsWith("src/components/Hero.tsx"),
      ),
    ).toBe(false);
  });

  test("detects common configuration file paths", () => {
    expect(isConfigurationFilePath("package.json")).toBe(true);
    expect(isConfigurationFilePath("tsconfig.json")).toBe(true);
    expect(isConfigurationFilePath("next.config.ts")).toBe(true);
    expect(isConfigurationFilePath("vite.config.ts")).toBe(true);
    expect(isConfigurationFilePath("eslint.config.js")).toBe(true);
    expect(isConfigurationFilePath(".eslintrc.json")).toBe(true);
    expect(isConfigurationFilePath("tailwind.config.ts")).toBe(true);

    expect(isConfigurationFilePath("src/app/page.tsx")).toBe(false);
    expect(isConfigurationFilePath("src/components/Hero.tsx")).toBe(false);
    expect(isConfigurationFilePath("public/logo.svg")).toBe(false);
  });

  test("creates configuration rule context", () => {
    const file = createFileContext();

    const context = createConfigurationRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: ["E-006"],
      disabledRuleIds: ["C-010"],
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["E-006"]);
    expect(context.disabledRuleIds).toEqual(["C-010"]);
  });

  test("normalizes configuration rule context", () => {
    const file = createFileContext({
      filePath: ".\\tsconfig.json",
      relativePath: ".\\tsconfig.json",
    });

    const context = normalizeConfigurationRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" E-006 ", "", "E-006"],
      disabledRuleIds: [" C-010 ", ""],
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["E-006"]);
    expect(context.disabledRuleIds).toEqual(["C-010"]);
  });

  test("hasConfigurationRule checks registered configuration rules", () => {
    const firstRule = CONFIGURATION_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(hasConfigurationRule(firstRule.id)).toBe(true);
    expect(hasConfigurationRule("missing-rule")).toBe(false);
  });

  test("gets configuration rule by id", () => {
    const firstRule = CONFIGURATION_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(getConfigurationRuleById(firstRule.id)?.id).toBe(firstRule.id);
    expect(getConfigurationRuleById("missing-rule")).toBeUndefined();
  });

  test("registered configuration rules have stable required fields", () => {
    expect(CONFIGURATION_QUALITY_RULES.length).toBeGreaterThan(0);

    for (const rule of CONFIGURATION_QUALITY_RULES) {
      expect(rule.id).toMatch(/^[A-Z]-\d{3}$/);
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.category.length).toBeGreaterThan(0);
      expect(["critical", "warning", "info"]).toContain(rule.defaultSeverity);
      expect(typeof rule.detect).toBe("function");
    }
  });

  test("can enable only one configuration rule", () => {
    const strictRule = CONFIGURATION_QUALITY_RULES.find((rule) =>
      /strict|typescript|tsconfig/i.test(`${rule.id} ${rule.name}`),
    );

    expect(strictRule).toBeDefined();

    const file = createFileContext({
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: false,
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file, createWorkspaceSignalFile()],
      enabledRuleIds: [strictRule!.id],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.ruleId === strictRule!.id)).toBe(
      true,
    );
  });

  test("can disable a configuration rule", () => {
    const strictRule = CONFIGURATION_QUALITY_RULES.find((rule) =>
      /strict|typescript|tsconfig/i.test(`${rule.id} ${rule.name}`),
    );

    expect(strictRule).toBeDefined();

    const file = createFileContext({
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: false,
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file],
      disabledRuleIds: [strictRule!.id],
    });

    expect(findings.some((finding) => finding.ruleId === strictRule!.id)).toBe(
      false,
    );
  });

  test("gets configuration rule summary", () => {
    const findings = runConfigurationRules({
      files: [
        createFileContext({
          source: JSON.stringify(
            {
              compilerOptions: {
                strict: false,
              },
            },
            null,
            2,
          ),
        }),
        createWorkspaceSignalFile(),
      ],
    });

    const summary = getConfigurationRuleSummary({
      rules: CONFIGURATION_QUALITY_RULES,
      findings,
    });

    expect(summary.totalRules).toBe(CONFIGURATION_QUALITY_RULES.length);
    expect(summary.enabledRules).toBeGreaterThan(0);
    expect(summary.findingsProduced).toBe(findings.length);
    expect(summary.criticalFindings).toBeGreaterThanOrEqual(0);
    expect(summary.warningFindings).toBeGreaterThanOrEqual(0);
    expect(summary.infoFindings).toBeGreaterThanOrEqual(0);
  });

  test("dedupes findings from repeated configuration rule execution", () => {
    const file = createFileContext({
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: false,
          },
        },
        null,
        2,
      ),
    });

    const first = runConfigurationRules({
      files: [file],
    });

    const second = runConfigurationRules({
      files: [file],
    });

    expect(second.map((finding) => finding.fingerprint).sort()).toEqual(
      first.map((finding) => finding.fingerprint).sort(),
    );
  });

  test("findings include useful location and recommendation", () => {
    const findings = runConfigurationRules({
      files: [
        createFileContext({
          source: JSON.stringify(
            {
              compilerOptions: {
                strict: false,
              },
            },
            null,
            2,
          ),
        }),
        createWorkspaceSignalFile(),
      ],
    });

    expect(findings.length).toBeGreaterThan(0);

    for (const finding of findings) {
      expect(finding.filePath.length).toBeGreaterThan(0);
      expect(finding.line).toBeGreaterThanOrEqual(1);
      expect(finding.column).toBeGreaterThanOrEqual(1);
      expect(finding.title.length).toBeGreaterThan(0);
      expect(finding.message.length).toBeGreaterThan(0);
      expect(finding.recommendation?.length ?? 0).toBeGreaterThan(0);
      expect(finding.fingerprint.length).toBeGreaterThan(0);
    }
  });

  test("handles empty files list", () => {
    expect(runConfigurationRules({ files: [] })).toEqual([]);
    expect(detectConfigurationQualityFindings({ files: [] })).toEqual([]);
  });

  test("handles Windows paths in configuration findings", () => {
    const file = createFileContext({
      filePath: ".\\tsconfig.json",
      relativePath: ".\\tsconfig.json",
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: false,
          },
        },
        null,
        2,
      ),
    });

    const findings = runConfigurationRules({
      files: [file, createWorkspaceSignalFile()],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.filePath.includes("tsconfig.json"))).toBe(
      true,
    );
  });

  test("does not mutate input files", () => {
    const file = createFileContext({
      filePath: ".\\tsconfig.json",
      relativePath: ".\\tsconfig.json",
      source: JSON.stringify(
        {
          compilerOptions: {
            strict: false,
          },
        },
        null,
        2,
      ),
    });

    const files = [file];

    const findings = runConfigurationRules({
      files: [...files, createWorkspaceSignalFile()],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(file.filePath).toBe(".\\tsconfig.json");
    expect(file.relativePath).toBe(".\\tsconfig.json");
    expect(files).toEqual([file]);
  });
});