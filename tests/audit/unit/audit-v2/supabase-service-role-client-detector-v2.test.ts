import { describe, expect, it } from "vitest";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";
import { supabaseServiceRoleClientV2Detector } from "@procli/audit/patterns/supabase-service-role-client-detector-v2";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

type Fixture = {
  name: string;
  path?: string;
  roles?: FileRole[];
  content: string;
  projectFiles?: ClassifiedFile[];
};

function makeFile(
  path: string,
  content: string,
  roles: FileRole[] = [FileRole.API_ROUTE],
): ClassifiedFile {
  const fileName = path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    extension: fileName.includes(".") ? `.${fileName.split(".").pop()}` : ".ts",
    content,
    roles,
  };
}

function supabaseImport(): string {
  return 'import { createClient } from "@supabase/supabase-js";';
}

function serviceClientDeclaration(name = "admin"): string {
  return `
    ${supabaseImport()}
    const ${name} = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
  `;
}

function apiRoute(body: string): string {
  return `
    ${serviceClientDeclaration()}
    export async function POST(request: Request) {
      const body = await request.json();
      ${body}
    }
  `;
}

function action(body: string): string {
  return `
    "use server";
    ${serviceClientDeclaration()}
    export async function updateWithSupabase(input: { id: string }) {
      ${body}
    }
  `;
}

function clientComponent(body: string): string {
  return `
    "use client";
    ${body}
    export function ClientPanel() {
      return null;
    }
  `;
}

function fixtureFile(fixture: Fixture): ClassifiedFile {
  return makeFile(
    fixture.path ?? "src/app/api/projects/route.ts",
    fixture.content,
    fixture.roles ?? [FileRole.API_ROUTE],
  );
}

function detectFixture(fixture: Fixture) {
  const file = fixtureFile(fixture);
  const files = [file, ...(fixture.projectFiles ?? [])];
  const deepContext =
    files.length > 1 ? createAuditV2DeepAnalysisContext(files) : undefined;

  return supabaseServiceRoleClientV2Detector.detect(
    file,
    files,
    deepContext,
  );
}

