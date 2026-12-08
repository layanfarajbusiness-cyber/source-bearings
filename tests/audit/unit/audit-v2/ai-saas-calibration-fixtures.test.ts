import { describe, expect, it } from "vitest";

import { analyzeTaint } from "@procli/audit/flow/taint-tracker";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import { runAuditV2ContractDetectors } from "@procli/audit/contract-runner";
import { inferRedirectRisks } from "@procli/audit/config/vercel-config-model";
import { expensiveRateLimitV2Detector } from "@procli/audit/patterns/expensive-rate-limit-detector-v2";
import { secretInSourceV2Detector } from "@procli/audit/patterns/secret-in-source-v2";
import { uploadValidationV2Detector } from "@procli/audit/patterns/upload-validation-detector-v2";
import { webhookSignatureV2Detector } from "@procli/audit/patterns/webhook-signature-detector-v2";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

function makeFile(input: {
  path: string;
  content: string;
  roles: FileRole[];
  extension?: string;
}): ClassifiedFile {
  const fileName = input.path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${input.path}`,
    path: input.path,
    fileName,
    content: input.content,
    extension:
      input.extension ??
      (fileName.endsWith(".tsx")
        ? ".tsx"
        : fileName.endsWith(".json")
          ? ".json"
          : ".ts"),
    roles: input.roles,
  };
}

function rawSqlFlows(file: ClassifiedFile) {
  const context = createAuditV2DeepAnalysisContext([file], {
    rootDir: "/repo",
  });
  const sourceFile = context.getSourceFileForPath(file.path);

  if (!sourceFile) {
    throw new Error(`Could not parse ${file.path}`);
  }

  return analyzeTaint(sourceFile, {
    filePath: file.path,
  }).flows.filter(
    (flow) =>
      flow.riskKind === "sql_injection" || flow.sink.kind === "raw_sql",
  );
}

describe("Audit V2 AI/SaaS seeded recall fixtures", () => {
  it("detects a public AI endpoint with no visible rate limit", () => {
    const file = makeFile({
      path: "src/app/api/chat/route.ts",
      roles: [FileRole.API_ROUTE],
      content: `
        import { openai } from "@ai-sdk/openai";
        import { streamText } from "ai";

        export async function POST(req: Request) {
          const { prompt } = await req.json();
          const result = await streamText({
            model: openai("gpt-4o"),
            prompt,
          });

          return result.toDataStreamResponse();
        }
      `,
    });

    expect(expensiveRateLimitV2Detector.detect(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "found",
          patternId: "P12-V2",
          confidence: "high",
        }),
      ]),
    );
  });

  it("detects a real hardcoded AI provider key", () => {
    const file = makeFile({
      path: "src/lib/ai/openai.ts",
      roles: [FileRole.SERVICE],
      content:
        'export const openaiApiKey = "sk-realSyntheticKey1234567890abcdef";',
    });

    expect(secretInSourceV2Detector.detect(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "found",
          patternId: "P01-V2",
          confidence: "high",
        }),
      ]),
    );
  });

  it("detects an unsafe external redirect model", () => {
    const risks = inferRedirectRisks([
      {
        source: "/go/:path*",
        destination: "https://example.com/:path*",
        permanent: false,
        line: 4,
        text: '"destination": "https://example.com/:path*"',
      },
    ]);

    expect(risks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "unsafe_redirect",
          severity: "high",
        }),
      ]),
    );
  });

  it("detects a webhook route that handles events without signature verification", () => {
    const file = makeFile({
      path: "src/app/api/webhook/stripe/route.ts",
      roles: [FileRole.API_ROUTE],
      content: `
        export async function POST(req: Request) {
          const event = await req.json();

          await fulfillCheckout(event.data.object.customer);

          return Response.json({ received: true });
        }
      `,
    });

    expect(webhookSignatureV2Detector.detect(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "found",
          patternId: "P09-V2",
          confidence: "high",
        }),
      ]),
    );
  });

  it("detects request input interpolated into raw SQL", () => {
    const file = makeFile({
      path: "src/app/api/users/route.ts",
      roles: [FileRole.API_ROUTE],
      content: `
        export async function GET(req: Request) {
          const url = new URL(req.url);
          const email = url.searchParams.get("email");

          const rows = await prisma.$queryRawUnsafe(
            "SELECT * FROM users WHERE email = '" + email + "'",
          );

          return Response.json(rows);
        }
      `,
    });

    expect(rawSqlFlows(file).length).toBeGreaterThan(0);
  });

  it("detects file upload without size, type, or path controls", () => {
    const file = makeFile({
      path: "src/app/api/upload/route.ts",
      roles: [FileRole.API_ROUTE],
      content: `
        export async function POST(req: Request) {
          const form = await req.formData();
          const file = form.get("file");

          await supabase.storage.from("uploads").upload(file.name, file);

          return Response.json({ ok: true });
        }
      `,
    });

    expect(uploadValidationV2Detector.detect(file)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          status: "found",
          patternId: "P11-V2",
          confidence: "high",
        }),
      ]),
    );
  });
});

describe("Audit V2 clean AI-built SaaS fixtures", () => {
  it("does not report confirmed high or critical findings on clean AI/SaaS patterns", () => {
    const files = [
      makeFile({
        path: "src/app/dashboard/page.tsx",
        roles: [FileRole.PAGE],
        content: `
          import { auth } from "@clerk/nextjs/server";
          import { redirect } from "next/navigation";

          export default async function DashboardPage() {
            const { userId } = await auth();
            if (!userId) redirect("/sign-in");

            return <main>Dashboard</main>;
          }
        `,
      }),
      makeFile({
        path: "src/app/dashboard/layout.tsx",
        roles: [FileRole.PAGE],
        content: `
          import { auth } from "@clerk/nextjs/server";
          import { redirect } from "next/navigation";

          export default async function DashboardLayout({ children }) {
            const { userId } = await auth();
            if (!userId) redirect("/sign-in");

            return <section className="container mx-auto">{children}</section>;
          }
        `,
      }),
      makeFile({
        path: "src/app/api/profile/route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          import { createServerClient } from "@supabase/ssr";

          export async function GET() {
            const supabase = createServerClient();
            const { data: { user } } = await supabase.auth.getUser();

            if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });

            return Response.json({ id: user.id });
          }
        `,
      }),
      makeFile({
        path: "src/app/api/projects/route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          import { z } from "zod";

          const projectSchema = z.object({
            name: z.string().min(1).max(80),
          });

          export async function POST(req: Request) {
            const user = await requireUser(req);
            const input = projectSchema.parse(await req.json());

            const project = await prisma.project.create({
              data: { name: input.name, userId: user.id },
            });

            return Response.json(project);
          }
        `,
      }),
      makeFile({
        path: "src/app/api/webhook/stripe/route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          import Stripe from "stripe";

          const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

          export async function POST(req: Request) {
            const body = await req.text();
            const signature = req.headers.get("stripe-signature");
            if (!signature) return Response.json({ error: "Missing signature" }, { status: 400 });

            const event = stripe.webhooks.constructEvent(
              body,
              signature,
              process.env.STRIPE_WEBHOOK_SECRET!,
            );

            const processedEvent = await findProcessedEvent(event.id);
            if (processedEvent) {
              return Response.json({ received: true, duplicate: true });
            }

            await handleStripeEvent(event);

            return Response.json({ received: true });
          }
        `,
      }),
      makeFile({
        path: "src/app/api/chat/route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          import { openai } from "@ai-sdk/openai";
          import { streamText } from "ai";

          export async function POST(req: Request) {
            const user = await requireUser(req);
            await checkIpRateLimit(req);
            await consumeQuota(user.id, "ai_chat");

            const { prompt } = await req.json();
            const result = await streamText({
              model: openai("gpt-4o-mini"),
              prompt,
            });

            return result.toDataStreamResponse();
          }
        `,
      }),
    ];

    const result = runAuditV2ContractDetectors(files);
    const confirmedHighOrCritical = result.findings.filter(
      (finding) =>
        finding.status === "found" &&
        (finding.severity === "high" || finding.severity === "critical"),
    );

    expect(confirmedHighOrCritical).toEqual([]);
  });
});
