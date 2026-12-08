import { describe, expect, test } from "vitest";

import { normalizeFindings } from "@procli/quality/findings/normalize-findings";
import { d013DuplicatedDataTransformation } from "@procli/quality/rules/api/d013-duplicated-data-transformation";
import { runCodeQualityRules } from "@procli/quality/rules/code-quality";
import { p002SequentialAwaitsCouldRunInParallel } from "@procli/quality/rules/performance/p002-sequential-awaits-could-run-in-parallel";
import { b007MissingLoadingState } from "@procli/quality/rules/ui/b007-missing-loading-state";
import { b008MissingErrorState } from "@procli/quality/rules/ui/b008-missing-error-state";

describe("quality recall and noise hardening regressions", () => {
  test("D-013 detects duplicated response envelopes across two API routes", () => {
    const findings = d013DuplicatedDataTransformation.detect(context(
      parsedFile(
        "src/app/api/users/route.ts",
        'export async function GET() { const user = { id: "1", name: "Ada" }; return Response.json({ ok: true, data: { id: user.id, label: user.name }, error: null }); }',
      ),
      parsedFile(
        "src/app/api/accounts/route.ts",
        'export async function GET() { const account = { id: "1", name: "Ada" }; return Response.json({ ok: true, data: { id: account.id, label: account.name }, error: null }); }',
      ),
    ));

    expect(first(findings, "D-013")?.visibility).toBe("visible");
    expect(first(findings, "D-013")?.recommendation).toMatch(/Preserve the returned JSON shape/i);
  });

  test("C-rules survive unified normalization with concrete evidence", () => {
    const longFunction = `export function normalize(values: number[]) {\n  let total = 0;\n${Array.from({ length: 90 }, (_, index) => `  total += values[${index}] ?? ${index};`).join("\n")}\n  return total;\n}\n`;
    const nested = `
      export function canInvite(user: { active: boolean; role?: string; plan?: string; flags?: string[] }) {
        if (user.active) {
          if (user.role) {
            if (user.plan) {
              if (user.flags?.includes("verified")) {
                if (user.role === "admin" || user.plan === "pro") return true;
              }
            }
          }
        }
        return false;
      }
    `;
    const strings = `
      export function first() { return "payment_requires_review"; }
      export function second() { return "payment_requires_review"; }
      export function third() { return "payment_requires_review"; }
    `;
    const numbers = `
      export function a(total: number) { return total > 4999; }
      export function b(total: number) { return total + 4999; }
      export function c(total: number) { return total === 4999; }
    `;

    const raw = runCodeQualityRules({
      files: [
        codeFile("src/lib/normalize.ts", longFunction, { lineCount: longFunction.split(/\r?\n/).length }),
        codeFile("src/lib/eligibility.ts", nested),
        codeFile("src/lib/status.ts", strings),
        codeFile("src/lib/pricing.ts", numbers),
      ],
      enabledRuleIds: ["C-006", "C-007", "C-012", "C-013"],
    });
    const normalized = normalizeFindings(raw as never).findings;

    for (const ruleId of ["C-006", "C-007", "C-012", "C-013"]) {
      const finding = first(normalized, ruleId);
      expect(finding, ruleId).toBeDefined();
      expect(finding?.problem.length, ruleId).toBeGreaterThan(20);
      expect(finding?.evidence.length, ruleId).toBeGreaterThan(0);
    }
  });

  test("C-013 ignores harmless small repeated numbers", () => {
    const raw = runCodeQualityRules({
      files: [
        codeFile(
          "src/lib/small.ts",
          "export function small(value: number) { return value + 1 + 1 + 1; }",
        ),
      ],
      enabledRuleIds: ["C-013"],
    });

    expect(raw.filter((finding) => finding.ruleId === "C-013")).toHaveLength(0);
  });

  test("C-012 ignores import specifiers and regex/code fragments", () => {
    const raw = runCodeQualityRules({
      files: [
        codeFile(
          "src/lib/imports-and-patterns.ts",
          `
            import { first } from "../shared/domain-message";
            export { second } from "../shared/domain-message";
            export type { Third } from "../shared/domain-message";

            const firstPattern = "[A-Za-z0-9_$-]*id";
            const secondPattern = "[A-Za-z0-9_$-]*id";
            const thirdPattern = "[A-Za-z0-9_$-]*id";

            export function read() {
              return firstPattern + secondPattern + thirdPattern + String(first);
            }
          `,
        ),
      ],
      enabledRuleIds: ["C-012"],
    });

    expect(raw.filter((finding) => finding.ruleId === "C-012")).toHaveLength(0);
  });

  test("C-012 still detects repeated domain strings", () => {
    const raw = runCodeQualityRules({
      files: [
        codeFile(
          "src/lib/domain-message.ts",
          `
            export function messages() {
              return [
                "payment_requires_review",
                "payment_requires_review",
                "payment_requires_review",
              ];
            }
          `,
        ),
      ],
      enabledRuleIds: ["C-012"],
    });

    expect(first(raw, "C-012")?.ruleId).toBe("C-012");
  });

  test("C-013 ignores numbers inside strings templates and regex literals", () => {
    const raw = runCodeQualityRules({
      files: [
        codeFile(
          "src/lib/literal-numbers.ts",
          `
            const retryMessage = "Retry after 500 ms and then 1000 ms";
            const statusTemplate = \`Expected 400 or 500 from the fixture\`;
            const statusPattern = /^(400|401|500)$/;

            export function label(value: string) {
              return statusPattern.test(value) ? retryMessage : statusTemplate;
            }
          `,
        ),
      ],
      enabledRuleIds: ["C-013"],
    });

    expect(raw.filter((finding) => finding.ruleId === "C-013")).toHaveLength(0);
  });

  test("C-007 ignores deep object wrappers with flat guard clauses", () => {
    const raw = runCodeQualityRules({
      files: [
        codeFile(
          "src/lib/flat-decision-table.ts",
          `
            export const decisions = {
              handlers: {
                account: {
                  check(input: { active?: boolean; locked?: boolean; paid?: boolean; admin?: boolean }) {
                    if (!input.active) return "inactive";
                    if (input.locked) return "locked";
                    if (!input.paid) return "unpaid";
                    if (input.admin) return "admin";
                    return "member";
                  },
                },
              },
            };
          `,
        ),
      ],
      enabledRuleIds: ["C-007"],
    });

    expect(raw.filter((finding) => finding.ruleId === "C-007")).toHaveLength(0);
  });

  test("C-006 requires an actual function or component block", () => {
    const typeMembers = Array.from(
      { length: 90 },
      (_, index) => `  field${index}: string;`,
    ).join("\n");
    const raw = runCodeQualityRules({
      files: [
        codeFile(
          "src/lib/large-types.ts",
          `
            export type LargeShape = {
          ${typeMembers}
            };
          `,
        ),
      ],
      enabledRuleIds: ["C-006"],
    });

    expect(raw.filter((finding) => finding.ruleId === "C-006")).toHaveLength(0);
  });

  test("B-007 and B-008 prop-only async ownership remains shadow review", () => {
    const loadingFindings = b007MissingLoadingState.detect(context(parsedFile(
      "src/components/Users.tsx",
      "export function Users({ users }: { users?: string[] }) { return <ul>{users?.map((user) => <li key={user}>{user}</li>)}</ul>; }",
      "tsx",
    )));
    const loading = first(loadingFindings, "B-007");
    expect(loading?.visibility).toBe("shadow");
    expect(loading?.confidence).toBe("possible");

    const errorFindings = b008MissingErrorState.detect(context(parsedFile(
      "src/components/Users.tsx",
      'export function Users({ isLoading, users }: { isLoading: boolean; users: string[] }) { if (isLoading) return <p>Loading</p>; return <ul>{users.map((user) => <li key={user}>{user}</li>)}</ul>; }',
      "tsx",
    )));
    const error = first(errorFindings, "B-008");
    expect(error?.visibility).toBe("shadow");
    expect(error?.confidence).toBe("possible");
  });

  test("B-008 does not review when an error branch is explicit", () => {
    const findings = b008MissingErrorState.detect(context(parsedFile(
      "src/components/Users.tsx",
      'export function Users({ isLoading, error, users }: { isLoading: boolean; error?: Error; users: string[] }) { if (isLoading) return <p>Loading</p>; if (error) return <p role="alert">Failed</p>; return <ul>{users.map((user) => <li key={user}>{user}</li>)}</ul>; }',
      "tsx",
    )));

    expect(findings.filter((finding) => finding.ruleId === "B-008")).toHaveLength(0);
  });

  test("P-002 detects compact one-line independent awaits", () => {
    const findings = p002SequentialAwaitsCouldRunInParallel.detect({
      files: [
        codeFile(
          "src/lib/load.ts",
          "export async function load() { const users = await fetch('/api/users'); const teams = await fetch('/api/teams'); return { users, teams }; }",
        ),
      ],
      enabledRuleIds: ["P-002"],
    } as never);

    expect(first(findings, "P-002")?.visibility).toBe("visible");
  });
});

function parsedFile(filePath: string, source: string, language = "typescript"): any {
  return {
    ok: true,
    filePath,
    path: filePath,
    source,
    content: source,
    language,
    roles: language === "tsx" ? ["ui_component"] : ["api_route", "service"],
    lineCount: source.split(/\r?\n/).length,
  };
}

function context(...parsedFiles: any[]): any {
  return {
    parsedFiles,
    options: {},
    rootPath: ".",
  };
}

function codeFile(
  filePath: string,
  source: string,
  metrics: { lineCount?: number } = {},
): any {
  return {
    filePath,
    relativePath: filePath,
    source,
    content: source,
    lineCount: source.split(/\r?\n/).length,
    metrics,
    isTestFile: false,
    isGenerated: false,
    isIgnored: false,
  };
}

function first<T extends { ruleId?: string }>(findings: T[], ruleId: string): T | undefined {
  return findings.find((finding) => finding.ruleId === ruleId);
}
