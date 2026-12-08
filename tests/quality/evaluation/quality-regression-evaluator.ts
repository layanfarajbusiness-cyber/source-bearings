import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import type { QualityReport } from "@procli/quality/quality-result";
import type { Finding } from "@procli/quality/findings/finding.types";
import type { QualityRule } from "@procli/quality/rules/core/rule.types";
import { d001FetchWithoutErrorHandling } from "@procli/quality/rules/api/d001-fetch-without-error-handling";
import { d002FetchWithoutStatusCheck } from "@procli/quality/rules/api/d002-fetch-without-status-check";
import { b001OversizedComponents } from "@procli/quality/rules/ui/b001-oversized-component";
import { b002DirectApiCallInComponents } from "@procli/quality/rules/ui/b002-direct-api-call-in-component";
import { e001ExplicitAny } from "@procli/quality/rules/typescript/e001-explicit-any";
import { e015TsIgnoreWithoutReason } from "@procli/quality/rules/typescript/e015-ts-ignore-without-reason";
import { codeQualityRules } from "@procli/quality/rules/code-quality";
import { createMaintainabilityRule } from "@procli/quality/rules/maintainability/maintainability-rule-helpers";
import { m001OverlyLargeSourceFile } from "@procli/quality/rules/maintainability/m001-overly-large-source-file";
import { m004MixedResponsibilitiesInOneComponent } from "@procli/quality/rules/maintainability/m004-mixed-responsibilities-in-one-component";
import { t001MissingTestCoverage } from "@procli/quality/rules/testing/t001-missing-test-coverage";

const TS_IGNORE_COMMENT = "// @ts-" + "ignore";
const TRACKED_TS_EXPECT_ERROR_COMMENT =
  "// @ts-expect-" + "error tracked upstream typing issue PRO-123";

export type MigratedRuleId =
  | "D-001"
  | "D-002"
  | "B-001"
  | "B-002"
  | "E-001"
  | "E-015"
  | "M-001"
  | "C-006"
  | "T-001"
  | "M-004";

export type FixtureExpectation =
  | "true-positive"
  | "true-negative"
  | "false-positive-regression"
  | "false-negative-regression"
  | "uncertain";

export type EvaluationFixture = {
  name: string;
  ruleId: MigratedRuleId;
  expectation: FixtureExpectation;
  files: Record<string, string>;
  enabledRules?: MigratedRuleId[];
};

export type QualityRegressionMetrics = {
  visibleFindingsCount: number;
  warningCount: number;
  infoCount: number;
  shadowFindingsCount: number;
  groupedFindingsCount: number;
  score: number;
  topRepairAreas: string[];
  findingsByRuleId: Record<string, number>;
  confidenceDistribution: Record<string, number>;
  shadowReasonDistribution: Record<string, number>;
};

export type RuleDetectionQualitySummary = {
  ruleId: MigratedRuleId;
  truePositiveFixtureCount: number;
  trueNegativeFixtureCount: number;
  falsePositiveRegressionFixtureCount: number;
  falseNegativeRegressionFixtureCount: number;
  visibleFindingsProduced: number;
  shadowFindingsProduced: number;
  averageConfidence: number;
  averageDetectionScore: number;
};

export type DirectRuleEvaluation = {
  fixture: EvaluationFixture;
  findings: Finding[];
  visibleFindings: Finding[];
  shadowFindings: Finding[];
};

export async function evaluateQualityFixture(
  fixture: EvaluationFixture,
): Promise<{ report: QualityReport; metrics: QualityRegressionMetrics; rootPath: string }> {
  const rootPath = createEvaluationProject(fixture);
  const report = await runQualityScan({
    rootPath,
    options: {
      includeRaw: true,
      includeRawFindings: true,
      includeShadow: true,
      includeShadowFindings: true,
      includeHeuristic: true,
      includeExperimental: true,
      mode: "deep",
      failOn: "none",
    },
  });

  return {
    rootPath,
    report,
    metrics: collectRegressionMetrics(report),
  };
}

