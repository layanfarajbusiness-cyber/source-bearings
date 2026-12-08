import { Project, ScriptKind } from "ts-morph";
import { describe, expect, test } from "vitest";
import { analyzeTaint } from "@procli/audit/flow/taint-tracker";

describe("audit-v2 taint tracker", () => {
  test("tracks request.json body property into admin decision", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const input = await request.json();
        const requestedRole = input.role;

        if (requestedRole === "admin") {
          await deleteUser(input.userId);
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/users/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      kind: "request_json",
      variableName: "input",
      line: 3,
    });

    expect(result.propagations).toHaveLength(1);
    expect(result.propagations[0]).toMatchObject({
      fromVariable: "input.role",
      toVariable: "requestedRole",
      propertyPath: ["role"],
      line: 4,
    });

    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "admin_decision",
      variableName: "requestedRole",
      propertyPath: [],
      line: 6,
    });

    expect(result.flows).toHaveLength(1);
    expect(result.flows[0]).toMatchObject({
      riskKind: "client_trusted_role",
      severity: "critical",
      confidence: "high",
    });
    expect(result.flows[0]?.explanation).toContain("access decision");
  });

  test("tracks direct body.role admin decision", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const body = await request.json();

        if (body.role === "admin") {
          await deleteUser(body.userId);
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/admin/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "admin_decision",
      variableName: "body",
      propertyPath: ["role"],
      line: 5,
    });

    expect(result.flows[0]).toMatchObject({
      riskKind: "client_trusted_role",
      severity: "critical",
    });
  });

  test("tracks body.plan into role or plan decision", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const body = await request.json();

        if (body.plan === "pro") {
          await activatePro(body.userId);
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/billing/route.ts",
    });

    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "role_or_plan_decision",
      variableName: "body",
      propertyPath: ["plan"],
    });

    expect(result.flows[0]).toMatchObject({
      riskKind: "client_trusted_role",
      severity: "critical",
    });
  });

  test("tracks req.body source into admin decision", () => {
    const sourceFile = makeSourceFile(`
      export default async function handler(req: any, res: any) {
        const body = req.body;

        if (body.role === "admin") {
          await exportData();
        }

        res.status(200).json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/pages/api/admin.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      kind: "req_body",
      variableName: "body",
      line: 3,
    });

    expect(result.sinks).toHaveLength(1);
    expect(result.flows[0]).toMatchObject({
      riskKind: "client_trusted_role",
      severity: "critical",
    });
  });

  test("tracks route params into database read sink", () => {
    const sourceFile = makeSourceFile(`
      export async function GET(
        request: Request,
        { params }: { params: { id: string } }
      ) {
        const postId = params.id;

        const post = await db.post.findUnique({
          where: { id: postId },
        });

        return Response.json(post);
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/posts/[id]/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      kind: "route_params",
      variableName: "postId",
      propertyPath: [],
    });

    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "database_read",
      variableName: "postId",
      propertyPath: [],
    });

    expect(result.flows[0]).toMatchObject({
      riskKind: "idor",
      severity: "warning",
    });
  });

  test("tracks searchParams.get into role decision", () => {
    const sourceFile = makeSourceFile(`
      export async function GET(request: Request) {
        const searchParams = new URL(request.url).searchParams;
        const role = searchParams.get("role");

        if (role === "admin") {
          await exportData();
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/export/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      kind: "search_params",
      variableName: "role",
      line: 4,
    });

    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "admin_decision",
      variableName: "role",
    });
  });

  test("tracks formData.get into plan decision", () => {
    const sourceFile = makeSourceFile(`
      "use server";

      export async function updatePlan(formData: FormData) {
        const plan = formData.get("plan");

        if (plan === "premium") {
          await activatePremium();
        }

        return true;
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/actions.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      kind: "form_data",
      variableName: "plan",
    });

    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "role_or_plan_decision",
      variableName: "plan",
    });
  });

  test("tracks request header into payment sink", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const authorization = request.headers.get("authorization");

        await stripe.paymentIntents.create({
          metadata: {
            authorization,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/payment/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({
      kind: "headers",
      variableName: "authorization",
    });

    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "payment_action",
      variableName: "authorization",
    });

    expect(result.flows[0]).toMatchObject({
      riskKind: "expensive_action_abuse",
      severity: "critical",
    });
  });

  test("tracks object literal taint into database write", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const body = await request.json();

        await db.post.create({
          data: {
            title: body.title,
            content: body.content,
          },
        });

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/posts/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "database_write",
      variableName: "body",
      propertyPath: ["title"],
    });

    expect(result.flows[0]).toMatchObject({
      riskKind: "write_without_validation",
      severity: "high",
    });
  });

  test("tracks template expression taint into AI prompt", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const body = await request.json();

        const result = await openai.chat.completions.create({
          messages: [
            {
              role: "user",
              content: \`Answer this: \${body.message}\`,
            },
          ],
        });

        return Response.json(result);
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/ai/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "ai_prompt",
      variableName: "body",
      propertyPath: ["message"],
    });

    expect(result.flows[0]).toMatchObject({
      riskKind: "prompt_injection",
      severity: "warning",
    });
  });

  test("tracks destructured request body properties", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const body = await request.json();
        const { role, userId } = body;

        if (role === "admin") {
          await deleteUser(userId);
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/users/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.propagations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromVariable: "body.role",
          toVariable: "role",
          propertyPath: ["role"],
        }),
        expect.objectContaining({
          fromVariable: "body.userId",
          toVariable: "userId",
          propertyPath: ["userId"],
        }),
      ]),
    );

    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "admin_decision",
      variableName: "role",
    });
  });

  test("tracks tainted value through multiple assignments", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const input = await request.json();
        const requestedRole = input.role;
        const finalRole = requestedRole;

        if (finalRole === "admin") {
          await exportData();
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/admin/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.propagations).toHaveLength(2);
    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      variableName: "finalRole",
    });

    expect(result.flows[0]?.propagations).toHaveLength(2);
  });

  test("does not create flow when no user input source exists", () => {
    const sourceFile = makeSourceFile(`
      export async function GET() {
        const role = "admin";

        if (role === "admin") {
          await exportData();
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/admin/route.ts",
    });

    expect(result.sources).toEqual([]);
    expect(result.propagations).toEqual([]);
    expect(result.sinks).toEqual([]);
    expect(result.flows).toEqual([]);
  });

  test("does not treat unrelated request body field as admin decision unless used in role-like condition", () => {
    const sourceFile = makeSourceFile(`
      export async function POST(request: Request) {
        const body = await request.json();

        if (body.title) {
          await db.post.create({
            data: {
              title: body.title,
            },
          });
        }

        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/posts/route.ts",
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sinks).toHaveLength(1);
    expect(result.sinks[0]).toMatchObject({
      kind: "database_write",
    });
    expect(result.flows[0]).toMatchObject({
      riskKind: "write_without_validation",
    });
  });

  test("returns empty result for clean file", () => {
    const sourceFile = makeSourceFile(`
      export async function GET() {
        return Response.json({ ok: true });
      }
    `);

    const result = analyzeTaint(sourceFile, {
      filePath: "src/app/api/health/route.ts",
    });

    expect(result).toMatchObject({
      filePath: "src/app/api/health/route.ts",
      sources: [],
      propagations: [],
      sinks: [],
      flows: [],
    });
  });
});

function makeSourceFile(content: string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      jsx: 4,
    },
  });

  return project.createSourceFile(
    "/virtual/project/src/app/api/test/route.ts",
    content,
    {
      overwrite: true,
      scriptKind: ScriptKind.TS,
    },
  );
}