import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-broken-syntax-repo-"));
  tempDirs.push(dir);
  return dir;
}

async function writeProjectFile(
  rootPath: string,
  relativePath: string,
  source: string,
): Promise<string> {
  const filePath = join(rootPath, relativePath);

  await mkdir(join(filePath, ".."), {
    recursive: true,
  });

  await writeFile(filePath, source, "utf8");

  return filePath;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) =>
      rm(dir, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe("broken syntax repo", () => {
  test("quality scan does not crash when one file has broken TypeScript syntax", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify(
        {
          name: "broken-syntax-fixture",
          private: true,
          scripts: {
            test: "vitest",
          },
          dependencies: {
            next: "latest",
            react: "latest",
          },
          devDependencies: {
            typescript: "latest",
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/Hero.tsx",
      `
        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/broken.ts",
      `
        export function broken( {
          const value = ;
          return value
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}", "package.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result).toBeDefined();
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(3);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(3);
    expect(output.result.errors.length).toBe(0);

    const brokenFile = output.result.parsedFiles.find(
      (file) => file.relativePath === "src/lib/broken.ts",
    );

    expect(brokenFile).toBeDefined();
    expect(brokenFile?.filePath).toContain("src/lib/broken.ts");
    expect(brokenFile?.source).toContain("export function broken");
    expect(brokenFile?.parseError).toBeDefined();
  });

  test("quality scan continues when multiple files have parser errors", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/api/users/route.ts",
      `
        export async function GET() {
          return Response.json([]);
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/broken-one.ts",
      `
        export const one =
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/broken-two.tsx",
      `
        export function BrokenTwo() {
          return <div>
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);

    const parsedFiles = output.result.parsedFiles;
    const parseErrorFiles = parsedFiles.filter((file) => file.parseError);

    expect(parsedFiles.length).toBeGreaterThanOrEqual(4);
    expect(parseErrorFiles.length).toBeGreaterThanOrEqual(2);

    expect(
      parseErrorFiles.some((file) => file.relativePath === "src/lib/broken-one.ts"),
    ).toBe(true);

    expect(
      parseErrorFiles.some((file) => file.relativePath === "src/lib/broken-two.tsx"),
    ).toBe(true);
  });

  test("broken syntax file can still produce source-based detector findings", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/BrokenClient.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function BrokenClient( {
          // TODO: fix syntax
          const value = window.location.href;
          return <div>{value}</div>
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);

    const brokenFile = output.result.parsedFiles.find(
      (file) => file.relativePath === "src/components/BrokenClient.tsx",
    );

    expect(brokenFile?.parseError).toBeDefined();

    expect(
      output.result.findings.some(
        (finding) =>
          finding.filePath === "src/components/BrokenClient.tsx" ||
          finding.filePath.endsWith("src/components/BrokenClient.tsx"),
      ),
    ).toBe(true);
  });

  test("broken syntax repo still returns a rendered terminal report", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        export default function Page() {
          return <main>Home</main>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/broken.ts",
      `
        export function broken( {
          return
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.rendered).toBeTruthy();
    expect(output.rendered.length).toBeGreaterThan(0);
    expect(output.result.summary).toContain("Quality gate passed");
  });
});