export async function evaluateQualityFixtures(
  fixtures: EvaluationFixture[],
): Promise<Array<{ fixture: EvaluationFixture; report: QualityReport; metrics: QualityRegressionMetrics }>> {
  const results = [];

  for (const fixture of fixtures) {
    const result = await evaluateQualityFixture(fixture);
    results.push({
      fixture,
      report: result.report,
      metrics: result.metrics,
    });
  }

  return results;
}

export function evaluateMigratedRuleFixture(fixture: EvaluationFixture): DirectRuleEvaluation {
  const rule = getMigratedQualityRule(fixture.ruleId);
  const files = Object.entries(fixture.files).map(([filePath, source]) =>
    createFileContext(filePath, source),
  );
  const parsedFiles = files.map((file) => ({
    ok: true,
    filePath: file.filePath,
    path: file.filePath,
    source: file.source,
    content: file.source,
    language: file.extension === ".tsx" || file.extension === ".jsx" ? "tsx" : "typescript",
    roles: file.classification?.roles ?? [],
    lineCount: file.metrics?.lineCount ?? 0,
  }));
  const findings = rule.detect({
    rootPath: ".",
    files,
    parsedFiles,
    options: {
      includeHeuristic: true,
      includeExperimental: true,
    },
  }) as Finding[];

  return {
    fixture,
    findings,
    visibleFindings: findings.filter((finding) => finding.visibility !== "shadow"),
    shadowFindings: findings.filter((finding) => finding.visibility === "shadow"),
  };
}

export function evaluateMigratedRuleFixtures(fixtures: EvaluationFixture[]): DirectRuleEvaluation[] {
  return fixtures.map(evaluateMigratedRuleFixture);
}

export function summarizeRuleDetectionQuality(
  results: Array<{ fixture: EvaluationFixture; report?: QualityReport; visibleFindings?: Finding[]; shadowFindings?: Finding[] }>,
): RuleDetectionQualitySummary[] {
  const byRule = new Map<MigratedRuleId, Array<{ fixture: EvaluationFixture; report?: QualityReport; visibleFindings?: Finding[]; shadowFindings?: Finding[] }>>();

  for (const result of results) {
    const existing = byRule.get(result.fixture.ruleId) ?? [];
    existing.push(result);
    byRule.set(result.fixture.ruleId, existing);
  }

  return [...byRule.entries()].map(([ruleId, entries]) => {
    const visibleFindings = entries.flatMap((entry) =>
      (entry.visibleFindings ?? entry.report?.findings ?? []).filter((finding) => finding.ruleId === ruleId),
    );
    const shadowFindings = entries.flatMap((entry) =>
      (entry.shadowFindings ?? entry.report?.shadowFindings ?? []).filter((finding) => finding.ruleId === ruleId),
    );
    const scoredFindings = [...visibleFindings, ...shadowFindings];

    return {
      ruleId,
      truePositiveFixtureCount: countExpectation(entries, "true-positive"),
      trueNegativeFixtureCount: countExpectation(entries, "true-negative"),
      falsePositiveRegressionFixtureCount: countExpectation(entries, "false-positive-regression"),
      falseNegativeRegressionFixtureCount: countExpectation(entries, "false-negative-regression"),
      visibleFindingsProduced: visibleFindings.length,
      shadowFindingsProduced: shadowFindings.length,
      averageConfidence: roundAverage(scoredFindings.map((finding) => confidenceValue(finding.confidence))),
      averageDetectionScore: roundAverage(scoredFindings.map((finding) => finding.detectionScore ?? 0)),
    };
  }).sort((left, right) => left.ruleId.localeCompare(right.ruleId));
}

