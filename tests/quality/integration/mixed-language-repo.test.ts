import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-mixed-language-repo-"));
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

  await writeFile(filePath, source.trimStart(), "utf8");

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

describe("mixed language repo", () => {
  test("quality scan handles TypeScript, TSX, JavaScript, JSX, JSON, CSS, and Markdown files", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify(
        {
          name: "mixed-language-fixture",
          private: true,
          type: "module",
          dependencies: {
            next: "latest",
            react: "latest",
            "react-dom": "latest",
          },
          devDependencies: {
            typescript: "latest",
            vitest: "latest",
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            jsx: "preserve",
            noEmit: true,
          },
          include: ["src/**/*"],
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "README.md",
      `
        # Mixed Language Fixture

        This fixture checks that the quality scan can read common project file types.
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        import { Hero } from "../components/Hero";
        import { legacyMessage } from "../legacy/legacy";
        import "../styles/globals.css";

        export default function Page() {
          return (
            <main>
              <Hero title={legacyMessage} />
            </main>
          );
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/Hero.tsx",
      `
        type HeroProps = {
          title: string;
        };

        export function Hero({ title }: HeroProps) {
          return <section>{title}</section>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/legacy/legacy.js",
      `
        export const legacyMessage = "Hello from JavaScript";
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/LegacyCard.jsx",
      `
        export function LegacyCard({ title }) {
          return <article>{title}</article>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/config.json",
      JSON.stringify(
        {
          featureFlags: {
            search: true,
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "src/styles/globals.css",
      `
        body {
          margin: 0;
          font-family: system-ui, sans-serif;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: [
          "src/**/*.{ts,tsx,js,jsx,json,css}",
          "package.json",
          "tsconfig.json",
          "README.md",
        ],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal", "json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.errors).toEqual([]);
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(8);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(8);

    const parsedPaths = output.result.parsedFiles.map((file) => file.relativePath);

    expect(parsedPaths).toEqual(
      expect.arrayContaining([
        "package.json",
        "tsconfig.json",
        "README.md",
        "src/app/page.tsx",
        "src/components/Hero.tsx",
        "src/legacy/legacy.js",
        "src/components/LegacyCard.jsx",
        "src/lib/config.json",
        "src/styles/globals.css",
      ]),
    );

    expect(output.rendered.length).toBeGreaterThan(0);
  });

  test("mixed language scan classifies common language families without crashing", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        import { Button } from "../components/Button.jsx";

        export default function Page() {
          return <Button label="Click" />;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/Button.jsx",
      `
        export function Button({ label }) {
          return <button>{label}</button>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/math.js",
      `
        export function add(left, right) {
          return left + right;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/types/user.ts",
      `
        export type User = {
          id: string;
        };
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/globals.css",
      `
        :root {
          color-scheme: light;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "docs/notes.md",
      `
        # Notes

        Project notes.
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx,js,jsx,css}", "docs/**/*.md"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);

    const filesByPath = new Map(
      output.result.parsedFiles.map((file) => [file.relativePath, file]),
    );

    expect(filesByPath.get("src/app/page.tsx")).toBeDefined();
    expect(filesByPath.get("src/components/Button.jsx")).toBeDefined();
    expect(filesByPath.get("src/lib/math.js")).toBeDefined();
    expect(filesByPath.get("src/types/user.ts")).toBeDefined();
    expect(filesByPath.get("src/app/globals.css")).toBeDefined();
    expect(filesByPath.get("docs/notes.md")).toBeDefined();

    expect(output.result.parsedFiles.every((file) => !file.readError)).toBe(true);
  });

  test("mixed language repo can still detect JavaScript and JSX quality issues", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/BadClient.jsx",
      `
        "use client";

        import fs from "node:fs";

        export function BadClient() {
          return <div>{String(fs.existsSync("."))}</div>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/legacy-api.js",
      `
        // TODO: add error handling
        // const oldApi = createOldApi();

        export async function createUser(payload) {
          return fetch("/api/users", {
            method: "POST",
            body: JSON.stringify(payload),
          });
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{js,jsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.findings.length).toBeGreaterThan(0);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/components/BadClient.jsx"),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/lib/legacy-api.js"),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        /node:fs|client|server|boundary|todo|commented|fetch|api/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("mixed language repo skips unsupported binary assets while scanning supported text files", async () => {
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

    await mkdir(join(rootPath, "public"), {
      recursive: true,
    });

    await writeFile(
      join(rootPath, "public/logo.png"),
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
    );

    await writeProjectFile(
      rootPath,
      "public/robots.txt",
      `
        User-agent: *
        Allow: /
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}", "public/**/*"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);

    const logoEntry = output.result.manifest?.entries.find(
      (entry) => entry.relativePath === "public/logo.png",
    );

    expect(logoEntry).toBeDefined();
    expect(logoEntry?.isBinary).toBe(true);
    expect(logoEntry?.status).toBe("skipped");

    expect(
      output.result.parsedFiles.some(
        (file) => file.relativePath === "src/app/page.tsx",
      ),
    ).toBe(true);

    expect(
      output.result.parsedFiles.some(
        (file) => file.relativePath === "public/logo.png",
      ),
    ).toBe(false);
  });

  test("mixed language repo keeps scan result complete when one JavaScript file has broken syntax", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/good.ts",
      `
        export const good = true;
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/broken.js",
      `
        export function broken( {
          const value =
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/Card.jsx",
      `
        export function Card() {
          return <article>Card</article>;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,js,jsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.errors).toEqual([]);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(3);

    const brokenFile = output.result.parsedFiles.find(
      (file) => file.relativePath === "src/lib/broken.js",
    );

    expect(brokenFile).toBeDefined();
    expect(brokenFile?.parseError).toBeDefined();

    expect(
      output.result.parsedFiles.some((file) => file.relativePath === "src/lib/good.ts"),
    ).toBe(true);

    expect(
      output.result.parsedFiles.some(
        (file) => file.relativePath === "src/components/Card.jsx",
      ),
    ).toBe(true);
  });

  test("mixed language repo can write machine reports", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/add.ts",
      `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/add.js",
      `
        export function addLegacy(left, right) {
          return left + right;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "README.md",
      `
        # Mixed Report Fixture
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,js}", "README.md"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal", "json", "sarif"],
        writeToFile: true,
        outputDir: join(rootPath, ".procli/quality"),
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.stats.output.failedWrites).toBe(0);
    expect(output.result.stats.output.renderedFormats).toEqual(
      expect.arrayContaining(["terminal", "json", "sarif"]),
    );
    expect(output.result.stats.files.includedFiles).toBeGreaterThanOrEqual(3);
  });
});