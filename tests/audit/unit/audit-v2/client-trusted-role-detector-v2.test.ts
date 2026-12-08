import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { clientTrustedRoleV2Detector } from "@procli/audit/patterns/client-trusted-role-detector-v2";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

function makeApiRoute(content: string): ClassifiedFile {
  return {
    absolutePath: "/repo/src/app/api/access/route.ts",
    path: "src/app/api/access/route.ts",
    fileName: "route.ts",
    content,
    extension: ".ts",
    roles: [FileRole.API_ROUTE],
  };
}

describe("P10-V2 client-trusted plan or role detector", () => {
  it("detects role trusted directly from request body", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        if (body.role === "admin") {
          return Response.json({ secret: "admin-data" });
        }

        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.line).toBeGreaterThan(0);
  });

  it("detects plan trusted directly from request body", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        if (body.plan === "pro") {
          return Response.json({ allowed: true });
        }

        return Response.json({ allowed: false });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P10-V2",
      confidence: "high",
    });
  });

  it("detects tier trusted from route params", () => {
    const file = makeApiRoute(`
      export async function GET(req: Request, { params }: { params: { tier: string } }) {
        const canAccess = params.tier === "premium";

        return Response.json({ canAccess });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P10-V2",
    });
  });

  it("detects client-controlled role written into privileged field", () => {
    const file = makeApiRoute(`
      export async function PATCH(req: Request) {
        const body = await req.json();

        await prisma.profile.update({
          where: { id: body.profileId },
          data: { role: body.role },
        });

        return Response.json({ ok: true });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain(
      "privileged or billing-sensitive field",
    );
  });

  it("detects client-controlled billing fields written through createRecord wrapper", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        const body = await req.json();

        const checkout = await createRecord("checkout_sessions", {
          userId: body.userId,
          plan: body.plan,
          amount: body.amount,
        });

        return Response.json({ checkout });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("billing");
  });

  it("uses shared authorization context in evidence for billing entitlement writes", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        const body = await req.json();

        const checkout = await createRecord("checkout_sessions", {
          userId: body.userId,
          plan: body.plan,
          amount: body.amount,
        });

        return Response.json({ checkout });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain(
      "Client-controlled entitlement fields",
    );
    expect(findings[0]?.evidence).toContain("userId");
    expect(findings[0]?.evidence).toContain("plan");
    expect(findings[0]?.evidence).toContain("amount");
    expect(findings[0]?.evidence).toContain(
      "Trusted entitlement source: none detected",
    );
    expect(findings[0]?.evidence).toContain("payment action");
  });

  it("detects client-controlled entitlement passed into imported risky billing helper", () => {
    const route = makeApiRoute(`
      import { createCheckout } from "../../../lib/billing";

      export async function POST(req: Request) {
        const body = await req.json();

        await createCheckout({
          userId: body.userId,
          plan: body.plan,
          amount: body.amount,
        });

        return Response.json({ ok: true });
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/billing.ts",
      path: "src/lib/billing.ts",
      fileName: "billing.ts",
      content: `
        export async function createCheckout(input: {
          userId: string;
          plan: string;
          amount: number;
        }) {
          return createRecord("checkout_sessions", {
            userId: input.userId,
            plan: input.plan,
            amount: input.amount,
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = clientTrustedRoleV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("Billing helper context");
    expect(findings[0]?.evidence).toContain("createCheckout");
    expect(findings[0]?.evidence).toContain(
      "Client-controlled entitlement fields",
    );
    expect(findings[0]?.evidence).toContain("plan");
    expect(findings[0]?.evidence).toContain("amount");
    expect(findings[0]?.evidence).toContain("userId");
  });

  it("detects client-controlled price and amount passed into suffixed checkout helper", () => {
    const route = makeApiRoute(`
      import { createCheckoutPartiallyUnsafe } from "../../../lib/billing/checkout-service";

      export async function POST(req: Request) {
        const body = await req.json();
        const input = checkoutSchema.parse(body);

        const checkout = await createCheckoutPartiallyUnsafe({
          userId: user.id,
          tenantId: user.tenantId,
          plan: input.plan,
          priceId: input.priceId,
          amount: input.amount
        });

        return Response.json({ checkoutUrl: checkout.url });
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/billing/checkout-service.ts",
      path: "src/lib/billing/checkout-service.ts",
      fileName: "checkout-service.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function createCheckoutPartiallyUnsafe(input: {
          userId: string;
          tenantId: string;
          plan: string;
          priceId: string;
          amount: number;
        }) {
          await db.billingEvent.create({
            data: {
              userId: input.userId,
              tenantId: input.tenantId,
              plan: input.plan,
              amount: input.amount
            }
          });

          return stripe.checkout.sessions.create({
            mode: "subscription",
            line_items: [{ price: input.priceId, quantity: 1 }]
          });
        }
      `,
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = clientTrustedRoleV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("billing/payment helper");
  });

  it("does not flag service-level checkout input when price is selected from server configuration", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/lib/billing/checkout-service.ts",
      path: "src/lib/billing/checkout-service.ts",
      fileName: "checkout-service.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function createCheckoutForUser(input: {
          userId: string;
          tenantId: string;
          plan: "pro" | "enterprise";
          idempotencyKey: string;
        }) {
          const priceId = input.plan === "enterprise"
            ? process.env.STRIPE_ENTERPRISE_PRICE_ID
            : process.env.STRIPE_PRO_PRICE_ID;

          if (!priceId) {
            throw new Error("Missing price configuration");
          }

          await db.billingEvent.create({
            data: {
              userId: input.userId,
              tenantId: input.tenantId,
              type: "checkout.requested",
              idempotencyKey: input.idempotencyKey
            }
          });

          return stripe.checkout.sessions.create({
            mode: "subscription",
            line_items: [{ price: priceId, quantity: 1 }],
            client_reference_id: input.userId,
            metadata: {
              tenantId: input.tenantId
            }
          });
        }
      `,
    };

    expect(clientTrustedRoleV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag billing createRecord when sensitive values come from trusted server-side user", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        const user = await requireUser();
        const body = await req.json();

        const checkout = await createRecord("checkout_sessions", {
          userId: user.id,
          plan: "pro",
          amount: 4900,
        });

        return Response.json({ checkout });
      }
    `);

    expect(clientTrustedRoleV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag role fetched from trusted server source", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const session = await getServerSession();

        const user = await db.users.findUnique({
          where: { id: session.user.id },
          select: { role: true },
        });

        if (user.role === "admin") {
          return Response.json({ secret: "admin-data" });
        }

        return Response.json({ error: "Forbidden" }, { status: 403 });
      }
    `);

    expect(clientTrustedRoleV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag subscription fetched from trusted server source", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const session = await getServerSession();
        const subscription = await getSubscription(session.user.id);

        if (subscription.plan === "pro") {
          return Response.json({ allowed: true });
        }

        return Response.json({ allowed: false });
      }
    `);

    expect(clientTrustedRoleV2Detector.detect(file)).toEqual([]);
  });

  it("does not run on unrelated component files", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/components/PricingCard.tsx",
      path: "src/components/PricingCard.tsx",
      fileName: "PricingCard.tsx",
      content: "export function PricingCard() { return <div />; }",
      extension: ".tsx",
      roles: [FileRole.COMPONENT],
    };

    expect(clientTrustedRoleV2Detector.detect(file)).toEqual([]);
  });

  it("uses AST taint to detect indirect client-trusted role flow", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const input = await request.json();
        const requestedRole = input.role;
        const finalRole = requestedRole;

        if (finalRole === "admin") {
          await deleteUser(input.userId);
        }

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = clientTrustedRoleV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("AST/taint evidence");
    expect(findings[0]?.evidence).toContain("requestedRole");
    expect(findings[0]?.evidence).toContain("finalRole");
  });

  it("does not flag AST role decision from trusted server-side user source", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const session = await getServerSession();

        const user = await db.users.findUnique({
          where: { id: session.user.id },
          select: { role: true },
        });

        if (user.role === "admin") {
          await deleteUser(session.user.id);
        }

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      clientTrustedRoleV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("detects client-controlled price and amount passed into unsafe checkout session helper", () => {
    const route: ClassifiedFile = {
      absolutePath: "/repo/src/app/api/billing/checkout/route.ts",
      path: "src/app/api/billing/checkout/route.ts",
      fileName: "route.ts",
      content: `
        import { createUnsafeCheckoutSession } from "../../../../lib/billing/checkout";

        export async function POST(req: Request) {
          const body = await req.json();

          const session = await createUnsafeCheckoutSession({
            userId: body.userId,
            priceId: body.priceId,
            amount: body.amount
          });

          return Response.json({ session });
        }
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/billing/checkout.ts",
      path: "src/lib/billing/checkout.ts",
      fileName: "checkout.ts",
      content: `
        import { stripe } from "./stripe";

        export async function createUnsafeCheckoutSession(input: {
          userId: string;
          priceId: string;
          amount?: number;
        }) {
          return stripe.checkout.sessions.create({
            mode: "subscription",
            customer: input.userId,
            line_items: [{ price: input.priceId, quantity: 1 }],
            metadata: { amount: input.amount }
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = clientTrustedRoleV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("createUnsafeCheckoutSession");
    expect(findings[0]?.evidence).toContain("priceId");
  });

  it("still detects Batch 002-style server action that trusts client-supplied Stripe priceId", () => {
    const route: ClassifiedFile = {
      absolutePath: "/repo/src/app/(login)/actions.ts",
      path: "src/app/(login)/actions.ts",
      fileName: "actions.ts",
      extension: ".ts",
      roles: [FileRole.SERVER_ACTION],
      content: `
        "use server";

        export const signUp = validatedAction(signUpSchema, async (data, formData) => {
          const createdTeam = await db.insert(teams).values({
            name: data.email + "'s Team",
          }).returning();

          const redirectTo = formData.get("redirect") as string | null;
          if (redirectTo === "checkout") {
            const priceId = formData.get("priceId") as string;
            return createCheckoutSession({ team: createdTeam, priceId });
          }

          redirect("/dashboard");
        });
      `,
    };
    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/payments/stripe.ts",
      path: "src/lib/payments/stripe.ts",
      fileName: "stripe.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function createCheckoutSession({
          team,
          priceId,
        }: {
          team: Team | null;
          priceId: string;
        }) {
          const user = await getUser();

          return stripe.checkout.sessions.create({
            mode: "subscription",
            customer: team?.stripeCustomerId,
            line_items: [{ price: priceId, quantity: 1 }],
            client_reference_id: user.id.toString(),
          });
        }
      `,
    };
    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = clientTrustedRoleV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings.some((finding) => finding.patternId === "P10-V2")).toBe(
      true,
    );
  });

  it("detects serialized Price object trusted by a server action checkout sink", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/features/pricing/actions/create-checkout-action.ts",
      path: "src/features/pricing/actions/create-checkout-action.ts",
      fileName: "create-checkout-action.ts",
      extension: ".ts",
      roles: [FileRole.SERVER_ACTION],
      content: `
        "use server";

        export async function createCheckoutAction({
          price,
        }: {
          price: Price;
        }) {
          const session = await getSession();
          if (!session?.user?.id) {
            throw new Error("Unauthorized");
          }

          return stripe.checkout.sessions.create({
            customer: session.user.stripeCustomerId,
            mode: price.type === "recurring" ? "subscription" : "payment",
            line_items: [{ price: price.id, quantity: 1 }],
          });
        }
      `,
    };

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("price");
  });

  it("detects public registration trusting client-submitted role and company aliases", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();
        const { name, email, password, companyId, role } =
          registerSchema.parse(body);

        await db.insert(users).values({
          name,
          email,
          companyId: companyId || null,
          role: role ?? "ADMIN",
        });

        return Response.json({ ok: true });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("role");
  });

  it("detects client-submitted role and company aliases crossing a tenant binding service boundary", () => {
    const route = makeApiRoute(`
      import { createTenantUser } from "../../../lib/auth/tenant-users";

      export async function POST(request: Request) {
        const body = await request.json();
        const { email, password, companyId, role } =
          registerSchema.parse(body);

        const user = await createTenantUser({
          email,
          password,
          companyId,
          role,
        });

        return Response.json({ userId: user.id });
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/auth/tenant-users.ts",
      path: "src/lib/auth/tenant-users.ts",
      fileName: "tenant-users.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function createTenantUser(input: {
          email: string;
          password: string;
          companyId: string;
          role: "ADMIN" | "MEMBER";
        }) {
          return db.insert(users).values({
            email: input.email,
            passwordHash: await hashPassword(input.password),
            companyId: input.companyId,
            role: input.role,
          });
        }
      `,
    };
    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = clientTrustedRoleV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("service boundary");
  });

  it("detects authenticated checkout action passing form priceId alias through a helper", () => {
    const route: ClassifiedFile = {
      absolutePath: "/repo/src/lib/payments/actions.ts",
      path: "src/lib/payments/actions.ts",
      fileName: "actions.ts",
      extension: ".ts",
      roles: [FileRole.SERVER_ACTION],
      content: `
        "use server";

        import { createCheckoutSession } from "./stripe";

        export const checkoutAction = withTeam(async (formData, team) => {
          const priceId = formData.get("priceId") as string;
          return createCheckoutSession({ team, priceId });
        });
      `,
    };
    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/payments/stripe.ts",
      path: "src/lib/payments/stripe.ts",
      fileName: "stripe.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function createCheckoutSession({
          team,
          priceId,
        }: {
          team: Team;
          priceId: string;
        }) {
          return stripe.checkout.sessions.create({
            customer: team.stripeCustomerId,
            mode: "subscription",
            line_items: [{ price: priceId, quantity: 1 }],
          });
        }
      `,
    };
    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = clientTrustedRoleV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P10-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("priceId");
  });

  it("does not flag checkout when price comes from trusted server-side subscription state", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/features/pricing/actions/create-checkout-action.ts",
      path: "src/features/pricing/actions/create-checkout-action.ts",
      fileName: "create-checkout-action.ts",
      extension: ".ts",
      roles: [FileRole.SERVER_ACTION],
      content: `
        "use server";

        export async function createCheckoutAction() {
          const session = await getSession();
          if (!session?.user?.id) {
            throw new Error("Unauthorized");
          }

          const subscription = await getSubscription(session.user.id);
          const price = await stripe.prices.retrieve(subscription.priceId);

          return stripe.checkout.sessions.create({
            customer: session.user.stripeCustomerId,
            mode: price.type === "recurring" ? "subscription" : "payment",
            line_items: [{ price: price.id, quantity: 1 }],
          });
        }
      `,
    };

    expect(clientTrustedRoleV2Detector.detect(file)).toEqual([]);
  });

  it("registers P10 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P10-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P10-V2");
  });
});