function getMigratedQualityRule(ruleId: MigratedRuleId): QualityRule {
  const ruleMap: Record<MigratedRuleId, QualityRule | undefined> = {
    "D-001": d001FetchWithoutErrorHandling,
    "D-002": d002FetchWithoutStatusCheck,
    "B-001": b001OversizedComponents,
    "B-002": b002DirectApiCallInComponents,
    "E-001": e001ExplicitAny,
    "E-015": e015TsIgnoreWithoutReason,
    "M-001": createMaintainabilityRule(m001OverlyLargeSourceFile),
    "C-006": codeQualityRules.find((rule) => rule.id === "C-006"),
    "T-001": t001MissingTestCoverage,
    "M-004": createMaintainabilityRule(m004MixedResponsibilitiesInOneComponent),
  };

  const rule = ruleMap[ruleId];
  if (!rule) {
    throw new Error(`Missing migrated quality rule ${ruleId}`);
  }

  return rule;
}

function createFileContext(filePath: string, source: string): any {
  const extension = filePath.match(/\.[^.]+$/)?.[0] ?? ".ts";
  const normalized = filePath.replace(/\\/g, "/");
  const lineCount = source.split(/\r?\n/).length;
  const isTestFile = /(\.test|\.spec)\./i.test(normalized);
  const isUi = /\.(tsx|jsx)$/i.test(normalized);

  return {
    filePath: normalized,
    relativePath: normalized,
    absolutePath: `/${normalized}`,
    extension,
    source,
    content: source,
    status: "ready",
    classification: {
      role: isTestFile ? "test" : isUi ? "ui_component" : "service",
      roles: isTestFile ? ["test"] : isUi ? ["ui_component"] : ["service"],
      language: isUi ? "typescript-react" : "typescript",
      runtime: "shared",
      layer: normalized.includes("/components/") ? "components" : "src",
      reasons: ["quality regression fixture"],
    },
    metrics: {
      sizeBytes: Buffer.byteLength(source, "utf8"),
      lineCount,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: (source.match(/\bimport\b/g) ?? []).length,
      exportCount: (source.match(/\bexport\b/g) ?? []).length,
      functionCount: (source.match(/\bfunction\b|=>/g) ?? []).length,
      componentCount: isUi ? 1 : 0,
      hookCount: (source.match(/\buse[A-Z][A-Za-z0-9_]*\s*\(/g) ?? []).length,
      typeShapeCount: (source.match(/\b(type|interface)\s+\w+/g) ?? []).length,
    },
    isIgnored: false,
    isGenerated: /generated|__generated__/.test(normalized),
    isTestFile,
    isClientFile: isUi,
    isServerFile: !isUi,
    isRouteFile: /\/route\.(ts|js)$/.test(normalized),
    isApiFile: /\/api\//.test(normalized),
    isConfigFile: /config|package\.json|tsconfig\.json/.test(normalized),
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
  };
}

export function collectRegressionMetrics(report: QualityReport): QualityRegressionMetrics {
  const visibleFindings = report.findings ?? [];
  const shadowFindings = report.shadowFindings ?? [];

  return {
    visibleFindingsCount: visibleFindings.length,
    warningCount: visibleFindings.filter((finding) => finding.severity === "warning").length,
    infoCount: visibleFindings.filter((finding) => finding.severity === "info").length,
    shadowFindingsCount: shadowFindings.length,
    groupedFindingsCount: report.groupedFindings.length,
    score: report.summary.overallScore,
    topRepairAreas: report.groupedFindings.slice(0, 5).map((group) => group.title),
    findingsByRuleId: countBy([...visibleFindings, ...shadowFindings], (finding) => finding.ruleId),
    confidenceDistribution: countBy([...visibleFindings, ...shadowFindings], (finding) => finding.confidence),
    shadowReasonDistribution: collectShadowReasonDistribution(shadowFindings),
  };
}

export function createEvaluationProject(fixture: EvaluationFixture): string {
  const rootPath = join(tmpdir(), `procli-quality-eval-${process.pid}-${Date.now()}-${sanitizeName(fixture.name)}`);
  rmSync(rootPath, { recursive: true, force: true });
  mkdirSync(rootPath, { recursive: true });

  writeFileSync(join(rootPath, "package.json"), JSON.stringify({
    name: fixture.name,
    private: true,
    scripts: { test: "vitest run" },
    dependencies: {
      next: "15.0.0",
      react: "19.0.0",
      "react-dom": "19.0.0",
    },
    devDependencies: {
      typescript: "5.3.3",
      vitest: "4.1.8",
    },
  }, null, 2));

  writeFileSync(join(rootPath, "tsconfig.json"), JSON.stringify({
    compilerOptions: {
      strict: true,
      jsx: "preserve",
      target: "ES2020",
      module: "ESNext",
      moduleResolution: "Bundler",
    },
    include: ["src/**/*"],
  }, null, 2));

  writeFileSync(join(rootPath, "next.config.ts"), "export default {};\n");
  writeFileSync(join(rootPath, "README.md"), `# ${fixture.name}\n`);
  writeFileSync(join(rootPath, ".gitignore"), "node_modules\n.next\ndist\n");
  writeFileSync(join(rootPath, ".prettierrc"), "{}\n");

  writeFileSync(join(rootPath, "procli.quality.json"), JSON.stringify({
    enabledRules: fixture.enabledRules ?? [fixture.ruleId],
    disabledRules: [],
  }, null, 2));

  for (const [relativePath, source] of Object.entries(fixture.files)) {
    const filePath = join(rootPath, relativePath);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, source);
  }

  return rootPath;
}

