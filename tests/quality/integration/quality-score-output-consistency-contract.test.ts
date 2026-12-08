import { describe, expect, it } from "vitest";

import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";
import { renderTerminalReport } from "@procli/quality/renderers/terminal-renderer";
import { runQualityScan } from "@procli/quality/run-quality-scan";

const scoreConsistencyFixture = "tests/fixtures/typescript-unsafe-app";

function stripAnsi(value: string): string {
  return String(value).replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
}

function renderResultToString(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (value && typeof value === "object") {
    const candidate = value as {
      output?: unknown;
      text?: unknown;
      rendered?: unknown;
      content?: unknown;
      value?: unknown;
    };

    for (const key of ["output", "text", "rendered", "content", "value"] as const) {
      if (typeof candidate[key] === "string") {
        return candidate[key];
      }
    }
  }

  throw new Error(`Renderer did not return a string-like result: ${JSON.stringify(value)}`);
}

function parseTerminalScore(output: unknown): { score: number; grade: string } {
  const clean = stripAnsi(renderResultToString(output));
  const scoreLine = clean.split(/\r?\n/).find((line) => line.includes("Score:"));

  if (!scoreLine) {
    throw new Error("Terminal output did not contain a Score line.");
  }

  const modernMatch = scoreLine.match(/Score:\s*(\d+)\/100\s*[—-]\s*([A-F])/);
  const legacyMatch = scoreLine.match(/Score:\s*(\d+)\s*\/\s*([A-F])/);
  const match = modernMatch ?? legacyMatch;

  if (!match) {
    throw new Error(`Could not parse terminal score line: ${scoreLine}`);
  }

  return {
    score: Number(match[1]),
    grade: match[2],
  };
}

describe("quality score output consistency contract", () => {
  it("keeps the public score stable across terminal, json, and json include-raw output modes", async () => {
    const terminalReport = await runQualityScan({
      rootPath: scoreConsistencyFixture,
      options: {
        details: true,
      },
    });

    const jsonReport = await runQualityScan({
      rootPath: scoreConsistencyFixture,
      options: {
        json: true,
      },
    });

    const rawJsonReport = await runQualityScan({
      rootPath: scoreConsistencyFixture,
      options: {
        json: true,
        includeRaw: true,
      },
    });

    const terminalScore = parseTerminalScore(
      renderTerminalReport(terminalReport, {
        useColor: false,
      }),
    );

    const jsonOutput = JSON.parse(renderPublicJsonReport(jsonReport));
    const rawJsonOutput = JSON.parse(renderPublicJsonReport(rawJsonReport));

    expect(terminalScore).toEqual({
      score: jsonOutput.summary.overallScore,
      grade: jsonOutput.summary.grade,
    });

    expect(rawJsonOutput.summary.overallScore).toBe(jsonOutput.summary.overallScore);
    expect(rawJsonOutput.summary.grade).toBe(jsonOutput.summary.grade);
  }, 30_000);
});
