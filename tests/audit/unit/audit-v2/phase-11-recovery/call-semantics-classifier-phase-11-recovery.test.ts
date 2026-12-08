import { describe, expect, it } from "vitest";
import { Project, ScriptKind, SyntaxKind, type CallExpression } from "ts-morph";

import {
  classifyCallSemantics,
  type CallSemanticKind,
} from "@procli/audit/flow/call-semantics";

type ClassificationExpectation = {
  code: string;
  expectedKind: CallSemanticKind;
  expectedProvider?: string;
  expectedMethod?: string;
};

function classifyFirstCall(code: string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
      moduleResolution: 2,
      target: 99,
    },
  });

  const sourceFile = project.createSourceFile("src/example.ts", code, {
    overwrite: true,
    scriptKind: ScriptKind.TS,
  });

  const call = sourceFile.getDescendantsOfKind(SyntaxKind.CallExpression)[0] as
    | CallExpression
    | undefined;

  if (!call) {
    throw new Error(`Expected one call expression in fixture:\n${code}`);
  }

  return classifyCallSemantics(call);
}

function expectClassification(input: ClassificationExpectation): void {
  const result = classifyFirstCall(input.code);

  expect(result.kind).toBe(input.expectedKind);

  if (input.expectedProvider !== undefined) {
    expect(result.provider).toBe(input.expectedProvider);
  }

  if (input.expectedMethod !== undefined) {
    expect(result.methodName).toBe(input.expectedMethod);
  }
}

