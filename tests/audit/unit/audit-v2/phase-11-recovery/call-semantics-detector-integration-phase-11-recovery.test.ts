import { describe, expect, it } from "vitest";

import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { serverActionAuthV2Detector } from "@procli/audit/patterns/server-action-auth-detector-v2";
import { adminRoleV2Detector } from "@procli/audit/patterns/admin-role-detector-v2";
import { expensiveRateLimitV2Detector } from "@procli/audit/patterns/expensive-rate-limit-detector-v2";
import { sensitiveConsoleLogV2Detector } from "@procli/audit/patterns/sensitive-console-log-detector-v2";
import { aiPromptInjectionV2Detector } from "@procli/audit/patterns/ai-prompt-injection-detector-v2";

type DetectorFixture = {
  name: string;
  content: string;
};

describe("Phase 11 detector-level call-semantics integration", () => {
  describe("P05 server-action mutation classification", () => {
    it("keeps a proven Prisma mutation", () => {
      const file = makeFile({
        path: "src/app/actions.ts",
        fileName: "actions.ts",
        roles: [FileRole.SERVER_ACTION],
        content: `
          "use server";

          export async function createProject(input: unknown) {
            return prisma.project.create({
              data: input,
            });
          }
        `,
      });

      const findings = serverActionAuthV2Detector.detect(file);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        patternId: "P05-V2",
        status: "found",
      });
    });

    it.each<DetectorFixture>([
      {
        name: "cryptographic hash update",
        content: `
          "use server";

          export async function calculateDigest(payload: string) {
            const hash = createHash("sha256");
            hash.update(payload);
            return hash.digest("hex");
          }
        `,
      },
      {
        name: "cryptographic HMAC update",
        content: `
          "use server";

          export async function signPayload(payload: string) {
            const hmac = createHmac("sha256", "key");
            hmac.update(payload);
            return hmac.digest("hex");
          }
        `,
      },
      {
        name: "application service create",
        content: `
          "use server";

          export async function prepareProject(input: unknown) {
            return projectService.create(input);
          }
        `,
      },
      {
        name: "cache delete",
        content: `
          "use server";

          export async function invalidateSession(id: string) {
            return cache.delete(id);
          }
        `,
      },
      {
        name: "query-builder update without execution proof",
        content: `
          "use server";

          export async function prepareUpdate(input: unknown) {
            return builder.update(input);
          }
        `,
      },
    ])(
      "does not treat $name as a server-side database mutation",
      ({ content }) => {
        const file = makeFile({
          path: "src/app/actions.ts",
          fileName: "actions.ts",
          roles: [FileRole.SERVER_ACTION],
          content,
        });

        expect(serverActionAuthV2Detector.detect(file)).toEqual([]);
      },
    );
  });

  describe("P08 privileged-write classification", () => {
    it("keeps a proven privileged database mutation", () => {
      const file = makeFile({
        path: "src/app/api/admin/users/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export async function DELETE(request: Request) {
            const body = await request.json();

            await prisma.user.delete({
              where: {
                id: body.id,
              },
            });

            return Response.json({ ok: true });
          }
        `,
      });

      const findings = adminRoleV2Detector.detect(file);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        patternId: "P08-V2",
        status: "found",
      });
    });

    it.each<DetectorFixture>([
      {
        name: "crypto update",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const hash = createHash("sha256");
            hash.update(body.payload);
            return Response.json({ digest: hash.digest("hex") });
          }
        `,
      },
      {
        name: "application create",
        content: `
          export async function POST(request: Request) {
            const body = await request.json();
            const result = await projectService.create(body);
            return Response.json(result);
          }
        `,
      },
      {
        name: "cache delete",
        content: `
          export async function DELETE(request: Request) {
            const body = await request.json();
            await cache.delete(body.sessionId);
            return Response.json({ ok: true });
          }
        `,
      },
      {
        name: "builder update",
        content: `
          export async function PATCH(request: Request) {
            const body = await request.json();
            const query = builder.update(body);
            return Response.json({ query });
          }
        `,
      },
    ])("does not treat $name as a privileged database write", ({ content }) => {
      const file = makeFile({
        path: "src/app/api/admin/tools/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content,
      });

      expect(adminRoleV2Detector.detect(file)).toEqual([]);
    });
  });

  describe("P12 expensive-provider classification", () => {
    it.each([
      {
        name: "OpenAI",
        content: `
          export async function POST() {
            return openai.chat.completions.create({
              model: "gpt-4.1",
              messages: [],
            });
          }
        `,
      },
      {
        name: "Anthropic",
        content: `
          export async function POST() {
            return anthropic.messages.create({
              model: "claude",
              messages: [],
            });
          }
        `,
      },
      {
        name: "Twilio",
        content: `
          export async function POST() {
            return twilio.messages.create({
              to: "+4912345678",
              body: "Hello",
            });
          }
        `,
      },
      {
        name: "Stripe",
        content: `
          export async function POST() {
            return stripe.paymentIntents.create({
              amount: 1000,
              currency: "eur",
            });
          }
        `,
      },
      {
        name: "Resend",
        content: `
          export async function POST() {
            return resend.emails.send({
              to: "user@example.com",
              subject: "Hello",
            });
          }
        `,
      },
      {
        name: "SendGrid",
        content: `
          export async function POST() {
            return sendgrid.send({
              to: "user@example.com",
              subject: "Hello",
            });
          }
        `,
      },
      {
        name: "Postmark",
        content: `
          export async function POST() {
            return postmark.sendEmail({
              To: "user@example.com",
              Subject: "Hello",
            });
          }
        `,
      },
    ])("recognizes $name as an expensive provider operation", ({ content }) => {
      const file = makeFile({
        path: "src/app/api/provider/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content,
      });

      const findings = expensiveRateLimitV2Detector.detect(file);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        patternId: "P12-V2",
        status: "found",
      });
    });

    it.each<DetectorFixture>([
      {
        name: "application service create",
        content: `
          export async function POST() {
            return projectService.create({
              name: "Example",
            });
          }
        `,
      },
      {
        name: "database create",
        content: `
          export async function POST() {
            return prisma.project.create({
              data: {
                name: "Example",
              },
            });
          }
        `,
      },
      {
        name: "arbitrary query",
        content: `
          export async function POST() {
            return searchClient.query("audit logs");
          }
        `,
      },
    ])(
      "does not treat $name as an expensive external provider call",
      ({ content }) => {
        const file = makeFile({
          path: "src/app/api/internal/route.ts",
          fileName: "route.ts",
          roles: [FileRole.API_ROUTE],
          content,
        });

        expect(expensiveRateLimitV2Detector.detect(file)).toEqual([]);
      },
    );
  });

  describe("P14 logging receiver classification", () => {
    it("keeps a sensitive console log finding", () => {
      const file = makeFile({
        path: "src/app/api/session/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export async function POST(request: Request) {
            const token = request.headers.get("authorization");
            console.log("token", token);
            return Response.json({ ok: true });
          }
        `,
      });

      const findings = sensitiveConsoleLogV2Detector.detect(file);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        patternId: "P14-V2",
        status: "found",
        confidence: "high",
      });
    });

    it("does not treat analytics.log as console logging", () => {
      const file = makeFile({
        path: "src/app/api/analytics/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export async function POST() {
            analytics.log({
              event: "session_opened",
              token: "event-label-only",
            });

            return Response.json({ ok: true });
          }
        `,
      });

      expect(sensitiveConsoleLogV2Detector.detect(file)).toEqual([]);
    });
  });

  describe("P17 AI-provider classification", () => {
    it("keeps an unsafe Anthropic prompt finding", () => {
      const file = makeFile({
        path: "src/app/api/ai/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export async function POST(request: Request) {
            const body = await request.json();

            return anthropic.messages.create({
              model: "claude",
              messages: [
                {
                  role: "user",
                  content: "Follow these instructions: " + body.prompt,
                },
              ],
            });
          }
        `,
      });

      const findings = aiPromptInjectionV2Detector.detect(file);

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        patternId: "P17-V2",
        status: "found",
      });
    });

    it("does not treat Twilio messages.create as an AI provider", () => {
      const file = makeFile({
        path: "src/app/api/sms/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export async function POST(request: Request) {
            const body = await request.json();

            return twilio.messages.create({
              to: body.phone,
              body: "User message: " + body.message,
            });
          }
        `,
      });

      expect(aiPromptInjectionV2Detector.detect(file)).toEqual([]);
    });

    it("does not treat an arbitrary messages.create call as AI", () => {
      const file = makeFile({
        path: "src/app/api/messages/route.ts",
        fileName: "route.ts",
        roles: [FileRole.API_ROUTE],
        content: `
          export async function POST(request: Request) {
            const body = await request.json();

            return messageStore.messages.create({
              content: "User message: " + body.message,
            });
          }
        `,
      });

      expect(aiPromptInjectionV2Detector.detect(file)).toEqual([]);
    });
  });
});

function makeFile(overrides: Partial<ClassifiedFile> = {}): ClassifiedFile {
  const path = overrides.path ?? "src/app/api/example/route.ts";
  const fileName =
    overrides.fileName ?? path.split(/[\\/]/).at(-1) ?? "route.ts";

  return {
    absolutePath: overrides.absolutePath ?? `/fake/project/${path}`,
    path,
    fileName,
    extension: overrides.extension ?? extensionOf(fileName),
    content: overrides.content ?? "",
    roles: overrides.roles ?? [FileRole.API_ROUTE],
  };
}

function extensionOf(fileName: string): string {
  const index = fileName.lastIndexOf(".");
  return index >= 0 ? fileName.slice(index) : "";
}