export function migratedRuleFixtures(): EvaluationFixture[] {
  return [
    fixture("d001-bad-fetch", "D-001", "true-positive", "src/services/users.ts", `
      export async function loadUsers() {
        const response = await fetch("/api/users");
        return response.json();
      }
    `),
    fixture("d001-good-catch", "D-001", "true-negative", "src/services/users.ts", `
      export async function loadUsers() {
        try {
          const response = await fetch("/api/users");
          return { ok: true as const, data: await response.json() };
        } catch (error) {
          return { ok: false as const, error };
        }
      }
    `),
    fixture("d001-safe-wrapper-shadow", "D-001", "false-positive-regression", "src/services/users.ts", `
      export async function loadUsers() {
        return safeFetch(fetch("/api/users"));
      }
    `),

    fixture("d002-bad-status", "D-002", "true-positive", "src/app/api/users/route.ts", `
      export async function GET() {
        const response = await fetch("https://example.com/users");
        return Response.json(await response.json());
      }
    `),
    fixture("d002-good-status", "D-002", "true-negative", "src/app/api/users/route.ts", `
      export async function GET() {
        const response = await fetch("https://example.com/users");
        if (!response.ok) return Response.json({ error: "Upstream failed" }, { status: 502 });
        return Response.json(await response.json());
      }
    `),

    fixture("b001-large-component", "B-001", "true-positive", "src/components/LargePanel.tsx", largeComponentSource({ mixed: true })),
    fixture("b001-layout-composition", "B-001", "false-positive-regression", "src/app/dashboard/page.tsx", largeComponentSource({ mixed: false })),

    fixture("b002-direct-api-call", "B-002", "true-positive", "src/components/UserPanel.tsx", `
      export function UserPanel() {
        async function handleRefresh() {
          await fetch("/api/users");
        }
        return <button onClick={handleRefresh}>Refresh</button>;
      }
    `),
    fixture("b002-data-hook", "B-002", "true-negative", "src/components/UserPanel.tsx", `
      import { useUsersQuery } from "../hooks/useUsersQuery";
      export function UserPanel() {
        const users = useUsersQuery();
        return <section>{users.data?.length ?? 0}</section>;
      }
    `),

    fixture("e001-explicit-any", "E-001", "true-positive", "src/lib/parser.ts", `
      export function parse(input: any): any {
        return input;
      }
    `),
    fixture("e001-unknown", "E-001", "true-negative", "src/lib/parser.ts", `
      export function parse(input: unknown): unknown {
        return input;
      }
    `),

    fixture("e015-ts-ignore", "E-015", "true-positive", "src/lib/parser.ts", `
      ${TS_IGNORE_COMMENT}
      export const parsed = JSON.parse("{}") as any;
    `),
    fixture("e015-expect-error", "E-015", "true-negative", "src/lib/parser.ts", `
      ${TRACKED_TS_EXPECT_ERROR_COMMENT}
      export const parsed = JSON.parse("{}");
    `),

    fixture("m001-large-file", "M-001", "true-positive", "src/lib/large-service.ts", largeServiceSource()),
    fixture("m001-schema-file", "M-001", "false-positive-regression", "src/schemas/large.schema.ts", largeSchemaSource()),

    fixture("c006-long-function", "C-006", "true-positive", "src/lib/long-function.ts", longFunctionSource()),
    fixture("c006-generated-fixture", "C-006", "false-positive-regression", "src/generated/long.generated.ts", longGeneratedSource()),

    fixture("t001-missing-test", "T-001", "true-positive", "src/lib/calculate-total.ts", `
      export function calculateTotal(items: Array<{ price: number }>) {
        return items.reduce((sum, item) => sum + item.price, 0);
      }
    `),
    {
      name: "t001-with-test",
      ruleId: "T-001",
      expectation: "true-negative",
      files: {
        "src/lib/calculate-total.ts": `
          export function calculateTotal(items: Array<{ price: number }>) {
            return items.reduce((sum, item) => sum + item.price, 0);
          }
        `,
        "src/lib/calculate-total.test.ts": `
          import { calculateTotal } from "./calculate-total";
          test("calculates total", () => expect(calculateTotal([{ price: 2 }])).toBe(2));
        `,
      },
    },

    fixture("m004-mixed-component", "M-004", "true-positive", "src/components/MixedPanel.tsx", `
      export function MixedPanel() {
        const [name, setName] = useState("");
        useEffect(() => {
          fetch("/api/users").then((response) => response.json()).then(console.log);
          localStorage.setItem("name", name);
        }, [name]);
        async function onSubmit() {
          const form = new FormData();
          await fetch("/api/users", { method: "POST", body: form });
        }
        return <form onSubmit={onSubmit}><input value={name} onChange={(event) => setName(event.target.value)} /><button>Save</button></form>;
      }
    `),
    fixture("m004-presentational", "M-004", "true-negative", "src/components/Card.tsx", `
      export function Card({ title }: { title: string }) {
        return <section className="card"><h2>{title}</h2></section>;
      }
    `),
  ];
}

