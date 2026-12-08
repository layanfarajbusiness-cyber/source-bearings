import { describe, expect, test } from "vitest";
import {
  FRAMEWORK_DETECTION_PATTERNS,
  createFrameworkDetectionResult,
  createFrameworkSignal,
  detectFramework,
  detectFrameworkFromFiles,
  detectFrameworkFromPackageJson,
  getFrameworkDetectionSummary,
  hasDetectedFramework,
  normalizeFrameworkDetectionResult,
  normalizeFrameworkSignal,
} from "@procli/quality/profiler/detect-framework";
import type { FileContext } from "@procli/quality/context/file-context";

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: overrides.filePath ?? "src/app/page.tsx",
    absolutePath:
      overrides.absolutePath ?? "/repo/procli/src/app/page.tsx",
    relativePath: overrides.relativePath ?? "src/app/page.tsx",
    extension: overrides.extension ?? ".tsx",
    status: overrides.status ?? "ready",
    source:
      overrides.source ??
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    content:
      overrides.content ??
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    classification: overrides.classification ?? {
      role: "page",
      roles: ["page"],
      layer: "app",
      runtime: "server",
      language: "typescript-react",
      reasons: ["Next.js app page"],
    },
    metrics: overrides.metrics ?? {
      sizeBytes: 80,
      lineCount: 5,
      nonEmptyLineCount: 3,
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
    isClientFile: overrides.isClientFile ?? false,
    isServerFile: overrides.isServerFile ?? true,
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

function createPackageJsonFile(
  value: Record<string, unknown>,
  relativePath = "package.json",
): FileContext {
  const source = JSON.stringify(value, null, 2);

  return createFileContext({
    filePath: relativePath,
    absolutePath: `/repo/procli/${relativePath}`,
    relativePath,
    extension: ".json",
    source,
    content: source,
    classification: {
      role: "package_manifest",
      roles: ["package_manifest", "config"],
      layer: "root",
      runtime: "shared",
      language: "json",
      reasons: ["package.json manifest"],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split("\n").length,
      nonEmptyLineCount: source.split("\n").filter((line) => line.trim()).length,
      importCount: 0,
      exportCount: 0,
      functionCount: 0,
      componentCount: 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isServerFile: false,
    isConfigFile: true,
  });
}

describe("detect-framework", () => {
  test("detects Next.js from package.json dependencies", () => {
    const result = detectFrameworkFromPackageJson({
      dependencies: {
        next: "latest",
        react: "latest",
        "react-dom": "latest",
      },
    });

    expect(result.frameworks).toContain("next");
    expect(result.libraries).toContain("react");
    expect(result.primaryFramework).toBe("next");
    expect(result.hasFramework).toBe(true);
    expect(result.summary.byFramework.next).toBeGreaterThanOrEqual(1);
  });

  test("detects Next.js from app router files", () => {
    const result = detectFrameworkFromFiles([
      createFileContext({
        relativePath: "src/app/layout.tsx",
        filePath: "src/app/layout.tsx",
      }),
      createFileContext({
        relativePath: "src/app/page.tsx",
        filePath: "src/app/page.tsx",
      }),
      createFileContext({
        relativePath: "src/app/api/users/route.ts",
        filePath: "src/app/api/users/route.ts",
        extension: ".ts",
        isApiFile: true,
        isRouteFile: true,
      }),
    ]);

    expect(result.frameworks).toContain("next");
    expect(result.primaryFramework).toBe("next");
    expect(result.signals.some((signal) => signal.framework === "next")).toBe(
      true,
    );
    expect(result.summary.byFramework.next).toBeGreaterThanOrEqual(3);
  });

  test("detects Next.js from pages router files", () => {
    const result = detectFrameworkFromFiles([
      createFileContext({
        relativePath: "src/pages/index.tsx",
        filePath: "src/pages/index.tsx",
      }),
      createFileContext({
        relativePath: "src/pages/api/users.ts",
        filePath: "src/pages/api/users.ts",
        extension: ".ts",
        isApiFile: true,
        isRouteFile: true,
      }),
    ]);

    expect(result.frameworks).toContain("next");
    expect(result.primaryFramework).toBe("next");
    expect(result.summary.byFramework.next).toBeGreaterThanOrEqual(2);
  });

  test("detects React from dependencies and JSX files", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          react: "latest",
          "react-dom": "latest",
        },
      }),
      createFileContext({
        relativePath: "src/components/Button.tsx",
        filePath: "src/components/Button.tsx",
        classification: {
          role: "component",
          roles: ["component"],
          layer: "components",
          runtime: "client",
          language: "typescript-react",
          reasons: ["React component"],
        },
        isClientFile: true,
        isServerFile: false,
      }),
    ]);

    expect(result.frameworks).toContain("react");
    expect(result.libraries).toContain("react");
    expect(result.primaryFramework).toBe("react");
    expect(result.hasReact).toBe(true);
  });

  test("detects Vite from package.json and config files", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        scripts: {
          dev: "vite",
          build: "vite build",
        },
        dependencies: {
          vite: "latest",
          react: "latest",
        },
        devDependencies: {
          "@vitejs/plugin-react": "latest",
        },
      }),
      createFileContext({
        relativePath: "vite.config.ts",
        filePath: "vite.config.ts",
        extension: ".ts",
        isConfigFile: true,
      }),
    ]);

    expect(result.frameworks).toContain("vite");
    expect(result.primaryFramework).toBe("vite");
    expect(result.libraries).toContain("react");
    expect(result.summary.byFramework.vite).toBeGreaterThanOrEqual(2);
  });

  test("detects Remix from dependencies and route files", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          "@remix-run/react": "latest",
          "@remix-run/node": "latest",
        },
      }),
      createFileContext({
        relativePath: "app/routes/_index.tsx",
        filePath: "app/routes/_index.tsx",
      }),
    ]);

    expect(result.frameworks).toContain("remix");
    expect(result.primaryFramework).toBe("remix");
    expect(result.summary.byFramework.remix).toBeGreaterThanOrEqual(1);
  });

  test("detects Astro from dependencies and astro config", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          astro: "latest",
        },
      }),
      createFileContext({
        relativePath: "astro.config.mjs",
        filePath: "astro.config.mjs",
        extension: ".mjs",
        isConfigFile: true,
      }),
      createFileContext({
        relativePath: "src/pages/index.astro",
        filePath: "src/pages/index.astro",
        extension: ".astro",
      }),
    ]);

    expect(result.frameworks).toContain("astro");
    expect(result.primaryFramework).toBe("astro");
    expect(result.summary.byFramework.astro).toBeGreaterThanOrEqual(2);
  });

  test("detects SvelteKit from dependencies and file paths", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          "@sveltejs/kit": "latest",
          svelte: "latest",
        },
      }),
      createFileContext({
        relativePath: "src/routes/+page.svelte",
        filePath: "src/routes/+page.svelte",
        extension: ".svelte",
      }),
      createFileContext({
        relativePath: "svelte.config.js",
        filePath: "svelte.config.js",
        extension: ".js",
        isConfigFile: true,
      }),
    ]);

    expect(result.frameworks).toContain("sveltekit");
    expect(result.primaryFramework).toBe("sveltekit");
    expect(result.libraries).toContain("svelte");
  });

  test("detects Nuxt from dependencies and config files", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          nuxt: "latest",
          vue: "latest",
        },
      }),
      createFileContext({
        relativePath: "nuxt.config.ts",
        filePath: "nuxt.config.ts",
        extension: ".ts",
        isConfigFile: true,
      }),
      createFileContext({
        relativePath: "pages/index.vue",
        filePath: "pages/index.vue",
        extension: ".vue",
      }),
    ]);

    expect(result.frameworks).toContain("nuxt");
    expect(result.primaryFramework).toBe("nuxt");
    expect(result.libraries).toContain("vue");
  });

  test("detects Vue from dependencies and vue files", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          vue: "latest",
        },
      }),
      createFileContext({
        relativePath: "src/App.vue",
        filePath: "src/App.vue",
        extension: ".vue",
      }),
    ]);

    expect(result.frameworks).toContain("vue");
    expect(result.primaryFramework).toBe("vue");
    expect(result.libraries).toContain("vue");
  });

  test("detects Express from dependencies and server files", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          express: "latest",
        },
      }),
      createFileContext({
        relativePath: "src/server.ts",
        filePath: "src/server.ts",
        extension: ".ts",
        source: `
          import express from "express";

          const app = express();
          app.get("/health", (_, response) => response.json({ ok: true }));
        `,
      }),
    ]);

    expect(result.frameworks).toContain("express");
    expect(result.primaryFramework).toBe("express");
    expect(result.summary.byFramework.express).toBeGreaterThanOrEqual(1);
  });

  test("detects NestJS from dependencies and module files", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        dependencies: {
          "@nestjs/core": "latest",
          "@nestjs/common": "latest",
        },
      }),
      createFileContext({
        relativePath: "src/app.module.ts",
        filePath: "src/app.module.ts",
        extension: ".ts",
      }),
      createFileContext({
        relativePath: "src/users/users.controller.ts",
        filePath: "src/users/users.controller.ts",
        extension: ".ts",
      }),
    ]);

    expect(result.frameworks).toContain("nestjs");
    expect(result.primaryFramework).toBe("nestjs");
    expect(result.summary.byFramework.nestjs).toBeGreaterThanOrEqual(1);
  });

  test("detects no framework for plain TypeScript library", () => {
    const result = detectFrameworkFromFiles([
      createPackageJsonFile({
        name: "plain-library",
        main: "dist/index.js",
        types: "dist/index.d.ts",
        devDependencies: {
          typescript: "latest",
          vitest: "latest",
        },
      }),
      createFileContext({
        relativePath: "src/index.ts",
        filePath: "src/index.ts",
        extension: ".ts",
        classification: {
          role: "entrypoint",
          roles: ["entrypoint"],
          layer: "src",
          runtime: "shared",
          language: "typescript",
          reasons: ["library entrypoint"],
        },
      }),
    ]);

    expect(result.frameworks).toEqual([]);
    expect(result.primaryFramework).toBe("unknown");
    expect(result.hasFramework).toBe(false);
  });

  test("detectFramework accepts raw file source record", () => {
    const result = detectFramework({
      files: {
        "package.json": JSON.stringify({
          dependencies: {
            next: "latest",
            react: "latest",
            "react-dom": "latest",
          },
        }),
        "src/app/page.tsx": `
          export default function Page() {
            return <main>Home</main>;
          }
        `,
      },
    });

    expect(result.frameworks).toContain("next");
    expect(result.libraries).toContain("react");
    expect(result.primaryFramework).toBe("next");
  });

  test("creates framework signal", () => {
    const signal = createFrameworkSignal({
      framework: "next",
      source: "package.json",
      filePath: "./package.json",
      weight: 5,
      confidence: "confirmed",
      reason: "next dependency found.",
      evidence: '"next": "latest"',
    });

    expect(signal.framework).toBe("next");
    expect(signal.source).toBe("package.json");
    expect(signal.filePath).toBe("package.json");
    expect(signal.weight).toBe(5);
    expect(signal.confidence).toBe("confirmed");
    expect(signal.reason).toBe("next dependency found.");
    expect(signal.evidence).toBe('"next": "latest"');
  });

  test("normalizes framework signal", () => {
    const signal = normalizeFrameworkSignal({
      framework: " next ",
      source: " dependency ",
      filePath: "./package.json",
      weight: -5,
      confidence: "certain",
      reason: " dependency found ",
      evidence: " evidence ",
    });

    expect(signal.framework).toBe("next");
    expect(signal.source).toBe("dependency");
    expect(signal.filePath).toBe("package.json");
    expect(signal.weight).toBe(0);
    expect(signal.confidence).toBe("possible");
    expect(signal.reason).toBe("dependency found");
    expect(signal.evidence).toBe("evidence");
  });

  test("creates framework detection result", () => {
    const result = createFrameworkDetectionResult({
      frameworks: ["next", "react"],
      libraries: ["react", "zod"],
      primaryFramework: "next",
      signals: [
        createFrameworkSignal({
          framework: "next",
          source: "package.json",
          filePath: "package.json",
          weight: 5,
          confidence: "confirmed",
          reason: "next dependency found.",
        }),
      ],
    });

    expect(result.frameworks).toEqual(["next", "react"]);
    expect(result.libraries).toEqual(["react", "zod"]);
    expect(result.primaryFramework).toBe("next");
    expect(result.hasFramework).toBe(true);
    expect(result.hasReact).toBe(true);
    expect(result.hasNext).toBe(true);
    expect(result.summary.totalSignals).toBe(1);
  });

  test("normalizes framework detection result", () => {
    const result = normalizeFrameworkDetectionResult({
      frameworks: [" next ", "react", "next"],
      libraries: [" react ", "zod", "react"],
      primaryFramework: " next ",
      hasFramework: true,
      hasReact: true,
      hasNext: true,
      signals: [],
      summary: {
        totalSignals: -1,
        totalWeight: -5,
        byFramework: {
          next: -3,
        },
        topFramework: " next ",
        topFrameworkWeight: -2,
      },
    });

    expect(result.frameworks).toEqual(["next", "react"]);
    expect(result.libraries).toEqual(["react", "zod"]);
    expect(result.primaryFramework).toBe("next");
    expect(result.hasFramework).toBe(true);
    expect(result.hasReact).toBe(true);
    expect(result.hasNext).toBe(true);
    expect(result.summary.totalSignals).toBe(0);
    expect(result.summary.totalWeight).toBe(0);
    expect(result.summary.topFramework).toBe("next");
    expect(result.summary.topFrameworkWeight).toBe(0);
  });

  test("gets framework detection summary", () => {
    const signals = [
      createFrameworkSignal({
        framework: "next",
        source: "package.json",
        filePath: "package.json",
        weight: 5,
        confidence: "confirmed",
        reason: "next dependency",
      }),
      createFrameworkSignal({
        framework: "next",
        source: "file-path",
        filePath: "src/app/page.tsx",
        weight: 3,
        confidence: "confirmed",
        reason: "app router page",
      }),
      createFrameworkSignal({
        framework: "react",
        source: "package.json",
        filePath: "package.json",
        weight: 2,
        confidence: "likely",
        reason: "react dependency",
      }),
    ];

    const summary = getFrameworkDetectionSummary(signals);

    expect(summary.totalSignals).toBe(3);
    expect(summary.totalWeight).toBe(10);
    expect(summary.byFramework.next).toBe(8);
    expect(summary.byFramework.react).toBe(2);
    expect(summary.topFramework).toBe("next");
    expect(summary.topFrameworkWeight).toBe(8);
  });

  test("summary handles empty signals", () => {
    const summary = getFrameworkDetectionSummary([]);

    expect(summary.totalSignals).toBe(0);
    expect(summary.totalWeight).toBe(0);
    expect(summary.byFramework).toEqual({});
    expect(summary.topFramework).toBe("unknown");
    expect(summary.topFrameworkWeight).toBe(0);
  });

  test("hasDetectedFramework checks detected framework membership", () => {
    const result = detectFrameworkFromPackageJson({
      dependencies: {
        next: "latest",
        react: "latest",
      },
    });

    expect(hasDetectedFramework(result, "next")).toBe(true);
    expect(hasDetectedFramework(result, "react")).toBe(true);
    expect(hasDetectedFramework(result, "vite")).toBe(false);
  });

  test("framework pattern constants are not empty", () => {
    expect(Object.keys(FRAMEWORK_DETECTION_PATTERNS).length).toBeGreaterThan(0);
    expect(FRAMEWORK_DETECTION_PATTERNS.next.length).toBeGreaterThan(0);
    expect(FRAMEWORK_DETECTION_PATTERNS.react.length).toBeGreaterThan(0);
  });

  test("framework patterns detect expected file paths", () => {
    expect(
      FRAMEWORK_DETECTION_PATTERNS.next.some((pattern) =>
        pattern.test("src/app/page.tsx"),
      ),
    ).toBe(true);

    expect(
      FRAMEWORK_DETECTION_PATTERNS.next.some((pattern) =>
        pattern.test("src/pages/api/users.ts"),
      ),
    ).toBe(true);

    expect(
      FRAMEWORK_DETECTION_PATTERNS.vite.some((pattern) =>
        pattern.test("vite.config.ts"),
      ),
    ).toBe(true);
  });

  test("handles invalid package.json source safely", () => {
    const result = detectFrameworkFromFiles([
      createFileContext({
        relativePath: "package.json",
        filePath: "package.json",
        extension: ".json",
        source: "{ bad json",
        content: "{ bad json",
        isConfigFile: true,
      }),
      createFileContext({
        relativePath: "src/app/page.tsx",
        filePath: "src/app/page.tsx",
      }),
    ]);

    expect(result.frameworks).toContain("next");
    expect(result.primaryFramework).toBe("next");
  });

  test("handles empty files safely", () => {
    const result = detectFrameworkFromFiles([]);

    expect(result.frameworks).toEqual([]);
    expect(result.libraries).toEqual([]);
    expect(result.primaryFramework).toBe("unknown");
    expect(result.hasFramework).toBe(false);
    expect(result.hasReact).toBe(false);
    expect(result.hasNext).toBe(false);
    expect(result.signals).toEqual([]);
    expect(result.summary.totalSignals).toBe(0);
  });

  test("does not mutate input files", () => {
    const files = [
      createFileContext({
        relativePath: "./src\\app\\page.tsx",
        filePath: "./src\\app\\page.tsx",
      }),
    ];

    const result = detectFrameworkFromFiles(files);

    expect(result.frameworks).toContain("next");
    expect(files[0]?.relativePath).toBe("./src\\app\\page.tsx");
    expect(files[0]?.filePath).toBe("./src\\app\\page.tsx");
  });

  test("normalizes Windows paths while detecting framework signals", () => {
    const result = detectFrameworkFromFiles([
      createFileContext({
        relativePath: "src\\app\\page.tsx",
        filePath: "src\\app\\page.tsx",
      }),
    ]);

    expect(result.frameworks).toContain("next");
    expect(result.signals[0]?.filePath).toBe("src/app/page.tsx");
  });
});