import { describe, expect, test } from "vitest";
import {
  FILE_LANGUAGE_LABELS,
  FILE_LAYER_LABELS,
  FILE_ROLE_LABELS,
  FILE_RUNTIME_LABELS,
  fileLayerRank,
  fileRoleRank,
  fileRuntimeRank,
  getDefaultLayerForRole,
  getDefaultRuntimeForRole,
  getFileLanguageLabel,
  getFileLayerLabel,
  getFileRoleLabel,
  getFileRuntimeLabel,
  getPrimaryFileRole,
  inferLanguageFromExtension,
  isConfigLanguage,
  isFileLanguage,
  isFileLayer,
  isFileRole,
  isFileRuntime,
  isMarkupLanguage,
  isRouteRole,
  isScannableRole,
  isServerRole,
  isSourceCodeLanguage,
  isStyleLanguage,
  isSupportRole,
  isUiRole,
  normalizeFileLanguage,
  normalizeFileLayer,
  normalizeFileRole,
  normalizeFileRuntime,
  sortFileRoles,
} from "@procli/quality/classifier/file-role";

describe("file-role", () => {
  test("exposes labels for known classifier dimensions", () => {
    expect(FILE_ROLE_LABELS.route_handler).toBe("Route Handler");
    expect(FILE_LAYER_LABELS.components).toBe("Components");
    expect(FILE_RUNTIME_LABELS.edge).toBe("Edge");
    expect(FILE_LANGUAGE_LABELS["typescript-react"]).toBe("TypeScript React");
    expect(getFileRoleLabel("api_route")).toBe("API Route");
    expect(getFileLayerLabel("lib")).toBe("Library");
    expect(getFileRuntimeLabel("server")).toBe("Server");
    expect(getFileLanguageLabel("yaml")).toBe("YAML");
  });

  test("recognizes and normalizes valid dimensions", () => {
    expect(isFileRole("route_handler")).toBe(true);
    expect(isFileLayer("components")).toBe(true);
    expect(isFileRuntime("edge")).toBe(true);
    expect(isFileLanguage("typescript-react")).toBe(true);
    expect(normalizeFileRole("api route")).toBe("api_route");
    expect(normalizeFileLayer("Shared")).toBe("shared");
    expect(normalizeFileRuntime("SERVER")).toBe("server");
    expect(normalizeFileLanguage("typescript-react")).toBe("typescript-react");
  });

  test("uses fallbacks for unknown dimensions", () => {
    expect(isFileRole("controller")).toBe(false);
    expect(isFileLayer("domain")).toBe(false);
    expect(isFileRuntime("worker")).toBe(false);
    expect(isFileLanguage("toml")).toBe(false);
    expect(normalizeFileRole("controller", "service")).toBe("service");
    expect(normalizeFileLayer(null, "lib")).toBe("lib");
    expect(normalizeFileRuntime("worker", "shared")).toBe("shared");
    expect(normalizeFileLanguage("toml", "text")).toBe("text");
  });

  test("classifies role families", () => {
    expect(isRouteRole("route_handler")).toBe(true);
    expect(isUiRole("component")).toBe(true);
    expect(isServerRole("service")).toBe(true);
    expect(isSupportRole("fixture")).toBe(true);
    expect(isScannableRole("asset")).toBe(false);
    expect(isScannableRole("component")).toBe(true);
  });

  test("returns default runtime and layer for each role family", () => {
    expect(getDefaultRuntimeForRole("component")).toBe("shared");
    expect(getDefaultRuntimeForRole("route_handler")).toBe("server");
    expect(getDefaultRuntimeForRole("asset")).toBe("client");
    expect(getDefaultLayerForRole("page")).toBe("app");
    expect(getDefaultLayerForRole("api_route")).toBe("pages");
    expect(getDefaultLayerForRole("fixture")).toBe("tests");
    expect(getDefaultLayerForRole("script")).toBe("scripts");
  });

  test("sorts roles by specificity", () => {
    expect(getPrimaryFileRole(["unknown", "component", "route_handler"])).toBe(
      "route_handler",
    );
    expect(getPrimaryFileRole([])).toBe("unknown");
    expect(sortFileRoles(["component", "api_route", "component"])).toEqual([
      "api_route",
      "component",
    ]);
    expect(fileRoleRank("route_handler")).toBeGreaterThan(fileRoleRank("component"));
    expect(fileLayerRank("app")).toBeGreaterThan(fileLayerRank("tests"));
    expect(fileRuntimeRank("server")).toBeGreaterThan(fileRuntimeRank("shared"));
  });

  test("infers language and language families from extensions", () => {
    expect(inferLanguageFromExtension("src/app/page.tsx")).toBe("typescript-react");
    expect(inferLanguageFromExtension(".\\src\\lib\\data.ts")).toBe("typescript");
    expect(inferLanguageFromExtension("src/app/page.jsx")).toBe("javascript-react");
    expect(inferLanguageFromExtension("src/lib/data.mjs")).toBe("javascript");
    expect(inferLanguageFromExtension("package.json")).toBe("json");
    expect(inferLanguageFromExtension("README.mdx")).toBe("markdown");
    expect(inferLanguageFromExtension("src/app/globals.scss")).toBe("css");
    expect(inferLanguageFromExtension("index.html")).toBe("html");
    expect(inferLanguageFromExtension("config.yaml")).toBe("yaml");
    expect(inferLanguageFromExtension("notes.txt")).toBe("text");
    expect(inferLanguageFromExtension("unknown.file")).toBe("unknown");
    expect(isSourceCodeLanguage("typescript-react")).toBe(true);
    expect(isMarkupLanguage("markdown")).toBe(true);
    expect(isConfigLanguage("json")).toBe(true);
    expect(isStyleLanguage("css")).toBe(true);
  });
});
