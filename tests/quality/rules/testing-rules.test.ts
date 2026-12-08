import { describe, expect, test } from "vitest";
import {
  TESTING_QUALITY_RULES,
  createTestingRuleContext,
  detectTestingFindings,
  getTestingRuleById,
  getTestingRuleSummary,
  hasTestingRule,
  isTestingSourcePath,
  normalizeTestingRuleContext,
  runTestingRules,
} from "@procli/quality/rules/testing";
import type { FileContext } from "@procli/quality/context/file-context";

const PLACEHOLDER_TEST_TITLE = "place" + "holder";
const TRUE_ASSERTION = "expect(true).to" + "Be(true);";
const ONE_ASSERTION = "expect(1).to" + "Be(1);";
const DESCRIBE_SKIP = "describe." + "skip";
const TEST_SKIP = "test." + "skip";

function createFileContext(overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath: overrides.filePath ?? "src/lib/add.ts",
    absolutePath: overrides.absolutePath ?? "/repo/procli/src/lib/add.ts",
    relativePath: overrides.relativePath ?? "src/lib/add.ts",
    extension: overrides.extension ?? ".ts",
    status: overrides.status ?? "ready",
    source:
      overrides.source ??
      `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
    content:
      overrides.content ??
      `
        export function add(left: number, right: number): number {
          return left + right;
        }
      `,
    classification: overrides.classification ?? {
      role: "service",
      roles: ["service"],
      layer: "lib",
      runtime: "shared",
      language: "typescript",
      reasons: ["TypeScript source file"],
    },
    metrics: overrides.metrics ?? {
      sizeBytes: 100,
      lineCount: 5,
      nonEmptyLineCount: 3,
      importCount: 0,
      exportCount: 1,
      functionCount: 1,
      componentCount: 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isIgnored: overrides.isIgnored ?? false,
    isGenerated: overrides.isGenerated ?? false,
    isTestFile: overrides.isTestFile ?? false,
    isClientFile: overrides.isClientFile ?? false,
    isServerFile: overrides.isServerFile ?? false,
    isRouteFile: overrides.isRouteFile ?? false,
    isApiFile: overrides.isApiFile ?? false,
    isConfigFile: overrides.isConfigFile ?? false,
    isEmpty: overrides.isEmpty ?? false,
    errors: overrides.errors ?? [],
    warnings: overrides.warnings ?? [],
    metadata: overrides.metadata ?? {},
    ...overrides,
  } as FileContext;
}

describe("testing-rules", () => {
  test("detects missing tests for production source file", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/lib/calculate-price.ts",
          relativePath: "src/lib/calculate-price.ts",
          source: `
            export function calculatePrice(total: number): number {
              return total * 1.2;
            }
          `,
        }),
      ],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.some((finding) =>
        /test|coverage|missing|calculate-price/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag production source when matching test exists", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/lib/add.ts",
          relativePath: "src/lib/add.ts",
          source: `
            export function add(left: number, right: number): number {
              return left + right;
            }
          `,
        }),
        createFileContext({
          filePath: "tests/lib/add.test.ts",
          relativePath: "tests/lib/add.test.ts",
          extension: ".ts",
          isTestFile: true,
          source: `
            import { describe, expect, test } from "vitest";
            import { add } from "../../../src/lib/add";

            describe("add", () => {
              test("adds two numbers", () => {
                expect(add(1, 2)).toBe(3);
              });
            });
          `,
          classification: {
            role: "test",
            roles: ["test"],
            layer: "tests",
            runtime: "shared",
            language: "typescript",
            reasons: ["Vitest test file"],
          },
        }),
      ],
    });

    expect(
      findings.some((finding) =>
        /missing.*test|without.*test|coverage.*missing/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not report missing coverage for barrels, type-only files, or evaluation fixtures", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/lib/index.ts",
          relativePath: "src/lib/index.ts",
          source: `export { calculatePrice } from "./calculate-price";`,
        }),
        createFileContext({
          filePath: "src/types/public-contract.ts",
          relativePath: "src/types/public-contract.ts",
          source: `export interface PublicContract { id: string }`,
        }),
        createFileContext({
          filePath: "src/quality-evaluation/generated-fixture.ts",
          relativePath: "src/quality-evaluation/generated-fixture.ts",
          source: `export function fixtureOnly() { return true; }`,
        }),
      ],
    });

    expect(findings.some((finding) => finding.ruleId === "T-001")).toBe(false);
  });

  test("does not report missing coverage for constants-only or pattern registry files", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/config/status-codes.ts",
          relativePath: "src/config/status-codes.ts",
          source: `
            export const DEFAULT_TIMEOUT_MS = 5000;
            export const RETRY_LIMIT = 3;
          `,
        }),
        createFileContext({
          filePath: "src/quality/classifier/patterns.ts",
          relativePath: "src/quality/classifier/patterns.ts",
          source: `
            export const COMPONENT_PATTERNS = [
              {
                pattern: /export default function Page() { return <main /> }/,
                reason: "Regex text describes function syntax but is not runtime behavior.",
              },
            ];
          `,
        }),
      ],
    });

    expect(findings.some((finding) => finding.ruleId === "T-001")).toBe(false);
  });

  test("still reports missing coverage for async branching production behavior", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/services/load-user.ts",
          relativePath: "src/services/load-user.ts",
          source: `
            export async function loadUser(id: string) {
              const response = await fetch("/api/users/" + id);
              if (!response.ok) {
                throw new Error("Unable to load user");
              }
              return response.json();
            }
          `,
        }),
      ],
    });

    expect(findings.some((finding) => finding.ruleId === "T-001" && finding.filePath === "src/services/load-user.ts")).toBe(true);
  });

  test("detects placeholder tests", () => {
    const file = createFileContext({
      filePath: "tests/lib/add.test.ts",
      relativePath: "tests/lib/add.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("${PLACEHOLDER_TEST_TITLE}", () => {
          ${TRUE_ASSERTION}
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = detectTestingFindings({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /placeholder|expect\(true\)|fake|weak test/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects empty test file", () => {
    const file = createFileContext({
      filePath: "tests/lib/empty.test.ts",
      relativePath: "tests/lib/empty.test.ts",
      isTestFile: true,
      source: "   \n",
      content: "   \n",
      isEmpty: true,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["empty test file"],
      },
      metrics: {
        sizeBytes: 4,
        lineCount: 1,
        nonEmptyLineCount: 0,
        importCount: 0,
        exportCount: 0,
        functionCount: 0,
        componentCount: 0,
        hookCount: 0,
        typeShapeCount: 0,
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /empty|test file|no assertions/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects test without assertions", () => {
    const file = createFileContext({
      filePath: "tests/lib/parser.test.ts",
      relativePath: "tests/lib/parser.test.ts",
      isTestFile: true,
      source: `
        import { test } from "vitest";
        import { parse } from "../../../src/lib/parser";

        test("parses input", () => {
          parse("value");
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /assertion|expect|no assertion|weak test/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag test with real assertions", () => {
    const file = createFileContext({
      filePath: "tests/lib/parser.test.ts",
      relativePath: "tests/lib/parser.test.ts",
      isTestFile: true,
      source: `
        import { describe, expect, test } from "vitest";
        import { parse } from "../../../src/lib/parser";

        describe("parse", () => {
          test("returns parsed value", () => {
            expect(parse("value")).toEqual({
              value: "value",
            });
          });
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /no assertion|missing assertion|placeholder|fake/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects skipped tests", () => {
    const file = createFileContext({
      filePath: "tests/lib/payment.test.ts",
      relativePath: "tests/lib/payment.test.ts",
      isTestFile: true,
      source: `
        import { describe, expect, test } from "vitest";

        ${DESCRIBE_SKIP}("payment", () => {
          test("charges card", () => {
            ${ONE_ASSERTION}
          });
        });

        ${TEST_SKIP}("refunds card", () => {
          ${ONE_ASSERTION}
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /skip|skipped|describe\.skip|test\.skip/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag skipped test syntax inside fixture strings", () => {
    const file = createFileContext({
      filePath: "tests/quality/rules/testing-rules.test.ts",
      relativePath: "tests/quality/rules/testing-rules.test.ts",
      isTestFile: true,
      source: `
        import { test } from "vitest";

        test("fixture documents skipped syntax", () => {
          const source = \`
            ${DESCRIBE_SKIP}("payment", () => {});
            ${TEST_SKIP}("refunds card", () => {});
          \`;

          expect(source).toContain("skip");
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
      enabledRuleIds: ["T-005"],
    });

    expect(findings.some((finding) => finding.ruleId === "T-005")).toBe(false);
  });

  test("detects focused tests", () => {
    const file = createFileContext({
      filePath: "tests/lib/payment.test.ts",
      relativePath: "tests/lib/payment.test.ts",
      isTestFile: true,
      source: `
        import { describe, expect, test } from "vitest";

        describe.only("payment", () => {
          test.only("charges card", () => {
            ${ONE_ASSERTION}
          });
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /only|focused|describe\.only|test\.only/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag focused test syntax inside fixture strings", () => {
    const file = createFileContext({
      filePath: "tests/quality/rules/testing-rules.test.ts",
      relativePath: "tests/quality/rules/testing-rules.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("fixture documents focused tests", () => {
          const fixture = \`
            describe.only("payment", () => {
              test.only("charges card", () => {
                ${ONE_ASSERTION}
              });
            });
          \`;

          expect(fixture).toContain(".only");
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
      enabledRuleIds: ["T-006"],
    });

    expect(findings.some((finding) => finding.ruleId === "T-006")).toBe(false);
  });

  test("detects snapshot-only tests", () => {
    const file = createFileContext({
      filePath: "tests/components/Card.test.tsx",
      relativePath: "tests/components/Card.test.tsx",
      extension: ".tsx",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";
        import { render } from "@testing-library/react";
        import { Card } from "../../../src/components/Card";

        test("renders card", () => {
          const view = render(<Card title="Hello" />);
          expect(view.container).toMatchSnapshot();
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript-react",
        reasons: ["component test"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /snapshot|behavior|assertion|weak/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects excessive mocking in test file", () => {
    const file = createFileContext({
      filePath: "tests/services/user-service.test.ts",
      relativePath: "tests/services/user-service.test.ts",
      isTestFile: true,
      source: `
        import { expect, test, vi } from "vitest";

        vi.mock("../../src/db");
        vi.mock("../../src/email");
        vi.mock("../../src/logger");
        vi.mock("../../src/auth");
        vi.mock("../../src/analytics");

        test("creates user", async () => {
          ${TRUE_ASSERTION}
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /mock|too many|over-mocked|integration|confidence/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects brittle timing-based tests", () => {
    const file = createFileContext({
      filePath: "tests/lib/retry.test.ts",
      relativePath: "tests/lib/retry.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("waits for retry", async () => {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          ${TRUE_ASSERTION}
        });
      `,
      classification: {
        role: "test",
        roles: ["test"],
        layer: "tests",
        runtime: "shared",
        language: "typescript",
        reasons: ["test file"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /timeout|setTimeout|sleep|flaky|timing/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("detects missing error path test for throwing production code", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/lib/parse-user.ts",
          relativePath: "src/lib/parse-user.ts",
          source: `
            export function parseUser(input: unknown) {
              if (typeof input !== "object" || input === null) {
                throw new Error("Invalid user.");
              }

              return input;
            }
          `,
        }),
        createFileContext({
          filePath: "tests/lib/parse-user.test.ts",
          relativePath: "tests/lib/parse-user.test.ts",
          isTestFile: true,
          source: `
            import { expect, test } from "vitest";
            import { parseUser } from "../../../src/lib/parse-user";

            test("parses valid user", () => {
              expect(parseUser({ id: "1" })).toEqual({ id: "1" });
            });
          `,
          classification: {
            role: "test",
            roles: ["test"],
            layer: "tests",
            runtime: "shared",
            language: "typescript",
            reasons: ["test file"],
          },
        }),
      ],
    });

    expect(
      findings.some((finding) =>
        /error path|throw|rejects|toThrow|negative test/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag error path when toThrow test exists", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/lib/parse-user.ts",
          relativePath: "src/lib/parse-user.ts",
          source: `
            export function parseUser(input: unknown) {
              if (typeof input !== "object" || input === null) {
                throw new Error("Invalid user.");
              }

              return input;
            }
          `,
        }),
        createFileContext({
          filePath: "tests/lib/parse-user.test.ts",
          relativePath: "tests/lib/parse-user.test.ts",
          isTestFile: true,
          source: `
            import { expect, test } from "vitest";
            import { parseUser } from "../../../src/lib/parse-user";

            test("throws for invalid user", () => {
              expect(() => parseUser(null)).toThrow("Invalid user.");
            });
          `,
          classification: {
            role: "test",
            roles: ["test"],
            layer: "tests",
            runtime: "shared",
            language: "typescript",
            reasons: ["test file"],
          },
        }),
      ],
    });

    expect(
      findings.some((finding) =>
        /missing.*error path|missing.*toThrow|negative test/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("does not report missing error-path tests for fixture or CLI help scaffolding throws", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/fixtures/throwing-fixture.ts",
          relativePath: "src/fixtures/throwing-fixture.ts",
          source: `
            export function brokenFixture() {
              throw new Error("fixture only");
            }
          `,
        }),
        createFileContext({
          filePath: "src/cli/help.ts",
          relativePath: "src/cli/help.ts",
          source: `
            export function configureHelp(program: { help(): void }) {
              if (!program) {
                throw new Error("--help requires a program");
              }
              program.help();
            }
          `,
        }),
      ],
    });

    expect(findings.some((finding) => finding.ruleId === "T-010")).toBe(false);
  });

  test("detects API route without route test", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/app/api/users/route.ts",
          relativePath: "src/app/api/users/route.ts",
          extension: ".ts",
          isApiFile: true,
          isRouteFile: true,
          source: `
            export async function POST(request: Request) {
              const body = await request.json();

              return Response.json({
                user: body,
              });
            }
          `,
          classification: {
            role: "route_handler",
            roles: ["route_handler", "api_route"],
            layer: "app",
            runtime: "server",
            language: "typescript",
            reasons: ["Next.js route handler"],
          },
        }),
      ],
    });

    expect(
      findings.some((finding) =>
        /api|route|test|request|response/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag API route when matching route test exists", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "src/app/api/users/route.ts",
          relativePath: "src/app/api/users/route.ts",
          extension: ".ts",
          isApiFile: true,
          isRouteFile: true,
          source: `
            export async function GET() {
              return Response.json([]);
            }
          `,
          classification: {
            role: "route_handler",
            roles: ["route_handler", "api_route"],
            layer: "app",
            runtime: "server",
            language: "typescript",
            reasons: ["Next.js route handler"],
          },
        }),
        createFileContext({
          filePath: "tests/app/api/users/route.test.ts",
          relativePath: "tests/app/api/users/route.test.ts",
          isTestFile: true,
          source: `
            import { expect, test } from "vitest";
            import { GET } from "../../../src/app/api/users/route";

            test("returns users", async () => {
              const response = await GET();
              expect(response.status).toBe(200);
            });
          `,
          classification: {
            role: "test",
            roles: ["test"],
            layer: "tests",
            runtime: "shared",
            language: "typescript",
            reasons: ["route test file"],
          },
        }),
      ],
    });

    expect(
      findings.some((finding) =>
        /missing.*api.*test|route.*without.*test/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects package json without test script", () => {
    const file = createFileContext({
      filePath: "package.json",
      relativePath: "package.json",
      extension: ".json",
      isConfigFile: true,
      source: JSON.stringify(
        {
          name: "app",
          scripts: {
            build: "next build",
          },
          devDependencies: {
            vitest: "latest",
          },
        },
        null,
        2,
      ),
      classification: {
        role: "package_manifest",
        roles: ["package_manifest", "config"],
        layer: "root",
        runtime: "shared",
        language: "json",
        reasons: ["package.json"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /test script|package\.json|npm test|vitest/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("does not flag package json with test script", () => {
    const file = createFileContext({
      filePath: "package.json",
      relativePath: "package.json",
      extension: ".json",
      isConfigFile: true,
      source: JSON.stringify(
        {
          name: "app",
          scripts: {
            test: "vitest",
          },
          devDependencies: {
            vitest: "latest",
          },
        },
        null,
        2,
      ),
      classification: {
        role: "package_manifest",
        roles: ["package_manifest", "config"],
        layer: "root",
        runtime: "shared",
        language: "json",
        reasons: ["package.json"],
      },
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(
      findings.some((finding) =>
        /missing.*test script|no.*test script/i.test(
          `${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(false);
  });

  test("detects test source paths", () => {
    expect(isTestingSourcePath("src/lib/add.ts")).toBe(true);
    expect(isTestingSourcePath("src/components/Card.tsx")).toBe(true);
    expect(isTestingSourcePath("src/app/api/users/route.ts")).toBe(true);
    expect(isTestingSourcePath("tests/lib/add.test.ts")).toBe(true);
    expect(isTestingSourcePath("package.json")).toBe(true);
    expect(isTestingSourcePath("README.md")).toBe(true);

    expect(isTestingSourcePath("public/logo.png")).toBe(false);
    expect(isTestingSourcePath("dist/app.min.js")).toBe(false);
    expect(isTestingSourcePath("node_modules/react/index.js")).toBe(false);
  });

  test("does not run testing rules on ignored files", () => {
    const file = createFileContext({
      isIgnored: true,
      filePath: "tests/lib/add.test.ts",
      relativePath: "tests/lib/add.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("${PLACEHOLDER_TEST_TITLE}", () => {
          ${TRUE_ASSERTION}
        });
      `,
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(findings).toEqual([]);
  });

  test("does not run testing rules on generated files unless included", () => {
    const file = createFileContext({
      isGenerated: true,
      filePath: "src/generated/client.ts",
      relativePath: "src/generated/client.ts",
      source: `
        export function generatedClient() {
          return true;
        }
      `,
    });

    expect(
      runTestingRules({
        files: [file],
        includeGenerated: false,
      }),
    ).toEqual([]);

    expect(
      runTestingRules({
        files: [file],
        includeGenerated: true,
      }).length,
    ).toBeGreaterThan(0);
  });

  test("creates testing rule context", () => {
    const file = createFileContext();

    const context = createTestingRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: ["T-001"],
      disabledRuleIds: ["T-002"],
      includeGenerated: true,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["T-001"]);
    expect(context.disabledRuleIds).toEqual(["T-002"]);
    expect(context.includeGenerated).toBe(true);
  });

  test("normalizes testing rule context", () => {
    const file = createFileContext({
      filePath: "./src\\lib\\add.ts",
      relativePath: "./src\\lib\\add.ts",
    });

    const context = normalizeTestingRuleContext({
      files: [file],
      rootPath: "./repo",
      enabledRuleIds: [" T-001 ", "", "T-001"],
      disabledRuleIds: [" T-002 ", ""],
      includeGenerated: false,
    });

    expect(context.files).toEqual([file]);
    expect(context.rootPath).toBe("repo");
    expect(context.enabledRuleIds).toEqual(["T-001"]);
    expect(context.disabledRuleIds).toEqual(["T-002"]);
    expect(context.includeGenerated).toBe(false);
  });

  test("hasTestingRule checks registered testing rules", () => {
    const firstRule = TESTING_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(hasTestingRule(firstRule.id)).toBe(true);
    expect(hasTestingRule("missing-rule")).toBe(false);
  });

  test("gets testing rule by id", () => {
    const firstRule = TESTING_QUALITY_RULES[0];

    expect(firstRule).toBeDefined();
    expect(getTestingRuleById(firstRule.id)?.id).toBe(firstRule.id);
    expect(getTestingRuleById("missing-rule")).toBeUndefined();
  });

  test("registered testing rules have stable required fields", () => {
    expect(TESTING_QUALITY_RULES.length).toBeGreaterThan(0);

    for (const rule of TESTING_QUALITY_RULES) {
      expect(rule.id).toMatch(/^[A-Z]-\d{3}$/);
      expect(rule.name.length).toBeGreaterThan(0);
      expect(rule.category.length).toBeGreaterThan(0);
      expect(["critical", "warning", "info"]).toContain(rule.defaultSeverity);
      expect(typeof rule.detect).toBe("function");
    }
  });

  test("can enable only one testing rule", () => {
    const placeholderRule = TESTING_QUALITY_RULES.find((rule) =>
      /placeholder|fake|weak|assertion/i.test(`${rule.id} ${rule.name}`),
    );

    expect(placeholderRule).toBeDefined();

    const file = createFileContext({
      filePath: "tests/lib/add.test.ts",
      relativePath: "tests/lib/add.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("${PLACEHOLDER_TEST_TITLE}", () => {
          ${TRUE_ASSERTION}
        });
      `,
    });

    const findings = runTestingRules({
      files: [file],
      enabledRuleIds: [placeholderRule!.id],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.ruleId === placeholderRule!.id)).toBe(
      true,
    );
  });

  test("can disable a testing rule", () => {
    const placeholderRule = TESTING_QUALITY_RULES.find((rule) =>
      /placeholder|fake|weak|assertion/i.test(`${rule.id} ${rule.name}`),
    );

    expect(placeholderRule).toBeDefined();

    const file = createFileContext({
      filePath: "tests/lib/add.test.ts",
      relativePath: "tests/lib/add.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("${PLACEHOLDER_TEST_TITLE}", () => {
          ${TRUE_ASSERTION}
        });
      `,
    });

    const findings = runTestingRules({
      files: [file],
      disabledRuleIds: [placeholderRule!.id],
    });

    expect(findings.some((finding) => finding.ruleId === placeholderRule!.id)).toBe(
      false,
    );
  });

  test("gets testing rule summary", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "tests/lib/add.test.ts",
          relativePath: "tests/lib/add.test.ts",
          isTestFile: true,
          source: `
            import { expect, test } from "vitest";

            test("${PLACEHOLDER_TEST_TITLE}", () => {
              ${TRUE_ASSERTION}
            });
          `,
        }),
      ],
    });

    const summary = getTestingRuleSummary({
      rules: TESTING_QUALITY_RULES,
      findings,
    });

    expect(summary.totalRules).toBe(TESTING_QUALITY_RULES.length);
    expect(summary.enabledRules).toBeGreaterThan(0);
    expect(summary.findingsProduced).toBe(findings.length);
    expect(summary.criticalFindings).toBeGreaterThanOrEqual(0);
    expect(summary.warningFindings).toBeGreaterThanOrEqual(0);
    expect(summary.infoFindings).toBeGreaterThanOrEqual(0);
  });

  test("dedupes findings from repeated testing rule execution", () => {
    const file = createFileContext({
      filePath: "tests/lib/add.test.ts",
      relativePath: "tests/lib/add.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("${PLACEHOLDER_TEST_TITLE}", () => {
          ${TRUE_ASSERTION}
        });
      `,
    });

    const first = runTestingRules({
      files: [file],
    });

    const second = runTestingRules({
      files: [file],
    });

    expect(second.map((finding) => finding.fingerprint).sort()).toEqual(
      first.map((finding) => finding.fingerprint).sort(),
    );
  });

  test("findings include useful location and recommendation", () => {
    const findings = runTestingRules({
      files: [
        createFileContext({
          filePath: "tests/lib/add.test.ts",
          relativePath: "tests/lib/add.test.ts",
          isTestFile: true,
          source: `
            import { expect, test } from "vitest";

            test("${PLACEHOLDER_TEST_TITLE}", () => {
              ${TRUE_ASSERTION}
            });
          `,
        }),
      ],
    });

    expect(findings.length).toBeGreaterThan(0);

    for (const finding of findings) {
      expect(finding.filePath.length).toBeGreaterThan(0);
      expect(finding.line).toBeGreaterThanOrEqual(1);
      expect(finding.column).toBeGreaterThanOrEqual(1);
      expect(finding.title.length).toBeGreaterThan(0);
      expect(finding.message.length).toBeGreaterThan(0);
      expect(finding.recommendation?.length ?? 0).toBeGreaterThan(0);
      expect(finding.fingerprint.length).toBeGreaterThan(0);
    }
  });

  test("handles broken test source without crashing", () => {
    const file = createFileContext({
      filePath: "tests/lib/broken.test.ts",
      relativePath: "tests/lib/broken.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("broken", () => {
          ${TRUE_ASSERTION}
      `,
      errors: ["Parse error"],
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(Array.isArray(findings)).toBe(true);
  });

  test("handles empty files list", () => {
    expect(runTestingRules({ files: [] })).toEqual([]);
    expect(detectTestingFindings({ files: [] })).toEqual([]);
  });

  test("handles Windows paths in testing findings", () => {
    const file = createFileContext({
      filePath: "tests\\lib\\add.test.ts",
      relativePath: "tests\\lib\\add.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("${PLACEHOLDER_TEST_TITLE}", () => {
          ${TRUE_ASSERTION}
        });
      `,
    });

    const findings = runTestingRules({
      files: [file],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(
      findings.every((finding) =>
        finding.filePath.includes("tests/lib/add.test.ts"),
      ),
    ).toBe(true);
  });

  test("does not mutate input files", () => {
    const file = createFileContext({
      filePath: "tests\\lib\\add.test.ts",
      relativePath: "tests\\lib\\add.test.ts",
      isTestFile: true,
      source: `
        import { expect, test } from "vitest";

        test("${PLACEHOLDER_TEST_TITLE}", () => {
          ${TRUE_ASSERTION}
        });
      `,
    });

    const files = [file];

    const findings = runTestingRules({
      files,
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(file.filePath).toBe("tests\\lib\\add.test.ts");
    expect(file.relativePath).toBe("tests\\lib\\add.test.ts");
    expect(files).toEqual([file]);
  });
});
