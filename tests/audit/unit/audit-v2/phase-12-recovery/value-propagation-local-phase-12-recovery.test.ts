import { Project, ScriptKind } from "ts-morph";
import { describe, expect, it } from "vitest";

import { analyzeTaint } from "@procli/audit/flow/taint-tracker";

function analyze(content: string) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      allowJs: true,
      checkJs: false,
    },
  });

  const sourceFile = project.createSourceFile(
    "src/app/api/example/route.ts",
    content,
    {
      overwrite: true,
      scriptKind: ScriptKind.TS,
    },
  );

  return analyzeTaint(sourceFile, {
    filePath: "src/app/api/example/route.ts",
  });
}

function hasDatabaseWriteFlow(content: string): boolean {
  return analyze(content).flows.some(
    (flow) => flow.sink.kind === "database_write",
  );
}

function hasRoleDecisionFlow(content: string): boolean {
  return analyze(content).flows.some(
    (flow) =>
      flow.sink.kind === "admin_decision" ||
      flow.sink.kind === "role_or_plan_decision",
  );
}

describe("Phase 12 local value-propagation contracts", () => {
  describe("assignment and alias propagation", () => {
    it("tracks a request value through assignment after declaration", () => {
      expect(
        hasDatabaseWriteFlow(`
          export async function POST(request: Request) {
            const body = await request.json();

            let payload;
            payload = body;

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });

    it("tracks a request property through chained aliases", () => {
      expect(
        hasDatabaseWriteFlow(`
          export async function POST(request: Request) {
            const body = await request.json();

            const firstAlias = body.project;
            const secondAlias = firstAlias;
            const finalAlias = secondAlias;

            await prisma.project.create({
              data: finalAlias,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });

    it("does not create a flow from aliases of trusted server data", () => {
      expect(
        hasDatabaseWriteFlow(`
          export async function POST() {
            const storedProject = await prisma.project.findUnique({
              where: { id: "trusted-project" },
            });

            const firstAlias = storedProject;
            const secondAlias = firstAlias;

            await prisma.auditLog.create({
              data: secondAlias,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(false);
    });
  });

  describe("destructuring propagation", () => {
    it("tracks taint through array destructuring", () => {
      expect(
        hasDatabaseWriteFlow(`
          export async function POST(request: Request) {
            const body = await request.json();

            const [firstProject] = body.projects;

            await prisma.project.create({
              data: firstProject,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });

    it("tracks a nested property through renamed object destructuring", () => {
      expect(
        hasRoleDecisionFlow(`
          export async function POST(request: Request) {
            const body = await request.json();

            const {
              account: {
                role: requestedRole,
              },
            } = body;

            if (requestedRole === "admin") {
              await grantAccess();
            }

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });
  });

  describe("object construction propagation", () => {
    it("tracks taint through an object spread", () => {
      expect(
        hasDatabaseWriteFlow(`
          export async function POST(request: Request) {
            const body = await request.json();

            const payload = {
              ...body,
              createdAt: new Date(),
            };

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });

    it("tracks taint copied into a nested object property", () => {
      expect(
        hasDatabaseWriteFlow(`
          export async function POST(request: Request) {
            const body = await request.json();

            const payload = {
              metadata: {
                title: body.title,
              },
            };

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });
  });

  describe("local helper return propagation", () => {
    it("tracks request data returned from a local helper", () => {
      expect(
        hasDatabaseWriteFlow(`
          function buildPayload(input: any) {
            return {
              title: input.title,
              content: input.content,
            };
          }

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = buildPayload(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });

    it("tracks request data through multiple local wrappers", () => {
      expect(
        hasDatabaseWriteFlow(`
          function normalizeProject(input: any) {
            return input;
          }

          function prepareProject(input: any) {
            return normalizeProject(input);
          }

          function buildProject(input: any) {
            return prepareProject(input);
          }

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = buildProject(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(true);
    });

    it("does not taint a helper return that ignores its request argument", () => {
      expect(
        hasDatabaseWriteFlow(`
          function buildTrustedPayload(_input: any) {
            return {
              source: "server",
              approved: true,
            };
          }

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = buildTrustedPayload(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `),
      ).toBe(false);
    });
  });

  describe("structured propagation evidence", () => {
    it("records the source, intermediate aliases, and final sink", () => {
      const result = analyze(`
        export async function POST(request: Request) {
          const body = await request.json();

          const project = body.project;
          const payload = project;

          await prisma.project.create({
            data: payload,
          });

          return Response.json({ ok: true });
        }
      `);

      const flow = result.flows.find(
        (candidate) => candidate.sink.kind === "database_write",
      );

      expect(flow).toBeDefined();

      expect(flow?.source).toMatchObject({
        kind: "request_json",
        variableName: "body",
        filePath: "src/app/api/example/route.ts",
      });

      expect(flow?.propagations).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            toVariable: "project",
          }),
          expect.objectContaining({
            toVariable: "payload",
          }),
        ]),
      );

      expect(flow?.sink).toMatchObject({
        kind: "database_write",
        filePath: "src/app/api/example/route.ts",
      });
    });
  });
});
