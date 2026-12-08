import { describe, expect, it } from "vitest";
import { Project, ScriptKind, SyntaxKind } from "ts-morph";
import { classifyCallSemantics } from "@procli/audit/flow/call-semantics";
import { analyzeTaint } from "@procli/audit/flow/taint-tracker";
import { analyzeControlFlow } from "@procli/audit/flow/control-flow";
function createSourceFile(code: string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
    },
  });
  return project.createSourceFile("src/example.ts", code, {
    overwrite: true,
    scriptKind: ScriptKind.TS,
  });
}
function classifyCalls(code: string) {
  const sourceFile = createSourceFile(code);
  return sourceFile
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .map((call) => classifyCallSemantics(call));
}
describe("Phase 11 shared call semantics flow integration", () => {
  describe("shared classifier reference behavior", () => {
    it("classifies a Prisma write as a database write", () => {
      const classifications = classifyCalls(`
        declare const prisma: any;
        async function save(body: { email: string }) {
          return prisma.user.create({
            data: {
              email: body.email,
            },
          });
        }
      `);
      expect(
        classifications.some(
          (classification) =>
            classification.kind === "database_write" &&
            classification.provider === "prisma",
        ),
      ).toBe(true);
    });
    it("does not classify crypto update as a database write", () => {
      const classifications = classifyCalls(`
        declare const hash: any;
        function digest(value: string) {
          return hash.update(value);
        }
      `);
      expect(
        classifications.some(
          (classification) => classification.kind === "crypto_operation",
        ),
      ).toBe(true);
      expect(
        classifications.some(
          (classification) => classification.kind === "database_write",
        ),
      ).toBe(false);
    });
    it("does not classify an application service create call as a database write", () => {
      const classifications = classifyCalls(`
        declare const projectService: any;
        async function createProject(input: { name: string }) {
          return projectService.create(input);
        }
      `);
      expect(
        classifications.some(
          (classification) => classification.kind === "application_call",
        ),
      ).toBe(true);
      expect(
        classifications.some(
          (classification) => classification.kind === "database_write",
        ),
      ).toBe(false);
    });
    it("distinguishes AI, email, SMS, and payment provider calls", () => {
      const classifications = classifyCalls(`
        declare const openai: any;
        declare const resend: any;
        declare const twilio: any;
        declare const stripe: any;
        async function run() {
          await openai.chat.completions.create({
            model: "gpt-4.1",
            messages: [],
          });
          await resend.emails.send({
            to: "user@example.com",
            subject: "Hello",
          });
          await twilio.messages.create({
            to: "+4912345678",
            body: "Hello",
          });
          await stripe.paymentIntents.create({
            amount: 1000,
            currency: "usd",
          });
        }
      `);
      expect(classifications.some((item) => item.kind === "ai_call")).toBe(
        true,
      );
      expect(classifications.some((item) => item.kind === "email_call")).toBe(
        true,
      );
      expect(classifications.some((item) => item.kind === "sms_call")).toBe(
        true,
      );
      expect(classifications.some((item) => item.kind === "payment_call")).toBe(
        true,
      );
    });
  });
  describe("current taint tracker behavior", () => {
    it("tracks request input into a real Prisma database write", () => {
      const sourceFile = createSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          await prisma.user.create({
            data: {
              email: body.email,
            },
          });
          return Response.json({ ok: true });
        }
      `);
      const result = analyzeTaint(sourceFile, { filePath: "src/example.ts" });
      expect(
        result.flows.some(
          (flow) =>
            flow.sink.kind === "database_write" &&
            flow.riskKind === "write_without_validation",
        ),
      ).toBe(true);
    });
    it("does not treat crypto update as a database write sink", () => {
      const sourceFile = createSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          hash.update(body.payload);
          return Response.json({ ok: true });
        }
      `);
      const result = analyzeTaint(sourceFile, { filePath: "src/example.ts" });
      expect(
        result.flows.some((flow) => flow.sink.kind === "database_write"),
      ).toBe(false);
    });
    it("does not treat projectService.create as a database write sink", () => {
      const sourceFile = createSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          await projectService.create({
            name: body.name,
          });
          return Response.json({ ok: true });
        }
      `);
      const result = analyzeTaint(sourceFile, { filePath: "src/example.ts" });
      expect(
        result.flows.some((flow) => flow.sink.kind === "database_write"),
      ).toBe(false);
    });
  });
  describe("current control-flow behavior", () => {
    it("recognizes OpenAI as an expensive AI operation", () => {
      const sourceFile = createSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          await openai.chat.completions.create({
            model: "gpt-4.1",
            messages: [
              {
                role: "user",
                content: body.prompt,
              },
            ],
          });
          return Response.json({ ok: true });
        }
      `);
      const result = analyzeControlFlow(sourceFile, {
        filePath: "src/example.ts",
      });
      expect(
        result.findings.some(
          (operation) => operation.riskyOperationKind === "ai_call",
        ),
      ).toBe(true);
    });
    it("does not classify Twilio messages.create as an AI operation", () => {
      const sourceFile = createSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          await twilio.messages.create({
            to: body.phone,
            body: body.message,
          });
          return Response.json({ ok: true });
        }
      `);
      const result = analyzeControlFlow(sourceFile, {
        filePath: "src/example.ts",
      });
      expect(
        result.findings.some(
          (operation) => operation.riskyOperationKind === "ai_call",
        ),
      ).toBe(false);
    });
    it("does not classify crypto update as a database write operation", () => {
      const sourceFile = createSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          hash.update(body.payload);
          return Response.json({ ok: true });
        }
      `);
      const result = analyzeControlFlow(sourceFile, {
        filePath: "src/example.ts",
      });
      expect(
        result.findings.some(
          (operation) => operation.riskyOperationKind === "database_write",
        ),
      ).toBe(false);
    });
  });
});
