import { describe, expect, it } from "vitest";

import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import { idorOwnershipV2Detector } from "@procli/audit/patterns/idor-ownership-detector-v2";
import { nextPublicLeakV2Detector } from "@procli/audit/patterns/next-public-leak-v2";
import { secretInSourceV2Detector } from "@procli/audit/patterns/secret-in-source-v2";
import { sensitiveConsoleLogV2Detector } from "@procli/audit/patterns/sensitive-console-log-detector-v2";
import { supabaseServiceRoleClientV2Detector } from "@procli/audit/patterns/supabase-service-role-client-detector-v2";
import { writeValidationV2Detector } from "@procli/audit/patterns/write-validation-detector-v2";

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

describe("Recovered Phase 10 disproving-evidence truth table", () => {
  describe("validated data disproves write-without-validation", () => {
    it("does not accept validation that happens after the database write", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { z } from "zod";

          const schema = z.object({
            name: z.string().min(1),
          });

          export async function POST(request: Request) {
            const body = await request.json();

            const project = await prisma.project.create({
              data: {
                name: body.name,
              },
            });

            schema.parse(body);

            return Response.json(project);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const findings = writeValidationV2Detector.detect(file);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        patternId: "P07-V2",
        status: "found",
      });
    });

    it("does not accept validation of unrelated data as validation of the written body", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { z } from "zod";

          const querySchema = z.object({
            preview: z.boolean(),
          });

          export async function POST(request: Request) {
            const url = new URL(request.url);
            querySchema.parse({
              preview: url.searchParams.get("preview") === "true",
            });

            const body = await request.json();

            const project = await prisma.project.create({
              data: {
                name: body.name,
              },
            });

            return Response.json(project);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const findings = writeValidationV2Detector.detect(file);

      expect(findings).toHaveLength(1);
      expect(findings[0]?.patternId).toBe("P07-V2");
    });

    it("suppresses the finding when the request body is strongly validated before the write", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { z } from "zod";

          const schema = z.object({
            name: z.string().min(1),
          });

          export async function POST(request: Request) {
            const body = await request.json();
            const validated = schema.parse(body);

            const project = await prisma.project.create({
              data: {
                name: validated.name,
              },
            });

            return Response.json(project);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const deepContext = createAuditV2DeepAnalysisContext([file]);

      expect(
        writeValidationV2Detector.detect(file, [file], deepContext),
      ).toEqual([]);
    });
  });

  describe("ownership evidence disproves IDOR", () => {
    it("does not let an unrelated ownership word suppress an unscoped lookup", () => {
      const file = makeFile(
        "src/app/api/projects/[id]/route.ts",
        `
          export async function GET(
            request: Request,
            { params }: { params: { id: string } },
          ) {
            const auditMetadata = {
              ownerId: "used-for-logging-only",
            };

            const project = await prisma.project.findUnique({
              where: {
                id: params.id,
              },
            });

            return Response.json({
              project,
              auditMetadata,
            });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const findings = idorOwnershipV2Detector.detect(file);

      expect(findings.some((finding) => finding.patternId === "P06-V2")).toBe(
        true,
      );
    });

    it("suppresses the finding when the same query is scoped to the authenticated owner", () => {
      const file = makeFile(
        "src/app/api/projects/[id]/route.ts",
        `
          export async function GET(
            request: Request,
            { params }: { params: { id: string } },
          ) {
            const session = await getServerSession();

            const project = await prisma.project.findFirst({
              where: {
                id: params.id,
                ownerId: session.user.id,
              },
            });

            return Response.json(project);
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(idorOwnershipV2Detector.detect(file)).toEqual([]);
    });

    it("does not correlate a route with an unrelated unscoped service", () => {
      const route = makeFile(
        "src/app/api/projects/[id]/route.ts",
        `
          import { getProjectForUser } from "@/lib/services/projects";

          export async function GET(
            request: Request,
            { params }: { params: { id: string } },
          ) {
            const session = await getServerSession();

            const project = await getProjectForUser(
              params.id,
              session.user.id,
            );

            return Response.json(project);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const safeProjectService = makeFile(
        "src/lib/services/projects.ts",
        `
          export async function getProjectForUser(
            id: string,
            userId: string,
          ) {
            return prisma.project.findFirst({
              where: {
                id,
                userId,
              },
            });
          }
        `,
        [FileRole.SERVICE],
      );

      const unrelatedRiskyService = makeFile(
        "src/lib/services/public-catalog.ts",
        `
          export async function getCatalogItem(id: string) {
            return prisma.catalogItem.findUnique({
              where: {
                id,
              },
            });
          }
        `,
        [FileRole.SERVICE],
      );

      const files = [route, safeProjectService, unrelatedRiskyService];

      expect(idorOwnershipV2Detector.detect(route, files)).toEqual([]);
    });
  });

  describe("redaction disproves sensitive logging", () => {
    it("does not flag a deliberately redacted request object", () => {
      const file = makeFile(
        "src/app/api/profile/route.ts",
        `
          export async function POST(request: Request) {
            const redactedRequest = {
              method: request.method,
              url: request.url,
              authorization: "[REDACTED]",
              cookie: "[REDACTED]",
            };

            console.info("request", redactedRequest);

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toEqual([]);
    });

    it("does not flag an explicitly masked token value", () => {
      const file = makeFile(
        "src/lib/auth/session.ts",
        `
          export function logToken(token: string) {
            const maskedToken =
              token.length > 8
                ? token.slice(0, 4) + "..." + token.slice(-4)
                : "[REDACTED]";

            console.info("token fingerprint", maskedToken);
          }
        `,
        [FileRole.SERVICE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toEqual([]);
    });

    it("still flags a raw token log", () => {
      const file = makeFile(
        "src/lib/auth/session.ts",
        `
          export function logToken(token: string) {
            console.info("token", token);
          }
        `,
        [FileRole.SERVICE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toHaveLength(1);
    });
  });

  describe("server-only evidence disproves client exposure", () => {
    it("does not fall back to text matching when deep context proves the file is server-only", () => {
      const serverOnlyModule = makeFile(
        "src/lib/supabase-admin.ts",
        `
          import "server-only";
          import { createClient } from "@supabase/supabase-js";

          export const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `,
        [FileRole.SERVICE],
      );

      const serverRoute = makeFile(
        "src/app/api/admin/route.ts",
        `
          import { supabaseAdmin } from "../../../lib/supabase-admin";

          export async function GET() {
            const users = await supabaseAdmin
              .from("users")
              .select("id");

            return Response.json(users);
          }
        `,
        [FileRole.API_ROUTE],
      );

      const files = [serverOnlyModule, serverRoute];
      const deepContext = createAuditV2DeepAnalysisContext(files);

      expect(
        supabaseServiceRoleClientV2Detector.detect(
          serverOnlyModule,
          files,
          deepContext,
        ),
      ).toEqual([]);
    });

    it("still detects proven client reachability to a service-role credential", () => {
      const client = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import { supabaseAdmin } from "../lib/supabase-admin";

          export function AdminPanel() {
            return (
              <button onClick={() => supabaseAdmin.from("users").select("*")}>
                Load
              </button>
            );
          }
        `,
        [FileRole.COMPONENT],
      );

      const adminModule = makeFile(
        "src/lib/supabase-admin.ts",
        `
          import { createClient } from "@supabase/supabase-js";

          export const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `,
        [FileRole.SERVICE],
      );

      const files = [client, adminModule];
      const deepContext = createAuditV2DeepAnalysisContext(files);

      expect(
        supabaseServiceRoleClientV2Detector.detect(client, files, deepContext),
      ).toHaveLength(1);
    });
  });

  describe("safe public credentials disprove secret leakage", () => {
    it("does not classify a documented publishable Stripe key as a private secret", () => {
      const file = makeFile(
        ".env.example",
        `
          NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_example
        `,
        [FileRole.CONFIG],
      );

      expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
    });

    it("does not classify a Supabase anon key name as a service-role secret", () => {
      const file = makeFile(
        ".env.example",
        `
          NEXT_PUBLIC_SUPABASE_ANON_KEY=example-anon-key
        `,
        [FileRole.CONFIG],
      );

      expect(nextPublicLeakV2Detector.detect(file)).toEqual([]);
    });
  });

  describe("non-runtime text disproves secret findings", () => {
    it("does not flag detector definitions containing example secret prefixes", () => {
      const file = makeFile(
        "src/audit-v2/patterns/provider-prefixes.ts",
        `
          export const documentedPrefixes = [
            "sk_live_",
            "ghp_",
            "AKIA",
          ];
        `,
        [FileRole.SERVICE],
      );

      expect(secretInSourceV2Detector.detect(file)).toEqual([]);
    });

    it("does not flag metadata-only strings describing secret patterns", () => {
      const file = makeFile(
        "src/security/rule-metadata.ts",
        `
          export const ruleMetadata = {
            title: "Detect sk_live_ credentials",
            description: "Warn when a ghp_ token is hardcoded.",
          };
        `,
        [FileRole.SERVICE],
      );

      expect(secretInSourceV2Detector.detect(file)).toEqual([]);
    });
  });

  describe("test-only code disproves production exposure", () => {
    it("does not report illustrative credentials inside a unit test", () => {
      const file = makeFile(
        "tests/unit/example-secret.test.ts",
        `
          import { expect, it } from "vitest";

          it("recognizes provider prefixes", () => {
            const example = "sk_live_example_not_a_real_secret";
            expect(example.startsWith("sk_live_")).toBe(true);
          });
        `,
        [FileRole.SERVICE],
      );

      expect(secretInSourceV2Detector.detect(file)).toEqual([]);
    });

    it("does not report illustrative sensitive logs inside detector tests", () => {
      const file = makeFile(
        "tests/unit/sensitive-log-detector.test.ts",
        `
          import { expect, it } from "vitest";

          it("contains the unsafe example", () => {
            const source = 'console.log("token", token)';
            expect(source).toContain("console.log");
          });
        `,
        [FileRole.SERVICE],
      );

      expect(sensitiveConsoleLogV2Detector.detect(file)).toEqual([]);
    });
  });
});
