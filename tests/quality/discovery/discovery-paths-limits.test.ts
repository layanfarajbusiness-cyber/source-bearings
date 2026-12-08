import { describe, expect, test } from "vitest";
import {
  MAX_PATH_LENGTH,
  MAX_PATH_SEGMENT_LENGTH,
  hasExcessivePathLength,
} from "@procli/quality/discovery/discovery-paths";
import {
  dedupeManifestEntries,
  normalizeManifestEntry,
} from "@procli/quality/discovery/discovery-manifest";

describe("hasExcessivePathLength", () => {
  test("accepts ordinary paths", () => {
    expect(hasExcessivePathLength("src/quality/discovery/index.ts")).toBe(false);
    expect(hasExcessivePathLength("")).toBe(false);
  });

  test("rejects an over-long path segment", () => {
    const longSegment = "a".repeat(MAX_PATH_SEGMENT_LENGTH + 1);
    expect(hasExcessivePathLength(`src/${longSegment}.ts`)).toBe(true);
  });

  test("rejects an over-long total path", () => {
    const deep = Array.from({ length: 60 }, () => "segment".repeat(20)).join("/");
    expect(deep.length).toBeGreaterThan(MAX_PATH_LENGTH);
    expect(hasExcessivePathLength(deep)).toBe(true);
  });
});

describe("dedupeManifestEntries", () => {
  const make = (relativePath: string, absolutePath: string) =>
    normalizeManifestEntry({
      filePath: relativePath,
      relativePath,
      absolutePath,
      status: "included",
    });

  test("collapses entries that share an absolute path, keeping the first", () => {
    const entries = [
      make("a.ts", "/root/a.ts"),
      make("a.ts", "/root/a.ts"),
      make("b.ts", "/root/b.ts"),
    ];

    expect(dedupeManifestEntries(entries)).toHaveLength(2);
  });

  test("keeps case variants as distinct files", () => {
    const entries = [
      make("Foo.ts", "/root/Foo.ts"),
      make("foo.ts", "/root/foo.ts"),
    ];

    const deduped = dedupeManifestEntries(entries);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((entry) => entry.relativePath).sort()).toEqual([
      "Foo.ts",
      "foo.ts",
    ]);
  });
});