export function realisticMessyFixture(): EvaluationFixture {
  return {
    name: "quality-regression-realistic-messy",
    ruleId: "D-001",
    expectation: "true-positive",
    enabledRules: ["D-001", "D-002", "B-001", "B-002", "E-001", "E-015", "T-001", "M-004"],
    files: {
      "src/components/RiskyDashboard.tsx": `
        export function RiskyDashboard() {
          const [users, setUsers] = useState<any[]>([]);
          const [query, setQuery] = useState("");
          ${Array.from({ length: 8 }, (_, index) => `const [flag${index}, setFlag${index}] = useState(${index});`).join("\n")}
          ${TS_IGNORE_COMMENT}
          const selected = users[0].profile.name;
          ${Array.from({ length: 10 }, (_, index) => `function handleAction${index}() { if (flag${index % 8} > ${index}) setFlag${index % 8}(flag${index % 8} + 1); }`).join("\n")}
          async function handleRefresh() {
            const response = await fetch("/api/users?q=" + query);
            setUsers(await response.json());
          }
          ${Array.from({ length: 28 }, (_, index) => `if (flag${index % 8} > ${index}) { setFlag${index % 8}(flag${index % 8} + 1); }`).join("\n")}
          useEffect(() => {
            fetch("/api/users").then((response) => response.json()).then(setUsers);
          }, []);
          return (
            <main>
              <h1>{selected}</h1>
              <input value={query} onChange={(event) => setQuery(event.target.value)} />
              <button onClick={handleRefresh}>Refresh</button>
              ${Array.from({ length: 120 }, (_, index) => `
              <section>
                <h2>Panel ${index}</h2>
                <p>Query panel ${index}</p>
              </section>
              `).join("\n")}
            </main>
          );
        }
      `,
      "src/app/api/users/route.ts": `
        export async function GET() {
          const response = await fetch("https://example.com/users");
          return Response.json(await response.json());
        }
      `,
      "src/lib/unsafe-parser.ts": `
        export function parse(input: any): any {
          return input;
        }
      `,
    },
  };
}

