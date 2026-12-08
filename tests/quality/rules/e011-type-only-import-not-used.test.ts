import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { e011TypeOnlyImportNotUsed } from "@procli/quality/rules/typescript/e011-type-only-import-not-used";

function runE011(filePath: string, source: string) {
  return e011TypeOnlyImportNotUsed.detect({
    parsedFiles: [
      {
        ok: true,
        filePath,
        source,
        language: "typescript",
      },
    ],
  });
}

describe("E-011 type-only import not used", () => {
  test("positive: flags unused single-line type-only import", () => {
    const findings = runE011(
      "src/example.ts",
      `
        import type { UserDto } from "./types";

        export function getValue(): string {
          return "ok";
        }
      `,
    );

    expect(findings.some((finding) => finding.ruleId === "E-011")).toBe(true);
  });

  test("negative: does not flag type-only import used in interface", () => {
    const findings = runE011(
      "src/example.ts",
      `
        import type { UserDto } from "./types";

        export interface ViewModel {
          user: UserDto;
        }
      `,
    );

    expect(findings).toHaveLength(0);
  });

  test("negative: does not flag multiline type-only import when used", () => {
    const findings = runE011(
      "src/example.ts",
      `
        import type {
          Finding,
          GroupedFinding,
        } from "./finding.types";

        export function groupFinding(finding: Finding): GroupedFinding {
          return { finding } as unknown as GroupedFinding;
        }
      `,
    );

    expect(findings).toHaveLength(0);
  });

  test("positive: flags only unused specifier from multiline type-only import", () => {
    const findings = runE011(
      "src/example.ts",
      `
        import type {
          UsedType,
          UnusedType,
        } from "./types";

        export type Result = UsedType;
      `,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.message).toMatch(/type-only symbol/i);
    expect(findings[0]?.evidence?.some((entry) =>
      JSON.stringify(entry).includes("UnusedType"),
    )).toBe(true);
  });

  test("negative: does not flag inline type import when used", () => {
    const findings = runE011(
      "src/example.ts",
      `
        import { build, type BuildOptions } from "./builder";

        export function run(options: BuildOptions) {
          return build(options);
        }
      `,
    );

    expect(findings).toHaveLength(0);
  });
  test("negative: does not flag type-only import used in function return type array", () => {
    const source = `
      import type { Finding } from "../../findings/finding.types";

      export type CrossFileDetector = {
        detect: (context: unknown) => Finding[];
      };
    `;

    const findings = e011TypeOnlyImportNotUsed.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "packages/quality/src/rules/cross-file/cross-file-rule-types.ts",
          source,
        },
      ],
    });

    expect(findings).toEqual([]);
  });


  test("negative: does not hang on ecosystem detector pattern-heavy source", () => {
    const source = `
import type { EcosystemSignal } from "./types";

const ECOSYSTEM_PATTERNS = [
  { category: "framework", name: "next", pattern: /(^|\/)next\.config\.(js|mjs|cjs|ts)$/i, weight: 10 },
  { category: "framework", name: "vite", pattern: /(^|\/)vite\.config\.(js|mjs|cjs|ts)$/i, weight: 8 },
  { category: "framework", name: "astro", pattern: /(^|\/)astro\.config\.(js|mjs|cjs|ts)$/i, weight: 10 },
  { category: "bundler", name: "vite", pattern: /(^|\/)vite\.config\.(js|mjs|cjs|ts)$/i, weight: 8 },
];

export function detect(input: string): EcosystemSignal[] {
  return ECOSYSTEM_PATTERNS
    .filter((entry) => entry.pattern.test(input))
    .map((entry) => ({
      category: entry.category,
      name: entry.name,
      confidence: "likely",
      weight: entry.weight,
    }));
}
`;

    const startedAt = Date.now();

    const findings = e011TypeOnlyImportNotUsed.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "packages/quality/src/rules/core/run-rules.ts",
          source,
          language: "typescript",
        },
      ],
      options: {
        filePath: "packages/quality/src/rules/core/run-rules.ts",
      },
    });

    expect(Date.now() - startedAt).toBeLessThan(250);
    expect(Array.isArray(findings)).toBe(true);
  });


  test("negative: does not hang on the real rule executor source file", () => {
    const source = readFileSync(
      "packages/quality/src/rules/core/run-rules.ts",
      "utf8",
    );

    const startedAt = Date.now();

    const findings = e011TypeOnlyImportNotUsed.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "packages/quality/src/rules/core/run-rules.ts",
          source,
          language: "typescript",
        },
      ],
      options: {
        filePath: "packages/quality/src/rules/core/run-rules.ts",
      },
    });

    expect(Date.now() - startedAt).toBeLessThan(500);
    expect(Array.isArray(findings)).toBe(true);
  });


  test("negative: does not flag used type imports in real engine files", () => {
    const files = [
      "packages/quality/src/rules/core/run-rules.ts",
      "packages/quality/src/rules/registry/rule-registry.ts",
      "packages/quality/src/profiler/detect-framework.ts",
    ];

    for (const filePath of files) {
      const source = readFileSync(filePath, "utf8");

      const findings = e011TypeOnlyImportNotUsed.detect({
        parsedFiles: [
          {
            ok: true,
            filePath,
            source,
            language: "typescript",
          },
        ],
        options: {
          filePath,
        },
      });

      expect(findings).toEqual([]);
    }
  });

  test("negative: does not flag used type imports in real rule files", () => {
    const files = [
      "packages/quality/src/rules/api/d007-missing-schema-validation.ts",
      "packages/quality/src/rules/api/d008-database-call-inside-ui.ts",
      "packages/quality/src/rules/typescript/e011-type-only-import-not-used.ts",
    ];

    for (const filePath of files) {
      const source = readFileSync(filePath, "utf8");

      const findings = e011TypeOnlyImportNotUsed.detect({
        parsedFiles: [
          {
            ok: true,
            filePath,
            source,
            language: "typescript",
          },
        ],
        options: {
          filePath,
        },
      });

      expect(findings).toEqual([]);
    }
  });

});
