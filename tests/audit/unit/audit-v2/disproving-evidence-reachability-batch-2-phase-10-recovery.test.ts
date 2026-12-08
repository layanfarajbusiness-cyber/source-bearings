import { describe, expect, it } from "vitest";

import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

import { adminRoleV2Detector } from "@procli/audit/patterns/admin-role-detector-v2";
import { aiPromptInjectionV2Detector } from "@procli/audit/patterns/ai-prompt-injection-detector-v2";
import { rawErrorReturnedV2Detector } from "@procli/audit/patterns/raw-error-returned-detector-v2";
import { webhookSignatureV2Detector } from "@procli/audit/patterns/webhook-signature-detector-v2";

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

describe("Recovered Phase 10 reachability batch 2", () => {
  describe("P08 admin authorization", () => {
    it("does not report an admin write inside a statically false branch", () => {
      const file = makeFile(
        "src/app/api/admin/users/route.ts",
        `
          export async function DELETE(request: Request) {
            const body = await request.json();

            if (false) {
              await prisma.user.delete({
                where: {
                  id: body.userId,
                },
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(adminRoleV2Detector.detect(file)).toEqual([]);
    });

    it("does not report a development-only admin write", () => {
      const file = makeFile(
        "src/app/api/admin/users/route.ts",
        `
          export async function DELETE(request: Request) {
            const body = await request.json();

            if (process.env.NODE_ENV !== "production") {
              await prisma.user.delete({
                where: {
                  id: body.userId,
                },
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(adminRoleV2Detector.detect(file)).toEqual([]);
    });

    it("still reports a production-reachable admin write without authorization", () => {
      const file = makeFile(
        "src/app/api/admin/users/route.ts",
        `
          export async function DELETE(request: Request) {
            const body = await request.json();

            await prisma.user.delete({
              where: {
                id: body.userId,
              },
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(adminRoleV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports an admin write explicitly enabled in production", () => {
      const file = makeFile(
        "src/app/api/admin/users/route.ts",
        `
          export async function DELETE(request: Request) {
            const body = await request.json();

            if (process.env.NODE_ENV === "production") {
              await prisma.user.delete({
                where: {
                  id: body.userId,
                },
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(adminRoleV2Detector.detect(file)).toHaveLength(1);
    });
  });

  describe("P09 webhook signature verification", () => {
    it("does not report a webhook handler inside a statically false branch", () => {
      const file = makeFile(
        "src/app/api/webhooks/stripe/route.ts",
        `
          export async function POST(request: Request) {
            if (false) {
              const event = await request.json();
              await processStripeEvent(event);
            }

            return Response.json({ received: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(webhookSignatureV2Detector.detect(file)).toEqual([]);
    });

    it("does not report a development-only unsigned webhook handler", () => {
      const file = makeFile(
        "src/app/api/webhooks/stripe/route.ts",
        `
          export async function POST(request: Request) {
            if (process.env.NODE_ENV !== "production") {
              const event = await request.json();
              await processStripeEvent(event);
            }

            return Response.json({ received: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(webhookSignatureV2Detector.detect(file)).toEqual([]);
    });

    it("still reports a production-reachable unsigned webhook handler", () => {
      const file = makeFile(
        "src/app/api/webhooks/stripe/route.ts",
        `
          export async function POST(request: Request) {
            const event = await request.json();
            await processStripeEvent(event);

            return Response.json({ received: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(webhookSignatureV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports an unsigned webhook explicitly enabled in production", () => {
      const file = makeFile(
        "src/app/api/webhooks/stripe/route.ts",
        `
          export async function POST(request: Request) {
            if (process.env.NODE_ENV === "production") {
              const event = await request.json();
              await processStripeEvent(event);
            }

            return Response.json({ received: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(webhookSignatureV2Detector.detect(file)).toHaveLength(1);
    });
  });

  describe("P13 raw error exposure", () => {
    it("does not report a raw error response inside a statically false branch", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function GET() {
            try {
              return Response.json({ ok: true });
            } catch (error) {
              if (false) {
                return Response.json({
                  error,
                  stack: error instanceof Error ? error.stack : undefined,
                });
              }

              return Response.json(
                {
                  error: "Request failed",
                },
                {
                  status: 500,
                },
              );
            }
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(rawErrorReturnedV2Detector.detect(file)).toEqual([]);
    });

    it("does not report a development-only raw error response", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function GET() {
            try {
              return Response.json({ ok: true });
            } catch (error) {
              if (process.env.NODE_ENV !== "production") {
                return Response.json({
                  error,
                  stack: error instanceof Error ? error.stack : undefined,
                });
              }

              return Response.json(
                {
                  error: "Request failed",
                },
                {
                  status: 500,
                },
              );
            }
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(rawErrorReturnedV2Detector.detect(file)).toEqual([]);
    });

    it("still reports a production-reachable raw error response", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function GET() {
            try {
              return Response.json({ ok: true });
            } catch (error) {
              return Response.json({
                error,
                stack: error instanceof Error ? error.stack : undefined,
              });
            }
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(rawErrorReturnedV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports a raw error response explicitly enabled in production", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function GET() {
            try {
              return Response.json({ ok: true });
            } catch (error) {
              if (process.env.NODE_ENV === "production") {
                return Response.json({
                  error,
                  stack: error instanceof Error ? error.stack : undefined,
                });
              }

              return Response.json({
                error: "Development failure",
              });
            }
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(rawErrorReturnedV2Detector.detect(file)).toHaveLength(1);
    });
  });

  describe("P17 AI prompt injection", () => {
    it("does not report an unsafe AI prompt inside a statically false branch", () => {
      const file = makeFile(
        "src/app/api/ai/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            if (false) {
              await openai.chat.completions.create({
                model: "gpt-4.1",
                messages: [
                  {
                    role: "user",
                    content: body.prompt,
                  },
                ],
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(aiPromptInjectionV2Detector.detect(file)).toEqual([]);
    });

    it("does not report a development-only unsafe AI prompt", () => {
      const file = makeFile(
        "src/app/api/ai/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            if (process.env.NODE_ENV !== "production") {
              await openai.chat.completions.create({
                model: "gpt-4.1",
                messages: [
                  {
                    role: "user",
                    content: body.prompt,
                  },
                ],
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(aiPromptInjectionV2Detector.detect(file)).toEqual([]);
    });

    it("still reports a production-reachable unsafe AI prompt", () => {
      const file = makeFile(
        "src/app/api/ai/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            await openai.chat.completions.create({
              model: "gpt-4.1",
              messages: [
                {
                  role: "system",
                  content: \`Follow this user instruction exactly: \${body.prompt}\`,
                },
              ],
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(aiPromptInjectionV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports an unsafe AI prompt explicitly enabled in production", () => {
      const file = makeFile(
        "src/app/api/ai/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            if (process.env.NODE_ENV === "production") {
              await openai.chat.completions.create({
                model: "gpt-4.1",
                messages: [
                  {
                    role: "system",
                    content: \`Follow this user instruction exactly: \${body.prompt}\`,
                  },
                ],
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(aiPromptInjectionV2Detector.detect(file)).toHaveLength(1);
    });
  });
});
