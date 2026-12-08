import { describe, expect, it } from "vitest";

import { createAstProjectFromFiles } from "@procli/audit/ast/ast-project";
import { analyzeCrossFileTaint } from "@procli/audit/flow/cross-file/cross-file-taint";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

type CrossFileFixture = {
  name: string;
  serviceBody: string;
};

function makeFile(overrides: Partial<ClassifiedFile>): ClassifiedFile {
  const path = overrides.path ?? "src/app/api/example/route.ts";
  const fileName =
    overrides.fileName ?? path.split(/[\\/]/).at(-1) ?? "route.ts";

  return {
    absolutePath: overrides.absolutePath ?? `/repo/${path}`,
    path,
    fileName,
    extension:
      overrides.extension ?? (fileName.endsWith(".tsx") ? ".tsx" : ".ts"),
    content: overrides.content ?? "",
    roles: overrides.roles ?? [FileRole.API_ROUTE],
  };
}

function analyzeImportedService(serviceBody: string) {
  const routeFile = makeFile({
    path: "src/app/api/example/route.ts",
    content: `
      import { processInput } from "@/lib/example-service";

      export async function POST(request: Request) {
        const body = await request.json();

        await processInput(body);

        return Response.json({ ok: true });
      }
    `,
    roles: [FileRole.API_ROUTE],
  });

  const serviceFile = makeFile({
    path: "src/lib/example-service.ts",
    fileName: "example-service.ts",
    content: `
      export async function processInput(input: any) {
        ${serviceBody}
      }
    `,
    roles: [FileRole.SERVICE],
  });

  const astProject = createAstProjectFromFiles([routeFile, serviceFile]);

  return analyzeCrossFileTaint(astProject, "src/app/api/example/route.ts");
}

function databaseWriteFlows(serviceBody: string) {
  return analyzeImportedService(serviceBody).crossFileFlows.filter(
    (flow) => flow.sink.kind === "database_write",
  );
}

describe("Phase 11 cross-file call-semantics integration", () => {
  describe("confirmed database writes", () => {
    it("keeps a Prisma create call as a cross-file database write", () => {
      const flows = databaseWriteFlows(`
        return prisma.post.create({
          data: input,
        });
      `);

      expect(flows).toHaveLength(1);
      expect(flows[0]).toMatchObject({
        riskKind: "write_without_validation",
        severity: "high",
      });
      expect(flows[0]?.sink).toMatchObject({
        kind: "database_write",
        variableName: "input",
        filePath: "src/lib/example-service.ts",
      });
    });

    it("keeps a proven database update as a cross-file database write", () => {
      const flows = databaseWriteFlows(`
        return db.post.update({
          where: {
            id: input.id,
          },
          data: input,
        });
      `);

      expect(flows).toHaveLength(1);
    });

    it("keeps a Supabase insert chain as a cross-file database write", () => {
      const flows = databaseWriteFlows(`
        return supabase
          .from("posts")
          .insert(input);
      `);

      expect(flows).toHaveLength(1);
    });
  });

  describe("method-name collisions", () => {
    it.each<CrossFileFixture>([
      {
        name: "cryptographic hash update",
        serviceBody: `
          const hash = createHash("sha256");
          hash.update(input.payload);
          return hash.digest("hex");
        `,
      },
      {
        name: "cryptographic HMAC update",
        serviceBody: `
          const hmac = createHmac("sha256", "secret");
          hmac.update(input.payload);
          return hmac.digest("hex");
        `,
      },
      {
        name: "application service create",
        serviceBody: `
          return projectService.create(input);
        `,
      },
      {
        name: "cache delete",
        serviceBody: `
          return cache.delete(input.sessionId);
        `,
      },
      {
        name: "query-builder update without execution proof",
        serviceBody: `
          return builder.update(input);
        `,
      },
    ])(
      "does not classify $name as a cross-file database write",
      ({ serviceBody }) => {
        expect(databaseWriteFlows(serviceBody)).toEqual([]);
      },
    );
  });

  describe("external-provider create collisions", () => {
    it.each<CrossFileFixture>([
      {
        name: "OpenAI completion",
        serviceBody: `
          return openai.chat.completions.create({
            model: "gpt-4.1",
            messages: [
              {
                role: "user",
                content: input.prompt,
              },
            ],
          });
        `,
      },
      {
        name: "Anthropic message",
        serviceBody: `
          return anthropic.messages.create({
            model: "claude",
            messages: [
              {
                role: "user",
                content: input.prompt,
              },
            ],
          });
        `,
      },
      {
        name: "Twilio message",
        serviceBody: `
          return twilio.messages.create({
            to: input.phone,
            body: input.message,
          });
        `,
      },
      {
        name: "Stripe payment intent",
        serviceBody: `
          return stripe.paymentIntents.create({
            amount: input.amount,
            currency: "usd",
          });
        `,
      },
      {
        name: "Resend email",
        serviceBody: `
          return resend.emails.send({
            to: input.email,
            subject: "Hello",
            html: input.html,
          });
        `,
      },
    ])(
      "does not classify $name as a cross-file database write",
      ({ serviceBody }) => {
        expect(databaseWriteFlows(serviceBody)).toEqual([]);
      },
    );
  });

  describe("taint preservation", () => {
    it("continues carrying request input into a real imported database write", () => {
      const result = analyzeImportedService(`
        return prisma.post.create({
          data: {
            title: input.title,
            content: input.content,
          },
        });
      `);

      expect(result.local.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "request_json",
            variableName: "body",
          }),
        ]),
      );

      expect(result.crossFileFlows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            riskKind: "write_without_validation",
            sink: expect.objectContaining({
              kind: "database_write",
              variableName: "input",
              filePath: "src/lib/example-service.ts",
            }),
          }),
        ]),
      );

      expect(result.crossFileFlows[0]?.crossFileHops).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            fromFilePath: "src/app/api/example/route.ts",
            toFilePath: "src/lib/example-service.ts",
            importedName: "processInput",
            exportedName: "processInput",
          }),
        ]),
      );
    });

    it("does not create a database-write flow when the imported call is not a database operation", () => {
      const result = analyzeImportedService(`
        return projectService.create({
          name: input.name,
        });
      `);

      expect(result.local.sources).toHaveLength(1);
      expect(
        result.crossFileFlows.some(
          (flow) => flow.sink.kind === "database_write",
        ),
      ).toBe(false);
    });
  });
});
