import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-clean-next-app-"));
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

describe("clean next app", () => {
  test("quality scan passes for a clean minimal Next.js app", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify(
        {
          name: "clean-next-app-fixture",
          private: true,
          scripts: {
            dev: "next dev",
            build: "next build",
            start: "next start",
            test: "vitest",
          },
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
            target: "ES2022",
            lib: ["dom", "dom.iterable", "es2022"],
            allowJs: false,
            skipLibCheck: true,
            strict: true,
            noEmit: true,
            esModuleInterop: true,
            module: "esnext",
            moduleResolution: "bundler",
            resolveJsonModule: true,
            isolatedModules: true,
            jsx: "preserve",
            incremental: true,
          },
          include: ["next-env.d.ts", "**/*.ts", "**/*.tsx"],
          exclude: ["node_modules"],
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "next.config.ts",
      `
        import type { NextConfig } from "next";

        const nextConfig: NextConfig = {
          reactStrictMode: true,
        };

        export default nextConfig;
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/layout.tsx",
      `
        import type { ReactNode } from "react";
        import "./globals.css";

        export const metadata = {
          title: "Clean Next App",
          description: "A clean fixture for procli quality tests.",
        };

        export default function RootLayout({
          children,
        }: {
          children: ReactNode;
        }) {
          return (
            <html lang="en">
              <body>{children}</body>
            </html>
          );
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        import { Hero } from "../components/Hero";

        export default function Page() {
          return (
            <main>
              <Hero
                title="Build with confidence"
                description="A small, well-structured page component."
              />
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
          description: string;
        };

        export function Hero({ title, description }: HeroProps) {
          return (
            <section>
              <h1>{title}</h1>
              <p>{description}</p>
            </section>
          );
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/api/health/route.ts",
      `
        export async function GET() {
          return Response.json({
            ok: true,
            service: "clean-next-app-fixture",
          });
        }
      `,
    );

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
      "src/app/globals.css",
      `
        :root {
          color-scheme: light;
        }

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
        include: ["src/**/*.{ts,tsx,css}", "package.json", "tsconfig.json", "next.config.ts"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.ok).toBe(true);
    expect(output.result.exitCode).toBe(0);
    expect(output.result.errors).toEqual([]);
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(7);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(7);
    expect(output.result.parsedFiles.every((file) => !file.parseError)).toBe(true);
    expect(output.result.findings.some((finding) => finding.severity === "critical")).toBe(
      false,
    );
    expect(output.result.summary).toContain("Quality gate passed");
    expect(output.rendered.length).toBeGreaterThan(0);
  });

  test("quality scan keeps clean app report deterministic enough for CI assertions", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify(
        {
          name: "clean-next-app-deterministic-fixture",
          private: true,
          dependencies: {
            next: "latest",
            react: "latest",
            "react-dom": "latest",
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
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            jsx: "preserve",
            noEmit: true,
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
      "src/app/api/health/route.ts",
      `
        export async function GET() {
          return Response.json({ ok: true });
        }
      `,
    );

    const first = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}", "package.json", "tsconfig.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    const second = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}", "package.json", "tsconfig.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(second.result.manifest?.summary.includedFiles).toBe(
      first.result.manifest?.summary.includedFiles,
    );
    expect(second.result.findings.length).toBe(first.result.findings.length);
    expect(second.result.score.score).toBe(first.result.score.score);
  });

  test("clean app does not report client-server boundary issues", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        import { Greeting } from "../components/Greeting";

        export default function Page() {
          return <Greeting name="Samir" />;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/Greeting.tsx",
      `
        type GreetingProps = {
          name: string;
        };

        export function Greeting({ name }: GreetingProps) {
          return <p>Hello {name}</p>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/api/health/route.ts",
      `
        export async function GET() {
          return Response.json({ ok: true });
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
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    const boundaryFindings = output.result.findings.filter((finding) =>
      ["B-012", "B-013", "X-005", "X-006", "X-901"].includes(finding.ruleId),
    );

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(boundaryFindings).toEqual([]);
  });

  test("clean app can write JSON and SARIF reports without failing", async () => {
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
      "src/lib/math.ts",
      `
        export function multiply(left: number, right: number): number {
          return left * right;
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
        failOnSeverity: "critical",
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
  });
});