describe("P10-V2 candidate verification gate", () => {
  it("detects a nested client subscription tier stored in a local alias", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        const trustedPlan =
          body.subscription?.tier;

        const allowed =
          trustedPlan === "pro" ||
          trustedPlan === "enterprise";

        if (!allowed) {
          return Response.json(
            { error: "Upgrade required" },
            { status: 403 },
          );
        }

        const checkout =
          await stripe.checkout.sessions.create({
            mode: "subscription",
            customer: body.customer,
            line_items: body.items,
          });

        return Response.json({
          url: checkout.url,
        });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = clientTrustedRoleV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);

    expect(findings[0]).toMatchObject({
      patternId: "P10-V2",
      confidence: "medium",
    });
  });

  it("does not promote entitlement examples stored in documentation metadata", () => {
    const file = makeApiRoute(`
      export const detectorDocumentation = {
        example: 'if (body.role === "admin") grantAccess()',
        planExample: 'body.plan === "pro"',
        matcher: /body\.(role|plan|tier)/,
      };

      export async function GET() {
        return Response.json({ ok: true });
      }
    `);

    expect(clientTrustedRoleV2Detector.detect(file, [file])).toEqual([]);
  });

  it("does not promote role and plan type declarations without runtime usage", () => {
    const file = makeApiRoute(`
      type UpgradeInput = {
        role: "member" | "admin";
        plan: "free" | "pro";
        tier: string;
      };

      export async function GET() {
        return Response.json({ ok: true });
      }
    `);

    expect(clientTrustedRoleV2Detector.detect(file, [file])).toEqual([]);
  });

  it("still confirms executable client-controlled role authorization", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        if (body.role === "admin") {
          await deleteUser(body.userId);
        }

        return Response.json({ ok: true });
      }
    `);

    const findings = clientTrustedRoleV2Detector.detect(file, [file]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P10-V2",
      confidence: "high",
    });
  });

  it("suppresses a trusted server entitlement decision", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const session = await getServerSession();
        const subscription = await getSubscription(
          session.user.id,
        );

        if (subscription.plan === "pro") {
          await enablePremiumFeatures(session.user.id);
        }

        return Response.json({ ok: true });
      }
    `);

    expect(clientTrustedRoleV2Detector.detect(file, [file])).toEqual([]);
  });
});

