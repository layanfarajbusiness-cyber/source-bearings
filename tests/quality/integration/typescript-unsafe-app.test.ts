import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const TS_IGNORE_COMMENT = "// @ts-" + "ignore";
const TEMPORARY_TS_EXPECT_ERROR_COMMENT =
  "// @ts-expect-" + "error temporary workaround";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-typescript-unsafe-app-"));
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

describe("typescript unsafe app", () => {
  test("quality scan detects unsafe TypeScript casts and weak typing", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/user-parser.ts",
      `
        export function parseUser(input: unknown) {
          const user = input as any;

          return {
            id: user.id as string,
            email: user.email as string,
            role: (user.role as unknown as string) || "user",
          };
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts"],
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
        /any|unknown as|unsafe|cast|type/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/lib/user-parser.ts"),
      ),
    ).toBe(true);
  });

  test("quality scan detects ts-ignore and ts-expect-error usage", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/payment.ts",
      `
        export function calculatePayment(payload: unknown) {
          ${TS_IGNORE_COMMENT}
          const amount = payload.amount;

          ${TEMPORARY_TS_EXPECT_ERROR_COMMENT}
          const currency: number = payload.currency;

          return {
            amount,
            currency,
          };
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);

    expect(
      output.result.findings.some((finding) =>
        /ts-ignore|ts-expect-error|typescript|suppression|ignore/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/lib/payment.ts"),
      ),
    ).toBe(true);
  });

  test("quality scan detects loose tsconfig strictness", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            strict: false,
            noImplicitAny: false,
            strictNullChecks: false,
            noEmit: true,
            jsx: "preserve",
          },
          include: ["src/**/*"],
        },
        null,
        2,
      ),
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

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts", "tsconfig.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);

    expect(
      output.result.findings.some((finding) =>
        /strict|noImplicitAny|strictNullChecks|tsconfig|typescript/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("tsconfig.json"),
      ),
    ).toBe(true);
  });

  test("quality scan detects implicit any style JavaScript-like TypeScript", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/legacy-service.ts",
      `
        export function createLegacyService(config) {
          let cache;

          return {
            get(key) {
              return cache[key];
            },
            set(key, value) {
              cache[key] = value;
            },
            configure(nextConfig) {
              config = nextConfig;
            },
          };
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);

    expect(
      output.result.findings.some((finding) =>
        /implicit|any|type|typescript|annotation|unknown/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/lib/legacy-service.ts"),
      ),
    ).toBe(true);
  });

  test("quality scan detects unsafe route body handling without validation", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/api/users/route.ts",
      `
        type UserInput = {
          name: string;
          email: string;
        };

        export async function POST(request: Request) {
          const body = (await request.json()) as UserInput;

          return Response.json({
            id: crypto.randomUUID(),
            name: body.name,
            email: body.email,
          });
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

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);

    expect(
      output.result.findings.some((finding) =>
        /validation|schema|request\.json|body|parse|safeParse|unsafe/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/app/api/users/route.ts"),
      ),
    ).toBe(true);
  });

  test("quality scan passes when TypeScript code is strongly typed and validated", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            strict: true,
            noImplicitAny: true,
            strictNullChecks: true,
            noEmit: true,
            jsx: "preserve",
          },
          include: ["src/**/*"],
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "src/lib/user.ts",
      `
        export type User = {
          id: string;
          email: string;
        };

        export function isUser(value: unknown): value is User {
          if (typeof value !== "object" || value === null) {
            return false;
          }

          const record = value as Record<string, unknown>;

          return (
            typeof record.id === "string" &&
            typeof record.email === "string" &&
            record.email.includes("@")
          );
        }

        export function requireUser(value: unknown): User {
          if (!isUser(value)) {
            throw new Error("Invalid user.");
          }

          return value;
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts", "tsconfig.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);

    expect(
      output.result.findings.some((finding) => finding.severity === "critical"),
    ).toBe(false);
  });

  test("typescript unsafe app still returns complete scan result", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            strict: false,
            noEmit: true,
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "src/lib/unsafe.ts",
      `
        export function unsafe(input: any) {
          ${TS_IGNORE_COMMENT}
          return input.deep.missing.value as unknown as string;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/clean.ts",
      `
        export function clean(value: string): string {
          return value.trim();
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts", "tsconfig.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal", "json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.errors).toEqual([]);
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(3);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(3);
    expect(output.result.findings.length).toBeGreaterThan(0);
    expect(output.result.stats.findings.totalFindings).toBe(
      output.result.findings.length,
    );
    expect(output.result.summary).toContain("Quality gate failed");
    expect(output.rendered.length).toBeGreaterThan(0);
  });
});
