import { describe, expect, test } from "vitest";
import {
  createJsonParseError,
  createJsonParseResult,
  getJsonParseSummary,
  hasJsonParseError,
  isJsonSupportedExtension,
  normalizeJsonParseInput,
  normalizeJsonParseResult,
  parseJsonFile,
  parseJsonFiles,
  parseJsonSource,
} from "@procli/quality/parser/parse-json-file";

describe("parse-json-file", () => {
  test("parses valid JSON object", () => {
    const result = parseJsonFile({
      filePath: "package.json",
      source: JSON.stringify(
        {
          name: "procli",
          private: true,
          scripts: {
            test: "vitest",
          },
        },
        null,
        2,
      ),
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("parsed");
    expect(result.filePath).toBe("package.json");
    expect(result.relativePath).toBe("package.json");
    expect(result.value).toMatchObject({
      name: "procli",
      private: true,
    });
    expect(result.error).toBeUndefined();
    expect(result.lineCount).toBeGreaterThan(0);
    expect(result.nonEmptyLineCount).toBeGreaterThan(0);
  });

  test("parses valid JSON array", () => {
    const result = parseJsonFile({
      filePath: "data/users.json",
      source: JSON.stringify(
        [
          {
            id: "1",
            name: "Samir",
          },
        ],
        null,
        2,
      ),
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("parsed");
    expect(Array.isArray(result.value)).toBe(true);
    expect(result.error).toBeUndefined();
  });

  test("parses primitive JSON values", () => {
    expect(
      parseJsonFile({
        filePath: "data/string.json",
        source: JSON.stringify("hello"),
      }).value,
    ).toBe("hello");

    expect(
      parseJsonFile({
        filePath: "data/number.json",
        source: "123",
      }).value,
    ).toBe(123);

    expect(
      parseJsonFile({
        filePath: "data/boolean.json",
        source: "true",
      }).value,
    ).toBe(true);

    expect(
      parseJsonFile({
        filePath: "data/null.json",
        source: "null",
      }).value,
    ).toBeNull();
  });

  test("returns parse error for invalid JSON", () => {
    const result = parseJsonFile({
      filePath: "package.json",
      source: `
        {
          "name": "procli",
          "private": true,
        }
      `,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.value).toBeUndefined();
    expect(result.error).toBeDefined();
    expect(result.source).toContain('"name"');
    expect(hasJsonParseError(result)).toBe(true);
  });

  test("returns parse error for empty JSON source", () => {
    const result = parseJsonFile({
      filePath: "empty.json",
      source: "   \n",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.value).toBeUndefined();
    expect(result.error).toContain("empty");
  });

  test("removes BOM before parsing", () => {
    const result = parseJsonFile({
      filePath: "package.json",
      source: `\uFEFF${JSON.stringify({ name: "procli" })}`,
    });

    expect(result.ok).toBe(true);
    expect(result.value).toEqual({
      name: "procli",
    });
  });

  test("normalizes Windows line endings", () => {
    const result = parseJsonFile({
      filePath: "package.json",
      source: '{\r\n  "name": "procli"\r\n}\r\n',
    });

    expect(result.ok).toBe(true);
    expect(result.source).toBe('{\n  "name": "procli"\n}\n');
    expect(result.lineCount).toBe(3);
    expect(result.nonEmptyLineCount).toBe(3);
  });

  test("parseJsonSource parses source directly", () => {
    const result = parseJsonSource({
      filePath: "tsconfig.json",
      source: JSON.stringify({
        compilerOptions: {
          strict: true,
        },
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("tsconfig.json");
    expect(result.value).toMatchObject({
      compilerOptions: {
        strict: true,
      },
    });
  });

  test("returns unsupported result for non-json extension", () => {
    const result = parseJsonFile({
      filePath: "README.md",
      source: "{}",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("unsupported");
    expect(result.value).toBeUndefined();
    expect(result.error).toContain("Unsupported");
  });

  test("supports .json and common json-like config names", () => {
    expect(isJsonSupportedExtension("package.json")).toBe(true);
    expect(isJsonSupportedExtension("tsconfig.json")).toBe(true);
    expect(isJsonSupportedExtension("data/config.JSON")).toBe(true);

    expect(isJsonSupportedExtension("README.md")).toBe(false);
    expect(isJsonSupportedExtension("src/app/page.tsx")).toBe(false);
    expect(isJsonSupportedExtension("styles.css")).toBe(false);
  });

  test("normalizes json parse input", () => {
    const input = normalizeJsonParseInput({
      filePath: "./config\\package.json",
      source: '\uFEFF{\r\n  "name": "procli"\r\n}\r\n',
      rootPath: "./repo",
    });

    expect(input.filePath).toBe("config/package.json");
    expect(input.relativePath).toBe("config/package.json");
    expect(input.rootPath).toBe("repo");
    expect(input.source).toBe('{\n  "name": "procli"\n}\n');
  });

  test("normalizes json parse result", () => {
    const result = normalizeJsonParseResult({
      ok: true,
      status: "parsed",
      filePath: "./package.json",
      relativePath: "./package.json",
      source: '\uFEFF{\r\n  "name": "procli"\r\n}\r\n',
      value: {
        name: "procli",
      },
      error: " ",
      lineCount: -1,
      nonEmptyLineCount: -1,
      sizeBytes: -1,
    });

    expect(result.ok).toBe(true);
    expect(result.filePath).toBe("package.json");
    expect(result.relativePath).toBe("package.json");
    expect(result.source).toBe('{\n  "name": "procli"\n}\n');
    expect(result.error).toBeUndefined();
    expect(result.lineCount).toBe(3);
    expect(result.nonEmptyLineCount).toBe(3);
    expect(result.sizeBytes).toBe(0);
  });

  test("creates successful JSON parse result", () => {
    const result = createJsonParseResult({
      filePath: "./package.json",
      source: JSON.stringify({
        name: "procli",
      }),
      value: {
        name: "procli",
      },
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe("parsed");
    expect(result.filePath).toBe("package.json");
    expect(result.relativePath).toBe("package.json");
    expect(result.value).toEqual({
      name: "procli",
    });
    expect(result.error).toBeUndefined();
  });

  test("creates JSON parse error result", () => {
    const result = createJsonParseError({
      filePath: "./package.json",
      source: "{ bad json",
      error: "Unexpected token b",
      status: "parse-error",
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe("parse-error");
    expect(result.filePath).toBe("package.json");
    expect(result.source).toBe("{ bad json");
    expect(result.value).toBeUndefined();
    expect(result.error).toContain("Unexpected token b");
  });

  test("hasJsonParseError returns true only for parse errors", () => {
    const valid = parseJsonFile({
      filePath: "package.json",
      source: "{}",
    });

    const invalid = parseJsonFile({
      filePath: "package.json",
      source: "{ bad",
    });

    const unsupported = parseJsonFile({
      filePath: "README.md",
      source: "{}",
    });

    expect(hasJsonParseError(valid)).toBe(false);
    expect(hasJsonParseError(invalid)).toBe(true);
    expect(hasJsonParseError(unsupported)).toBe(false);
  });

  test("parses multiple JSON files", () => {
    const result = parseJsonFiles([
      {
        filePath: "package.json",
        source: JSON.stringify({
          name: "procli",
        }),
      },
      {
        filePath: "tsconfig.json",
        source: JSON.stringify({
          compilerOptions: {
            strict: true,
          },
        }),
      },
      {
        filePath: "bad.json",
        source: "{ bad",
      },
      {
        filePath: "README.md",
        source: "{}",
      },
    ]);

    expect(result.results).toHaveLength(4);
    expect(result.parsedFiles).toHaveLength(2);
    expect(result.erroredFiles).toHaveLength(1);
    expect(result.unsupportedFiles).toHaveLength(1);
    expect(result.byPath.get("package.json")?.ok).toBe(true);
    expect(result.byPath.get("bad.json")?.status).toBe("parse-error");
    expect(result.byPath.get("README.md")?.status).toBe("unsupported");
    expect(result.summary.totalFiles).toBe(4);
    expect(result.summary.parsedFiles).toBe(2);
    expect(result.summary.erroredFiles).toBe(1);
    expect(result.summary.unsupportedFiles).toBe(1);
  });

  test("parseJsonFiles handles empty list", () => {
    const result = parseJsonFiles([]);

    expect(result.results).toEqual([]);
    expect(result.parsedFiles).toEqual([]);
    expect(result.erroredFiles).toEqual([]);
    expect(result.unsupportedFiles).toEqual([]);
    expect(result.byPath.size).toBe(0);
    expect(result.summary.totalFiles).toBe(0);
    expect(result.summary.parsedFiles).toBe(0);
    expect(result.summary.erroredFiles).toBe(0);
    expect(result.summary.unsupportedFiles).toBe(0);
    expect(result.summary.hasParseErrors).toBe(false);
  });

  test("summarizes JSON parse results", () => {
    const results = [
      parseJsonFile({
        filePath: "package.json",
        source: "{}",
      }),
      parseJsonFile({
        filePath: "tsconfig.json",
        source: "{}",
      }),
      parseJsonFile({
        filePath: "bad.json",
        source: "{ bad",
      }),
      parseJsonFile({
        filePath: "README.md",
        source: "{}",
      }),
    ];

    const summary = getJsonParseSummary(results);

    expect(summary.totalFiles).toBe(4);
    expect(summary.parsedFiles).toBe(2);
    expect(summary.erroredFiles).toBe(1);
    expect(summary.unsupportedFiles).toBe(1);
    expect(summary.hasParseErrors).toBe(true);
    expect(summary.totalLines).toBeGreaterThanOrEqual(0);
    expect(summary.totalNonEmptyLines).toBeGreaterThanOrEqual(0);
    expect(summary.totalBytes).toBeGreaterThanOrEqual(0);
  });

  test("normalizes Windows paths during parsing", () => {
    const result = parseJsonFile({
      filePath: "config\\package.json",
      source: "{}",
    });

    expect(result.filePath).toBe("config/package.json");
    expect(result.relativePath).toBe("config/package.json");
    expect(result.ok).toBe(true);
  });

  test("keeps source text when JSON parse fails", () => {
    const source = `
      {
        "name": "procli",
      }
    `;

    const result = parseJsonFile({
      filePath: "package.json",
      source,
    });

    expect(result.ok).toBe(false);
    expect(result.source).toBe(source);
    expect(result.error).toBeDefined();
  });

  test("handles deeply nested JSON safely", () => {
    const result = parseJsonFile({
      filePath: "config/nested.json",
      source: JSON.stringify({
        level1: {
          level2: {
            level3: {
              enabled: true,
              values: [1, 2, 3],
            },
          },
        },
      }),
    });

    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({
      level1: {
        level2: {
          level3: {
            enabled: true,
            values: [1, 2, 3],
          },
        },
      },
    });
  });

  test("does not mutate parsed JSON value", () => {
    const source = JSON.stringify({
      name: "procli",
      scripts: {
        test: "vitest",
      },
    });

    const first = parseJsonFile({
      filePath: "package.json",
      source,
    });

    const second = parseJsonFile({
      filePath: "package.json",
      source,
    });

    expect(first.value).toEqual(second.value);
    expect(first.value).not.toBe(second.value);
  });
});