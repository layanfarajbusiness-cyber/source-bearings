import { describe, expect, test } from "vitest";
import {
  BINARY_FILE_EXTENSIONS,
  TEXT_FILE_EXTENSIONS,
  detectBinaryFileKind,
  getBinaryFileReason,
  hasBinaryBytePattern,
  hasTextFileExtension,
  isBinaryBuffer,
  isBinaryFile,
  isBinaryFileExtension,
  isProbablyTextBuffer,
  normalizeBinaryFileInput,
} from "@procli/quality/discovery/is-binary-file";

describe("is-binary-file", () => {
  test("detects binary file by common binary extension", () => {
    expect(isBinaryFile("public/logo.png")).toBe(true);
    expect(isBinaryFile("public/photo.jpg")).toBe(true);
    expect(isBinaryFile("public/icon.ico")).toBe(true);
    expect(isBinaryFile("assets/font.woff2")).toBe(true);
    expect(isBinaryFile("archive.zip")).toBe(true);
  });

  test("does not treat source files as binary by extension", () => {
    expect(isBinaryFile("src/app/page.tsx")).toBe(false);
    expect(isBinaryFile("src/lib/api.ts")).toBe(false);
    expect(isBinaryFile("package.json")).toBe(false);
    expect(isBinaryFile("README.md")).toBe(false);
    expect(isBinaryFile("src/app/globals.css")).toBe(false);
  });

  test("detects binary buffer with null bytes", () => {
    const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]);

    expect(isBinaryBuffer(buffer)).toBe(true);
    expect(hasBinaryBytePattern(buffer)).toBe(true);
    expect(isProbablyTextBuffer(buffer)).toBe(false);
  });

  test("does not treat normal UTF-8 text buffer as binary", () => {
    const buffer = Buffer.from(
      "export function add(a: number, b: number) {\n  return a + b;\n}\n",
      "utf8",
    );

    expect(isBinaryBuffer(buffer)).toBe(false);
    expect(hasBinaryBytePattern(buffer)).toBe(false);
    expect(isProbablyTextBuffer(buffer)).toBe(true);
  });

  test("does not treat JSON buffer as binary", () => {
    const buffer = Buffer.from(
      JSON.stringify({
        name: "procli",
        scripts: {
          test: "vitest",
        },
      }),
      "utf8",
    );

    expect(isBinaryBuffer(buffer)).toBe(false);
    expect(isProbablyTextBuffer(buffer)).toBe(true);
  });

  test("detects binary from file path and buffer together", () => {
    expect(
      isBinaryFile({
        filePath: "src/unknown.dat",
        buffer: Buffer.from([0x00, 0x01, 0x02, 0x03]),
      }),
    ).toBe(true);
  });

  test("uses text extension as strong text signal when buffer is text", () => {
    expect(
      isBinaryFile({
        filePath: "src/lib/api.ts",
        buffer: Buffer.from("export const api = {};", "utf8"),
      }),
    ).toBe(false);
  });

  test("binary buffer still wins even if extension looks textual", () => {
    expect(
      isBinaryFile({
        filePath: "src/lib/api.ts",
        buffer: Buffer.from([0x00, 0x01, 0x02, 0x03]),
      }),
    ).toBe(true);
  });

  test("detects binary file extension case-insensitively", () => {
    expect(isBinaryFileExtension(".PNG")).toBe(true);
    expect(isBinaryFileExtension("JPG")).toBe(true);
    expect(isBinaryFileExtension("Pdf")).toBe(true);
    expect(isBinaryFileExtension(".tsx")).toBe(false);
  });

  test("detects text file extension case-insensitively", () => {
    expect(hasTextFileExtension("src/app/PAGE.TSX")).toBe(true);
    expect(hasTextFileExtension("README.MD")).toBe(true);
    expect(hasTextFileExtension("package.JSON")).toBe(true);
    expect(hasTextFileExtension("public/logo.PNG")).toBe(false);
  });

  test("detects binary kind by extension", () => {
    expect(detectBinaryFileKind("public/logo.png")).toBe("image");
    expect(detectBinaryFileKind("public/photo.jpeg")).toBe("image");
    expect(detectBinaryFileKind("assets/font.woff")).toBe("font");
    expect(detectBinaryFileKind("assets/font.ttf")).toBe("font");
    expect(detectBinaryFileKind("archive.zip")).toBe("archive");
    expect(detectBinaryFileKind("document.pdf")).toBe("document");
    expect(detectBinaryFileKind("video.mp4")).toBe("media");
    expect(detectBinaryFileKind("audio.mp3")).toBe("media");
  });

  test("returns unknown kind for non-binary extension", () => {
    expect(detectBinaryFileKind("src/app/page.tsx")).toBe("text");
    expect(detectBinaryFileKind("unknown.custom")).toBe("unknown");
  });

  test("returns reason for binary extension", () => {
    const reason = getBinaryFileReason({
      filePath: "public/logo.png",
    });

    expect(reason).toContain("binary extension");
    expect(reason).toContain(".png");
  });

  test("returns reason for null byte pattern", () => {
    const reason = getBinaryFileReason({
      filePath: "unknown.file",
      buffer: Buffer.from([0x00, 0x01, 0x02]),
    });

    expect(reason).toContain("binary byte pattern");
  });

  test("returns text reason for known text file", () => {
    const reason = getBinaryFileReason({
      filePath: "src/app/page.tsx",
      buffer: Buffer.from("export default function Page() {}", "utf8"),
    });

    expect(reason).toContain("text");
  });

  test("normalizes binary file input from string", () => {
    const input = normalizeBinaryFileInput("src/app/page.tsx");

    expect(input.filePath).toBe("src/app/page.tsx");
    expect(input.buffer).toBeUndefined();
  });

  test("normalizes binary file input from object", () => {
    const buffer = Buffer.from("hello", "utf8");

    const input = normalizeBinaryFileInput({
      filePath: "./src/app/page.tsx",
      buffer,
    });

    expect(input.filePath).toBe("src/app/page.tsx");
    expect(input.buffer).toBe(buffer);
  });

  test("normalizes Windows paths", () => {
    const input = normalizeBinaryFileInput("src\\app\\page.tsx");

    expect(input.filePath).toBe("src/app/page.tsx");
    expect(isBinaryFile("public\\logo.png")).toBe(true);
  });

  test("handles empty file path safely", () => {
    expect(isBinaryFile("")).toBe(false);

    const input = normalizeBinaryFileInput("");

    expect(input.filePath).toBe("");
  });

  test("handles empty buffer as text", () => {
    const buffer = Buffer.from([]);

    expect(isBinaryBuffer(buffer)).toBe(false);
    expect(isProbablyTextBuffer(buffer)).toBe(true);
    expect(
      isBinaryFile({
        filePath: "empty.unknown",
        buffer,
      }),
    ).toBe(false);
  });

  test("handles whitespace-only text buffer", () => {
    const buffer = Buffer.from("   \n\t\n", "utf8");

    expect(isBinaryBuffer(buffer)).toBe(false);
    expect(isProbablyTextBuffer(buffer)).toBe(true);
  });

  test("handles unicode text buffer", () => {
    const buffer = Buffer.from("مرحبا\nhello\näöü\n", "utf8");

    expect(isBinaryBuffer(buffer)).toBe(false);
    expect(isProbablyTextBuffer(buffer)).toBe(true);
  });

  test("detects high-control-byte binary buffer", () => {
    const buffer = Buffer.from([
      0x01, 0x02, 0x03, 0x04, 0x05,
      0x06, 0x07, 0x08, 0x0e, 0x0f,
      0x10, 0x11, 0x12, 0x13,
    ]);

    expect(isBinaryBuffer(buffer)).toBe(true);
    expect(hasBinaryBytePattern(buffer)).toBe(true);
  });

  test("does not treat allowed control characters as binary", () => {
    const buffer = Buffer.from("line 1\nline 2\r\n\tindented\n", "utf8");

    expect(isBinaryBuffer(buffer)).toBe(false);
    expect(hasBinaryBytePattern(buffer)).toBe(false);
  });

  test("binary extension constants include common binary formats", () => {
    expect(BINARY_FILE_EXTENSIONS).toEqual(
      expect.arrayContaining([
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".ico",
        ".pdf",
        ".zip",
        ".woff",
        ".woff2",
      ]),
    );
  });

  test("text extension constants include common project formats", () => {
    expect(TEXT_FILE_EXTENSIONS).toEqual(
      expect.arrayContaining([
        ".ts",
        ".tsx",
        ".js",
        ".jsx",
        ".json",
        ".md",
        ".css",
        ".html",
        ".yml",
        ".yaml",
      ]),
    );
  });

  test("binary and text extension lists do not overlap", () => {
    const binary = new Set(BINARY_FILE_EXTENSIONS.map((extension) => extension.toLowerCase()));
    const overlap = TEXT_FILE_EXTENSIONS.filter((extension) =>
      binary.has(extension.toLowerCase()),
    );

    expect(overlap).toEqual([]);
  });
});