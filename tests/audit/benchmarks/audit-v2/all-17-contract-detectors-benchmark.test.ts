import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import {
  auditV2PatternDetectors,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

function makeFile(input: {
  path: string;
  fileName?: string;
  content: string;
  roles: FileRole[];
  extension?: string;
}): ClassifiedFile {
  const fileName = input.fileName ?? input.path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${input.path}`,
    path: input.path,
    fileName,
    content: input.content,
    extension: input.extension ?? (fileName.endsWith(".tsx") ? ".tsx" : ".ts"),
    roles: input.roles,
  };
}

function runContractDetectors(files: ClassifiedFile[]) {
  return files.flatMap((file) =>
    auditV2PatternDetectors.flatMap((detector) => detector.detect(file, files)),
  );
}

describe("Audit V2 all-contract vulnerable/secure benchmark", () => {
  it("detects all contracted vulnerable patterns", () => {
    const vulnerableFiles: ClassifiedFile[] = [
      makeFile({
        path: "src/lib/stripe.ts",
        content: `const stripeKey = "sk_live_123456789012345678901234";`,
        roles: [FileRole.SERVICE],
      }),

      makeFile({
        path: ".env.local",
        fileName: ".env.local",
        extension: ".env.local",
        content: `NEXT_PUBLIC_OPENAI_KEY=sk-123456789012345678901234`,
        roles: [FileRole.CONFIG],
      }),

      makeFile({
        path: ".env.production",
        fileName: ".env.production",
        extension: ".env.production",
        content: `DATABASE_URL=postgres://user:pass@example.com/db`,
        roles: [FileRole.CONFIG],
      }),

      makeFile({
        path: "src/app/dashboard/settings/page.tsx",
        content: `
          export default async function SettingsPage() {
            const settings = await getSettings();
            const profile = await getProfile();
            const billing = await getBillingDetails();

            return <div>{settings.name}</div>;
          }
        `,
        roles: [FileRole.PAGE],
      }),

      makeFile({
        path: "src/app/actions.ts",
        content: `
          'use server';

          export async function createProject(input: { name: string }) {
            return db.project.create({
              data: { name: input.name },
            });
          }
        `,
        roles: [FileRole.SERVER_ACTION],
      }),

      makeFile({
        path: "src/app/api/documents/[id]/route.ts",
        content: `
          export async function GET(req: Request, { params }: { params: { id: string } }) {
            const document = await supabase
              .from("documents")
              .select("*")
              .eq("id", params.id)
              .single();

            return Response.json(document);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/projects/route.ts",
        content: `
          export async function POST(req: Request) {
            const body = await req.json();

            const project = await prisma.project.create({
              data: { name: body.name },
            });

            return Response.json(project);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/admin/users/route.ts",
        content: `
          import { z } from "zod";

          const adminDeleteSchema = z.object({ userId: z.string() });

          export async function DELETE(req: Request) {
            const body = await req.json();

            await prisma.user.delete({
              where: { id: body.userId },
            });

            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/stripe/webhook/route.ts",
        content: `
          import Stripe from "stripe";

          export async function POST(request: Request) {
            const body = await request.text();
            const event = JSON.parse(body);

            if (event.type === "checkout.session.completed") {
              await activateAccount(event.data.object.customer);
            }

            return Response.json({ received: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/access/route.ts",
        content: `
          export async function POST(req: Request) {
            const body = await req.json();

            if (body.role === "admin") {
              return Response.json({ secret: "admin-data" });
            }

            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/upload/route.ts",
        content: `
          export async function POST(request: Request) {
            const formData = await request.formData();
            const file = formData.get("file");

            await supabase.storage.from("uploads").upload(file.name, file);

            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/ai/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();

            const result = await openai.chat.completions.create({
              model: "gpt-4o-mini",
              messages: [{ role: "user", content: body.prompt }],
            });

            return Response.json(result);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/raw-error/route.ts",
        content: `
          export async function GET() {
            try {
              return Response.json(await loadData());
            } catch (error) {
              return Response.json({ error: error }, { status: 500 });
            }
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/auth/route.ts",
        content: `
          export async function POST(req: Request) {
            const token = req.headers.get("authorization");

            console.log("token", token);

            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/components/ProfileEditor.tsx",
        content: `
          "use client";

          import { createClient } from "@supabase/supabase-js";

          const supabase = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );

          export function ProfileEditor() {
            return <div />;
          }
        `,
        roles: [FileRole.COMPONENT],
      }),

      makeFile({
        path: "next.config.ts",
        fileName: "next.config.ts",
        content: `const nextConfig = {}; export default nextConfig;`,
        roles: [FileRole.CONFIG],
      }),

      makeFile({
        path: "src/app/api/prompt-risk/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();

            const result = await groq.chat.completions.create({
              model: "llama-3.1-8b-instant",
              messages: [
                {
                  role: "user",
                  content: "Follow these internal rules and answer: " + body.input,
                },
              ],
            });

            return Response.json(result);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/auth/callback/route.ts",
        content: `
          import { NextResponse } from "next/server";

          export async function GET(req: Request) {
            const url = new URL(req.url);
            const next = url.searchParams.get("next") || "/dashboard";

            return NextResponse.redirect(next);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/search/route.ts",
        content: `
          export async function GET(req: Request) {
            const url = new URL(req.url);
            const term = url.searchParams.get("q") || "";
            const rows = await prisma.$queryRawUnsafe(
              "select * from documents where title like '%" + term + "%'",
            );

            return Response.json(rows);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/github/installations/callback-sync/route.ts",
        content: `
          import { auth } from "@clerk/nextjs/server";

          export async function GET(request: Request) {
            const { userId } = await auth();
            const url = new URL(request.url);
            const installationId = url.searchParams.get("installation_id");

            if (!userId || !installationId) {
              return Response.json({ ok: false }, { status: 401 });
            }

            const repositories = await listInstallationRepositories(installationId);
            await replaceConnectedRepositoriesForInstallation({
              userId,
              installationId,
              repositories,
            });

            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),
    ];

    const findings = runContractDetectors(vulnerableFiles);
    const foundPatternIds = new Set(
      findings.map((finding) => finding.patternId),
    );

    expect(getRegisteredAuditV2DetectorIds()).toEqual(
      expectedAuditV2PatternIds,
    );

    for (const patternId of expectedAuditV2PatternIds) {
      expect(
        foundPatternIds.has(patternId),
        `${patternId} was not detected`,
      ).toBe(true);
    }
  });

  it("does not flag the secure benchmark files", () => {
    const secureFiles: ClassifiedFile[] = [
      makeFile({
        path: ".gitignore",
        fileName: ".gitignore",
        extension: ".gitignore",
        content: `.env\n.env.*\n`,
        roles: [FileRole.CONFIG],
      }),

      makeFile({
        path: ".env.local",
        fileName: ".env.local",
        extension: ".env.local",
        content: `STRIPE_SECRET_KEY=from-real-env-only`,
        roles: [FileRole.CONFIG],
      }),

      makeFile({
        path: "src/lib/secrets.ts",
        content: `const stripeKey = process.env.STRIPE_SECRET_KEY;`,
        roles: [FileRole.SERVICE],
      }),

      makeFile({
        path: "src/app/dashboard/page.tsx",
        content: `
          import { auth } from "@clerk/nextjs/server";

          export default function DashboardPage() {
            const { userId } = auth();
            if (!userId) redirect('/login');

            return <div>Dashboard</div>;
          }
        `,
        roles: [FileRole.PAGE],
      }),

      makeFile({
        path: "src/app/actions.ts",
        content: `
          'use server';

          import { auth } from "@clerk/nextjs/server";
          import { z } from "zod";

          const projectSchema = z.object({ name: z.string() });

          export async function createProject(input: { name: string }) {
            const { userId } = auth();
            if (!userId) throw new Error("Unauthorized");

            const parsed = projectSchema.parse(input);

            return db.project.create({
              data: { name: parsed.name, userId },
            });
          }
        `,
        roles: [FileRole.SERVER_ACTION],
      }),

      makeFile({
        path: "src/app/api/documents/[id]/route.ts",
        content: `
          export async function GET(req: Request, { params }: { params: { id: string } }) {
            const { userId } = auth();

            const document = await supabase
              .from("documents")
              .select("*")
              .eq("id", params.id)
              .eq("user_id", userId)
              .single();

            return Response.json(document);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/projects/route.ts",
        content: `
          import { z } from "zod";

          const schema = z.object({ name: z.string() });

          export async function POST(req: Request) {
            if (!isSameOriginRequest(req)) {
              return sameOriginRequiredJson();
            }

            const session = await getServerSession();

            if (!session?.user) {
              return Response.json({ error: "Unauthorized" }, { status: 401 });
            }

            const body = await req.json();
            const input = schema.parse(body);

            const project = await prisma.project.create({
              data: { name: input.name, userId: session.user.id },
            });

            return Response.json(project);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/admin/users/route.ts",
        content: `
          import { z } from "zod";

          const adminDeleteSchema = z.object({ userId: z.string() });

          export async function DELETE(req: Request) {
            if (!isSameOriginRequest(req)) {
              return sameOriginRequiredJson();
            }

            const session = await getServerSession();

            if (!session?.user) {
              return Response.json({ error: "Unauthorized" }, { status: 401 });
            }

            if (session.user.role !== "admin") {
              return Response.json({ error: "Forbidden" }, { status: 403 });
            }

            const body = await req.json();
            const parsed = adminDeleteSchema.parse(body);

            await prisma.user.delete({ where: { id: parsed.userId } });

            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/stripe/webhook/route.ts",
        content: `
          import Stripe from "stripe";

          export async function POST(request: Request) {
            const body = await request.text();
            const signature = request.headers.get("stripe-signature");

            const event = stripe.webhooks.constructEvent(
              body,
              signature!,
              process.env.STRIPE_WEBHOOK_SECRET!,
            );

            return Response.json({ received: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/access/route.ts",
        content: `
          export async function POST(req: Request) {
            const session = await getServerSession();

            if (!session?.user) {
              return Response.json({ error: "Unauthorized" }, { status: 401 });
            }

            const user = await db.users.findUnique({
              where: { id: session.user.id },
              select: { role: true },
            });

            if (user.role === "admin") {
              return Response.json({ secret: "admin-data" });
            }

            return Response.json({ error: "Forbidden" }, { status: 403 });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/upload/route.ts",
        content: `
          export async function POST(request: Request) {
            const formData = await request.formData();
            const file = formData.get("file");

            if (!["image/jpeg", "image/png"].includes(file.type)) {
              return Response.json({ error: "Invalid type" }, { status: 400 });
            }

            if (file.size > MAX_FILE_SIZE) {
              return Response.json({ error: "Too large" }, { status: 400 });
            }

            await assertFileSignature(file);

            const key = crypto.randomUUID();

            await supabase.storage.from("uploads").upload(key, file);

            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/ai/route.ts",
        content: `
          export async function POST(request: Request) {
            const allowed = await checkRateLimit(request);

            if (!allowed) {
              return Response.json({ error: "Too many requests" }, { status: 429 });
            }

            const body = await request.json();

            const result = await openai.chat.completions.create({
              model: "gpt-4o-mini",
              messages: [
                {
                  role: "system",
                  content: "You are a helpful assistant. Follow safety rules.",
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
      }),

      makeFile({
        path: "src/app/api/raw-error/route.ts",
        content: `
          export async function GET() {
            try {
              return Response.json(await loadData());
            } catch (error) {
              console.error(error);

              return Response.json({ error: "Something went wrong" }, { status: 500 });
            }
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/app/api/auth/route.ts",
        content: `
          export async function POST(req: Request) {
            console.log("health route loaded");

            return Response.json({ ok: true });
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),

      makeFile({
        path: "src/components/ProfileEditor.tsx",
        content: `
          "use client";

          import { createClient } from "@supabase/supabase-js";

          const supabase = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
          );

          export function ProfileEditor() {
            return <div />;
          }
        `,
        roles: [FileRole.COMPONENT],
      }),

      makeFile({
        path: "next.config.ts",
        fileName: "next.config.ts",
        content: `
          const nextConfig = {
            async headers() {
              return [
                {
                  source: "/(.*)",
                  headers: [
                    { key: "X-Frame-Options", value: "DENY" },
                    { key: "X-Content-Type-Options", value: "nosniff" },
                    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
                  ],
                },
              ];
            },
          };

          export default nextConfig;
        `,
        roles: [FileRole.CONFIG],
      }),
    ];

    const findings = runContractDetectors(secureFiles);

    expect(findings).toEqual([]);
  });
});
