import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { expensiveRateLimitV2Detector } from "@procli/audit/patterns/expensive-rate-limit-detector-v2";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

function makeApiRoute(content: string): ClassifiedFile {
  return {
    absolutePath: "/repo/src/app/api/ai/route.ts",
    path: "src/app/api/ai/route.ts",
    fileName: "route.ts",
    content,
    extension: ".ts",
    roles: [FileRole.API_ROUTE],
  };
}

function makeFile(input: {
  path: string;
  content: string;
  roles: FileRole[];
}): ClassifiedFile {
  return {
    absolutePath: `/repo/${input.path}`,
    path: input.path,
    fileName: input.path.split("/").at(-1) ?? "file.ts",
    content: input.content,
    extension: input.path.endsWith(".tsx") ? ".tsx" : ".ts",
    roles: input.roles,
  };
}

describe("P12-V2 expensive action without rate limit detector", () => {
  it("detects OpenAI call without rate limiting", () => {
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

    const findings = expensiveRateLimitV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P12-V2",
      confidence: "high",
    });
    expect(findings[0]?.line).toBeGreaterThan(0);
  });

  it("detects email send without rate limiting", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        await resend.emails.send({
          to: body.email,
          subject: "Welcome",
          html: "<p>Hello</p>",
        });

        return Response.json({ ok: true });
      }
    `);

    const findings = expensiveRateLimitV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P12-V2",
    });
  });

  it("does not flag expensive call with visible rate limiting", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const allowed = await checkRateLimit(request);

        if (!allowed) {
          return Response.json({ error: "Too many requests" }, { status: 429 });
        }

        const body = await request.json();

        const result = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: body.prompt }],
        });

        return Response.json(result);
      }
    `);

    expect(expensiveRateLimitV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag route without expensive external service call", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        return Response.json({ echo: body.message });
      }
    `);

    expect(expensiveRateLimitV2Detector.detect(file)).toEqual([]);
  });

  it("does not run on component files", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/src/components/AiButton.tsx",
      path: "src/components/AiButton.tsx",
      fileName: "AiButton.tsx",
      content:
        "export function AiButton() { return <button>Generate</button>; }",
      extension: ".tsx",
      roles: [FileRole.COMPONENT],
    };

    expect(expensiveRateLimitV2Detector.detect(file)).toEqual([]);
  });

  it("uses control-flow analysis to detect AI call without prior rate limit", () => {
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

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = expensiveRateLimitV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P12-V2",
    });
    expect(findings[0]?.evidence).toContain("AST/control-flow evidence");
    expect(findings[0]?.evidence).toContain("Required check");
    expect(findings[0]?.evidence).toContain("Check before operation: no");
  });

  it("uses control-flow analysis to suppress AI call with prior rate limit", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const allowed = await rateLimiter.check(request);

        if (!allowed) {
          return Response.json({ error: "Too many requests" }, { status: 429 });
        }

        const result = await openai.chat.completions.create({
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "hello" }],
        });

        return Response.json(result);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("recognizes IP-specific rate limit helpers before AI provider calls", () => {
    const file = makeApiRoute(`
      import { ipAddress } from "@vercel/functions";
      import { checkIpRateLimit } from "@/lib/ratelimit";

      export async function POST(request: Request) {
        await checkIpRateLimit(ipAddress(request));

        const result = streamText({
          model: getLanguageModel("chat-model"),
          messages: [{ role: "user", content: "hello" }],
        });

        return result.toTextStreamResponse();
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("recognizes user-specific rate limit helpers before AI provider calls", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const session = await auth();
        await checkUserRateLimit(session.user.id);

        const result = await streamText({
          model: getLanguageModel("chat-model"),
          messages: [{ role: "user", content: "hello" }],
        });

        return result.toTextStreamResponse();
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("recognizes consumed quota before AI provider calls", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const session = await auth();
        await consumeQuota(session.user.id, "chat");

        const result = await generateText({
          model: getLanguageModel("chat-model"),
          prompt: "hello",
        });

        return Response.json(result);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("does not confirm an internal AI helper used only by a rate-limited route", () => {
    const route = makeFile({
      path: "src/app/api/chat/route.ts",
      roles: [FileRole.API_ROUTE],
      content: `
        import { runTitleGeneration } from "../../lib/ai/title";

        export async function POST(request: Request) {
          await checkIpRateLimit(request.headers.get("x-forwarded-for"));
          const title = await runTitleGeneration("hello");
          return Response.json({ title });
        }
      `,
    });
    const helper = makeFile({
      path: "src/app/lib/ai/title.ts",
      roles: [FileRole.SERVICE],
      content: `
        export async function runTitleGeneration(prompt: string) {
          return generateText({
            model: getLanguageModel("title"),
            prompt,
          });
        }
      `,
    });
    const deepContext = createAuditV2DeepAnalysisContext([route, helper], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(helper, [route, helper], deepContext),
    ).toEqual([]);
  });

  it("suppresses an exported expensive server action when observed route callers are rate-limited", () => {
    const route = makeFile({
      path: "src/app/api/chat/route.ts",
      roles: [FileRole.API_ROUTE],
      content: `
        import { generateTitleFromMessage } from "../../actions";

        export async function POST(request: Request) {
          await checkIpRateLimit(request.headers.get("x-forwarded-for"));
          const title = await generateTitleFromMessage("hello");
          return Response.json({ title });
        }
      `,
    });
    const action = makeFile({
      path: "src/app/actions.ts",
      roles: [FileRole.SERVER_ACTION],
      content: `
        "use server";

        export async function generateTitleFromMessage(prompt: string) {
          return generateText({
            model: getLanguageModel("title"),
            prompt,
          });
        }
      `,
    });
    const deepContext = createAuditV2DeepAnalysisContext([route, action], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(action, [route, action], deepContext),
    ).toEqual([]);
  });

  it("downgrades exported expensive server actions without proven public abuse reachability", () => {
    const action = makeFile({
      path: "src/app/actions.ts",
      roles: [FileRole.SERVER_ACTION],
      content: `
        "use server";

        export async function generateTitleFromMessage(prompt: string) {
          return generateText({
            model: getLanguageModel("title"),
            prompt,
          });
        }
      `,
    });
    const deepContext = createAuditV2DeepAnalysisContext([action], {
      rootDir: "/repo",
    });

    const findings = expensiveRateLimitV2Detector.detect(
      action,
      [action],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P12-V2",
      status: "low_confidence",
      severity: "warning",
      confidence: "medium",
    });
    expect(findings[0]?.evidence).toContain("direct public abuse reachability");
  });

  it("uses payment abuse-control check for Stripe actions", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const session = await stripe.checkout.sessions.create({
          mode: "subscription",
          customer: body.customerId,
          line_items: body.lineItems,
        });

        return Response.json(session);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = expensiveRateLimitV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).toContain("Payment provider");
  });

  it("suppresses Stripe action when abuse control exists before provider call", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const allowed = await verifyPaymentAllowed(body.customerId);

        if (!allowed) {
          return Response.json({ error: "Blocked" }, { status: 429 });
        }

        const session = await stripe.checkout.sessions.create({
          mode: "subscription",
          customer: body.customerId,
          line_items: body.lineItems,
        });

        return Response.json(session);
      }
    `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("detects checkout createRecord wrapper without abuse control", () => {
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

    const findings = expensiveRateLimitV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P12-V2",
      confidence: "medium",
    });
    expect(findings[0]?.evidence).toContain("Payment provider");
    expect(findings[0]?.evidence).toContain("abuse control or rate limit");
  });

  it("uses shared billing and abuse context in evidence for checkout wrapper", () => {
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

    const findings = expensiveRateLimitV2Detector.detect(file);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P12-V2",
    });
    expect(findings[0]?.evidence).toContain("Billing/payment context");
    expect(
      findings[0]?.evidence.match(/Billing\/payment context/g) ?? [],
    ).toHaveLength(1);
    expect(findings[0]?.evidence).toContain(
      "Client-controlled billing or entitlement fields",
    );
    expect(findings[0]?.evidence).toContain("amount");
    expect(findings[0]?.evidence).toContain("plan");
    expect(findings[0]?.evidence).toContain("userId");
    expect(findings[0]?.evidence).toContain("Abuse-control context");
    expect(findings[0]?.evidence).toContain("idempotency");
  });

  it("does not flag checkout createRecord wrapper with idempotency and rate limit before write", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        await enforceRateLimit("checkout");
        await requireIdempotencyKey(req);

        const body = await req.json();

        const checkout = await createRecord("checkout_sessions", {
          userId: "server-user-id",
          plan: "server-plan",
          amount: 1000,
        });

        return Response.json({ checkout });
      }
    `);

    expect(expensiveRateLimitV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag non-billing createRecord wrapper as expensive action", () => {
    const file = makeApiRoute(`
      import { createRecord } from "../../../lib/db";

      export async function POST(req: Request) {
        const body = await req.json();

        const project = await createRecord("projects", {
          name: body.name,
        });

        return Response.json({ project });
      }
    `);

    expect(expensiveRateLimitV2Detector.detect(file)).toEqual([]);
  });

  it("does not flag cron payout processing because cron auth/scheduling is the boundary, not user rate limiting", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/app/api/cron/payouts/process/route.ts",
      path: "apps/web/app/api/cron/payouts/process/route.ts",
      fileName: "route.ts",
      content: `
          export async function GET(req: Request) {
            await verifyQstashSignature(req);

            await stripe.paymentIntents.create(
              {
                amount: invoice.total,
                customer: workspace.stripeId,
                confirm: true,
              },
              {
                idempotencyKey: \`process-payout-invoice/\${invoice.id}\`,
              },
            );

            return Response.json({ ok: true });
          }
        `,
      extension: ".ts",
      roles: [FileRole.API_ROUTE],
    };

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("does not flag internal service helper with provider call when it is not directly request-triggered", () => {
    const file: ClassifiedFile = {
      absolutePath: "/repo/apps/web/lib/stripe/create-connected-account.ts",
      path: "apps/web/lib/stripe/create-connected-account.ts",
      fileName: "create-connected-account.ts",
      content: `
          export async function createConnectedAccount({ country, profileType, companyName }) {
            return await stripe.accounts.create({
              type: "express",
              business_type: profileType,
              country,
              business_profile: {
                name: companyName,
              },
            });
          }
        `,
      extension: ".ts",
      roles: [FileRole.SERVICE],
    };

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("does not flag provider read/list operations as expensive write actions", () => {
    const file = makeApiRoute(`
        export async function GET(req: Request) {
          const invoices = await stripe.invoices.list({
            customer: stripeCustomerId,
            limit: 100,
          });

          const charges = await stripe.charges.list({
            customer: stripeCustomerId,
            limit: 100,
          });

          return Response.json({ invoices, charges });
        }
      `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    expect(
      expensiveRateLimitV2Detector.detect(file, [file], deepContext),
    ).toEqual([]);
  });

  it("keeps flagging user-triggered AI generation endpoint without rate limit", () => {
    const file = makeApiRoute(`
        export async function POST(req: Request) {
          const { prompt } = await req.json();

          const result = streamText({
            model: anthropic("claude-sonnet-4-6"),
            messages: [{ role: "user", content: prompt }],
          });

          return result.toTextStreamResponse();
        }
      `);

    const deepContext = createAuditV2DeepAnalysisContext([file], {
      rootDir: "/repo",
    });

    const findings = expensiveRateLimitV2Detector.detect(
      file,
      [file],
      deepContext,
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P12-V2",
    });
  });

  it("does not promote provider examples stored in strings, regexes, or metadata", () => {
    const file = makeApiRoute(`
      export const providerDocumentation = {
        example:
          "await openai.chat.completions.create({ model: 'example' })",
        paymentExample:
          "stripe.checkout.sessions.create({ mode: 'payment' })",
        matcher:
          /resend\.emails\.send|twilio\.messages\.create/,
      };

      export async function GET() {
        return Response.json({ ok: true });
      }
    `);

    expect(expensiveRateLimitV2Detector.detect(file, [file])).toEqual([]);
  });

  it("does not treat an unrelated executable create method as an expensive provider call", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const draft = await localDrafts.create({
          title: body.title,
        });

        return Response.json(draft);
      }
    `);

    expect(expensiveRateLimitV2Detector.detect(file, [file])).toEqual([]);
  });

  it("does not treat a non-billing create wrapper as a payment action", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const project = await createRecord(
          "projects",
          {
            name: body.name,
          },
        );

        return Response.json(project);
      }
    `);

    expect(expensiveRateLimitV2Detector.detect(file, [file])).toEqual([]);
  });

  it("still confirms a real executable provider call without prior rate limiting", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const response =
          await openai.responses.create({
            model: "gpt-4o-mini",
            input: body.prompt,
          });

        return Response.json(response);
      }
    `);

    const findings = expensiveRateLimitV2Detector.detect(file, [file]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P12-V2",
      confidence: "high",
    });
  });

  it("still confirms an executable billing wrapper on a request path", () => {
    const file = makeApiRoute(`
      export async function POST(request: Request) {
        const body = await request.json();

        const checkout = await createRecord(
          "checkout_sessions",
          {
            userId: body.userId,
            amount: body.amount,
          },
        );

        return Response.json(checkout);
      }
    `);

    const findings = expensiveRateLimitV2Detector.detect(file, [file]);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P12-V2",
      confidence: "medium",
    });
  });

  type Pack006Fixture = {
    name: string;
    path?: string;
    roles?: FileRole[];
    content: string;
    extraFiles?: ClassifiedFile[];
    expectedStatus?: "found" | "low_confidence";
  };

  function makePack006File(fixture: Pack006Fixture): ClassifiedFile {
    return makeFile({
      path: fixture.path ?? "src/app/api/pack006/route.ts",
      roles: fixture.roles ?? [FileRole.API_ROUTE],
      content: fixture.content,
    });
  }

  function detectPack006Fixture(fixture: Pack006Fixture) {
    const file = makePack006File(fixture);
    const projectFiles = [file, ...(fixture.extraFiles ?? [])];

    return expensiveRateLimitV2Detector.detect(file, projectFiles);
  }

  function expectPack006Finding(fixture: Pack006Fixture) {
    const findings = detectPack006Fixture(fixture);

    expect(findings, fixture.name).toHaveLength(1);
    expect(findings[0], fixture.name).toMatchObject({
      patternId: "P12-V2",
      status: fixture.expectedStatus ?? "found",
    });
    expect(findings[0]?.evidence, fixture.name).toContain(
      "SEC-API-RATE-LIMIT-001",
    );
    expect(findings[0]?.evidence, fixture.name).toContain("surface=");
    expect(findings[0]?.evidence, fixture.name).toContain("surfaceType=");
    expect(findings[0]?.evidence, fixture.name).toContain("operation=");
    expect(findings[0]?.evidence, fixture.name).toContain("missingControl=");
    expect(findings[0]?.evidence, fixture.name).toContain("problem=");
    expect(findings[0]?.evidence, fixture.name).toContain("evidence=");
    expect(findings[0]?.evidence, fixture.name).toContain("recommendation=");
  }

  function expectPack006Quiet(fixture: Pack006Fixture) {
    expect(detectPack006Fixture(fixture), fixture.name).toEqual([]);
  }

  describe("Rule Accuracy Pack 006 rate limit and abuse throttling", () => {
    const positiveFixtures: Pack006Fixture[] = [
      {
        name: "1. login route no limit",
        path: "src/app/api/auth/login/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const ok = await verifyPassword(body.email, body.password);
            if (!ok) return Response.json({ error: "bad" }, { status: 401 });
            await createSession(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "2. password reset sends email no cooldown",
        path: "src/app/api/auth/password-reset/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendPasswordResetEmail(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "3. OTP send SMS no per-phone/IP",
        path: "src/app/api/auth/otp/send/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendOtp(body.phone);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "4. OTP verify no max attempts",
        path: "src/app/api/auth/otp/verify/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const verified = await verifyOtp(body.phone, body.code);
            return Response.json({ verified });
          }
        `,
      },
      {
        name: "5. magic link email no cooldown",
        path: "src/app/api/auth/magic-link/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendMagicLink(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "6. signup creates accounts no throttle",
        path: "src/app/api/auth/signup/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const user = await prisma.user.create({ data: { email: body.email } });
            return Response.json({ id: user.id });
          }
        `,
      },
      {
        name: "7. invite-user sends invitation no limit",
        path: "src/app/api/invite-user/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendInvite(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "8. resend verification email no limit",
        path: "src/app/api/auth/resend-verification/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await resendVerificationEmail(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "9. public contact form sends email no limit",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "10. newsletter provider no throttle",
        path: "src/app/api/newsletter/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await subscribeNewsletter(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "11. AI chat calls LLM no quota",
        path: "src/app/api/ai/chat/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const result = await openai.chat.completions.create({ model: "chat", messages: body.messages });
            return Response.json(result);
          }
        `,
      },
      {
        name: "12. embeddings no budget",
        path: "src/app/api/ai/embed/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const embedding = await openai.embeddings.create({ model: "embed", input: body.text });
            return Response.json(embedding);
          }
        `,
      },
      {
        name: "13. image generation no quota",
        path: "src/app/api/ai/image/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const image = await openai.images.generate({ prompt: body.prompt });
            return Response.json(image);
          }
        `,
      },
      {
        name: "14. scan/audit job creation no quota",
        path: "src/app/api/scans/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await scanQueue.add("scan", { target: body.target });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "15. repo analysis trigger no throttle",
        path: "src/app/api/repo-analysis/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await analyzeRepository(body.repoUrl);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "16. export/report generation no limit",
        path: "src/app/api/reports/export/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const report = await exportReport({ from: body.from, to: body.to });
            return Response.json(report);
          }
        `,
      },
      {
        name: "17. bulk import creates job no quota",
        path: "src/app/api/import/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await startImport(body.rows);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "18. file upload no size/count before processing",
        path: "src/app/api/upload/route.ts",
        content: `
          export async function POST(request: Request) {
            const form = await request.formData();
            await processUpload(form.get("file"));
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "19. PDF parse no size/page/count",
        path: "src/app/api/pdf/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.arrayBuffer();
            const parsed = await parsePdf(body);
            return Response.json(parsed);
          }
        `,
      },
      {
        name: "20. archive/unzip no size/file-count",
        path: "src/app/api/archive/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.arrayBuffer();
            const files = await unzip(body);
            return Response.json({ count: files.length });
          }
        `,
      },
      {
        name: "21. public search no query/page-size cap",
        path: "src/app/api/search/route.ts",
        content: `
          export async function GET(request: Request) {
            const input = Object.fromEntries(new URL(request.url).searchParams);
            const results = await searchIndex.search({ query: input.q, limit: input.pageSize });
            return Response.json(results);
          }
        `,
      },
      {
        name: "22. autocomplete no throttle",
        path: "src/app/api/autocomplete/route.ts",
        content: `
          export async function GET(request: Request) {
            const q = new URL(request.url).searchParams.get("q");
            const results = await autocomplete(q);
            return Response.json(results);
          }
        `,
      },
      {
        name: "23. body pageSize/limit used without cap",
        path: "src/app/api/search/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const rows = await search({ query: body.q, take: body.pageSize });
            return Response.json(rows);
          }
        `,
      },
      {
        name: "24. date range export arbitrary",
        path: "src/app/api/export/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            return Response.json(await exportData({ startDate: body.startDate, endDate: body.endDate }));
          }
        `,
      },
      {
        name: "25. GraphQL expensive resolver no complexity/depth/rate",
        path: "src/graphql/resolvers.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export const resolvers = {
            Query: {
              report: async (_root, args) => prisma.auditLog.findMany({ where: { q: args.query } }),
            },
          };
        `,
      },
      {
        name: "26. tRPC mutation provider call with protectedProcedure only",
        path: "src/server/trpc/router.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export const appRouter = router({
            invite: protectedProcedure.mutation(async ({ input }) => {
              await sendInvite(input.email);
              return { ok: true };
            }),
          });
        `,
      },
      {
        name: "27. Express login without express-rate-limit",
        path: "src/server/auth.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          app.post("/login", async (req, res) => {
            const ok = await verifyPassword(req.body.email, req.body.password);
            res.json({ ok });
          });
        `,
      },
      {
        name: "28. Fastify sends SMS without rate-limit",
        path: "src/server/otp.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          fastify.post("/otp/send", async (request, reply) => {
            await sendSms(request.body.phone);
            reply.send({ ok: true });
          });
        `,
      },
      {
        name: "29. Nest login without ThrottlerGuard/@Throttle",
        path: "src/auth.controller.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          @Post("login")
          async login(@Body() body) {
            return verifyPassword(body.email, body.password);
          }
        `,
      },
      {
        name: "30. webhook creates jobs no signature/idempotency/throttle",
        path: "src/app/api/webhook/provider/route.ts",
        content: `
          export async function POST(request: Request) {
            const event = await request.json();
            await queue.add("sync", event);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "31. webhook verifies signature but duplicate jobs no dedupe",
        path: "src/app/api/webhook/provider/route.ts",
        content: `
          export async function POST(request: Request) {
            const raw = await request.text();
            const event = verifyWebhookSignature(raw, request.headers);
            await queue.add("sync", event);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "32. limiter imported but not used",
        path: "src/app/api/contact/route.ts",
        content: `
          import { rateLimit } from "@/lib/rate-limit";
          export async function POST(request: Request) {
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "33. limiter result computed ignored",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const limit = await checkRateLimit(request);
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true, limit });
          }
        `,
      },
      {
        name: "34. async limiter called without await before provider call",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            checkRateLimit(request);
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "35. limiter checked after sending email",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendContactEmail(body.message);
            await enforceRateLimit(request);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "36. limiter after LLM",
        path: "src/app/api/ai/chat/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const result = await generateText({ model, prompt: body.prompt });
            await enforceRateLimit(request);
            return Response.json(result);
          }
        `,
      },
      {
        name: "37. limiter middleware applied after handler",
        path: "src/server/auth.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          app.post("/login", async (req, res) => {
            const ok = await verifyPassword(req.body.email, req.body.password);
            res.json({ ok });
          });
          app.use(rateLimit({ windowMs: 60000, max: 20 }));
        `,
      },
      {
        name: "38. global middleware matcher excludes high-risk route",
        path: "src/app/api/auth/password-reset/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendPasswordResetEmail(body.email);
            return Response.json({ ok: true });
          }
        `,
        extraFiles: [
          makeFile({
            path: "src/middleware.ts",
            roles: [FileRole.MIDDLEWARE],
            content: `
              export async function middleware(request: Request) {
                const limited = await checkRateLimit(request);
                if (!limited) return Response.json({}, { status: 429 });
                return NextResponse.next();
              }
              export const config = { matcher: ["/dashboard/:path*"] };
            `,
          }),
        ],
      },
      {
        name: "39. requireAuth only before expensive job creation",
        path: "src/app/api/scans/route.ts",
        content: `
          export async function POST(request: Request) {
            await requireAuth();
            const body = await request.json();
            await scanQueue.add("scan", body);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "40. frontend debounce only before server email",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            // The client button debounces submits, but this server route still sends.
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "41. client cooldown timer only before OTP",
        path: "src/app/api/auth/otp/send/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            // Mobile app waits sixty seconds before enabling resend.
            await sendOtp(body.phone);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "42. CORS/CSRF/input validation only before provider",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            await checkCsrf(request);
            const body = contactSchema.parse(await request.json());
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "43. Retry-After header no limiter enforcement",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true }, { headers: { "Retry-After": "60" } });
          }
        `,
      },
      {
        name: "44. limiter key uses body.userId",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const allowed = await checkRateLimit(body.userId);
            if (!allowed) return Response.json({}, { status: 429 });
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "45. key uses x-user-id header",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const allowed = await checkRateLimit(request.headers.get("x-user-id"));
            if (!allowed) return Response.json({}, { status: 429 });
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "46. in-memory limiter on serverless critical OTP route",
        path: "src/app/api/auth/otp/send/route.ts",
        content: `
          const attempts = new Map<string, number>();
          export async function POST(request: Request) {
            const body = await request.json();
            const count = attempts.get(body.phone) ?? 0;
            if (count > 3) return Response.json({}, { status: 429 });
            attempts.set(body.phone, count + 1);
            await sendOtp(body.phone);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "47. rate limit GET but POST sends email",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function GET(request: Request) {
            await enforceRateLimit(request);
            return Response.json({ ok: true });
          }
          export async function POST(request: Request) {
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "48. page component limiter but server action sends email unthrottled",
        path: "src/app/actions.ts",
        roles: [FileRole.SERVER_ACTION],
        expectedStatus: "low_confidence",
        content: `
          "use server";
          export async function sendInviteAction(formData: FormData) {
            await sendInvite(formData.get("email"));
            return { ok: true };
          }
        `,
        extraFiles: [
          makeFile({
            path: "src/app/invite/page.tsx",
            roles: [FileRole.PAGE],
            content: `
              export default function InvitePage() {
                return <button disabled={false}>Invite</button>;
              }
            `,
          }),
        ],
      },
      {
        name: "49. API route limiter but background job endpoint unbounded",
        path: "src/app/api/jobs/create/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await jobs.create({ name: "scan", payload: body });
            return Response.json({ ok: true });
          }
        `,
        extraFiles: [
          makeFile({
            path: "src/app/api/status/route.ts",
            roles: [FileRole.API_ROUTE],
            content: `
              export async function GET(request: Request) {
                await enforceRateLimit(request);
                return Response.json({ ok: true });
              }
            `,
          }),
        ],
      },
      {
        name: "50. LLM max tokens but no per-user/tenant request quota",
        path: "src/app/api/ai/chat/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const result = await generateText({ model, prompt: body.prompt, maxTokens: 200 });
            return Response.json(result);
          }
        `,
      },
      {
        name: "51. upload validates extension but not size",
        path: "src/app/api/upload/route.ts",
        content: `
          export async function POST(request: Request) {
            const form = await request.formData();
            const file = form.get("file");
            if (!String(file.name).endsWith(".pdf")) return Response.json({}, { status: 400 });
            await processUpload(file);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "52. public route triggers payment/refund/provider action no throttle",
        path: "src/app/api/payments/refund/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const refund = await stripe.refunds.create({ payment_intent: body.paymentIntent });
            return Response.json(refund);
          }
        `,
      },
    ];

    const negativeFixtures: Pack006Fixture[] = [
      {
        name: "53. Next route Redis/Upstash limiter before email",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            await enforceRateLimit(request);
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "54. Next middleware limiter matcher covers /api/auth/:path*",
        path: "src/app/api/auth/password-reset/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendPasswordResetEmail(body.email);
            return Response.json({ ok: true });
          }
        `,
        extraFiles: [
          makeFile({
            path: "src/middleware.ts",
            roles: [FileRole.MIDDLEWARE],
            content: `
              export async function middleware(request: Request) {
                const allowed = await checkRateLimit(request);
                if (!allowed) return Response.json({}, { status: 429 });
                return NextResponse.next();
              }
              export const config = { matcher: ["/api/auth/:path*"] };
            `,
          }),
        ],
      },
      {
        name: "55. Express express-rate-limit before login",
        path: "src/server/auth.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          app.use(rateLimit({ windowMs: 60000, max: 20 }));
          app.post("/login", async (req, res) => {
            const ok = await verifyPassword(req.body.email, req.body.password);
            res.json({ ok });
          });
        `,
      },
      {
        name: "56. Fastify rateLimit plugin covering route",
        path: "src/server/otp.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          fastify.register(rateLimit, { max: 5, timeWindow: "1 minute" });
          fastify.post("/otp/send", async (request, reply) => {
            await sendSms(request.body.phone);
            reply.send({ ok: true });
          });
        `,
      },
      {
        name: "57. Nest ThrottlerGuard/@Throttle login",
        path: "src/auth.controller.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          @UseGuards(ThrottlerGuard)
          @Throttle({ default: { limit: 5, ttl: 60000 } })
          @Post("login")
          async login(@Body() body) {
            return verifyPassword(body.email, body.password);
          }
        `,
      },
      {
        name: "58. OTP send per-IP + per-phone cooldown before SMS",
        path: "src/app/api/auth/otp/send/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await enforceCooldown(body.phone);
            await checkIpRateLimit(request);
            await sendOtp(body.phone);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "59. OTP verify max attempts + lockout",
        path: "src/app/api/auth/otp/verify/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const attempts = await db.otpAttempts.count({ where: { phone: body.phone } });
            if (attempts >= 5) return Response.json({}, { status: 429 });
            const verified = await verifyOtp(body.phone, body.code);
            return Response.json({ verified });
          }
        `,
      },
      {
        name: "60. password reset per-IP + per-email cooldown",
        path: "src/app/api/auth/password-reset/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await checkIpRateLimit(request);
            await enforceCooldown(body.email);
            await sendPasswordResetEmail(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "61. invite requires permission + per-org quota",
        path: "src/app/api/invite-user/route.ts",
        content: `
          export async function POST(request: Request) {
            const session = await requirePermission("invite:user");
            await consumeQuota(session.orgId, "invites");
            const body = await request.json();
            await sendInvite(body.email);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "62. LLM per-user quota + token budget before provider",
        path: "src/app/api/ai/chat/route.ts",
        content: `
          export async function POST(request: Request) {
            const session = await auth();
            await guardAiQuota(session.user.id, { tokenBudget: 2000 });
            const body = await request.json();
            const result = await generateText({ model, prompt: body.prompt, maxTokens: 200 });
            return Response.json(result);
          }
        `,
      },
      {
        name: "63. embedding per-tenant budget before provider",
        path: "src/app/api/ai/embed/route.ts",
        content: `
          export async function POST(request: Request) {
            const tenant = await requireTenant();
            await enforceUsageBudget(tenant.id, "embedding");
            const body = await request.json();
            const embedding = await openai.embeddings.create({ model: "embed", input: body.text });
            return Response.json(embedding);
          }
        `,
      },
      {
        name: "64. scan job per-user/tenant active job quota",
        path: "src/app/api/scans/route.ts",
        content: `
          export async function POST(request: Request) {
            const tenant = await requireTenant();
            const activeJobs = await countActiveJobs(tenant.id);
            if (activeJobs > 2) return Response.json({}, { status: 429 });
            await scanQueue.add("scan", { tenantId: tenant.id });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "65. export date range + per-user quota",
        path: "src/app/api/reports/export/route.ts",
        content: `
          export async function POST(request: Request) {
            const user = await auth();
            await consumeQuota(user.id, "exports");
            const body = await request.json();
            if (differenceInDays(body.to, body.from) > 31) return Response.json({}, { status: 400 });
            const report = await exportReport({ from: body.from, to: body.to });
            return Response.json(report);
          }
        `,
      },
      {
        name: "66. upload max file size/count before parsing",
        path: "src/app/api/upload/route.ts",
        content: `
          export async function POST(request: Request) {
            const contentLength = Number(request.headers.get("content-length"));
            if (contentLength > MAX_UPLOAD_BYTES) return Response.json({}, { status: 413 });
            const form = await request.formData();
            await processUpload(form.get("file"));
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "67. PDF size/page limit",
        path: "src/app/api/pdf/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.arrayBuffer();
            if (body.byteLength > MAX_UPLOAD_BYTES) return Response.json({}, { status: 413 });
            const parsed = await parsePdf(body, { maxPages: 25 });
            return Response.json(parsed);
          }
        `,
      },
      {
        name: "68. archive max size/file count",
        path: "src/app/api/archive/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.arrayBuffer();
            if (body.byteLength > MAX_UPLOAD_BYTES) return Response.json({}, { status: 413 });
            const files = await unzip(body, { maxEntries: 100 });
            return Response.json({ count: files.length });
          }
        `,
      },
      {
        name: "69. search caps pageSize/query length",
        path: "src/app/api/search/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            if (body.q.length > 120) return Response.json({}, { status: 400 });
            const pageSize = Math.min(body.pageSize, 50);
            const rows = await search({ query: body.q, take: pageSize });
            return Response.json(rows);
          }
        `,
      },
      {
        name: "70. GraphQL depth/complexity/rate controls",
        path: "src/graphql/resolvers.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export const server = new ApolloServer({
            validationRules: [depthLimit(8), createComplexityLimitRule(1000)],
            resolvers: {
              Query: {
                report: async (_root, args) => prisma.auditLog.findMany({ where: { q: args.query } }),
              },
            },
          });
        `,
      },
      {
        name: "71. tRPC middleware quota before resolver",
        path: "src/server/trpc/router.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export const appRouter = router({
            invite: protectedProcedure
              .use(rateLimitMiddleware)
              .mutation(async ({ input }) => {
                await sendInvite(input.email);
                return { ok: true };
              }),
          });
        `,
      },
      {
        name: "72. signed webhook verifies signature before work and dedupes event ID",
        path: "src/app/api/webhook/provider/route.ts",
        content: `
          export async function POST(request: Request) {
            const raw = await request.text();
            const event = stripe.webhooks.constructEvent(raw, request.headers.get("stripe-signature"), WEBHOOK_SECRET);
            const alreadyProcessed = await processedEvents.findUnique({ where: { eventId: event.id } });
            if (alreadyProcessed) return Response.json({ ok: true });
            await queue.add("sync", event);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "73. idempotency key prevents duplicate payment/job effects",
        path: "src/app/api/payments/checkout/route.ts",
        content: `
          export async function POST(request: Request) {
            const key = await requireIdempotencyKey(request);
            const session = await stripe.checkout.sessions.create(
              { mode: "payment" },
              { idempotencyKey: key },
            );
            return Response.json(session);
          }
        `,
      },
      {
        name: "74. global limiter covers all /api routes",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
        extraFiles: [
          makeFile({
            path: "src/middleware.ts",
            roles: [FileRole.MIDDLEWARE],
            content: `
              export async function middleware(request: Request) {
                const allowed = await checkRateLimit(request);
                if (!allowed) return Response.json({}, { status: 429 });
                return NextResponse.next();
              }
              export const config = { matcher: ["/api/:path*"] };
            `,
          }),
        ],
      },
      {
        name: "75. route-level limiter returns 429 before provider",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            const allowed = await checkRateLimit(request);
            if (!allowed) return Response.json({}, { status: 429 });
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "76. limiter utility implementation only",
        path: "src/lib/rate-limit.ts",
        roles: [FileRole.SERVICE],
        content: `
          export async function enforceRateLimit(key: string) {
            return redis.incr(key);
          }
        `,
      },
      {
        name: "77. docs mention rate limiting",
        path: "docs/rate-limits.md",
        roles: [FileRole.UNKNOWN],
        content: "Call sendContactEmail after adding a server rate limit.",
      },
      {
        name: "78. tests contain unthrottled sample",
        path: "tests/fixtures/contact-route.test.ts",
        content: `
          export async function POST(request: Request) {
            await sendContactEmail("sample");
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "79. fixture contains login route under test path",
        path: "tests/fixtures/login-route.ts",
        content: `
          export async function POST(request: Request) {
            return Response.json(await verifyPassword("sample", "sample"));
          }
        `,
      },
      {
        name: "80. health check no limiter",
        path: "src/app/api/health/route.ts",
        content: `
          export async function GET() {
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "81. sitemap/robots no limiter",
        path: "src/app/api/robots/route.ts",
        content: `
          export async function GET() {
            return new Response("User-agent: *");
          }
        `,
      },
      {
        name: "82. authenticated low-risk profile GET with bounds",
        path: "src/app/api/profile/route.ts",
        content: `
          export async function GET() {
            const user = await requireAuth();
            return Response.json({ name: user.name });
          }
        `,
      },
      {
        name: "83. low-risk CRUD behind auth bounded no provider",
        path: "src/app/api/projects/route.ts",
        content: `
          export async function PATCH(request: Request) {
            const user = await requireAuth();
            const body = await request.json();
            await prisma.project.update({ where: { id: body.projectId, ownerId: user.id }, data: { name: body.name } });
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "84. CI workflow provider quotas no route",
        path: ".github/workflows/ci.yml",
        roles: [FileRole.CONFIG],
        content: "jobs:\n  test:\n    steps:\n      - run: echo provider quota",
      },
      {
        name: "85. client debounce + server limiter",
        path: "src/app/api/contact/route.ts",
        content: `
          export async function POST(request: Request) {
            await enforceRateLimit(request);
            const body = await request.json();
            await sendContactEmail(body.message);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "86. server action limiter before email",
        path: "src/app/actions.ts",
        roles: [FileRole.SERVER_ACTION],
        content: `
          "use server";
          export async function sendInviteAction(formData: FormData) {
            await enforceRateLimit("invite");
            await sendInvite(formData.get("email"));
            return { ok: true };
          }
        `,
      },
      {
        name: "87. cached read-only public route no side effect/cost",
        path: "src/app/api/catalog/route.ts",
        content: `
          export async function GET() {
            const cached = await cache.get("catalog");
            return Response.json(cached);
          }
        `,
      },
      {
        name: "88. webhook internal-only signed token + dedupe",
        path: "src/app/api/webhook/internal/route.ts",
        content: `
          export async function POST(request: Request) {
            const event = verifyWebhookSignature(await request.text(), request.headers);
            await processedEvents.upsert({ where: { eventId: event.id }, update: {}, create: { eventId: event.id } });
            await queue.add("sync", event);
            return Response.json({ ok: true });
          }
        `,
      },
    ];

    const ambiguousFixtures: Pack006Fixture[] = [
      {
        name: "89. imported rateLimit helper unresolved",
        content: `
          import { maybeRateLimit } from "@/lib/rate";
          export async function POST(request: Request) {
            await maybeRateLimit(request);
            await runExpensiveOperation(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "90. limiter appears in wrapper service not visible",
        content: `
          export async function POST(request: Request) {
            await wrapperService.execute(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "91. external gateway Terraform rate limit path coverage unclear",
        content: `
          export async function POST(request: Request) {
            await externalGatewayAction(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "92. in-memory limiter on non-critical route unknown deployment",
        content: `
          const counters = new Map<string, number>();
          export async function POST(request: Request) {
            counters.set("route", (counters.get("route") ?? 0) + 1);
            await runExpensiveOperation(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "93. endpoint may be internal-only unclear",
        content: `
          export async function POST(request: Request) {
            // Called by an internal scheduler in production, but the route is public here.
            await callProvider(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "94. expensive op inferred from function name only",
        content: `
          export async function POST(request: Request) {
            await runExpensiveOperation(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "95. provider call wrapped unknown cost",
        content: `
          export async function POST(request: Request) {
            await createProviderCall(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "96. global middleware matcher uncertain",
        content: `
          export async function POST(request: Request) {
            await gatewayLimitedAction(await request.json());
            return Response.json({ ok: true });
          }
        `,
        extraFiles: [
          makeFile({
            path: "src/middleware.ts",
            roles: [FileRole.MIDDLEWARE],
            content: `
              export async function middleware(request: Request) {
                const allowed = await checkRateLimit(request);
                if (!allowed) return Response.json({}, { status: 429 });
                return NextResponse.next();
              }
              export const config = { matcher: ["/api/:slug"] };
            `,
          }),
        ],
      },
      {
        name: "97. GraphQL complexity plugin imported unclear schema",
        path: "src/graphql/resolvers.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          import { createComplexityLimitRule } from "graphql-validation-complexity";
          export const resolvers = {
            Query: {
              report: async (_root, args) => runExpensiveOperation(args),
            },
          };
        `,
      },
      {
        name: "98. queue limit exists but per-user quota unclear",
        content: `
          export async function POST(request: Request) {
            await queue.setGlobalConcurrency(10);
            await runExpensiveOperation(await request.json());
            return Response.json({ ok: true });
          }
        `,
      },
    ];

    it.each(positiveFixtures)("$name", (fixture) => {
      expectPack006Finding(fixture);
    });

    it.each(negativeFixtures)("$name", (fixture) => {
      expectPack006Quiet(fixture);
    });

    it.each(ambiguousFixtures)("$name", (fixture) => {
      expectPack006Finding({ ...fixture, expectedStatus: "low_confidence" });
    });
  });

  it("registers P12 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P12-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P12-V2");
  });
});
