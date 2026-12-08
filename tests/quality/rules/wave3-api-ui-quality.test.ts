import { describe, expect, test } from "vitest";
import type { Finding } from "@procli/quality/findings/finding.types";
import { detectApiClientUsageSignals } from "@procli/quality/rules/shared/detectors/api-client-usage-detector";
import { detectApiErrorShapeSignals } from "@procli/quality/rules/shared/detectors/api-error-shape-detector";
import { detectApiResponseShapeSignals } from "@procli/quality/rules/shared/detectors/api-response-shape-detector";
import { detectDataTransformationSignals } from "@procli/quality/rules/shared/detectors/data-transformation-detector";
import { detectUiAsyncStateSignals } from "@procli/quality/rules/shared/detectors/ui-async-state-detector";
import { detectValidationBoundarySignals } from "@procli/quality/rules/shared/detectors/validation-boundary-detector";
import { d003ApiResponseNotNormalized } from "@procli/quality/rules/api/d003-api-response-not-normalized";
import { d007MissingSchemaValidation } from "@procli/quality/rules/api/d007-missing-schema-validation";
import { d009InconsistentApiResponseShape } from "@procli/quality/rules/api/d009-inconsistent-api-response-shape";
import { d012RepeatedApiClientLogic } from "@procli/quality/rules/api/d012-repeated-api-client-logic";
import { d013DuplicatedDataTransformation } from "@procli/quality/rules/api/d013-duplicated-data-transformation";
import { d014InconsistentApiErrorHandling } from "@procli/quality/rules/api/d014-inconsistent-api-error-handling";
import { d015UnclearApiResult } from "@procli/quality/rules/api/d015-unclear-api-result";
import { b007MissingLoadingState } from "@procli/quality/rules/ui/b007-missing-loading-state";
import { b008MissingErrorState } from "@procli/quality/rules/ui/b008-missing-error-state";
import { b014RepeatedJsxBlocks } from "@procli/quality/rules/ui/b014-repeated-jsx-blocks";
import { b017LayoutAndBusinessBehaviorMixed } from "@procli/quality/rules/ui/b017-layout-and-business-behavior-mixed";
import { b018RepeatedPropPatterns } from "@procli/quality/rules/ui/b018-repeated-prop-patterns";

