import { describe, expect, it } from "vitest";

import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import { analyzeTaint } from "@procli/audit/flow/taint-tracker";
import { sensitiveConsoleLogV2Detector } from "@procli/audit/patterns/sensitive-console-log-detector-v2";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[],
): ClassifiedFile {
  const fileName = path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName.endsWith(".tsx") ? ".tsx" : ".ts",
    roles,
  };
}

function getTaintFlows(file: ClassifiedFile) {
  const context = createAuditV2DeepAnalysisContext([file]);
  const sourceFile = context.getSourceFileForPath(file.path);

  if (!sourceFile) {
    throw new Error(`Could not create AST source file for ${file.path}`);
  }

  return analyzeTaint(sourceFile, {
    filePath: file.path,
  }).flows;
}

describe("Recovered Phase 10 advanced disproving-evidence truth table", () => {
  describe("parameterization disproves SQL injection", () => {
    it("does not classify a tagged Prisma parameterized query as SQL injection", () => {
      const file = makeFile(
        "src/app/api/users/route.ts",
        `
          export async function GET(request: Request) {
            const url = new URL(request.url);
            const email = url.searchParams.get("email");

            const users = await prisma.$queryRaw\`
              SELECT id, email
              FROM users
              WHERE email = \${email}
            \`;

            return Response.json(users);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const flows = getTaintFlows(file);

      expect(
        flows.filter(
          (flow) =>
            flow.riskKind === "sql_injection" || flow.sink.kind === "raw_sql",
        ),
      ).toEqual([]);
    });

    it("does not classify a node-postgres parameterized query as SQL injection", () => {
      const file = makeFile(
        "src/app/api/users/route.ts",
        `
          export async function GET(request: Request) {
            const url = new URL(request.url);
            const email = url.searchParams.get("email");

            const result = await pool.query(
              "SELECT id, email FROM users WHERE email = $1",
              [email],
            );

            return Response.json(result.rows);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const flows = getTaintFlows(file);

      expect(
        flows.filter(
          (flow) =>
            flow.riskKind === "sql_injection" || flow.sink.kind === "raw_sql",
        ),
      ).toEqual([]);
    });

    it("still detects request input interpolated into an unsafe raw SQL string", () => {
      const file = makeFile(
        "src/app/api/users/route.ts",
        `
          export async function GET(request: Request) {
            const url = new URL(request.url);
            const email = url.searchParams.get("email");

            const query =
              "SELECT id, email FROM users WHERE email = '" +
              email +
              "'";

            const users = await prisma.$queryRawUnsafe(query);

            return Response.json(users);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const flows = getTaintFlows(file);

      expect(
        flows.some(
          (flow) =>
            flow.riskKind === "sql_injection" || flow.sink.kind === "raw_sql",
        ),
      ).toBe(true);
    });
  });

  describe("unreachable branches disprove executable exposure", () => {
    it("does not report a sensitive log inside a statically false branch", () => {
      const file = makeFile(
        "src/lib/auth/debug.ts",
        `
          export function debugToken(token: string) {
            if (false) {
              console.log("token", token);
            }
          }
        `,
        [FileRole.SERVICE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toEqual([]);
    });

    it("does not report a sensitive log excluded from production", () => {
      const file = makeFile(
        "src/lib/auth/debug.ts",
        `
          export function debugToken(token: string) {
            if (process.env.NODE_ENV !== "production") {
              console.info("token", token);
            }
          }
        `,
        [FileRole.SERVICE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toEqual([]);
    });

    it("still reports a sensitive log in a production-reachable branch", () => {
      const file = makeFile(
        "src/lib/auth/debug.ts",
        `
          export function debugToken(token: string, enabled: boolean) {
            if (enabled) {
              console.info("token", token);
            }
          }
        `,
        [FileRole.SERVICE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports a sensitive log explicitly enabled in production", () => {
      const file = makeFile(
        "src/lib/auth/debug.ts",
        `
          export function debugToken(token: string) {
            if (process.env.NODE_ENV === "production") {
              console.info("token", token);
            }
          }
        `,
        [FileRole.SERVICE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toHaveLength(1);
    });
  });
});
