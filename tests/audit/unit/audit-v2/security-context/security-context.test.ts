import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import {
  buildSecurityContext,
  hasOwnershipRisk,
  hasOwnershipScope,
  hasSensitiveData,
  hasSink,
} from "@procli/audit/security-context/security-context";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";

function makeApiRoute(path: string, content: string): ClassifiedFile {
  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName: "route.ts",
    content,
    extension: ".ts",
    roles: [FileRole.API_ROUTE],
  };
}

describe("buildSecurityContext", () => {
  it("summarizes auth, validation, sinks, sensitivity, and trust boundary for billing route", () => {
    const file = makeApiRoute(
      "src/app/api/billing/route.ts",
      `
        export async function POST(req: Request) {
          const user = await requireUser();
          const body = await req.json();

          const checkout = await createRecord("checkout_sessions", {
            userId: body.userId,
            plan: body.plan,
            amount: body.amount,
          });

          return Response.json({ checkout, userId: user.id });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.auth).toMatchObject({
      hasAuthSignal: true,
      source: "inline",
      strength: "strong",
    });

    expect(context.input.readsRequestBody).toBe(true);
    expect(context.dataSensitivity.exposesSensitiveData).toBe(true);
    expect(hasSensitiveData(context, "billing")).toBe(true);
    expect(hasSink(context, "database_write")).toBe(true);
    expect(hasSink(context, "payment_action")).toBe(true);
    expect(context.trustBoundary.clientControlledFields).toEqual(
      expect.arrayContaining(["userId", "plan", "amount"]),
    );
    expect(context.trustBoundary.serverTrustedFields).toContain("id");
  });

  it("marks fake auth helper as fake rather than strong auth", () => {
    const file = makeApiRoute(
      "src/app/api/settings/route.ts",
      `
        function requireUserMaybe() {
          return null;
        }

        export async function PATCH(req: Request) {
          requireUserMaybe();

          const body = await req.json();

          await prisma.settings.update({
            where: { id: body.id },
            data: { theme: body.theme },
          });

          return Response.json({ ok: true });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.auth).toMatchObject({
      hasAuthSignal: false,
      source: "inline",
      strength: "fake",
    });

    expect(context.input.readsRequestBody).toBe(true);
    expect(hasSink(context, "database_write")).toBe(true);
    expect(context.trustBoundary.clientControlledFields).toEqual(
      expect.arrayContaining(["id", "theme"]),
    );
  });

  it("uses deep validation model when available", () => {
    const file = makeApiRoute(
      "src/app/api/profile/route.ts",
      `
        export async function PATCH(req: Request) {
          const body = await req.json();
          const input = profileSchema.parse(body);

          await prisma.profile.update({
            where: { userId: "user_123" },
            data: { name: input.name },
          });

          return Response.json({ ok: true });
        }
      `,
    );

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const context = buildSecurityContext(file, deepContext);

    expect(context.input.readsRequestBody).toBe(true);
    expect(context.input.hasStrongValidation).toBe(true);
    expect(context.input.validationEvidence.join(" ")).toContain(
      "Strong validation",
    );
  });

  it("detects sensitive reporting API even when path is not explicitly private", () => {
    const file = makeApiRoute(
      "src/app/api/reports/route.ts",
      `
        export async function GET() {
          const users = await query("select * from users");
          const invoices = await query("select * from invoices");

          return Response.json({
            users: users.rows,
            invoices: invoices.rows,
          });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(hasSensitiveData(context, "reports")).toBe(true);
    expect(hasSensitiveData(context, "users")).toBe(true);
    expect(hasSensitiveData(context, "invoices")).toBe(true);
    expect(hasSink(context, "database_read")).toBe(true);
  });

  it("detects request-controlled object access without ownership scope", () => {
    const file = makeApiRoute(
      "src/app/api/documents/[id]/route.ts",
      `
        export async function GET(req: Request, ctx: { params: { id: string } }) {
          const document = await prisma.document.findUnique({
            where: { id: ctx.params.id },
          });

          return Response.json(document);
        }
      `,
    );

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const context = buildSecurityContext(file, deepContext);

    expect(context.ownership.usesRequestControlledId).toBe(true);
    expect(context.ownership.hasOwnershipScope).toBe(false);
    expect(context.ownership.riskyObjectAccess).toBe(true);
    expect(hasOwnershipRisk(context)).toBe(true);
    expect(context.ownership.evidence.join(" ")).toContain(
      "Request-controlled object access",
    );
  });

  it("recognizes ownership-scoped object access", () => {
    const file = makeApiRoute(
      "src/app/api/documents/[id]/route.ts",
      `
        export async function GET(req: Request, ctx: { params: { id: string } }) {
          const user = await requireUser();

          const document = await prisma.document.findFirst({
            where: {
              id: ctx.params.id,
              userId: user.id,
            },
          });

          return Response.json(document);
        }
      `,
    );

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const context = buildSecurityContext(file, deepContext);

    expect(context.ownership.usesRequestControlledId).toBe(true);
    expect(context.ownership.hasOwnershipScope).toBe(true);
    expect(context.ownership.riskyObjectAccess).toBe(false);
    expect(hasOwnershipScope(context)).toBe(true);
  });
});

function makeSecurityContextFile(input: {
  path: string;
  content: string;
  roles: FileRole[];
}) {
  const fileName = input.path.split("/").pop() ?? input.path;
  const extensionMatch = /(?:\.[A-Za-z0-9]+)+$/.exec(fileName);

  return {
    path: input.path,
    fileName,
    extension: extensionMatch?.[0] ?? "",
    content: input.content,
    roles: input.roles,
  } as any;
}

describe("buildSecurityContext provider classification regressions", () => {
  it("classifies an OpenAI completion as an AI call rather than a database write", () => {
    const file = makeSecurityContextFile({
      path: "src/app/api/ai/route.ts",
      content: `
        export async function POST(request: Request) {
          const body = await request.json();

          const result = await openai.chat.completions.create({
            model: "gpt-4o-mini",
            messages: [
              {
                role: "system",
                content: "You are helpful.",
              },
              {
                role: "user",
                content: body.prompt,
              },
            ],
          });

          return Response.json(result);
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const context = buildSecurityContext(file);

    expect(hasSink(context, "ai_call")).toBe(true);
    expect(hasSink(context, "database_write")).toBe(false);
  });

  it("does not treat an AI user-role message as sensitive user-record access", () => {
    const file = makeSecurityContextFile({
      path: "src/app/api/ai/route.ts",
      content: `
        export async function POST(request: Request) {
          const body = await request.json();

          return openai.chat.completions.create({
            model: "gpt-4o-mini",
            messages: [
              {
                role: "system",
                content: "You are helpful.",
              },
              {
                role: "user",
                content: body.prompt,
              },
            ],
          });
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const context = buildSecurityContext(file);

    expect(hasSensitiveData(context, "users")).toBe(false);
  });

  it("still detects actual user-record data and database writes", () => {
    const file = makeSecurityContextFile({
      path: "src/app/api/users/route.ts",
      content: `
        export async function POST(request: Request) {
          const body = await request.json();

          const user = await prisma.user.create({
            data: {
              email: body.email,
            },
          });

          return Response.json(user);
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const context = buildSecurityContext(file);

    expect(hasSensitiveData(context, "users")).toBe(true);
    expect(hasSink(context, "database_write")).toBe(true);
    expect(hasSink(context, "ai_call")).toBe(false);
  });

  it("does not suppress a real database write merely because the file also calls an AI provider", () => {
    const file = makeSecurityContextFile({
      path: "src/app/api/ai-history/route.ts",
      content: `
        export async function POST(request: Request) {
          const body = await request.json();

          const result = await openai.chat.completions.create({
            model: "gpt-4o-mini",
            messages: [
              {
                role: "user",
                content: body.prompt,
              },
            ],
          });

          await prisma.aiMessage.create({
            data: {
              prompt: body.prompt,
              response: result.choices[0]?.message?.content,
            },
          });

          return Response.json(result);
        }
      `,
      roles: [FileRole.API_ROUTE],
    });

    const context = buildSecurityContext(file);

    expect(hasSink(context, "ai_call")).toBe(true);
    expect(hasSink(context, "database_write")).toBe(true);
  });
});

describe("buildSecurityContext authorization context", () => {
  it("detects admin intent without role check", () => {
    const file = makeApiRoute(
      "src/app/api/admin/users/route.ts",
      `
        export async function POST(req: Request) {
          const body = await req.json();

          await deleteUser(body.userId);

          return Response.json({ ok: true });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.authorization.hasAdminIntent).toBe(true);
    expect(context.authorization.hasRoleCheck).toBe(false);
    expect(context.authorization.usesClientControlledEntitlement).toBe(true);
    expect(context.authorization.clientControlledEntitlementFields).toEqual(
      expect.arrayContaining(["userId"]),
    );
  });

  it("detects trusted role check and trusted entitlement source", () => {
    const file = makeApiRoute(
      "src/app/api/admin/users/route.ts",
      `
        export async function POST(req: Request) {
          const user = await requireAdmin();

          if (user.role !== "admin") {
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }

          return Response.json({ ok: true });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.authorization.hasAdminIntent).toBe(true);
    expect(context.authorization.hasRoleCheck).toBe(true);
    expect(context.authorization.hasTrustedEntitlementSource).toBe(true);
    expect(context.authorization.trustedEntitlementFields).toContain("role");
  });

  it("detects client-controlled plan and amount in billing route", () => {
    const file = makeApiRoute(
      "src/app/api/billing/route.ts",
      `
        export async function POST(req: Request) {
          const body = await req.json();

          const checkout = await createRecord("checkout_sessions", {
            userId: body.userId,
            plan: body.plan,
            amount: body.amount,
          });

          return Response.json({ checkout });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.authorization.usesClientControlledEntitlement).toBe(true);
    expect(context.authorization.clientControlledEntitlementFields).toEqual(
      expect.arrayContaining(["userId", "plan", "amount"]),
    );
    expect(context.authorization.hasTrustedEntitlementSource).toBe(false);
  });
});

describe("buildSecurityContext boundary context", () => {
  it("detects secure Stripe webhook boundary", () => {
    const file = makeApiRoute(
      "src/app/api/webhook/stripe/route.ts",
      `
        export async function POST(req: Request) {
          const signature = req.headers.get("stripe-signature");
          const rawBody = await req.text();

          const event = stripe.webhooks.constructEvent(
            rawBody,
            signature,
            process.env.STRIPE_WEBHOOK_SECRET!,
          );

          return Response.json({ received: true });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.boundary.isWebhookRoute).toBe(true);
    expect(context.boundary.readsRawBody).toBe(true);
    expect(context.boundary.readsJsonBody).toBe(false);
    expect(context.boundary.hasProviderSignatureHeader).toBe(true);
    expect(context.boundary.hasRealWebhookVerification).toBe(true);
    expect(context.boundary.hasFakeWebhookVerification).toBe(false);
  });

  it("detects fake webhook verification boundary", () => {
    const file = makeApiRoute(
      "src/app/api/webhook/stripe/route.ts",
      `
        function verifyWebhookSignature(req: Request) {
          return true;
        }

        export async function POST(req: Request) {
          verifyWebhookSignature(req);
          const body = await req.json();
          await handleStripeEvent(body);
          return Response.json({ received: true });
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.boundary.isWebhookRoute).toBe(true);
    expect(context.boundary.readsJsonBody).toBe(true);
    expect(context.boundary.hasRealWebhookVerification).toBe(false);
    expect(context.boundary.hasFakeWebhookVerification).toBe(true);
    expect(context.boundary.evidence.join(" ")).toContain(
      "Fake or incomplete webhook",
    );
  });

  it("detects client-side service-role secret boundary", () => {
    const file = makeApiRoute(
      "src/app/dashboard/AdminClient.tsx",
      `
        "use client";

        import { createClient } from "@supabase/supabase-js";

        const supabaseAdmin = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY!,
        );

        export function AdminClient() {
          return <button>Load users</button>;
        }
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.boundary.hasClientComponentBoundary).toBe(true);
    expect(context.boundary.exposesPublicSecret).toBe(true);
    expect(context.boundary.exposesServiceRole).toBe(true);
  });

  it("detects server-only service-role boundary", () => {
    const file = makeApiRoute(
      "src/lib/server/supabase-admin.ts",
      `
        import "server-only";
        import { createClient } from "@supabase/supabase-js";

        export const supabaseAdmin = createClient(
          process.env.SUPABASE_URL!,
          process.env.SUPABASE_SERVICE_ROLE_KEY!,
        );
      `,
    );

    const context = buildSecurityContext(file);

    expect(context.boundary.hasServerOnlyBoundary).toBe(true);
    expect(context.boundary.exposesServiceRole).toBe(true);
    expect(context.boundary.exposesPublicSecret).toBe(false);
  });
});
