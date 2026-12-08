import { describe, expect, it } from "vitest";
import { x009InconsistentEnvironmentVariableAccess } from "@procli/quality/rules/cross-file/x009-inconsistent-environment-variable-access";

function createContext(source: string): unknown {
  return {
    files: [
      {
        path: "src/audit/patterns/secret-in-source-v2.ts",
        relativePath: "src/audit/patterns/secret-in-source-v2.ts",
        source,
        content: source,
        text: source,
        size: source.length,
        lineCount: source.split("\n").length,
        extension: ".ts",
      },
    ],
  };
}

describe("X009 environment access false positive regression", () => {
  it("does not flag process.env text inside string literals used by source scanners", () => {
    const source = [
      "function isSafetyLine(line: string): boolean {",
      '  return line.includes("process.env.") || line.includes("import.meta.env.");',
      "}",
    ].join("\n");

    const findings = x009InconsistentEnvironmentVariableAccess.detect(
      createContext(source) as never,
    );

    expect(findings).toHaveLength(0);
  });

  it("still flags real process.env access", () => {
    const source = [
      "export function readEnv(): string | undefined {",
      "  return process.env.SECRET_KEY;",
      "}",
    ].join("\n");

    const findings = x009InconsistentEnvironmentVariableAccess.detect(
      createContext(source) as never,
    );

    expect(findings.length).toBeGreaterThan(0);
  });
  it("does not flag direct process.env access inside a central env helper file", () => {
    const source = [
      "export function readAuditEnvironment(): { nodeEnv: string | undefined } {",
      "  return { nodeEnv: process.env.NODE_ENV };",
      "}",
    ].join("\n");

    const context = {
      files: [
        {
          path: "src/audit/shared/audit-env.ts",
          relativePath: "src/audit/shared/audit-env.ts",
          source,
          content: source,
          text: source,
          size: source.length,
          lineCount: source.split("\n").length,
          extension: ".ts",
        },
      ],
    };

    const findings = x009InconsistentEnvironmentVariableAccess.detect(
      context as never,
    );

    expect(findings).toHaveLength(0);
  });

});