describe("Wave 3 API/data and UI async detection quality", () => {
  test("shared API/data detectors produce positive and good-pattern signals", () => {
    expect(detectApiResponseShapeSignals("return response.json();").positiveSignals.map((signal) => signal.id))
      .toContain("raw_response_passthrough");
    expect(detectApiResponseShapeSignals("type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };").negativeSignals.length)
      .toBeGreaterThan(0);

    expect(detectApiErrorShapeSignals("catch (error) { return { message: String(error) }; }").positiveSignals.length)
      .toBeGreaterThan(0);
    expect(detectApiErrorShapeSignals("return errorResponse(toApiError(error));").negativeSignals.length)
      .toBeGreaterThan(0);

    expect(detectApiClientUsageSignals("const response = await fetch(url, { headers: { Accept: 'json' } });").positiveSignals.length)
      .toBeGreaterThan(0);
    expect(detectDataTransformationSignals("items.map((item) => ({ id: item.id, createdAt: new Date(item.createdAt) }))").positiveSignals.length)
      .toBeGreaterThan(0);
    expect(detectValidationBoundarySignals("const body = await request.json(); await createUser(body.email);").positiveSignals.length)
      .toBeGreaterThan(0);
    expect(detectUiAsyncStateSignals("const { data, isLoading, error } = useQuery(); return isLoading ? <Skeleton /> : <ErrorState error={error} />;").negativeSignals.length)
      .toBeGreaterThanOrEqual(2);
  });

  test("D-003 reports raw API pass-through with pipeline metadata and good normalized response stays silent", () => {
    const bad = d003ApiResponseNotNormalized.detect(context(parsedFile(
      "src/app/api/users/route.ts",
      `
        export async function GET() {
          const response = await fetch("https://example.com/users");
          return response.json();
        }
      `,
    )));

    expect(first(bad, "D-003")).toMatchObject({
      ruleId: "D-003",
      visibility: "visible",
      evidenceStrength: "strong",
    });
    expect(first(bad, "D-003")?.detectionScore).toBeGreaterThanOrEqual(80);

    const good = d003ApiResponseNotNormalized.detect(context(parsedFile(
      "src/app/api/users/route.ts",
      `
        type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: ApiError };
        export async function GET(): Promise<ApiResponse<UserDto[]>> {
          return successResponse(users.map(toUserDto));
        }
      `,
    )));

    expect(good.filter((finding) => finding.visibility !== "shadow")).toHaveLength(0);
  });

  test("D-007 detects unvalidated boundary as quality-only wording and suppresses schema validation", () => {
    const bad = d007MissingSchemaValidation.detect(context(parsedFile(
      "src/app/api/users/route.ts",
      `
        export async function POST(request: Request) {
          const body = await request.json();
          return Response.json({ ok: true, data: await createUser(body.email) });
        }
      `,
    )));
    const finding = first(bad, "D-007");

    expect(finding).toBeDefined();
    expect(JSON.stringify(finding).toLowerCase()).not.toMatch(/vulnerability|exploit|attack|security scanner/);
    expect(finding?.visibility).toBe("visible");
    expect(finding?.evidenceStrength).toBe("strong");

    const good = d007MissingSchemaValidation.detect(context(parsedFile(
      "src/app/api/users/route.ts",
      `
        const userSchema = z.object({ email: z.string().email() });
        export async function POST(request: Request) {
          const body = userSchema.parse(await request.json());
          return Response.json({ ok: true, data: await createUser(body.email) });
        }
      `,
    )));

    expect(good).toHaveLength(0);
  });

  test("audit implementation context and weak unclear API results stay out of default-visible Wave 3 output", () => {
    const auditGuidance = d007MissingSchemaValidation.detect(context(parsedFile(
      "src/audit/findings/fix-guidance-builder.ts",
      `
        export function buildGuidance(finding) {
          return step("Find request.json(), body.id, params.id, and add ownership scope.");
        }
      `,
    )));
    expect(auditGuidance.filter((finding) => finding.visibility !== "shadow")).toHaveLength(0);

    const weakUnclearResult = d015UnclearApiResult.detect(context(parsedFile(
      "scripts/quality/performance-smoke-gate.mjs",
      `
        function runJson() {
          const report = JSON.parse(output);
          const score = report?.summary?.overallScore ?? null;
          return score;
        }
      `,
      "javascript",
    )));
    expect(weakUnclearResult.filter((finding) => finding.visibility !== "shadow")).toHaveLength(0);
  });

  test("repeated API client and transformation rules require repetition", () => {
    const oneOff = d012RepeatedApiClientLogic.detect(context(parsedFile(
      "src/services/users.ts",
      "export async function load() { const r = await fetch('/api/users', { headers: { Accept: 'application/json' } }); return r.json(); }",
    )));
    expect(oneOff).toHaveLength(0);

    const repeatedClient = d012RepeatedApiClientLogic.detect(context(
      parsedFile("src/services/users.ts", "export async function a() { const r = await fetch('/api/a', { headers: { Accept: 'application/json' } }); return r.json(); }"),
      parsedFile("src/features/users.ts", "export async function b() { const r = await fetch('/api/b', { headers: { Accept: 'application/json' } }); return r.json(); }"),
      parsedFile("src/lib/users.ts", "export async function c() { const r = await fetch('/api/c', { headers: { Accept: 'application/json' } }); return r.json(); }"),
    ));
    expect(first(repeatedClient, "D-012")?.visibility).toBe("visible");

    const repeatedTransform = d013DuplicatedDataTransformation.detect(context(
      parsedFile("src/services/users.ts", "export const a = rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.createdAt }));"),
      parsedFile("src/features/users.ts", "export const b = rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.createdAt }));"),
      parsedFile("src/lib/users.ts", "export const c = rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.createdAt }));"),
    ));
    expect(first(repeatedTransform, "D-013")?.visibility).toBe("visible");
  });

  test("remaining Wave 3 API rules have direct bad-case regression coverage", () => {
    const inconsistentShape = d009InconsistentApiResponseShape.detect(context(parsedFile(
      "src/app/api/users/route.ts",
      `
        export async function GET(request: Request) {
          if (request.headers.get("x-mode") === "raw") return Response.json(users);
          if (request.headers.get("x-mode") === "ok") return Response.json({ success: true, data: users });
          return Response.json({ data: users });
        }
      `,
    )));
    expect(first(inconsistentShape, "D-009")).toBeDefined();

    const mixedErrors = d014InconsistentApiErrorHandling.detect(context(
      parsedFile("src/api/users/list.ts", "export async function getUsers() { try { const r = await fetch('/api/users'); return r.json(); } catch (error) { return { error: String(error) }; } }"),
      parsedFile("src/api/users/detail.ts", "export async function getUser() { try { const r = await fetch('/api/users/1'); return r.json(); } catch (error) { throw error; } }"),
      parsedFile("src/api/users/search.ts", "export async function searchUsers() { try { const r = await fetch('/api/users/search'); return r.json(); } catch (error) { return null; } }"),
    ));
    expect(first(mixedErrors, "D-014")).toBeDefined();

    const unclearResult = d015UnclearApiResult.detect(context(parsedFile(
      "src/services/users.ts",
      `
        export async function loadUser(id: string) {
          const response = await fetch("/api/users/" + id);
          if (!response.ok) return null;
          return response.json();
        }
      `,
    )));
    expect(first(unclearResult, "D-015")).toBeDefined();
  });

  test("UI async rules require rendered async data and ignore static, props-only, and test files", () => {
    const bad = b007MissingLoadingState.detect(context(parsedFile(
      "src/components/UserPanel.tsx",
      `
        export function UserPanel() {
          const { data } = useQuery({ queryKey: ["users"], queryFn: loadUsers });
          return <section>{data.map((user) => <p>{user.name}</p>)}</section>;
        }
      `,
      "tsx",
    )));
    expect(first(bad, "B-007")?.visibility).toBe("visible");

    const good = b008MissingErrorState.detect(context(parsedFile(
      "src/components/UserPanel.tsx",
      `
        export function UserPanel() {
          const { data, isLoading, error } = useUsers();
          if (isLoading) return <Skeleton />;
          if (error) return <ErrorState error={error} />;
          return <section>{data.map((user) => <p>{user.name}</p>)}</section>;
        }
      `,
      "tsx",
    )));
    expect(good).toHaveLength(0);

    expect(b007MissingLoadingState.detect(context(parsedFile(
      "src/components/StaticPanel.tsx",
      "export function StaticPanel() { return <section>Ready</section>; }",
      "tsx",
    )))).toHaveLength(0);
    expect(b008MissingErrorState.detect(context(parsedFile(
      "src/components/UserPanel.test.tsx",
      "export function UserPanel() { const { data } = useQuery(); return <section>{data}</section>; }",
      "tsx",
    )))).toHaveLength(0);
  });

  test("subjective repeated JSX remains info or shadow, not a loud warning by default", () => {
    const findings = b014RepeatedJsxBlocks.detect(context(parsedFile(
      "src/components/RepeatedCards.tsx",
      `
        export function RepeatedCards() {
          return <section>
            <Card title="One"><p>Shared description for this card.</p><Button variant="primary">Open</Button></Card>
            <Card title="Two"><p>Shared description for this card.</p><Button variant="primary">Open</Button></Card>
            <Card title="Three"><p>Shared description for this card.</p><Button variant="primary">Open</Button></Card>
          </section>;
        }
      `,
      "tsx",
    )));
    const finding = first(findings, "B-014");

    expect(finding).toBeDefined();
    expect(finding?.severity).toBe("info");
    expect(["visible", "shadow"]).toContain(finding?.visibility);
    expect(finding?.detectionScore).toBeLessThan(80);
  });

  test("remaining Wave 3 subjective UI rules fire conservatively on bad cases", () => {
    const mixedResponsibilities = b017LayoutAndBusinessBehaviorMixed.detect(context(parsedFile(
      "src/components/UserDashboard.tsx",
      `
        export function UserDashboard() {
          const active = users.filter((user) => user.status === "active");
          function approveUser(id) { return id; }
          function upgradePlan(id) { return id; }
          function approvePlan(user) {
            if (user.status === "active" && user.plan !== "enterprise" && user.balance > 0) {
              approveUser(user.id);
            }
            if (user.role === "admin" && user.permission === "billing" && user.price > 0) {
              upgradePlan(user.id);
            }
          }
          return <main className="grid flex container gap-4">
            <section className="grid"><Card><div><Panel><Stack><Grid>{active.map((user) => <button onClick={() => approvePlan(user)}>{user.name}</button>)}</Grid></Stack></Panel></div></Card></section>
            <aside className="flex"><Card><Panel><Grid>{active.length}</Grid></Panel></Card></aside>
          </main>;
        }
      `,
      "tsx",
    )));
    const mixedFinding = first(mixedResponsibilities, "B-017");
    expect(mixedFinding).toBeDefined();
    expect(mixedFinding?.severity).toBe("info");

    const repeatedProps = b018RepeatedPropPatterns.detect(context(parsedFile(
      "src/components/RepeatedProps.tsx",
      `
        export function RepeatedProps() {
          return <section>
            <UserCard size="sm" variant="ghost" showAvatar onSelect={selectUser} />
            <ProjectCard size="sm" variant="ghost" showAvatar onSelect={selectProject} />
            <TeamCard size="sm" variant="ghost" showAvatar onSelect={selectTeam} />
          </section>;
        }
      `,
      "tsx",
    )));
    const repeatedFinding = first(repeatedProps, "B-018");
    expect(repeatedFinding).toBeDefined();
    expect(repeatedFinding?.severity).toBe("info");
  });
});

function parsedFile(filePath: string, source: string, language = "typescript"): any {
  return {
    ok: true,
    filePath,
    path: filePath,
    source,
    content: source,
    language,
    roles: language === "tsx" ? ["ui_component"] : ["api_route", "service"],
    lineCount: source.split(/\r?\n/).length,
  };
}

function context(...parsedFiles: any[]): any {
  return {
    parsedFiles,
    options: {},
    rootPath: ".",
  };
}

function first(findings: Finding[], ruleId: string): Finding | undefined {
  return findings.find((finding) => finding.ruleId === ruleId);
}
