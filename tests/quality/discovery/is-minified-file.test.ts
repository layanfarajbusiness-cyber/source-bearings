import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import {
  detectMinifiedContent,
  isMinifiableExtension,
  isMinifiedContent,
  isMinifiedSourceFile,
} from "@procli/quality/discovery/is-minified-file";
import { discoverFiles } from "@procli/quality/discovery/discover-files";

const tempDirs: string[] = [];
const NORMAL_SOURCE = Array.from(
  { length: 200 },
  (_, index) => `const value${index} = doSomething(${index});`,
).join("\n");
const BUNDLE = `!function(e){var t={};${"a".repeat(6000)}}();`;

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("detectMinifiedContent", () => {
  test("flags a single very long line", () => {
    const result = detectMinifiedContent(BUNDLE);
    expect(result.minified).toBe(true);
    expect(result.maxLineLength).toBeGreaterThanOrEqual(3000);
  });

  test("flags consistently long average lines", () => {
    const source = Array.from({ length: 5 }, () => "b".repeat(700)).join("\n");
    expect(isMinifiedContent(source)).toBe(true);
  });

  test("does not flag ordinary multi-line source", () => {
    expect(isMinifiedContent(NORMAL_SOURCE)).toBe(false);
  });

  test("does not flag short content", () => {
    expect(isMinifiedContent("const a = 1;\n")).toBe(false);
  });
});

describe("isMinifiableExtension", () => {
  test("includes bundler output extensions and excludes TypeScript", () => {
    expect(isMinifiableExtension(".js")).toBe(true);
    expect(isMinifiableExtension(".css")).toBe(true);
    expect(isMinifiableExtension(".ts")).toBe(false);
    expect(isMinifiableExtension(".tsx")).toBe(false);
  });

  test("isMinifiedSourceFile gates on extension", () => {
    expect(isMinifiedSourceFile({ extension: ".ts", source: BUNDLE })).toBe(false);
    expect(isMinifiedSourceFile({ extension: ".js", source: BUNDLE })).toBe(true);
  });
});

describe("discoverFiles minified handling", () => {
  test("skips minified JS/CSS output but keeps real source", async () => {
    const root = await mkdtemp(join(tmpdir(), "procli-minified-"));
    tempDirs.push(root);

    await writeFile(join(root, "app.js"), `${NORMAL_SOURCE}\n`, "utf8");
    await writeFile(join(root, "vendor.js"), `${BUNDLE}\n`, "utf8");
    await writeFile(join(root, "index.ts"), "export const a = 1;\n", "utf8");

    const manifest = await discoverFiles(root);
    const byPath = new Map(
      manifest.entries.map((entry) => [entry.relativePath, entry]),
    );

    expect(byPath.get("vendor.js")?.status).toBe("skipped");
    expect(byPath.get("vendor.js")?.skipKind).toBe("minified");
    expect(byPath.get("app.js")?.status).toBe("included");
    expect(byPath.get("index.ts")?.status).toBe("included");
  });
});