const positiveFixtures: Fixture[] = [
  { name: "001 client file creates service-role client", path: "src/components/AdminClient.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);`) },
  { name: "002 client component imports service-role client", path: "src/components/AdminPanel.tsx", roles: [FileRole.COMPONENT], content: clientComponent('import { supabaseAdmin } from "../lib/supabase-admin";'), projectFiles: [makeFile("src/lib/supabase-admin.ts", `export const supabaseAdmin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!); ${supabaseImport()}`, [FileRole.SERVICE])] },
  { name: "003 shared service-role module reaches client", path: "src/components/SharedClient.tsx", roles: [FileRole.COMPONENT], content: clientComponent('import { sharedAdmin } from "../lib/supabase";'), projectFiles: [makeFile("src/lib/supabase.ts", `${supabaseImport()} export const sharedAdmin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);`, [FileRole.SERVICE])] },
  { name: "004 NEXT_PUBLIC service role env", path: ".env.local", roles: [FileRole.CONFIG], content: "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=pack019-redacted" },
  { name: "005 VITE service role env", path: ".env.local", roles: [FileRole.CONFIG], content: "VITE_SUPABASE_SERVICE_ROLE_KEY=pack019-redacted" },
  { name: "006 REACT_APP service role env", path: ".env.local", roles: [FileRole.CONFIG], content: "REACT_APP_SUPABASE_SERVICE_ROLE_KEY=pack019-redacted" },
  { name: "007 PUBLIC service role env", path: ".env.local", roles: [FileRole.CONFIG], content: "PUBLIC_SUPABASE_SERVICE_ROLE_KEY=pack019-redacted" },
  { name: "008 EXPO_PUBLIC service role env", path: ".env.local", roles: [FileRole.CONFIG], content: "EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=pack019-redacted" },
  { name: "009 runtime config exposes service role", path: "src/app/api/config/route.ts", content: `export function GET(){ return Response.json({ serviceRole: process.env.SUPABASE_SERVICE_ROLE_KEY }); }` },
  { name: "010 window config includes service role", path: "src/components/RuntimeConfig.tsx", roles: [FileRole.COMPONENT], content: clientComponent("window.__CONFIG__ = { key: process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY };") },
  { name: "011 API route returns service-role key", content: `export function GET(){ return Response.json({ key: process.env.SUPABASE_SERVICE_ROLE_KEY }); }` },
  { name: "012 service-role key prop to client", path: "src/app/page.tsx", roles: [FileRole.PAGE], content: `export default function Page(){ return <Client keyValue={process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY} />; }` },
  { name: "013 service-role key in query/header/body", content: `export function GET(){ const h = new Headers(); h.set("x-supabase-key", process.env.SUPABASE_SERVICE_ROLE_KEY!); return Response.json({ ok: true }); }` },
  { name: "014 service-role key logged", content: `export function GET(){ console.log(process.env.SUPABASE_SERVICE_ROLE_KEY); return Response.json({ ok: true }); }` },
  { name: "015 sb_secret literal reaches createClient", path: "src/components/Admin.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const admin = createClient(process.env.SUPABASE_URL!, "sb_secret_pack019_fixture_value");`) },
  { name: "016 legacy service_role JWT literal", path: "src/components/Admin.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const admin = createClient(process.env.SUPABASE_URL!, "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signaturePack019Value");`) },
  { name: "017 API creates service-role client before auth and reads", content: apiRoute("const rows = await admin.from('projects').select('*'); await requireAuth(); return Response.json(rows);") },
  { name: "018 requireAuth only for tenant data", content: apiRoute("await requireAuth(); const rows = await admin.from('projects').select('*').eq('org_id', body.orgId); return Response.json(rows);") },
  { name: "019 body orgId service-role query", content: apiRoute("const rows = await admin.from('reports').select('*').eq('org_id', body.orgId); return Response.json(rows);") },
  { name: "020 body userId identity", content: apiRoute("const rows = await admin.from('profiles').select('*').eq('user_id', body.userId); return Response.json(rows);") },
  { name: "021 server action no action auth", path: "src/app/actions.ts", roles: [FileRole.SERVER_ACTION], content: action("return admin.from('projects').update({ name: input.id }).eq('id', input.id);") },
  { name: "022 server action relies on page auth only", path: "src/app/(dashboard)/actions.ts", roles: [FileRole.SERVER_ACTION], content: action("return admin.from('settings').update({ enabled: true }).eq('id', input.id);") },
  { name: "023 tRPC publicProcedure service role", path: "src/server/trpc.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} export const router = { list: publicProcedure.query(({ input }) => admin.from('projects').select('*')) };` },
  { name: "024 GraphQL resolver unauthenticated", path: "src/graphql/resolvers.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} export const resolver = { Query: { reports: (_: unknown, args: any) => admin.from('reports').select('*').eq('org_id', args.orgId) } };` },
  { name: "025 Express route without authz", path: "src/server/routes.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} app.post('/projects', async (req, res) => res.json(await admin.from('projects').delete().eq('id', req.body.projectId)));` },
  { name: "026 Edge function no authorization", path: "supabase/functions/report/index.ts", roles: [FileRole.API_ROUTE], content: `${serviceClientDeclaration()} Deno.serve(async (req) => Response.json(await admin.from('reports').select('*')));` },
  { name: "027 webhook no signature", path: "src/app/api/webhook/route.ts", content: apiRoute("await admin.from('events').insert({ raw: body }); return Response.json({ ok: true });") },
  { name: "028 webhook no provider mapping", path: "src/app/api/webhook/route.ts", content: apiRoute("verifyWebhookSignature(request); await admin.from('subscriptions').update({ status: body.status }).eq('external_id', body.customer); return Response.json({ ok: true });") },
  { name: "029 list all users", content: apiRoute("const users = await admin.auth.admin.listUsers(); return Response.json(users);") },
  { name: "030 dashboard reads all rows", content: apiRoute("const rows = await admin.from('dashboard').select('*'); return Response.json(rows);") },
  { name: "031 update profile from body", content: apiRoute("await admin.from('profiles').update(body).eq('id', body.userId); return Response.json({ ok: true });") },
  { name: "032 delete tenant data from request ID", content: apiRoute("await admin.from('projects').delete().eq('id', body.projectId); return Response.json({ ok: true });") },
  { name: "033 signed URL for body path", content: apiRoute("const url = await admin.storage.from('private').createSignedUrl(body.path, 60); return Response.json({ url });") },
  { name: "034 delete storage object from request path", content: apiRoute("await admin.storage.from('private').remove([body.path]); return Response.json({ ok: true });") },
  { name: "035 auth.admin createUser no admin", content: apiRoute("const created = await admin.auth.admin.createUser(body); return Response.json(created);") },
  { name: "036 auth.admin deleteUser no admin", content: apiRoute("await admin.auth.admin.deleteUser(body.userId); return Response.json({ ok: true });") },
  { name: "037 auth.admin updateUserById no admin", content: apiRoute("await admin.auth.admin.updateUserById(body.userId, body.patch); return Response.json({ ok: true });") },
  { name: "038 auth.admin generateLink no authz", content: apiRoute("const link = await admin.auth.admin.generateLink({ type: 'magiclink', email: body.email }); return Response.json(link);") },
  { name: "039 bypass RLS normal user operation", content: apiRoute("const rows = await admin.from('todos').select('*').eq('user_id', body.userId); return Response.json(rows);") },
  { name: "040 comment says RLS missing", content: apiRoute("// RLS is missing, use service role for now\nreturn Response.json(await admin.from('projects').select('*'));") },
  { name: "041 public route report fetch", path: "src/app/api/public/report/route.ts", content: apiRoute("return Response.json(await admin.from('reports').select('*').eq('id', body.reportId));") },
  { name: "042 private route missing org ownership", path: "src/app/api/dashboard/report/route.ts", content: apiRoute("await requireAuth(); return Response.json(await admin.from('reports').select('*').eq('org_id', body.orgId));") },
  { name: "043 background job raw user payload", path: "src/app/api/jobs/route.ts", content: apiRoute("await admin.from('exports').insert({ project_id: body.projectId }); return Response.json({ ok: true });") },
  { name: "044 worker without revalidation", path: "src/workers/export-worker.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} export async function work(job: any){ return admin.from('reports').select('*').eq('project_id', job.projectId); }` },
  { name: "045 support impersonation no audit scope", content: apiRoute("await admin.auth.admin.updateUserById(body.userId, { app_metadata: { impersonated: true } }); return Response.json({ ok: true });") },
  { name: "046 imported by module imported by client", path: "src/components/AdminPanel.tsx", roles: [FileRole.COMPONENT], content: clientComponent('import { loadUsers } from "../lib/load-users";'), projectFiles: [makeFile("src/lib/load-users.ts", `import { admin } from "./supabase-admin"; export function loadUsers(){ return admin.from('users').select('*'); }`, [FileRole.SERVICE]), makeFile("src/lib/supabase-admin.ts", `${supabaseImport()} export const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);`, [FileRole.SERVICE])] },
  { name: "047 server-only comment without boundary client import", path: "src/components/AdminPanel.tsx", roles: [FileRole.COMPONENT], content: clientComponent('import { admin } from "../lib/supabase-admin";'), projectFiles: [makeFile("src/lib/supabase-admin.ts", `// server-only\n${supabaseImport()} export const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);`, [FileRole.SERVICE])] },
  { name: "048 helper returns client broadly", content: apiRoute("const client = createServiceRoleClient(); return Response.json(await client.from('users').select('*'));") },
  { name: "049 service-role client passed into repository", content: apiRoute("return Response.json(await repository.withClient(admin).findByOrg(body.orgId));") },
  { name: "050 rpc with request filter", content: apiRoute("return Response.json(await admin.rpc('tenant_report', { org_id: body.orgId }));") },
];

const negativeFixtures: Fixture[] = [
  { name: "051 browser anon key", path: "src/components/Public.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);`) },
  { name: "052 VITE anon key", path: "src/components/Public.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);`) },
  { name: "053 publishable key", path: "src/components/Public.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, "sb_publishable_pack019");`) },
  { name: "054 anon key with RLS", path: "src/components/Public.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const supabase = createClient(url, anonKey); await supabase.from('todos').select('*');`) },
  { name: "055 server-only service role module", path: "src/lib/supabase-admin.ts", roles: [FileRole.SERVICE], content: `import "server-only"; ${supabaseImport()} export const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);` },
  { name: "056 protected admin backend", content: apiRoute("await requireAdmin(); return Response.json(await admin.from('users').select('*'));") },
  { name: "057 permission and org scope", content: apiRoute("await requirePermission('org:read'); await requireOrgAccess(body.orgId); return Response.json(await admin.from('reports').select('*').eq('org_id', body.orgId));") },
  { name: "058 project access before query", content: apiRoute("await requireProjectAccess(body.projectId); return Response.json(await admin.from('reports').select('*').eq('project_id', body.projectId));") },
  { name: "059 signed URL after ownership", content: apiRoute("await requireStorageObjectAccess(body.path); const url = await admin.storage.from('private').createSignedUrl(body.path, 60); return Response.json({ url });") },
  { name: "060 trusted cron job", path: "scripts/cron/sync.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} export async function cron(){ return admin.from('rollups').insert({ ok: true }); }` },
  { name: "061 signed scoped worker", path: "src/workers/export.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} export async function work(job: any){ await verifySignedJobPayload(job); return admin.from('exports').select('*').eq('project_id', job.projectId); }` },
  { name: "062 verified webhook and mapped org", path: "src/app/api/webhook/route.ts", content: apiRoute("verifyWebhookSignature(request); const org = await resolveOrgByProviderId(body.customer); await admin.from('subscriptions').update({ status: body.status }).eq('org_id', org.id); return Response.json({ ok: true });") },
  { name: "063 edge bearer and scope", path: "supabase/functions/report/index.ts", roles: [FileRole.API_ROUTE], content: `${serviceClientDeclaration()} Deno.serve(async (req) => { await verifyBearerToken(req); await requireOrgAccess('org'); return Response.json(await admin.from('reports').select('*')); });` },
  { name: "064 auth admin protected", content: apiRoute("await requireAdmin(); const user = await admin.auth.admin.createUser(body); return Response.json(user);") },
  { name: "065 env only server-only file", path: "src/lib/supabase-admin.ts", roles: [FileRole.SERVICE], content: `import "server-only"; const key = process.env.SUPABASE_SERVICE_ROLE_KEY;` },
  { name: "066 secret manager worker", path: "src/workers/sync.ts", roles: [FileRole.SERVICE], content: `import "server-only"; const key = await secretManager.get("SUPABASE_SERVICE_ROLE_KEY");` },
  { name: "067 docs mention service_role", path: "docs/supabase.md", roles: [FileRole.UNKNOWN], content: "Supabase has a service_role concept." },
  { name: "068 tests misuse fixture", path: "tests/fixtures/supabase.test.ts", content: apiRoute("return admin.from('users').select('*');") },
  { name: "069 fixture fake key", path: "fixtures/supabase/admin.ts", content: `${supabaseImport()} createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);` },
  { name: "070 generated example safe", path: "generated/app/supabase.ts", content: `${supabaseImport()} createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!);` },
  { name: "071 RLS SQL grants", path: "supabase/migrations/001.sql", roles: [FileRole.UNKNOWN], content: "grant usage on schema public to service_role;" },
  { name: "072 migration service_role", path: "migrations/002.sql", roles: [FileRole.UNKNOWN], content: "alter policy p to service_role;" },
  { name: "073 seed local fake", path: "seeds/local.ts", roles: [FileRole.UNKNOWN], content: "const key = 'SUPABASE_SERVICE_ROLE_KEY';" },
  { name: "074 anon wrapper only", path: "src/lib/supabase-client.ts", roles: [FileRole.SERVICE], content: `${supabaseImport()} export const supabase = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);` },
  { name: "075 user session JWT", content: `export async function POST(){ const supabase = createClient(url, userJwt); return Response.json(await supabase.from('projects').select('*')); }` },
  { name: "076 anon client user token route", content: `export async function POST(){ const supabase = createClient(url, request.headers.get('authorization')); return Response.json(await supabase.from('projects').select('*')); }` },
  { name: "077 helper not used by request", path: "src/lib/supabase-admin.ts", roles: [FileRole.SERVICE], content: `${supabaseImport()} export function makeAdmin(){ return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!); }` },
  { name: "078 env schema only", path: "src/env/schema.ts", roles: [FileRole.CONFIG], content: "export const envSchema = z.object({ SUPABASE_SERVICE_ROLE_KEY: z.string() });" },
  { name: "079 env example placeholder", path: ".env.example", roles: [FileRole.CONFIG], content: "SUPABASE_SERVICE_ROLE_KEY=replace-me" },
  { name: "080 type only import", content: `import type { SupabaseAdmin } from "../lib/supabase-admin"; export async function GET(){ return Response.json({ ok: true }); }` },
  { name: "081 public route URL only", path: "src/app/api/public/config/route.ts", content: `export function GET(){ return Response.json({ url: process.env.NEXT_PUBLIC_SUPABASE_URL }); }` },
  { name: "082 server component requireAdmin", path: "src/app/admin/page.tsx", roles: [FileRole.PAGE], content: `${serviceClientDeclaration()} export default async function Page(){ await requireAdmin(); const rows = await admin.from('users').select('*'); return <pre>{rows.data?.length}</pre>; }` },
  { name: "083 protected action wrapper", path: "src/app/actions.ts", roles: [FileRole.SERVER_ACTION], content: `"use server"; ${serviceClientDeclaration()} export const run = protectedAction(async () => admin.from('projects').select('*'));` },
  { name: "084 shared module server-only enforced", path: "src/lib/supabase-admin.ts", roles: [FileRole.SERVICE], content: `import "server-only"; ${supabaseImport()} export const admin = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);` },
  { name: "085 admin maintenance script", path: "admin-scripts/repair.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} export async function repair(){ return admin.from('projects').update({ repaired: true }); }` },
];

const manualReviewFixtures: Fixture[] = [
  { name: "086 service-role helper implementation unavailable", content: apiRoute("const client = getServiceSupabase(); return Response.json(await client.from('projects').select('*'));") },
  { name: "087 import graph unclear", path: "src/shared/supabase.ts", roles: [FileRole.SERVICE], content: `${supabaseImport()} export const maybe = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!); const unknownPublicExposure = true;` },
  { name: "088 file suggests server-only reachability unclear", path: "src/lib/server/supabase.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} const unknownPublicExposure = admin.from('projects').select('*');` },
  { name: "089 custom protected wrapper unresolved", content: apiRoute("await customProtected(); return Response.json(await admin.from('projects').select('*'));") },
  { name: "090 edge auth helper unresolved", path: "supabase/functions/report/index.ts", roles: [FileRole.API_ROUTE], content: `${serviceClientDeclaration()} Deno.serve(async (req) => { await maybeAuthorized(req); return Response.json(await admin.from('reports').select('*')); });` },
  { name: "091 webhook signature helper unresolved", path: "src/app/api/webhook/route.ts", content: apiRoute("await maybeWebhookSignature(request); await admin.from('events').insert(body); return Response.json({ ok: true });") },
  { name: "092 worker job payload unclear", path: "src/workers/job.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} export async function work(job: any){ await verifyMaybe(job); return admin.from('reports').select('*').eq('project_id', job.projectId); }` },
  { name: "093 support audit unresolved", content: apiRoute("await maybeAdmin(); await auditMaybe(body); return Response.json(await admin.auth.admin.updateUserById(body.userId, body.patch));") },
  { name: "094 provider mapping unresolved", path: "src/app/api/webhook/route.ts", content: apiRoute("verifyWebhookSignature(request); const org = await maybeProviderMapping(body.customer); await admin.from('subscriptions').update({ status: body.status }).eq('org_id', org.id); return Response.json({ ok: true });") },
  { name: "095 config public exposure unclear", path: "src/config/runtime.ts", roles: [FileRole.CONFIG], content: "const unknownPublicExposure = process.env.SUPABASE_SERVICE_ROLE_KEY;" },
  { name: "096 framework boundary unclear", path: "src/framework/supabase.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} const unknownPublicExposure = admin.from('users').select('*');` },
  { name: "097 dynamic key source", path: "src/components/Admin.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const key = getServiceSupabaseKey(); const client = createClient(url, key); const unknownPublicExposure = true;`) },
  { name: "098 service-role-looking variable may be anon", path: "src/components/Admin.tsx", roles: [FileRole.COMPONENT], content: clientComponent(`${supabaseImport()} const serviceRoleClient = createClient(url, maybeAnonKey); const unknownPublicExposure = true;`) },
  { name: "099 RLS bypass helper no sink proven", path: "src/lib/rls.ts", roles: [FileRole.SERVICE], content: "export const bypassRlsClient = makeUnknownClient(); const unknownPublicExposure = true;" },
  { name: "100 integration test outside safe path", path: "integration/service-role-scenario.ts", roles: [FileRole.SERVICE], content: `${serviceClientDeclaration()} const unknownPublicExposure = admin.from('users').select('*');` },
];

describe("P15-V2 Supabase Service Role Client Misuse Detector Pack 019", () => {
  it("has the expected Pack 019 fixture counts", () => {
    expect(positiveFixtures).toHaveLength(50);
    expect(negativeFixtures).toHaveLength(35);
    expect(manualReviewFixtures).toHaveLength(15);
  });

  it.each(positiveFixtures)("reports Pack 019 positive fixture $name", (fixture) => {
    const findings = detectFixture(fixture);

    expect(findings.length, fixture.name).toBeGreaterThan(0);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P15-V2",
    });
    expect(findings[0]?.confidence, fixture.name).not.toBe("low");
    expect(findings[0]?.evidence).toContain(
      "ruleId: SEC-SUPABASE-SERVICE-ROLE-MISUSE-001",
    );
    expect(findings[0]?.evidence).toContain("surface:");
    expect(findings[0]?.evidence).toContain("surfaceType:");
    expect(findings[0]?.evidence).toContain("supabaseSignal:");
    expect(findings[0]?.evidence).toContain("missingControl:");
    expect(findings[0]?.evidence).toContain("problem:");
    expect(findings[0]?.evidence).toContain("recommendation:");
  });

  it.each(negativeFixtures)("suppresses Pack 019 negative fixture $name", (fixture) => {
    expect(detectFixture(fixture), fixture.name).toEqual([]);
  });

  it.each(manualReviewFixtures)(
    "downgrades Pack 019 manual-review fixture $name",
    (fixture) => {
      const findings = detectFixture(fixture);

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P15-V2",
        severity: "info",
        confidence: "low",
      });
    },
  );

  it("does not include full Supabase secret values in evidence", () => {
    const file = makeFile(
      "src/components/Admin.tsx",
      clientComponent(
        `${supabaseImport()} const admin = createClient(process.env.SUPABASE_URL!, "sb_secret_pack019_never_print_this_value");`,
      ),
      [FileRole.COMPONENT],
    );

    const findings = supabaseServiceRoleClientV2Detector.detect(file);

    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.evidence).not.toContain(
      "sb_secret_pack019_never_print_this_value",
    );
  });

  it("registers P15 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P15-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P15-V2");
  });
});
