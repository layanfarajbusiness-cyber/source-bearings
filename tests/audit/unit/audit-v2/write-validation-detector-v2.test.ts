import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { writeValidationV2Detector } from "@procli/audit/patterns/write-validation-detector-v2";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

function makeApiRoute(content: string): ClassifiedFile {
  return {
    absolutePath: "/repo/src/app/api/projects/route.ts",
    path: "src/app/api/projects/route.ts",
    fileName: "route.ts",
    content,
    extension: ".ts",
    roles: [FileRole.API_ROUTE],
  };
}

describe("P07-V2 write route without input validation detector", () => {
  it("detects req.json followed by Prisma create with no validation", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        const project = await prisma.project.create({
          data: {
            name: body.name,
            description: body.description,
          },
        });

        return Response.json(project);
      }
    `);

    const findings = writeValidationV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
      confidence: "high",
    });
    expect(findings[0]?.line).toBeGreaterThan(0);
  });

  it("detects request.json followed by Supabase insert with no validation", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const result = await supabase
          .from("projects")
          .insert({
            name: body.name,
          });

        return Response.json(result);
      }
    `);

    const findings = writeValidationV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P07-V2",
    });
  });

  it("does not treat fake validation helper name as strong validation", () => {
    const file = makeApiRoute(`
      function validateRequest(body: unknown) {
        return body;
      }

      export async function PATCH(req: Request) {
        const body = await req.json();
        const input = validateRequest(body);

        await prisma.settings.update({
          where: { id: input.id },
          data: { theme: input.theme },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = writeValidationV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
    });
    expect(findings[0]?.evidence).toContain("no strong schema validation");
  });

  it("detects req.json passed into project createRecord wrapper without strong validation", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        const body = await req.json();

        const created = await createRecord("users", body);

        return Response.json(created);
      }
    `);

    const findings = writeValidationV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
      confidence: "high",
    });
  });

  it("detects billing createRecord wrapper fed by request body fields", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        const body = await req.json();

        const checkout = await createRecord("checkout_sessions", {
          userId: body.userId,
          plan: body.plan,
          amount: body.amount,
        });

        return Response.json(checkout);
      }
    `);

    const findings = writeValidationV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P07-V2",
      confidence: "high",
    });
  });

  it("does not flag route with Zod parse before write", () => {
    const file = makeApiRoute(`
      import { z } from "zod";

      const schema = z.object({
        name: z.string(),
      });

      export async function POST(req: Request) {
        const body = await req.json();
        const input = schema.parse(body);

        const project = await prisma.project.create({
          data: {
            name: input.name,
          },
        });

        return Response.json(project);
      }
    `);

    expect(writeValidationV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag route with safeParse before write", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();
        const parsed = projectSchema.safeParse(body);

        if (!parsed.success) {
          return Response.json({ error: "Invalid input" }, { status: 400 });
        }

        const project = await prisma.project.create({
          data: parsed.data,
        });

        return Response.json(project);
      }
    `);

    expect(writeValidationV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag upload metadata write after imported strong file validation helper", () => {
    const route = makeApiRoute(`
      import { validateAvatarFile } from "../../../lib/upload/file-policy";
      import { db } from "../../../lib/db/client";

      export async function POST(req: Request) {
        const formData = await req.formData();
        const file = formData.get("avatar");

        if (!(file instanceof File)) {
          return Response.json({ error: "Missing avatar file" }, { status: 400 });
        }

        const fileInfo = validateAvatarFile(file);

        await db.upload.create({
          data: {
            mimeType: fileInfo.type,
            size: fileInfo.size,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/upload/file-policy.ts",
      path: "src/lib/upload/file-policy.ts",
      fileName: "file-policy.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        const ALLOWED_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
        const MAX_FILE_SIZE_BYTES = 2 * 1024 * 1024;

        export function validateAvatarFile(file: File) {
          if (!ALLOWED_MIME_TYPES.has(file.type)) {
            throw new Error("Unsupported file type");
          }

          if (file.size > MAX_FILE_SIZE_BYTES) {
            throw new Error("File too large");
          }

          return {
            type: file.type,
            size: file.size,
          };
        }
      `,
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    expect(writeValidationV2Detector.detect(route, files, deepContext)).toEqual(
      [],
    );
  });

  it("does not flag writes based on provider-verified Stripe webhook events", () => {
    const file = makeApiRoute(`
      import { stripe, getStripeWebhookSecret } from "../../../lib/billing/stripe";
      import { db } from "../../../lib/db/client";

      export async function POST(req: Request) {
        const rawBody = await req.text();
        const signature = req.headers.get("stripe-signature");

        if (!signature) {
          return Response.json({ error: "Missing signature" }, { status: 400 });
        }

        const event = stripe.webhooks.constructEvent(
          rawBody,
          signature,
          getStripeWebhookSecret()
        );

        await db.billingEvent.create({
          data: {
            type: event.type,
            providerEventId: event.id
          }
        });

        return Response.json({ received: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(writeValidationV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("does not treat AI provider create calls as storage writes", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const result = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: body.prompt }],
        });

        return Response.json(result);
      }
    `);

    expect(writeValidationV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag read-only route", () => {
    const file = makeApiRoute(`
      export async function GET(req: Request) {
        const body = await req.json();

        const project = await prisma.project.findUnique({
          where: { id: body.id },
        });

        return Response.json(project);
      }
    `);

    expect(writeValidationV2Detector.detect(file)).toEqual([]);
  });

  it("does not run on component files", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/components/Form.tsx",
      path: "src/components/Form.tsx",
      fileName: "Form.tsx",
      content: "export function Form() { return <form />; }",
      extension: ".tsx",
      roles: [FileRole.COMPONENT],
    };

    expect(writeValidationV2Detector.detect(file)).toEqual([]);
  });

  it("uses AST taint to detect indirect request body flow into database write", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const input = await request.json();
        const title = input.title;

        await db.post.create({
          data: {
            title,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = writeValidationV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("AST/taint evidence");
    expect(findings[0]?.evidence).toContain("input.title");
    expect(findings[0]?.evidence).toContain("title");
  });

  it("uses AST validation model to suppress strong schema parse before write", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();
        const input = postSchema.parse(body);

        await db.post.create({
          data: input,
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(writeValidationV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("does not flag writes that use a schema-parsed binding's fields", () => {
    const file = makeApiRoute(`
      export async function PATCH(req: Request) {
        const json = await req.json();
        const body = postPatchSchema.parse(json);

        await db.post.update({
          where: {
            id: params.postId,
          },
          data: {
            title: body.title,
            content: body.content,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(writeValidationV2Detector.detect(file, [file], deepContext)).toEqual(
      [],
    );
  });

  it("uses AST validation model to flag custom validation as not strong enough", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();
        const input = validateInput(body);

        await db.post.create({
          data: input,
        });

        return Response.json({ ok: true });
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = writeValidationV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).toContain(
      "some validation-like signal exists",
    );
  });

  it("uses shared security context in fast evidence for billing wrapper writes", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        const body = await req.json();

        const checkout = await createRecord("checkout_sessions", {
          userId: body.userId,
          plan: body.plan,
          amount: body.amount,
        });

        return Response.json(checkout);
      }
    `);

    const findings = writeValidationV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
      confidence: "high",
    });
    expect(findings[0]?.evidence).toContain("Input detected: request body");
    expect(findings[0]?.evidence).toContain("Client-controlled fields");
    expect(findings[0]?.evidence).toContain("userId");
    expect(findings[0]?.evidence).toContain("plan");
    expect(findings[0]?.evidence).toContain("amount");
    expect(findings[0]?.evidence).toContain("Sensitive data detected: billing");
    expect(findings[0]?.evidence).toContain("Sink detected");
    expect(findings[0]?.evidence).toContain("no strong schema validation");
  });

  it("does not flag write protected by imported strong validation helper resolved by helper context", () => {
    const route = makeApiRoute(`
      import { validateProjectInput } from "../../../lib/validation";

      export async function POST(req: Request) {
        const body = await req.json();
        const input = validateProjectInput(body);

        await prisma.project.create({
          data: {
            name: input.name,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/validation.ts",
      path: "src/lib/validation.ts",
      fileName: "validation.ts",
      content: `
        export function validateProjectInput(body: unknown) {
          return projectSchema.parse(body);
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    expect(writeValidationV2Detector.detect(route, files, deepContext)).toEqual(
      [],
    );
  });

  it("flags write using imported fake validation helper resolved by helper context", () => {
    const route = makeApiRoute(`
      import { validateProjectInput } from "../../../lib/validation";

      export async function POST(req: Request) {
        const body = await req.json();
        const input = validateProjectInput(body);

        await prisma.project.create({
          data: {
            name: input.name,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/validation.ts",
      path: "src/lib/validation.ts",
      fileName: "validation.ts",
      content: `
        export function validateProjectInput(body: any) {
          return body;
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    const findings = writeValidationV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
    });
    expect(findings[0]?.evidence).toContain("Validation helper context");
    expect(findings[0]?.evidence).toContain("validateProjectInput");
  });

  it("detects delete body passed into unsafe member removal helper without validation", () => {
    const route: ClassifiedFile = {
      absolutePath: "/repo/src/app/api/projects/[id]/members/route.ts",
      path: "src/app/api/projects/[id]/members/route.ts",
      fileName: "route.ts",
      content: `
        import { withOrgOwner } from "../../../../../../lib/http/wrappers";
        import { validateInviteMember } from "../../../../../../lib/validation/member";
        import { inviteMemberSafe, removeMemberUnsafe } from "../../../../../../lib/services/member-service";

        export const POST = withOrgOwner(async (req, { user }) => {
          const body = await req.json();
          const input = validateInviteMember(body);

          const member = await inviteMemberSafe({
            tenantId: user.tenantId,
            email: input.email,
            role: input.role
          });

          return Response.json({ member });
        });

        export const DELETE = withOrgOwner(async (req) => {
          const body = await req.json();

          await removeMemberUnsafe(body.memberId);

          return Response.json({ ok: true });
        });
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/services/member-service.ts",
      path: "src/lib/services/member-service.ts",
      fileName: "member-service.ts",
      content: `
        import { db } from "../db/client";

        export async function removeMemberUnsafe(memberId: string) {
          return db.member.deleteMany({
            where: {
              id: memberId
            }
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = writeValidationV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings.some((finding) => finding.patternId === "P07-V2")).toBe(
      true,
    );
    expect(findings[0]?.evidence).toContain("memberId");
  });

  it("registers P07 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P07-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P07-V2");
  });
  it("detects request input passed into an imported risky billing helper without strong validation", () => {
    const route: ClassifiedFile = {
      absolutePath: "/repo/src/app/api/billing/portal/route.ts",
      path: "src/app/api/billing/portal/route.ts",
      fileName: "route.ts",
      content: `
        import { createBillingPortalUnsafe } from "../../../../lib/billing/portal";

        export async function POST(req: Request) {
          const body = await req.json();

          return Response.json(
            await createBillingPortalUnsafe({
              userId: body.userId,
              returnUrl: body.returnUrl,
            }),
          );
        }
      `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/billing/portal.ts",
      path: "src/lib/billing/portal.ts",
      fileName: "portal.ts",
      content: `
        import { stripe } from "./stripe";

        export async function createBillingPortalUnsafe(input: { userId: string; returnUrl?: string }) {
          return stripe.billingPortal.sessions.create({
            customer: input.userId,
            return_url: input.returnUrl,
          });
        }
      `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files);

    const findings = writeValidationV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
      confidence: "medium",
    });
    expect(findings[0]?.evidence).toContain("Validation evidence");
    expect(findings[0]?.evidence).toContain("userId");
    expect(findings[0]?.evidence).toContain("returnUrl");
  });
});

describe("P07-V2 candidate verification gate", () => {
  it("does not promote write examples stored in strings or metadata", () => {
    const file = makeApiRoute(`
      export const detectorDocumentation = {
        requestExample: "const body = await req.json();",
        writeExample: "await prisma.project.create({ data: body });",
        guidance: "Validate request input before database writes.",
      };

      export async function GET() {
        return Response.json(detectorDocumentation);
      }
    `);

    expect(writeValidationV2Detector.detect(file)).toEqual([]);
  });

  it("does not treat an unrelated create method as a storage write", () => {
    const file = makeApiRoute(`
      const localFactory = {
        create(input: unknown) {
          return { input };
        },
      };

      export async function POST(req: Request) {
        const body = await req.json();
        const value = localFactory.create(body);

        return Response.json(value);
      }
    `);

    expect(writeValidationV2Detector.detect(file)).toEqual([]);
  });

  it("still confirms an executable request-body flow into a database write", () => {
    const file = makeApiRoute(`
      export async function POST(req: Request) {
        const body = await req.json();

        const project = await prisma.project.create({
          data: {
            name: body.name,
          },
        });

        return Response.json(project);
      }
    `);

    const findings = writeValidationV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
      confidence: "high",
    });
  });

  it("still confirms a resolved risky helper reached by request input", () => {
    const route = makeApiRoute(`
      import { createBillingPortalUnsafe } from "../../../lib/billing";

      export async function POST(req: Request) {
        const body = await req.json();

        return Response.json(
          await createBillingPortalUnsafe({
            userId: body.userId,
            returnUrl: body.returnUrl,
          }),
        );
      }
    `);

    const helper: ClassifiedFile = {
      absolutePath: "/repo/src/lib/billing.ts",
      path: "src/lib/billing.ts",
      fileName: "billing.ts",
      extension: ".ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function createBillingPortalUnsafe(input: {
          userId: string;
          returnUrl?: string;
        }) {
          return stripe.billingPortal.sessions.create({
            customer: input.userId,
            return_url: input.returnUrl,
          });
        }
      `,
    };

    const files = [route, helper];
    const deepContext = createAuditV2DeepAnalysisContext(files, {
      rootDir: "/repo",
    });

    const findings = writeValidationV2Detector.detect(
      route,
      files,
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P07-V2",
    });
  });
});
