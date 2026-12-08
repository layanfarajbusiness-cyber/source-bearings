import { Project, ScriptKind } from "ts-morph";
import { describe, expect, test } from "vitest";
import {
  analyzeAuthModel,
  collectAuthGuards,
  collectAuthSignals,
  getStrongestGuard,
  hasAuthBeforeLine,
  hasStrongAuthGuard,
  inferAuthProvider,
} from "@procli/audit/security-model/auth-model";
import {
  analyzeValidationModel,
  collectValidationGuards,
  collectValidationSignals,
  getStrongestValidation,
  hasStrongValidationBeforeLine,
  hasValidationBeforeLine,
  inferValidationTarget,
} from "@procli/audit/security-model/validation-model";
import {
  analyzeOwnershipModel,
  collectObjectAccessSignals,
  collectOwnershipSignals,
  hasOwnershipScopeBeforeLine,
  hasOwnershipScopeInText,
  inferOwnershipKinds,
  inferOwnershipRisks,
  usesRequestControlledIdValue,
} from "@procli/audit/security-model/ownership-model";

describe("audit-v2 security models", () => {
  describe("auth model", () => {
    test("infers Clerk provider from server import", () => {
      const sourceFile = makeSourceFile(`
        import { auth } from "@clerk/nextjs/server";

        export async function GET() {
          const { userId } = auth();

          if (!userId) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeAuthModel(sourceFile, {
        filePath: "src/app/api/private/route.ts",
      });

      expect(result).toMatchObject({
        provider: "clerk",
        hasAuthSignal: true,
        hasStrongGuard: true,
        strongestGuard: "strong",
      });

      expect(result.signals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "auth_call",
            provider: "clerk",
            line: 4,
            confidence: "medium",
          }),
        ]),
      );

      expect(result.guards).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            strength: "strong",
            line: 6,
            confidence: "high",
          }),
        ]),
      );
    });

    test("infers NextAuth provider from getServerSession import", () => {
      const sourceFile = makeSourceFile(`
        import { getServerSession } from "next-auth";

        export async function GET() {
          const session = await getServerSession();

          if (!session?.user) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeAuthModel(sourceFile, {
        filePath: "src/app/api/account/route.ts",
      });

      expect(result.provider).toBe("next_auth");
      expect(result.signals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "session_call",
            provider: "next_auth",
          }),
        ]),
      );
      expect(result.hasStrongGuard).toBe(true);
    });

    test("infers Supabase provider from auth.getUser call", () => {
      const sourceFile = makeSourceFile(`
        export async function GET() {
          const {
            data: { user },
          } = await supabase.auth.getUser();

          if (!user) {
            return Response.json({ error: "Unauthorized" }, { status: 401 });
          }

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeAuthModel(sourceFile, {
        filePath: "src/app/api/account/route.ts",
      });

      expect(result.provider).toBe("supabase");
      expect(result.signals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "supabase_get_user_call",
            provider: "supabase",
            confidence: "high",
          }),
        ]),
      );
      expect(result.hasStrongGuard).toBe(true);
    });

    test("infers custom auth provider from requireAuth", () => {
      const sourceFile = makeSourceFile(`
        export async function POST() {
          const user = await requireAuth();

          return Response.json({ user });
        }
      `);

      const result = analyzeAuthModel(sourceFile, {
        filePath: "src/app/api/private/route.ts",
      });

      expect(result.provider).toBe("custom");
      expect(result.hasStrongGuard).toBe(true);
      expect(result.guards[0]).toMatchObject({
        strength: "strong",
      });
    });

    test("detects auth before risky line", () => {
      const sourceFile = makeSourceFile(`
        export async function POST() {
          const user = await requireAuth();

          await db.post.create({
            data: { title: "Hello" },
          });

          return Response.json({ ok: true });
        }
      `);

      expect(hasAuthBeforeLine(sourceFile, 5)).toBe(true);
      expect(hasAuthBeforeLine(sourceFile, 2)).toBe(false);
    });

    test("returns strongest auth guard", () => {
      const sourceFile = makeSourceFile(`
        export async function GET() {
          const session = await getServerSession();

          if (session) {
            return Response.json({ ok: true });
          }

          return Response.json({ error: "Unauthorized" }, { status: 401 });
        }
      `);

      const guards = collectAuthGuards(sourceFile);

      expect(getStrongestGuard(guards)).toBe("none");
      expect(hasStrongAuthGuard(sourceFile)).toBe(false);
    });

    test("collects middleware matcher signal", () => {
      const sourceFile = makeSourceFile(`
        export const config = {
          matcher: ["/dashboard/:path*"],
        };
      `);

      const signals = collectAuthSignals(sourceFile);

      expect(signals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "middleware_matcher",
            confidence: "medium",
          }),
        ]),
      );
    });

    test("returns unknown provider when no auth signal exists", () => {
      const sourceFile = makeSourceFile(`
        export async function GET() {
          return Response.json({ ok: true });
        }
      `);

      expect(inferAuthProvider(sourceFile)).toBe("unknown");

      const result = analyzeAuthModel(sourceFile, {
        filePath: "src/app/api/public/route.ts",
      });

      expect(result).toMatchObject({
        provider: "unknown",
        hasAuthSignal: false,
        hasStrongGuard: false,
        strongestGuard: "none",
      });
    });
  });

  describe("validation model", () => {
    test("detects strong Zod safeParse validation", () => {
      const sourceFile = makeSourceFile(`
        import { z } from "zod";

        const schema = z.object({
          title: z.string(),
        });

        export async function POST(request: Request) {
          const body = await request.json();
          const parsed = schema.safeParse(body);

          if (!parsed.success) {
            return Response.json({ error: "Invalid input" }, { status: 400 });
          }

          await db.post.create({
            data: parsed.data,
          });

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeValidationModel(sourceFile, {
        filePath: "src/app/api/posts/route.ts",
      });

      expect(result.hasValidationSignal).toBe(true);
      expect(result.hasStrongValidation).toBe(true);
      expect(result.strongestValidation).toBe("strong");

      expect(result.signals).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: "schema_safe_parse",
            target: "request_body",
            confidence: "high",
          }),
        ]),
      );

      expect(
        hasStrongValidationBeforeLine(sourceFile, 15, "request_body"),
      ).toBe(true);
    });

    test("detects parse validation as strong", () => {
      const sourceFile = makeSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          const input = inputSchema.parse(body);

          await db.post.create({
            data: input,
          });

          return Response.json({ ok: true });
        }
      `);

      const guards = collectValidationGuards(sourceFile);

      expect(guards).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            strength: "strong",
            target: "request_body",
          }),
        ]),
      );
    });

    test("detects custom validation as medium strength", () => {
      const sourceFile = makeSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          const input = validateInput(body);

          await db.post.create({
            data: input,
          });

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeValidationModel(sourceFile, {
        filePath: "src/app/api/posts/route.ts",
      });

      expect(result.strongestValidation).toBe("medium");
      expect(result.guards[0]).toMatchObject({
        strength: "medium",
      });
    });

    test("treats schema definition without parse as weak", () => {
      const sourceFile = makeSourceFile(`
        import { z } from "zod";

        const schema = z.object({
          title: z.string(),
        });

        export async function POST(request: Request) {
          const body = await request.json();

          await db.post.create({
            data: body,
          });

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeValidationModel(sourceFile, {
        filePath: "src/app/api/posts/route.ts",
      });

      expect(result.hasValidationSignal).toBe(true);
      expect(result.hasStrongValidation).toBe(false);
      expect(result.strongestValidation).toBe("weak");
    });

    test("detects upload validation as strong when type and size checks exist", () => {
      const sourceFile = makeSourceFile(`
        export async function POST(request: Request) {
          const formData = await request.formData();
          const file = formData.get("file") as File;

          if (!["image/jpeg", "image/png"].includes(file.type)) {
            return Response.json({ error: "Invalid type" }, { status: 400 });
          }

          if (file.size > 5 * 1024 * 1024) {
            return Response.json({ error: "Too large" }, { status: 400 });
          }

          await uploadFile(file);

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeValidationModel(sourceFile, {
        filePath: "src/app/api/upload/route.ts",
      });

      expect(result.strongestValidation).toBe("strong");
      expect(result.guards).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            target: "file_upload",
            strength: "strong",
          }),
        ]),
      );
    });

    test("detects only file size validation as medium", () => {
      const sourceFile = makeSourceFile(`
        export async function POST(request: Request) {
          const formData = await request.formData();
          const file = formData.get("file") as File;

          if (file.size > 5 * 1024 * 1024) {
            return Response.json({ error: "Too large" }, { status: 400 });
          }

          await uploadFile(file);

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeValidationModel(sourceFile, {
        filePath: "src/app/api/upload/route.ts",
      });

      expect(result.strongestValidation).toBe("medium");
      expect(result.hasStrongValidation).toBe(false);
    });

    test("detects validation before line", () => {
      const sourceFile = makeSourceFile(`
        export async function POST(request: Request) {
          const body = await request.json();
          const parsed = schema.safeParse(body);

          await db.post.create({
            data: parsed.data,
          });

          return Response.json({ ok: true });
        }
      `);

      expect(hasValidationBeforeLine(sourceFile, 6, "request_body")).toBe(true);
      expect(hasValidationBeforeLine(sourceFile, 2, "request_body")).toBe(
        false,
      );
    });

    test("infers validation targets", () => {
      expect(inferValidationTarget("schema.safeParse(body)")).toBe(
        "request_body",
      );
      expect(inferValidationTarget("formData.get('title')")).toBe("form_data");
      expect(inferValidationTarget("searchParams.get('q')")).toBe(
        "query_params",
      );
      expect(inferValidationTarget("params.id")).toBe("route_params");
      expect(inferValidationTarget("file.size > maxFileSize")).toBe(
        "file_upload",
      );
      expect(inferValidationTarget("value")).toBe("unknown");
    });

    test("returns no validation for clean file", () => {
      const sourceFile = makeSourceFile(`
        export async function GET() {
          return Response.json({ ok: true });
        }
      `);

      const result = analyzeValidationModel(sourceFile, {
        filePath: "src/app/api/health/route.ts",
      });

      expect(result).toMatchObject({
        signals: [],
        guards: [],
        hasValidationSignal: false,
        hasStrongValidation: false,
        strongestValidation: "none",
      });
    });
  });

  describe("ownership model", () => {
    test("detects direct object lookup with request params id and no ownership scope", () => {
      const sourceFile = makeSourceFile(`
        export async function GET(
          request: Request,
          { params }: { params: { id: string } }
        ) {
          const post = await db.post.findUnique({
            where: {
              id: params.id,
            },
          });

          return Response.json(post);
        }
      `);

      const result = analyzeOwnershipModel(sourceFile, {
        filePath: "src/app/api/posts/[id]/route.ts",
      });

      expect(result.objectAccessSignals).toHaveLength(1);
      expect(result.risks).toHaveLength(1);
      expect(result.risks[0]).toMatchObject({
        kind: "direct_object_lookup",
        severity: "high",
        confidence: "high",
      });
    });

    test("does not flag lookup scoped by userId", () => {
      const sourceFile = makeSourceFile(`
        export async function GET(
          request: Request,
          { params }: { params: { id: string } }
        ) {
          const { userId } = auth();

          const post = await db.post.findFirst({
            where: {
              id: params.id,
              userId,
            },
          });

          return Response.json(post);
        }
      `);

      const result = analyzeOwnershipModel(sourceFile, {
        filePath: "src/app/api/posts/[id]/route.ts",
      });

      expect(result.hasOwnershipSignal).toBe(true);
      expect(result.objectAccessSignals[0]).toMatchObject({
        usesRequestControlledId: true,
        hasOwnershipScope: true,
      });
      expect(result.risks).toEqual([]);
    });

    test("detects critical risk for update by request id without owner scope", () => {
      const sourceFile = makeSourceFile(`
        export async function PATCH(
          request: Request,
          { params }: { params: { id: string } }
        ) {
          const body = await request.json();

          await db.post.update({
            where: {
              id: params.id,
            },
            data: body,
          });

          return Response.json({ ok: true });
        }
      `);

      const result = analyzeOwnershipModel(sourceFile, {
        filePath: "src/app/api/posts/[id]/route.ts",
      });

      expect(result.risks).toHaveLength(1);
      expect(result.risks[0]).toMatchObject({
        kind: "request_id_without_owner_scope",
        severity: "critical",
        confidence: "high",
      });
    });

    test("detects Supabase query without owner scope", () => {
      const sourceFile = makeSourceFile(`
        export async function GET(
          request: Request,
          { params }: { params: { id: string } }
        ) {
          const { data } = await supabase
            .from("posts")
            .select("*")
            .eq("id", params.id)
            .single();

          return Response.json(data);
        }
      `);

      const result = analyzeOwnershipModel(sourceFile, {
        filePath: "src/app/api/posts/[id]/route.ts",
      });

      expect(result.risks.length).toBeGreaterThanOrEqual(1);
      expect(result.risks[0]?.severity).toBe("high");
    });

    test("does not flag Supabase query with ownership filter", () => {
      const sourceFile = makeSourceFile(`
        export async function GET(
          request: Request,
          { params }: { params: { id: string } }
        ) {
          const { userId } = auth();

          const { data } = await supabase
            .from("posts")
            .select("*")
            .eq("id", params.id)
            .eq("user_id", userId)
            .single();

          return Response.json(data);
        }
      `);

      const result = analyzeOwnershipModel(sourceFile, {
        filePath: "src/app/api/posts/[id]/route.ts",
      });

      expect(result.hasOwnershipSignal).toBe(true);
      expect(result.risks).toEqual([]);
    });

    test("collects ownership signals", () => {
      const sourceFile = makeSourceFile(`
        export async function GET() {
          const { userId, orgId } = auth();

          const records = await db.record.findMany({
            where: {
              userId,
              organizationId: orgId,
            },
          });

          return Response.json(records);
        }
      `);

      const signals = collectOwnershipSignals(sourceFile);

      expect(signals.map((signal) => signal.kind)).toEqual(
        expect.arrayContaining(["user_id", "organization_id"]),
      );
    });

    test("detects ownership scope before line", () => {
      const sourceFile = makeSourceFile(`
        export async function GET() {
          const { userId } = auth();

          const post = await db.post.findFirst({
            where: {
              userId,
            },
          });

          return Response.json(post);
        }
      `);

      expect(hasOwnershipScopeBeforeLine(sourceFile, 5)).toBe(true);
      expect(hasOwnershipScopeBeforeLine(sourceFile, 2)).toBe(false);
    });

    test("detects request-controlled IDs", () => {
      expect(usesRequestControlledIdValue("where: { id: params.id }")).toBe(
        true,
      );
      expect(usesRequestControlledIdValue("where: { id: body.postId }")).toBe(
        true,
      );
      expect(
        usesRequestControlledIdValue("where: { id: searchParams.get('id') }"),
      ).toBe(true);
      expect(usesRequestControlledIdValue("where: { id: postId }")).toBe(false);
    });

    test("detects ownership kinds from text", () => {
      expect(inferOwnershipKinds("where: { userId, tenantId }")).toEqual([
        "user_id",
        "tenant_id",
      ]);

      expect(inferOwnershipKinds("where: { organization_id: orgId }")).toEqual([
        "organization_id",
      ]);

      expect(hasOwnershipScopeInText("where: { ownerId }")).toBe(true);
      expect(hasOwnershipScopeInText("where: { id }")).toBe(false);
    });

    test("infers ownership risks from object access signals", () => {
      const risks = inferOwnershipRisks([
        {
          line: 10,
          text: "db.post.findUnique({ where: { id: params.id } })",
          callName: "db.post.findUnique",
          usesRequestControlledId: true,
          hasOwnershipScope: false,
          ownershipKinds: [],
          confidence: "high",
        },
      ]);

      expect(risks).toHaveLength(1);
      expect(risks[0]).toMatchObject({
        kind: "direct_object_lookup",
        severity: "high",
      });
    });

    test("returns no ownership risks for clean file", () => {
      const sourceFile = makeSourceFile(`
        export async function GET() {
          const posts = await db.post.findMany();

          return Response.json(posts);
        }
      `);

      const result = analyzeOwnershipModel(sourceFile, {
        filePath: "src/app/api/posts/route.ts",
      });

      expect(result.risks).toEqual([]);
      expect(result.hasHighConfidenceRisk).toBe(false);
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
    content.trim(),
    {
      overwrite: true,
      scriptKind: ScriptKind.TS,
    },
  );
}
