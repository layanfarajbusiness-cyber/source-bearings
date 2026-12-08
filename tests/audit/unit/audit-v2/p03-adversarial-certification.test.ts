import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { envGitignoreV2Detector } from "@procli/audit/patterns/env-gitignore-v2";

function makeFile(path: string, content: string): ClassifiedFile {
  const fileName = path.split("/").at(-1) ?? path;

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName,
    roles: [FileRole.CONFIG],
  };
}

function detect(envPath: string, gitignores: Array<[string, string]> = []) {
  const envFile = makeFile(envPath, "SECRET=value");

  const projectFiles = [
    envFile,
    ...gitignores.map(([path, content]) => makeFile(path, content)),
  ];

  return envGitignoreV2Detector.detect(envFile, projectFiles);
}

describe("P03-V2 adversarial certification contract", () => {
  it("detects a root env file when no gitignore protects it", () => {
    expect(detect(".env.local")).toHaveLength(1);
  });

  it("detects an unprotected nested runtime env file", () => {
    expect(detect("config/.env.staging")).toHaveLength(1);
  });

  it.each([
    ".env.example",
    ".env.sample",
    ".env.template",
    ".env.defaults",
    ".env.dist",
  ])("ignores safe environment template %s", (path) => {
    expect(detect(path)).toEqual([]);
  });

  it.each([
    "examples/.env.local",
    "example/.env.local",
    "tests/.env.production",
    "__tests__/.env.production",
    "fixtures/.env.development",
    "mocks/.env.staging",
  ])("ignores non-runtime environment fixture %s", (path) => {
    expect(detect(path)).toEqual([]);
  });

  it("does not exclude a runtime feature folder named examples", () => {
    expect(detect("src/app/api/examples/.env.local")).toHaveLength(1);
  });

  it("honors an exact root gitignore rule", () => {
    expect(detect(".env.local", [[".gitignore", ".env.local\n"]])).toEqual([]);
  });

  it("honors a root wildcard env rule", () => {
    expect(detect(".env.production", [[".gitignore", ".env.*\n"]])).toEqual([]);
  });

  it("honors a broad .env wildcard rule", () => {
    expect(detect(".env.production", [[".gitignore", ".env*\n"]])).toEqual([]);
  });

  it("honors a package-local exact rule", () => {
    expect(
      detect("apps/web/.env.local", [
        [".gitignore", "node_modules\n"],
        ["apps/web/.gitignore", ".env.local\n"],
      ]),
    ).toEqual([]);
  });

  it("honors a package-local wildcard rule", () => {
    expect(
      detect("apps/web/.env.production", [["apps/web/.gitignore", ".env*\n"]]),
    ).toEqual([]);
  });

  it("honors an anchored rule at the gitignore directory root", () => {
    expect(
      detect("apps/web/.env.local", [["apps/web/.gitignore", "/.env.local\n"]]),
    ).toEqual([]);
  });

  it("does not let an anchored rule match a deeper descendant", () => {
    expect(
      detect("apps/web/nested/.env.local", [
        ["apps/web/.gitignore", "/.env.local\n"],
      ]),
    ).toHaveLength(1);
  });

  it("applies ordered negation after an ignore rule", () => {
    expect(
      detect("apps/web/.env.production", [
        ["apps/web/.gitignore", ".env*\n!.env.production\n"],
      ]),
    ).toHaveLength(1);
  });

  it("lets a nearest gitignore override an ancestor rule", () => {
    expect(
      detect("apps/web/.env.production", [
        [".gitignore", ".env*\n"],
        ["apps/web/.gitignore", "!.env.production\n"],
      ]),
    ).toHaveLength(1);
  });

  it("lets a nearest gitignore ignore a file allowed by an ancestor", () => {
    expect(
      detect("apps/web/.env.production", [
        [".gitignore", "!.env.production\n"],
        ["apps/web/.gitignore", ".env.production\n"],
      ]),
    ).toEqual([]);
  });

  it("supports directory-qualified patterns", () => {
    expect(
      detect("apps/web/config/.env.production", [
        ["apps/web/.gitignore", "config/.env.production\n"],
      ]),
    ).toEqual([]);
  });

  it("ignores comments and blank rules", () => {
    expect(
      detect(".env.local", [[".gitignore", "# .env.local\n\nnode_modules\n"]]),
    ).toHaveLength(1);
  });

  it("returns path-aware evidence", () => {
    const [finding] = detect("config/.env.staging");

    expect(finding?.evidence).toContain("config/.env.staging");
    expect(finding?.evidence).toContain("applicable .gitignore");
  });
});
