import { describe, expect, test } from "vitest";
import {
  basename,
  basenameWithoutExtension,
  extensionOf,
  isBinaryOrAssetPath,
  isGeneratedOrVendorPath,
  normalizePath,
} from "@procli/quality/rules/shared/path-utils";

describe("shared path utilities", () => {
  test("normalizes Windows and repeated paths", () => {
    expect(normalizePath(".\\src\\\\app\\page.tsx")).toBe("src/app/page.tsx");
  });

  test("gets basename", () => {
    expect(basename("src/app/page.tsx")).toBe("page.tsx");
  });

  test("gets extension", () => {
    expect(extensionOf("src/app/page.TSX")).toBe("tsx");
  });

  test("gets basename without extension", () => {
    expect(basenameWithoutExtension("src/app/page.test.tsx")).toBe("page.test");
    expect(basenameWithoutExtension("README")).toBe("README");
  });

  test("detects generated or vendor paths", () => {
    expect(isGeneratedOrVendorPath("node_modules/pkg/index.ts")).toBe(true);
    expect(isGeneratedOrVendorPath("src/app/page.tsx")).toBe(false);
  });

  test("detects binary or asset paths", () => {
    expect(isBinaryOrAssetPath("public/logo.svg")).toBe(true);
    expect(isBinaryOrAssetPath("src/app/page.tsx")).toBe(false);
  });
});
