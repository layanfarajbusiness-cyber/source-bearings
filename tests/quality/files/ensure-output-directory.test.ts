import { describe, expect, test } from "vitest";
import {
  buildOutputFilePath,
  ensureCacheOutputDirectory,
  ensureDebugOutputDirectory,
  ensureOutputDirectory,
  ensureReportOutputDirectory,
  getOutputDirectoryOrThrow,
  isOutputDirectoryReady,
  normalizeOutputFileName,
} from "@procli/quality/output/ensure-output-directory";

describe("ensure-output-directory", () => {
  test("defaults to the quality output directory and normalizes root paths", () => {
    const result = ensureReportOutputDirectory(undefined, {
      rootPath: "./repo",
      existingPaths: [".procli/quality"],
      directoryPaths: [".procli/quality"],
    });

    expect(result).toMatchObject({
      status: "ready",
      outputDirectory: ".procli/quality",
      absoluteLikePath: "repo/.procli/quality",
      kind: "report",
      exists: true,
      isDirectory: true,
    });
    expect(isOutputDirectoryReady(result)).toBe(true);
  });

  test("blocks unsafe output paths by default", () => {
    expect(ensureOutputDirectory("../outside").status).toBe("blocked");
    expect(ensureOutputDirectory("/tmp/procli").status).toBe("blocked");
    expect(ensureOutputDirectory(".git/quality").status).toBe("blocked");
    expect(ensureOutputDirectory("node_modules/report").status).toBe("blocked");
  });

  test("reports missing or non-directory outputs", () => {
    expect(
      ensureOutputDirectory("reports", {
        createIfMissing: false,
        existingPaths: ["other"],
        directoryPaths: [],
      }),
    ).toMatchObject({
      status: "missing",
      created: false,
    });

    expect(
      ensureOutputDirectory("reports/output.json", {
        existingPaths: ["reports/output.json"],
        directoryPaths: ["reports"],
      }),
    ).toMatchObject({
      status: "not-directory",
      exists: true,
      isDirectory: false,
    });
  });

  test("creates kind-specific output directory decisions", () => {
    expect(ensureDebugOutputDirectory().kind).toBe("debug");
    expect(ensureDebugOutputDirectory().outputDirectory).toBe(
      ".procli/quality/debug",
    );
    expect(ensureCacheOutputDirectory().kind).toBe("cache");
    expect(ensureCacheOutputDirectory().outputDirectory).toBe(
      ".procli/cache/quality",
    );
    expect(
      ensureOutputDirectory("reports", {
        kind: "markdown",
        existingPaths: ["other"],
      }),
    ).toMatchObject({
      status: "created",
      created: true,
      kind: "markdown",
    });
  });

  test("throws when an output directory cannot be prepared", () => {
    expect(() => getOutputDirectoryOrThrow("../outside")).toThrow(
      "paths outside the project root are not allowed",
    );
    expect(getOutputDirectoryOrThrow("reports")).toBe("reports");
  });

  test("builds safe output file paths and fallback file names", () => {
    expect(
      buildOutputFilePath({
        rootPath: "./repo",
        outputDirectory: ".procli/quality",
        fileName: "../quality report!.json",
      }),
    ).toBe("repo/.procli/quality/..-quality-report-.json");
    expect(normalizeOutputFileName("")).toBe("quality-report.txt");
    expect(normalizeOutputFileName("../nested/report.md")).toBe(
      "..-nested-report.md",
    );
  });
});