describe("Phase 11 shared call-semantics classifier", () => {
  describe("database writes", () => {
    it.each([
      {
        name: "Prisma create",
        code: `
          declare const prisma: any;
          prisma.user.create({ data: { email: "a@example.com" } });
        `,
        expectedKind: "database_write",
        expectedProvider: "prisma",
        expectedMethod: "create",
      },
      {
        name: "Prisma update",
        code: `
          declare const prisma: any;
          prisma.user.update({
            where: { id: "1" },
            data: { name: "Samir" },
          });
        `,
        expectedKind: "database_write",
        expectedProvider: "prisma",
        expectedMethod: "update",
      },
      {
        name: "Supabase insert chain",
        code: `
          declare const supabase: any;
          supabase.from("users").insert({ email: "a@example.com" });
        `,
        expectedKind: "database_write",
        expectedProvider: "supabase",
        expectedMethod: "insert",
      },
      {
        name: "database delete",
        code: `
          declare const db: any;
          db.project.delete({ where: { id: "1" } });
        `,
        expectedKind: "database_write",
        expectedProvider: "database",
        expectedMethod: "delete",
      },
    ])("$name", ({ name: _name, ...fixture }) => {
      expectClassification(fixture as ClassificationExpectation);
    });
  });

  describe("database reads and raw SQL", () => {
    it("classifies Prisma findUnique as a database read", () => {
      expectClassification({
        code: `
          declare const prisma: any;
          prisma.user.findUnique({ where: { id: "1" } });
        `,
        expectedKind: "database_read",
        expectedProvider: "prisma",
        expectedMethod: "findUnique",
      });
    });

    it("classifies parameterized node-postgres query as a database query", () => {
      expectClassification({
        code: `
          declare const pool: any;
          pool.query("select * from users where id = $1", ["1"]);
        `,
        expectedKind: "database_query",
        expectedProvider: "node-postgres",
        expectedMethod: "query",
      });
    });

    it("classifies Prisma queryRawUnsafe as unsafe raw SQL", () => {
      expectClassification({
        code: `
          declare const prisma: any;
          prisma.$queryRawUnsafe("select * from users");
        `,
        expectedKind: "raw_sql",
        expectedProvider: "prisma",
        expectedMethod: "$queryRawUnsafe",
      });
    });
  });

  describe("external provider calls", () => {
    it.each([
      ["generateText", "generateText({ prompt: input })"],
      ["generateObject", "generateObject({ prompt: input })"],
      ["streamText", "streamText({ prompt: input })"],
    ])(
      "classifies direct AI SDK helper %s as an AI call",
      (_label, expression) => {
        const classification = classifyFirstCall(`

          declare const input: string;

          ${expression};

        `);

        expect(classification).toMatchObject({
          kind: "ai_call",

          provider: "ai-sdk",
        });
      },
    );

    it.each([
      {
        name: "OpenAI create",
        code: `
          declare const openai: any;
          openai.chat.completions.create({
            model: "gpt-4.1",
            messages: [],
          });
        `,
        expectedKind: "ai_call",
        expectedProvider: "openai",
        expectedMethod: "create",
      },
      {
        name: "Anthropic create",
        code: `
          declare const anthropic: any;
          anthropic.messages.create({
            model: "claude",
            messages: [],
          });
        `,
        expectedKind: "ai_call",
        expectedProvider: "anthropic",
        expectedMethod: "create",
      },
      {
        name: "Stripe payment intent",
        code: `
          declare const stripe: any;
          stripe.paymentIntents.create({
            amount: 1000,
            currency: "usd",
          });
        `,
        expectedKind: "payment_call",
        expectedProvider: "stripe",
        expectedMethod: "create",
      },
      {
        name: "Resend email",
        code: `
          declare const resend: any;
          resend.emails.send({
            to: "user@example.com",
            subject: "Hello",
          });
        `,
        expectedKind: "email_call",
        expectedProvider: "resend",
        expectedMethod: "send",
      },
      {
        name: "Twilio SMS",
        code: `
          declare const twilio: any;
          twilio.messages.create({
            to: "+4912345678",
            body: "Hello",
          });
        `,
        expectedKind: "sms_call",
        expectedProvider: "twilio",
        expectedMethod: "create",
      },
    ])("$name", ({ name: _name, ...fixture }) => {
      expectClassification(fixture as ClassificationExpectation);
    });
  });

  describe("logging calls", () => {
    it("classifies console.log as logging", () => {
      expectClassification({
        code: `console.log("token");`,
        expectedKind: "log",
        expectedProvider: "console",
        expectedMethod: "log",
      });
    });

    it("classifies a known logger call as logging", () => {
      expectClassification({
        code: `
          declare const logger: any;
          logger.error("request failed");
        `,
        expectedKind: "log",
        expectedProvider: "logger",
        expectedMethod: "error",
      });
    });
  });

  describe("method-name collisions", () => {
    it("does not classify crypto hash update as a database write", () => {
      expectClassification({
        code: `
          declare const hash: any;
          hash.update("payload");
        `,
        expectedKind: "crypto_operation",
        expectedProvider: "crypto",
        expectedMethod: "update",
      });
    });

    it("does not classify HMAC update as a database write", () => {
      expectClassification({
        code: `
          declare const hmac: any;
          hmac.update("payload");
        `,
        expectedKind: "crypto_operation",
        expectedProvider: "crypto",
        expectedMethod: "update",
      });
    });

    it("does not classify query-builder update as a confirmed database write without execution", () => {
      expectClassification({
        code: `
          declare const builder: any;
          builder.update({ active: true });
        `,
        expectedKind: "builder_operation",
        expectedProvider: "unknown",
        expectedMethod: "update",
      });
    });

    it("does not classify an application service create method as a database write", () => {
      expectClassification({
        code: `
          declare const projectService: any;
          projectService.create({ name: "Example" });
        `,
        expectedKind: "application_call",
        expectedProvider: "unknown",
        expectedMethod: "create",
      });
    });

    it("does not classify a collection delete method as a database write", () => {
      expectClassification({
        code: `
          declare const cache: any;
          cache.delete("session");
        `,
        expectedKind: "application_call",
        expectedProvider: "unknown",
        expectedMethod: "delete",
      });
    });

    it("does not classify an arbitrary query method as a database query", () => {
      expectClassification({
        code: `
          declare const searchClient: any;
          searchClient.query("audit logs");
        `,
        expectedKind: "application_call",
        expectedProvider: "unknown",
        expectedMethod: "query",
      });
    });

    it("does not classify an arbitrary log method as console logging", () => {
      expectClassification({
        code: `
          declare const analytics: any;
          analytics.log({ event: "opened" });
        `,
        expectedKind: "application_call",
        expectedProvider: "unknown",
        expectedMethod: "log",
      });
    });
  });

  describe("structured evidence", () => {
    it("returns receiver, chain, method, confidence, and evidence", () => {
      const result = classifyFirstCall(`
        declare const stripe: any;
        stripe.paymentIntents.create({
          amount: 1000,
          currency: "usd",
        });
      `);

      expect(result).toMatchObject({
        kind: "payment_call",
        provider: "stripe",
        receiverName: "stripe",
        methodName: "create",
        confidence: "high",
      });

      expect(result.callChain).toEqual(["stripe", "paymentIntents", "create"]);

      expect(result.evidence.length).toBeGreaterThan(0);
    });
  });
});
