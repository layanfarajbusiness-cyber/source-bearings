import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import {
  hasFakeResolvedAuthHelper,
  hasRiskyResolvedBillingHelper,
  hasRiskyResolvedObjectLookupHelper,
  hasStrongResolvedAuthHelper,
  hasStrongResolvedValidationHelper,
  resolveCalledHelperContexts,
} from "@procli/audit/security-context/helper-context";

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

describe("helper security context", () => {
  it("resolves imported strong auth helper implementation", () => {
    const route = makeFile(
      "src/app/api/projects/route.ts",
      `
        import { requireUser } from "../../../lib/auth";

        export async function GET() {
          const user = await requireUser();
          return Response.json({ userId: user.id });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const auth = makeFile(
      "src/lib/auth.ts",
      `
        export async function requireUser() {
          const session = await getServerSession();

          if (!session?.user) {
            throw new Error("Unauthorized");
          }

          return session.user;
        }
      `,
      [FileRole.SERVICE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([route, auth], {
      rootDir: "/repo",
    });

    expect(hasStrongResolvedAuthHelper(route, deepContext)).toBe(true);

    const helpers = resolveCalledHelperContexts(route, deepContext);
    expect(helpers[0]).toMatchObject({
      helperName: "requireUser",
      kind: "auth",
      strength: "strong",
      sourceFilePath: "src/lib/auth.ts",
    });
    expect(helpers[0]?.evidence.join(" ")).toContain("strong auth");
  });

  it("resolves fake auth helper implementation", () => {
    const route = makeFile(
      "src/app/api/settings/route.ts",
      `
        import { requireUser } from "../../../lib/auth";

        export async function PATCH() {
          const user = await requireUser();
          return Response.json({ user });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const auth = makeFile(
      "src/lib/auth.ts",
      `
        export async function requireUser() {
          return null;
        }
      `,
      [FileRole.SERVICE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([route, auth], {
      rootDir: "/repo",
    });

    expect(hasFakeResolvedAuthHelper(route, deepContext)).toBe(true);
  });

  it("resolves imported strong validation helper implementation", () => {
    const route = makeFile(
      "src/app/api/projects/route.ts",
      `
        import { validateProjectInput } from "../../../lib/validation";

        export async function POST(req: Request) {
          const body = await req.json();
          const input = validateProjectInput(body);

          await prisma.project.create({ data: input });

          return Response.json({ ok: true });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const validation = makeFile(
      "src/lib/validation.ts",
      `
        import { z } from "zod";

        const projectSchema = z.object({
          name: z.string(),
        });

        export function validateProjectInput(body: unknown) {
          return projectSchema.parse(body);
        }
      `,
      [FileRole.SERVICE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([route, validation], {
      rootDir: "/repo",
    });

    expect(hasStrongResolvedValidationHelper(route, deepContext)).toBe(true);
  });

  it("resolves risky billing helper implementation", () => {
    const route = makeFile(
      "src/app/api/billing/route.ts",
      `
        import { createCheckoutSession } from "../../../lib/billing";

        export async function POST(req: Request) {
          const body = await req.json();
          const checkout = await createCheckoutSession(body.plan);

          return Response.json({ checkout });
        }
      `,
      [FileRole.API_ROUTE],
    );

    const billing = makeFile(
      "src/lib/billing.ts",
      `
        export async function createCheckoutSession(plan: string) {
          return createRecord("checkout_sessions", { plan });
        }
      `,
      [FileRole.SERVICE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([route, billing], {
      rootDir: "/repo",
    });

    expect(hasRiskyResolvedBillingHelper(route, deepContext)).toBe(true);
  });

  it("resolves risky object lookup helper without ownership scope", () => {
    const route = makeFile(
      "src/app/api/documents/[id]/route.ts",
      `
        import { getDocumentById } from "../../../../lib/documents";

        export async function GET(req: Request, ctx: { params: { id: string } }) {
          const document = await getDocumentById(ctx.params.id);
          return Response.json(document);
        }
      `,
      [FileRole.API_ROUTE],
    );

    const service = makeFile(
      "src/lib/documents.ts",
      `
        export async function getDocumentById(id: string) {
          return prisma.document.findUnique({
            where: { id },
          });
        }
      `,
      [FileRole.SERVICE],
    );

    const deepContext = createAuditV2DeepAnalysisContext([route, service], {
      rootDir: "/repo",
    });

    expect(hasRiskyResolvedObjectLookupHelper(route, deepContext)).toBe(true);
  });
});