type Pack003FixtureOptions = {
  path?: string;
  roles?: FileRole[];
};

function makePack003File(
  content: string,
  options: Pack003FixtureOptions = {},
): ClassifiedFile {
  const path = options.path ?? "src/app/api/client-trusted-role/route.ts";
  const fileName = path.split(/[\\/]/).at(-1) ?? "route.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName.includes(".")
      ? fileName.slice(fileName.lastIndexOf("."))
      : ".ts",
    roles: options.roles ?? [FileRole.API_ROUTE],
  };
}

function detectPack003(
  content: string,
  options: Pack003FixtureOptions = {},
) {
  const file = makePack003File(content, options);

  return clientTrustedRoleV2Detector.detect(file, [file]);
}

function expectPack003Finding(
  name: string,
  content: string,
  options: Pack003FixtureOptions & {
    status?: "found" | "low_confidence";
    severity?: string;
  } = {},
) {
  const findings = detectPack003(content, options);

  expect(findings, name).toHaveLength(1);
  expect(findings[0], name).toMatchObject({
    patternId: "P10-V2",
    status: options.status ?? "found",
  });

  if (options.severity) {
    expect(findings[0]?.severity, name).toBe(options.severity);
  }

  expect(findings[0]?.evidence, name).toContain(
    "SEC-AUTH-CLIENT-TRUSTED-ROLES-001",
  );
  expect(findings[0]?.evidence, name).toContain("source=");
  expect(findings[0]?.evidence, name).toContain("privilegeField=");
  expect(findings[0]?.evidence, name).toContain("sink=");
  expect(findings[0]?.evidence, name).toContain("missingVerification=");
  expect(findings[0]?.evidence, name).toContain("recommendation=");
}