function fixture(
  name: string,
  ruleId: MigratedRuleId,
  expectation: FixtureExpectation,
  filePath: string,
  source: string,
): EvaluationFixture {
  return {
    name,
    ruleId,
    expectation,
    files: { [filePath]: source },
  };
}

function countExpectation(
  entries: Array<{ fixture: EvaluationFixture }>,
  expectation: FixtureExpectation,
): number {
  return entries.filter((entry) => entry.fixture.expectation === expectation).length;
}

function countBy<T>(values: T[], getKey: (value: T) => string): Record<string, number> {
  return values.reduce<Record<string, number>>((counts, value) => {
    const key = getKey(value) || "unknown";
    counts[key] = (counts[key] ?? 0) + 1;
    return counts;
  }, {});
}

function collectShadowReasonDistribution(shadowFindings: Finding[]): Record<string, number> {
  const reasons = shadowFindings.flatMap((finding) =>
    finding.evidence
      .map((item) => {
        if (typeof item === "string") return item;
        const record = item as Record<string, unknown>;
        return String(record.message ?? record.reason ?? "");
      })
      .filter((text) => /negative signal|detection score|evidence strength/i.test(text))
      .map((text) => text.replace(/^Negative signal:\s*/i, "").replace(/\.$/, "")),
  );

  return countBy(reasons, (reason) => reason || "unspecified");
}

function confidenceValue(confidence: string): number {
  if (confidence === "confirmed") return 3;
  if (confidence === "likely") return 2;
  return 1;
}

function roundAverage(values: number[]): number {
  const finite = values.filter((value) => Number.isFinite(value));
  if (finite.length === 0) return 0;
  return Math.round((finite.reduce((sum, value) => sum + value, 0) / finite.length) * 100) / 100;
}

function sanitizeName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "");
}

function largeComponentSource(input: { mixed: boolean }): string {
  const hooks = input.mixed
    ? Array.from({ length: 9 }, (_, index) => `const [value${index}, setValue${index}] = useState(${index});`).join("\n")
    : "";
  const handlers = input.mixed
    ? Array.from({ length: 10 }, (_, index) => `function handleAction${index}() { if (value${index % 9} > ${index}) setValue${index % 9}(value${index % 9} + 1); }`).join("\n")
    : "";
  const branches = input.mixed
    ? Array.from({ length: 36 }, (_, index) => `if (value${index % 9} > ${index}) { setValue${index % 9}(value${index % 9} + 1); }`).join("\n")
    : "";
  const sections = Array.from({ length: input.mixed ? 120 : 140 }, (_, index) => `
            <section>
              <h2>Section ${index}</h2>
              <p>Content ${index}</p>
            </section>
          `).join("\n");

  return `
    export function LargePanel() {
      ${hooks}
      ${handlers}
      ${branches}
      return (
        <main>
          ${sections}
        </main>
      );
    }
  `;
}

function largeServiceSource(): string {
  const lines = Array.from({ length: 650 }, (_, index) => `
    export async function step${index}(request: Request) {
      const value = process.env.NODE_ENV;
      if (!value) return JSON.stringify({ status: ${index} });
      try {
        const response = new Response(value, { status: 200 });
        return response.status + ${index};
      } catch {
        return ${index};
      }
    }
  `);
  return lines.join("\n");
}

function largeSchemaSource(): string {
  return Array.from({ length: 520 }, (_, index) => `
    export type Schema${index} = {
      readonly id: string;
      readonly label: string;
    };
  `).join("\n");
}

function longFunctionSource(): string {
  return `
    export function normalize(input: number[]) {
      let total = 0;
      ${Array.from({ length: 90 }, (_, index) => `total += input[${index}] ?? ${index};`).join("\n")}
      return total;
    }
  `;
}

function longGeneratedSource(): string {
  return `
    export const fixture = {
      ${Array.from({ length: 90 }, (_, index) => `value${index}: ${index},`).join("\n")}
    };
  `;
}