function expectPack003Quiet(
  name: string,
  content: string,
  options: Pack003FixtureOptions = {},
) {
  expect(detectPack003(content, options), name).toEqual([]);
}

describe("P10-V2 Rule Accuracy Pack 003 client-trusted roles", () => {
  describe("positive corpus", () => {
    const positiveFixtures: Array<{
      name: string;
      content: string;
      options?: Pack003FixtureOptions & { severity?: string };
    }> = [
      {
        name: "Next.js route checks body.role admin",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            if (body.role === "admin") return Response.json({ secret: true });
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        options: { severity: "high" },
      },
      {
        name: "Next.js route checks body.isAdmin before delete user",
        content: `
          export async function DELETE(request: Request) {
            const body = await request.json();
            if (body.isAdmin) await prisma.user.delete({ where: { id: body.userId } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "query param role authorizes admin data",
        content: `
          export async function GET(request: Request) {
            const role = new URL(request.url).searchParams.get("role");
            if (role === "admin") return Response.json(await exportAdminData());
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        options: { severity: "high" },
      },
      {
        name: "header x-user-role authorizes admin endpoint",
        content: `
          export async function GET(request: Request) {
            const role = request.headers.get("x-user-role");
            if (role === "admin") return Response.json(await exportAdminData());
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        options: { severity: "high" },
      },
      {
        name: "unsigned cookie role authorizes admin endpoint",
        content: `
          export async function GET() {
            const role = cookies().get("role")?.value;
            if (role === "admin") return Response.json(await exportAdminData());
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        options: { severity: "high" },
      },
      {
        name: "jwt.decode role used without verify",
        content: `
          export async function GET(request: Request) {
            const token = request.headers.get("authorization") ?? "";
            if (jwt.decode(token).role === "admin") {
              return Response.json(await exportAdminData());
            }
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        options: { severity: "high" },
      },
      {
        name: "atob JWT payload role used without verify",
        content: `
          export async function GET(request: Request) {
            const token = request.headers.get("authorization") ?? "";
            if (JSON.parse(atob(token.split(".")[1])).role === "admin") {
              return Response.json(await exportAdminData());
            }
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        options: { severity: "high" },
      },
      {
        name: "client-provided session user role authorizes",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            if (body.session.user.role === "admin") {
              await deleteUser(body.userId);
            }
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "signup persists body.role",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await prisma.user.create({ data: { email: body.email, role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "signup persists body.isAdmin",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await prisma.user.create({ data: { email: body.email, isAdmin: body.isAdmin } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "profile update spreads body into prisma user update",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.user.update({ where: { id: body.userId }, data: body });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "profile update explicitly persists body.permissions",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.user.update({ where: { id: body.userId }, data: { permissions: body.permissions } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "membership invite accepts body.role without inviter permission",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await prisma.membership.create({ data: { email: body.email, role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "membership role update accepts body.role without hierarchy",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.membership.update({ where: { id: body.memberId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "organization route trusts body.orgRole",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.organization.update({ where: { id: body.orgId }, data: { orgRole: body.orgRole } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "project route trusts body.projectRole",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.project.update({ where: { id: body.projectId }, data: { projectRole: body.projectRole } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "tenantId from body used as data scope",
        content: `
          export async function GET(request: Request) {
            const body = await request.json();
            const invoices = await prisma.invoice.findMany({ where: { tenantId: body.tenantId } });
            return Response.json({ invoices });
          }
        `,
      },
      {
        name: "orgId from header used as scope",
        content: `
          export async function GET(request: Request) {
            const projects = await prisma.project.findMany({
              where: { orgId: request.headers.get("x-tenant-id") },
            });
            return Response.json({ projects });
          }
        `,
      },
      {
        name: "userId from body acts as another user",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await prisma.user.update({ where: { id: body.userId }, data: { banned: true } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "ownerId from body creates owned resource",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await prisma.project.create({ data: { name: body.name, ownerId: body.ownerId } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "plan from body unlocks paid feature",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            if (body.plan === "enterprise") await enableEnterpriseFeature(body.userId);
            return Response.json({ ok: true });
          }
        `,
        options: { severity: "high" },
      },
      {
        name: "body.permissions used to mint API token",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const token = await createApiKey({ userId: body.userId, permissions: body.permissions });
            return Response.json({ token });
          }
        `,
      },
      {
        name: "GraphQL updateUser input.role persists directly",
        content: `
          export const resolvers = {
            Mutation: {
              updateUser: async (_parent, { input }) => {
                return prisma.user.update({ where: { id: input.id }, data: { role: input.role } });
              },
            },
          };
        `,
        options: { roles: [FileRole.SERVICE] },
      },
      {
        name: "tRPC updateMembership input.role without guard",
        content: `
          export const router = t.router({
            updateMembership: t.procedure.input(schema).mutation(({ input }) => {
              return prisma.membership.update({ where: { id: input.id }, data: { role: input.role } });
            }),
          });
        `,
        options: { roles: [FileRole.SERVICE] },
      },
      {
        name: "Express route checks req.body.role",
        content: `
          app.post("/admin", async (req, res) => {
            if (req.body.role === "admin") res.json(await exportAdminData());
            else res.status(403).json({ error: "Forbidden" });
          });
        `,
        options: { roles: [FileRole.SERVICE], severity: "high" },
      },
      {
        name: "Fastify route checks x-user-role header",
        content: `
          fastify.get("/admin", async (request, reply) => {
            const role = request.headers["x-user-role"];
            if (role === "admin") return reply.send(await exportAdminData());
            return reply.status(403).send();
          });
        `,
        options: { roles: [FileRole.SERVICE], severity: "high" },
      },
      {
        name: "Nest controller trusts DTO role",
        content: `
          @Controller("admin")
          export class AdminController {
            @Post()
            update(@Body() dto: UpdateRoleDto) {
              if (dto.role === "admin") return this.adminService.export();
              return null;
            }
          }
        `,
        options: { roles: [FileRole.SERVICE] },
      },
      {
        name: "server action trusts formData isAdmin",
        content: `
          "use server";
          export async function deleteUserAction(formData: FormData) {
            const isAdmin = formData.get("isAdmin");
            if (isAdmin) await deleteUser(String(formData.get("userId")));
          }
        `,
        options: { roles: [FileRole.SERVER_ACTION] },
      },
      {
        name: "middleware trusts browser x-user-role",
        content: `
          export function middleware(request: NextRequest) {
            const role = request.headers.get("x-user-role");
            if (role === "admin") return NextResponse.next();
            return NextResponse.redirect(new URL("/login", request.url));
          }
        `,
        options: { path: "src/middleware.ts", roles: [FileRole.MIDDLEWARE], severity: "high" },
      },
      {
        name: "role enum validation exists but no authorization check",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            roleSchema.parse(body.role);
            await prisma.user.update({ where: { id: body.userId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "Zod enum validates role and persists without guard",
        content: `
          const schema = z.object({ role: z.enum(["user", "admin"]) });
          export async function PATCH(request: Request) {
            const body = await request.json();
            const parsed = schema.parse(body);
            await prisma.membership.update({ where: { id: body.memberId }, data: { role: parsed.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "body spread updates Organization ownerId",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.organization.update({ where: { id: body.orgId }, data: { ...body } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "body spread updates Membership role",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.membership.update({ where: { id: body.memberId }, data: body });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "API accepts canManageUsers from body",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            if (body.canManageUsers) await inviteUser(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "API accepts scopes from body and stores on API key",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await prisma.apiKey.create({ data: { name: body.name, scopes: body.scopes } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "API accepts role during self update",
        content: `
          export async function PATCH(request: Request) {
            const session = await getServerSession();
            const body = await request.json();
            await prisma.user.update({ where: { id: session.user.id }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "API allows self promotion",
        content: `
          export async function PATCH(request: Request) {
            const session = await getServerSession();
            const body = await request.json();
            if (body.userId === session.user.id) {
              await prisma.user.update({ where: { id: body.userId }, data: { role: body.role } });
            }
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "actor grants higher role than own role",
        content: `
          export async function PATCH(request: Request) {
            const actor = await getCurrentUser();
            const body = await request.json();
            if (actor.role === "manager") {
              await prisma.membership.update({ where: { id: body.memberId }, data: { role: body.role } });
            }
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "hidden admin checkbox is only protection",
        content: `
          export async function PATCH(request: Request) {
            // The client hides the admin checkbox for normal users.
            const body = await request.json();
            await prisma.user.update({ where: { id: body.userId }, data: { isAdmin: body.isAdmin } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "requireAuth only before changing role",
        content: `
          export async function PATCH(request: Request) {
            await requireAuth();
            const body = await request.json();
            await prisma.user.update({ where: { id: body.userId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "CSRF and input validation only before changing role",
        content: `
          export async function PATCH(request: Request) {
            await verifyCsrf(request);
            const body = await request.json();
            roleSchema.parse(body.role);
            await prisma.user.update({ where: { id: body.userId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "AI model output role authorizes server action",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const decision = await generateObject({
              model,
              schema: roleDecisionSchema,
              prompt: body.message,
            });
            if (decision.object.role === "admin") {
              await deleteUser(body.userId);
            }
            return Response.json({ ok: true });
          }
        `,
      },
    ];

    for (const fixture of positiveFixtures) {
      it(`flags ${fixture.name}`, () => {
        expectPack003Finding(fixture.name, fixture.content, fixture.options);
      });
    }
  });

  describe("negative corpus", () => {
    const negativeFixtures: Array<{
      name: string;
      content: string;
      options?: Pack003FixtureOptions;
    }> = [
      {
        name: "README documents role escalation risk",
        content: "Role escalation can happen when body.role is trusted.",
        options: { path: "README.md", roles: [FileRole.SERVICE] },
      },
      {
        name: "test fixture contains body role example",
        content: "export const example = 'if (body.role === \"admin\") grantAccess()';",
        options: { path: "tests/security/client-trusted-role-fixture.ts", roles: [FileRole.SERVICE] },
      },
      {
        name: "Prisma enum Role includes ADMIN",
        content: "enum Role { USER ADMIN OWNER }",
        options: { path: "prisma/schema.prisma", roles: [FileRole.SERVICE] },
      },
      {
        name: "migration adds role column",
        content: "ALTER TABLE users ADD COLUMN role text NOT NULL DEFAULT 'USER';",
        options: { path: "prisma/migrations/001_add_role.sql", roles: [FileRole.SERVICE] },
      },
      {
        name: "seed script creates initial admin",
        content: `
          await prisma.user.create({
            data: { handle: "initial-admin", role: "admin" },
          });
        `,
        options: { path: "prisma/seed.ts", roles: [FileRole.SERVICE] },
      },
      {
        name: "generated type includes role field",
        content: "export type UserDto = { id: string; role: Role };",
        options: { path: "src/generated/types.ts", roles: [FileRole.SERVICE] },
      },
      {
        name: "UI component displays user role only",
        content: "export function UserBadge({ user }) { return <span>{user.role}</span>; }",
        options: { path: "src/components/UserBadge.tsx", roles: [FileRole.COMPONENT] },
      },
      {
        name: "frontend hides admin button only",
        content: `
          export function AdminButton({ currentUser }) {
            if (currentUser.role !== "admin") return null;
            return <button>Admin</button>;
          }
        `,
        options: { path: "src/components/AdminButton.tsx", roles: [FileRole.COMPONENT] },
      },
      {
        name: "server loads role from database using session user",
        content: `
          export async function GET() {
            const session = await getServerSession();
            const user = await db.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
            if (user.role === "admin") return Response.json(await exportAdminData());
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
      },
      {
        name: "verified JWT claims from auth middleware are used",
        content: `
          export async function GET(request: Request) {
            const claims = jwt.verify(request.headers.get("authorization") ?? "", publicKey);
            if (claims.role === "admin") return Response.json(await exportAdminData());
            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
      },
      {
        name: "requireAdmin before accepting target role",
        content: `
          export async function PATCH(request: Request) {
            await requireAdmin();
            const body = await request.json();
            await prisma.user.update({ where: { id: body.userId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "requirePermission before membership update",
        content: `
          export async function PATCH(request: Request) {
            await requirePermission("members:manage");
            const body = await request.json();
            await prisma.membership.update({ where: { id: body.memberId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "role hierarchy enforced before granting role",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await ensureRoleHierarchy(currentUser.role, body.role);
            await prisma.membership.update({ where: { id: body.memberId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "self promotion blocked before role update",
        content: `
          export async function PATCH(request: Request) {
            const session = await getServerSession();
            const body = await request.json();
            blockSelfPromotion(session.user.id, body.userId);
            await prisma.user.update({ where: { id: body.userId }, data: { role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "request body is sanitized before persistence",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            const safe = omit(body, ["role", "isAdmin", "permissions"]);
            await prisma.user.update({ where: { id: currentUser.id }, data: safe });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "explicit DTO allowlist updates only safe fields",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await prisma.user.update({ where: { id: currentUser.id }, data: { name: body.name, avatarUrl: body.avatarUrl } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "Zod schema rejects role fields on profile update",
        content: `
          const schema = z.object({ name: z.string(), role: z.never().optional(), isAdmin: z.never().optional() });
          export async function PATCH(request: Request) {
            const body = schema.parse(await request.json());
            await prisma.user.update({ where: { id: currentUser.id }, data: { name: body.name } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "admin protected invitation accepts role",
        content: `
          export async function POST(request: Request) {
            await requirePermission("members:manage");
            const body = await request.json();
            await prisma.membership.create({ data: { email: body.email, role: body.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "tenant org ID checked through membership lookup",
        content: `
          export async function GET(request: Request) {
            const body = await request.json();
            await requireMembership(currentUser.id, body.tenantId);
            const projects = await prisma.project.findMany({ where: { tenantId: body.tenantId } });
            return Response.json({ projects });
          }
        `,
      },
      {
        name: "webhook header role accepted after signature verification",
        content: `
          export async function POST(request: Request) {
            await verifyWebhookSignature(request);
            const role = request.headers.get("x-user-role");
            if (role === "admin") return Response.json({ ok: true });
            return Response.json({ ok: false });
          }
        `,
      },
      {
        name: "billing plan loaded from trusted provider",
        content: `
          export async function POST(request: Request) {
            const session = await getServerSession();
            const subscription = await billingProvider.getSubscription(session.user.id);
            if (subscription.plan === "enterprise") await enableEnterpriseFeature(session.user.id);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "API token scopes selected from server policy",
        content: `
          export async function POST(request: Request) {
            const session = await getServerSession();
            const scopes = await policy.scopesForUser(session.user.id);
            const token = await createApiKey({ userId: session.user.id, scopes });
            return Response.json({ token });
          }
        `,
      },
      {
        name: "role field logged but not used",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            audit.info({ attemptedRole: body.role });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "role field returned after authorization",
        content: `
          export async function GET(request: Request) {
            const session = await getServerSession();
            await requireAdmin();
            const user = await prisma.user.findUnique({ where: { id: session.user.id } });
            return Response.json({ role: user.role });
          }
        `,
      },
      {
        name: "Mongoose update uses safe allowlist",
        content: `
          app.patch("/profile", async (req, res) => {
            await User.findByIdAndUpdate(req.user.id, { name: req.body.name, avatarUrl: req.body.avatarUrl });
            res.json({ ok: true });
          });
        `,
        options: { roles: [FileRole.SERVICE] },
      },
      {
        name: "SQL update excludes role fields",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            await db.execute("update users set name = ? where id = ?", [body.name, currentUser.id]);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "server ignores client role and overwrites from DB",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            const dbUser = await prisma.user.findUnique({ where: { id: currentUser.id }, select: { role: true } });
            await prisma.user.update({ where: { id: currentUser.id }, data: { name: body.name, role: dbUser.role } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "role enum validation after admin and hierarchy checks",
        content: `
          export async function PATCH(request: Request) {
            await requireAdmin();
            const body = await request.json();
            const role = roleSchema.parse(body.role);
            await ensureRoleHierarchy(currentUser.role, role);
            await prisma.membership.update({ where: { id: body.memberId }, data: { role } });
            return Response.json({ ok: true });
          }
        `,
      },
    ];

    for (const fixture of negativeFixtures) {
      it(`does not flag ${fixture.name}`, () => {
        expectPack003Quiet(fixture.name, fixture.content, fixture.options);
      });
    }
  });

  describe("manual-review corpus", () => {
    const manualFixtures: Array<{
      name: string;
      content: string;
      options?: Pack003FixtureOptions;
    }> = [
      {
        name: "imported authorizeRole helper cannot be resolved",
        content: `
          import { authorizeRole } from "../authz";
          export async function PATCH(request: Request) {
            const body = await request.json();
            await authorizeRole(body.role);
            await updateUser(body);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "role field passed to service layer not visible",
        content: `
          export async function PATCH(request: Request) {
            const input = await request.json();
            return updateMembership(input);
          }
        `,
        options: { roles: [FileRole.SERVICE] },
      },
      {
        name: "tenant ID passed to unresolved tenant service",
        content: `
          export async function GET(request: Request) {
            const body = await request.json();
            return updateTenant(body);
          }
        `,
      },
      {
        name: "x-user-role accepted only from unclear internal route",
        content: `
          export async function GET(request: Request) {
            const role = request.headers.get("x-user-role");
            return forwardToInternalService({ role, internal: true });
          }
        `,
      },
      {
        name: "role stored in cookie through unresolved signing helper",
        content: `
          export async function GET() {
            const roleCookie = cookies().get("role");
            const role = readSignedCookie(roleCookie);
            return Response.json({ role });
          }
        `,
      },
    ];

    for (const fixture of manualFixtures) {
      it(`marks ${fixture.name} as low-confidence manual review`, () => {
        expectPack003Finding(fixture.name, fixture.content, {
          ...fixture.options,
          status: "low_confidence",
        });
      });
    }
  });
});
