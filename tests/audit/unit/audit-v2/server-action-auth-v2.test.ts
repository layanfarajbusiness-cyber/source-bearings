import { describe, expect, it } from "vitest";
import { serverActionAuthV2Detector } from "@procli/audit/patterns/server-action-auth-detector-v2";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import {
  getMissingAuditV2DetectorIds,
  getRegisteredAuditV2DetectorIds,
} from "@procli/audit/patterns/pattern-detector-registry";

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
  roles: FileRole[] = [FileRole.SERVER_ACTION],
): ClassifiedFile {
  const fileName = path.split("/").pop() ?? "actions.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    extension: fileName.split(".").pop() ?? "ts",
    content,
    roles,
  };
}

function action(body: string, name = "updateProject"): string {
  return `
    "use server";
    export async function ${name}(formData: FormData) {
      ${body}
    }
  `;
}

function clientUse(actionName: string, importPath = "../actions"): ClassifiedFile {
  return makeFile(
    "src/app/settings/Form.tsx",
    `
      "use client";
      import { ${actionName} } from "${importPath}";
      export function Form() {
        return <form action={${actionName}} />;
      }
    `,
    [FileRole.COMPONENT],
  );
}

function fixtureFile(fixture: Fixture): ClassifiedFile {
  return makeFile(
    fixture.path ?? "src/app/actions.ts",
    fixture.content,
    fixture.roles ?? [FileRole.SERVER_ACTION],
  );
}

const positiveFixtures: Fixture[] = [
  { name: "001 file-level action updates profile without auth", content: action("await prisma.profile.update({ where: { id: formData.get('id') }, data: {} });", "updateProfile") },
  { name: "002 file-level action updates project without auth", content: action("await prisma.project.update({ where: { id: formData.get('projectId') }, data: {} });") },
  { name: "003 file-level action deletes project without auth", content: action("await prisma.project.delete({ where: { id: formData.get('projectId') } });", "deleteProject") },
  { name: "004 inline use server action mutates DB without auth", path: "src/app/page.tsx", roles: [FileRole.PAGE], content: "export default function Page(){ async function save(){ 'use server'; await prisma.project.create({ data: {} }); } return <form action={save}/>; }" },
  { name: "005 client imports action and calls button without guard", path: "src/lib/mutations.ts", roles: [FileRole.SERVICE], content: "export async function updateSettings(formData: FormData) { await prisma.settings.update({ where: { id: formData.get('id') }, data: {} }); }", projectFiles: [clientUse("updateSettings", "../lib/mutations")] },
  { name: "006 form action uses unguarded action", content: action("await prisma.settings.update({ where: { id: formData.get('id') }, data: {} });", "updateSettings"), projectFiles: [clientUse("updateSettings")] },
  { name: "007 formAction uses unguarded action", content: action("await prisma.project.delete({ where: { id: formData.get('id') } });", "deleteProject"), projectFiles: [makeFile("src/app/Button.tsx", "'use client'; import { deleteProject } from './actions'; export function B(){ return <button formAction={deleteProject}/>; }", [FileRole.COMPONENT])] },
  { name: "008 useActionState uses unguarded action", content: action("await prisma.profile.update({ where: { id: formData.get('id') }, data: {} });", "updateProfile"), projectFiles: [makeFile("src/app/Form.tsx", "'use client'; import { updateProfile } from './actions'; export function F(){ useActionState(updateProfile, {}); return null; }", [FileRole.COMPONENT])] },
  { name: "009 client event calls action with form data", content: action("await prisma.account.update({ where: { id: formData.get('id') }, data: {} });", "saveAccount"), projectFiles: [makeFile("src/app/Form.tsx", "'use client'; import { saveAccount } from './actions'; export function F(){ return <button onClick={() => saveAccount(new FormData())}/>; }", [FileRole.COMPONENT])] },
  { name: "010 creates user-owned record from formData.userId", content: action("await prisma.project.create({ data: { userId: formData.get('userId') } });", "createProject") },
  { name: "011 updates account settings from hidden userId", content: action("const userId = formData.get('userId'); await prisma.account.update({ where: { userId }, data: {} });", "updateAccount") },
  { name: "012 changes membership role without permission", content: action("await prisma.membership.update({ where: { id: formData.get('memberId') }, data: { role: formData.get('role') } });", "changeRole") },
  { name: "013 invites user to org without membership check", content: action("await prisma.invitation.create({ data: { orgId: formData.get('orgId'), email: formData.get('email') } });", "inviteUser") },
  { name: "014 deletes repository without repository access", content: action("await prisma.repository.delete({ where: { id: formData.get('repoId') } });", "deleteRepository") },
  { name: "015 triggers scan job with repositoryId", content: action("await createScanJob({ repositoryId: formData.get('repositoryId') });", "triggerScan") },
  { name: "016 exports report without auth", content: action("return exportReport({ reportId: formData.get('reportId') });", "exportReportAction") },
  { name: "017 signs storage URL without auth", content: action("return getSignedUrl(formData.get('artifactId'));", "signArtifactUrl") },
  { name: "018 deletes file artifact without auth", content: action("await deleteArtifact(formData.get('artifactId'));", "deleteArtifactAction") },
  { name: "019 creates API key without auth", content: action("return createApiKey({ projectId: formData.get('projectId') });", "createApiKeyAction") },
  { name: "020 rotates integration secret without auth", content: action("await rotateSecret({ integrationId: formData.get('integrationId') });", "rotateIntegrationSecret") },
  { name: "021 updates billing subscription without auth", content: action("await prisma.subscription.update({ where: { id: formData.get('subscriptionId') }, data: {} });", "updateBilling") },
  { name: "022 creates checkout refund without auth", content: action("return stripe.refunds.create({ payment_intent: formData.get('paymentId') });", "refundPayment") },
  { name: "023 sends private notification without auth", content: action("await sendNotification({ userId: formData.get('userId'), body: 'private' });", "sendPrivateNotification") },
  { name: "024 triggers GitHub provider call using installationId", content: action("await github.apps.createInstallationAccessToken({ installation_id: formData.get('installationId') });", "syncInstallation") },
  { name: "025 returns private projects without auth", content: action("return prisma.project.findMany({ where: { userId: formData.get('userId') } });", "listProjects") },
  { name: "026 returns user profile without auth", content: action("return prisma.profile.findUnique({ where: { userId: formData.get('userId') } });", "getProfile") },
  { name: "027 returns raw database record", content: action("const record = await prisma.user.findUnique({ where: { id: formData.get('id') } }); return record;", "getUserRecord") },
  { name: "028 returns reports findings without auth", content: action("return prisma.finding.findMany({ where: { reportId: formData.get('reportId') } });", "getFindings") },
  { name: "029 calls revalidatePath after mutation without auth", content: action("await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); revalidatePath('/dashboard');", "saveProject") },
  { name: "030 calls revalidateTag/updateTag/refresh after mutation", content: action("await prisma.report.update({ where: { id: formData.get('id') }, data: {} }); revalidateTag('reports');", "saveReport") },
  { name: "031 redirects after mutation without auth", content: action("await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); redirect('/dashboard');", "saveAndRedirect") },
  { name: "032 imports requireAuth but never calls it", content: `"use server"; import { requireAuth } from "@/auth"; export async function save(formData: FormData){ await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); }` },
  { name: "033 calls auth but does not check session", content: action("auth(); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "034 getServerSession result ignored", content: action("const session = await getServerSession(); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "035 async requireAuth missing await", content: action("requireAuth(); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "036 auth check happens after DB mutation", content: action("await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); await requireAuth();", "saveProject") },
  { name: "037 auth check happens after provider call", content: action("await github.repos.delete({ repo: formData.get('repoId') }); await requireAuth();", "deleteRepo") },
  { name: "038 auth check happens after job creation", content: action("await createScanJob({ repositoryId: formData.get('repoId') }); await requireAuth();", "runScan") },
  { name: "039 auth check happens after signed URL creation", content: action("const url = await getSignedUrl(formData.get('artifactId')); await requireAuth(); return url;", "getDownload") },
  { name: "040 action wrapper imported but function not wrapped", content: `"use server"; import { protectedAction } from "./safe-action"; export async function save(formData: FormData){ await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); }` },
  { name: "041 protectedAction exists but raw action exported", content: `"use server"; export const safe = protectedAction(async () => ({ ok: true })); export async function raw(formData: FormData){ await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); }` },
  { name: "042 service helper ignores user org context", content: action("await service.updateProject({ id: formData.get('projectId'), name: formData.get('name') });", "updateProject") },
  { name: "043 trusts token parameter instead of session", content: action("const token = formData.get('token'); await prisma.apiKey.update({ where: { token }, data: {} });", "rotateKey") },
  { name: "044 trusts formData userId as identity", content: action("const userId = formData.get('userId'); await prisma.profile.update({ where: { userId }, data: {} });", "updateProfile") },
  { name: "045 trusts formData orgId as scope", content: action("const orgId = formData.get('orgId'); await prisma.organization.update({ where: { id: orgId }, data: {} });", "updateOrg") },
  { name: "046 trusts formData role as admin", content: action("if (formData.get('role') === 'admin') await prisma.membership.update({ where: { id: formData.get('id') }, data: { role: 'owner' } });", "promote") },
  { name: "047 catches unauthorized and continues", content: action("try { await requireAuth(); } catch {} await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "048 fallback anonymous user", content: action("const user = await auth().catch(() => null); const userId = user?.id ?? formData.get('userId'); await prisma.project.create({ data: { userId } });", "createProject") },
  { name: "049 Zod schema only before mutation", content: action("schema.parse(Object.fromEntries(formData)); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "050 CSRF token only before mutation", content: action("validateCsrf(formData.get('csrf')); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "051 route group private but action lacks guard", path: "src/app/(private)/actions.ts", content: action("await prisma.account.update({ where: { id: formData.get('id') }, data: {} });", "saveAccount") },
  { name: "052 page auth guard exists but action lacks guard", content: action("await prisma.settings.update({ where: { id: formData.get('id') }, data: {} });", "saveSettings"), projectFiles: [makeFile("src/app/settings/page.tsx", "export default async function Page(){ await requireAuth(); return <Form/>; }", [FileRole.PAGE])] },
  { name: "053 admin support impersonation without requireAdmin", content: action("await impersonateUser({ userId: formData.get('userId') });", "impersonate") },
  { name: "054 model output decides authorization", content: action("const decision = await openai.responses.create({ input: String(formData.get('role')) }); if (decision) await prisma.membership.update({ where: { id: formData.get('id') }, data: {} });", "aiAuthorize") },
  { name: "055 mutates workflow by workflowId", content: action("await prisma.workflow.update({ where: { id: formData.get('workflowId') }, data: {} });", "updateWorkflow") },
  { name: "056 processes uploaded file and stores artifact", content: action("await processUploadedFile(formData.get('file')); await storeArtifact({ projectId: formData.get('projectId') });", "uploadArtifact") },
  { name: "057 sends invitation email and creates membership", content: action("await prisma.membership.create({ data: { orgId: formData.get('orgId') } }); await sendInvitationEmail(formData.get('email'));", "inviteMember") },
  { name: "058 updates organization settings", content: action("await prisma.organization.update({ where: { id: formData.get('orgId') }, data: {} });", "updateOrgSettings") },
  { name: "059 creates scan export job from client IDs", content: action("await createScanJob({ scanId: formData.get('scanId'), reportId: formData.get('reportId') });", "createExport") },
  { name: "060 returns full user object and tokens", content: action("const user = await prisma.user.findUnique({ where: { id: formData.get('userId') } }); const tokens = await prisma.apiKey.findMany({ where: { userId: formData.get('userId') } }); return { user, tokens };", "loadUserAndTokens") },
];

const negativeFixtures: Fixture[] = [
  { name: "061 public signup action", content: action("const email = formData.get('email'); await prisma.user.create({ data: { email } }); return { ok: true };", "signUp") },
  { name: "062 public login action", content: action("const result = await signIn(String(formData.get('email'))); return { ok: !!result };", "login") },
  { name: "063 public password reset request", content: action("const email = formData.get('email'); await prisma.passwordResetToken.create({ data: { email } }); await sendPasswordResetEmail(email);", "requestPasswordReset") },
  { name: "064 public contact form", content: action("await resend.emails.send({ subject: 'contact', text: String(formData.get('message')) });", "contact") },
  { name: "065 newsletter signup", content: action("await prisma.newsletterSubscriber.create({ data: { email: formData.get('email') } });", "newsletterSignup") },
  { name: "066 validation only", content: action("const parsed = schema.safeParse(Object.fromEntries(formData)); if (!parsed.success) return { fieldErrors: parsed.error.flatten() }; return { ok: true };", "validateProfile") },
  { name: "067 safe public DTO only", content: action("return { publicDto: { title: 'catalog', count: 1 } };", "getPublicCatalog") },
  { name: "068 requireAuth before mutation", content: action("await requireAuth(); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "069 auth checks session user before mutation", content: action("const session = await auth(); if (!session?.user) throw new Error('unauthorized'); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "070 getServerSession blocks if missing", content: action("const session = await getServerSession(); if (!session?.user) return { error: 'unauthorized' }; await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "071 currentUser blocks if missing", content: action("const user = await currentUser(); if (!user) redirect('/login'); await prisma.profile.update({ where: { id: user.id }, data: {} });", "saveProfile") },
  { name: "072 requirePermission before membership mutation", content: action("await requirePermission('members:update'); await prisma.membership.update({ where: { id: formData.get('id') }, data: {} });", "updateMember") },
  { name: "073 requireProjectAccess before project update", content: action("await requireProjectAccess(formData.get('projectId')); await prisma.project.update({ where: { id: formData.get('projectId') }, data: {} });", "updateProject") },
  { name: "074 requireOrgAccess before org update", content: action("await requireOrgAccess(formData.get('orgId')); await prisma.organization.update({ where: { id: formData.get('orgId') }, data: {} });", "updateOrg") },
  { name: "075 requireRepositoryAccess before scan trigger", content: action("await requireRepositoryAccess(formData.get('repoId')); await createScanJob({ repositoryId: formData.get('repoId') });", "triggerScan") },
  { name: "076 object ownership before mutation", content: action("await requireObjectAccess(formData.get('id')); await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "077 protectedAction wrapper resolves", content: `"use server"; export const save = protectedAction(async ({ parsedInput }) => { await prisma.project.update({ where: { id: parsedInput.id }, data: {} }); });` },
  { name: "078 withAuthAction wrapper resolves", content: `"use server"; export const save = withAuthAction(async ({ user, input }) => { await prisma.project.update({ where: { id: input.id }, data: {} }); });` },
  { name: "079 actionClient auth middleware", content: `"use server"; export const save = actionClient.use(requireAuth).action(async ({ parsedInput }) => { await prisma.project.update({ where: { id: parsedInput.id }, data: {} }); });` },
  { name: "080 secure DAL helper enforces auth", content: action("await authorizedProjectMutation({ projectId: formData.get('id') });", "saveProject") },
  { name: "081 service helper resolved to authenticated context", content: action("await updateProjectForCurrentUser({ id: formData.get('id') });", "saveProject") },
  { name: "082 server-side identity not form userId", content: action("const session = await auth(); if (!session?.user) throw new Error('no'); await prisma.profile.update({ where: { userId: session.user.id }, data: {} });", "saveProfile") },
  { name: "083 validates input and separately authorizes", content: action("const input = schema.parse(Object.fromEntries(formData)); await requireProjectAccess(input.projectId); await prisma.project.update({ where: { id: input.projectId }, data: input });", "saveProject") },
  { name: "084 job after authz", content: action("await requireRepositoryAccess(formData.get('repoId')); await createScanJob({ repositoryId: formData.get('repoId') });", "runScan") },
  { name: "085 safe DTO after auth", content: action("const session = await auth(); if (!session?.user) throw new Error('no'); const project = await prisma.project.findUnique({ where: { id: formData.get('id') } }); return { id: project?.id, name: project?.name };", "getProject") },
  { name: "086 revalidate after authorized mutation", content: action("await requireAuth(); await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); revalidatePath('/dashboard');", "saveProject") },
  { name: "087 redirect after authorized mutation", content: action("await requireAuth(); await prisma.project.update({ where: { id: formData.get('id') }, data: {} }); redirect('/dashboard');", "saveProject") },
  { name: "088 docs safe file", path: "docs/actions.md", roles: [FileRole.UNKNOWN], content: action("await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "docsExample") },
  { name: "089 tests fixtures safe file", path: "tests/fixtures/action.test.ts", content: action("await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "testExample") },
  { name: "090 server-only helper not action", path: "src/lib/project-service.ts", roles: [FileRole.SERVICE], content: "export async function updateProject(ctx: TrustedContext) { await prisma.project.update({ where: { id: ctx.project.id }, data: {} }); }" },
  { name: "091 non-sensitive UI preference", content: action("return { publicDto: { theme: formData.get('theme') } };", "toggleTheme") },
  { name: "092 logs only safe metadata", content: action("console.info('save clicked', { count: 1 }); return { ok: true };", "logOnly") },
  { name: "093 requireAdmin before admin mutation", content: action("await requireAdmin(); await prisma.membership.update({ where: { id: formData.get('id') }, data: { role: 'owner' } });", "adminPromote") },
  { name: "094 org role check before invitation", content: action("await requireOrgAccess(formData.get('orgId'), 'admin'); await prisma.invitation.create({ data: { orgId: formData.get('orgId') } });", "invite") },
  { name: "095 public share token check before report", content: action("await verifyShareToken(formData.get('token')); return { publicDto: await getSharedReport(formData.get('token')) };", "getSharedReport") },
  { name: "096 public catalog read", content: action("return prisma.publicCatalogItem.findMany({ where: { published: true } });", "getPublicCatalog") },
  { name: "097 transaction auth first", content: action("await requireAuth(); await prisma.$transaction([prisma.project.update({ where: { id: formData.get('id') }, data: {} })]);", "saveProject") },
  { name: "098 catches unauthorized and returns safe error", content: action("try { await requireAuth(); } catch { return { error: 'unauthorized' }; } await prisma.project.update({ where: { id: formData.get('id') }, data: {} });", "saveProject") },
  { name: "099 wrapper rejects unauthenticated", content: `"use server"; export const save = authActionClient.inputSchema(schema).action(async ({ ctx, parsedInput }) => { await prisma.project.update({ where: { id: parsedInput.id }, data: {} }); });` },
  { name: "100 internal build script not callable action", path: "scripts/actions.ts", roles: [FileRole.CONFIG], content: "export async function build() { await prisma.project.update({ where: { id: 'demo' }, data: {} }); }" },
];

const manualReviewFixtures: Fixture[] = [
  { name: "101 imported auth wrapper unavailable", content: action("await service.updateProject(formData);", "saveProject") },
  { name: "102 delegates to unavailable service layer", content: action("await helper.mutateProject(formData);", "saveProject") },
  { name: "103 unresolved shared action client", content: `"use server"; export const save = actionClient.action(async ({ parsedInput }) => { await prisma.project.update({ where: { id: parsedInput.id }, data: {} }); });` },
  { name: "104 public-vs-private sensitivity unclear", content: action("await service.updateCatalogOrAccount(formData);", "saveThing") },
  { name: "105 helper mutation auth unknown", content: action("await service.mutateWorkspace(formData);", "mutateWorkspace") },
  { name: "106 inline action closure reachability unclear", path: "src/app/page.tsx", roles: [FileRole.PAGE], content: "export default function Page({ params }) { async function save(){ 'use server'; await service.updateProject(params.id); } return null; }" },
  { name: "107 helper DTO boundary unknown", content: action("return service.getPrivateProject(formData);", "loadProject") },
  { name: "108 auth helper failure behavior unclear", content: action("await customMaybeAuth(); await service.updateProject(formData);", "saveProject") },
  { name: "109 authenticated page binding unclear", content: action("await service.updateSettings(formData);", "saveSettings") },
  { name: "110 external policy engine unavailable", content: action("await policyEngine.check(formData); await service.updateProject(formData);", "saveProject") },
  { name: "111 signed form token helper unresolved", content: action("await verifySignedFormToken(formData.get('token')); await service.updateProject(formData);", "saveProject") },
  { name: "112 framework safe action wrapper unclear", content: `"use server"; export const save = zsaClient.action(async ({ input }) => { await prisma.project.update({ where: { id: input.id }, data: {} }); });` },
  { name: "113 cache sensitivity unclear", content: action("await service.rebuildCache(formData); revalidateTag('workspace');", "rebuildCache") },
  { name: "114 exported server action but server-only intent unclear", content: action("await service.updateInternalProject(formData);", "internalUpdate") },
  { name: "115 custom session helper unclear", content: action("const session = await maybeSession(); await service.updateProject(formData);", "saveProject") },
];

describe("P05-V2 Server Action Auth Detector Pack 018", () => {
  it("has the expected Pack 018 fixture counts", () => {
    expect(positiveFixtures).toHaveLength(60);
    expect(negativeFixtures).toHaveLength(40);
    expect(manualReviewFixtures).toHaveLength(15);
  });

  it.each(positiveFixtures)("reports Pack 018 positive fixture $name", (fixture) => {
    const file = fixtureFile(fixture);
    const findings = serverActionAuthV2Detector.detect(file, [
      file,
      ...(fixture.projectFiles ?? []),
    ]);

    expect(findings.length, fixture.name).toBeGreaterThan(0);
    expect(findings[0]).toMatchObject({
      status: "found",
      patternId: "P05-V2",
    });
    expect(findings[0]?.confidence, fixture.name).not.toBe("low");
    expect(findings[0]?.evidence).toContain(
      "ruleId: SEC-AUTH-SERVER-ACTION-001",
    );
    expect(findings[0]?.evidence).toContain("surface:");
    expect(findings[0]?.evidence).toContain("surfaceType:");
    expect(findings[0]?.evidence).toContain("actionSignal:");
    expect(findings[0]?.evidence).toContain("sensitiveOperation:");
    expect(findings[0]?.evidence).toContain("missingControl:");
    expect(findings[0]?.evidence).toContain("problem:");
    expect(findings[0]?.evidence).toContain("recommendation:");
  });

  it.each(negativeFixtures)("suppresses Pack 018 negative fixture $name", (fixture) => {
    const file = fixtureFile(fixture);

    expect(
      serverActionAuthV2Detector.detect(file, [file, ...(fixture.projectFiles ?? [])]),
      fixture.name,
    ).toEqual([]);
  });

  it.each(manualReviewFixtures)(
    "downgrades Pack 018 manual-review fixture $name",
    (fixture) => {
      const file = fixtureFile(fixture);
      const findings = serverActionAuthV2Detector.detect(file, [
        file,
        ...(fixture.projectFiles ?? []),
      ]);

      expect(findings.length, fixture.name).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        status: "found",
        patternId: "P05-V2",
        severity: "info",
        confidence: "low",
      });
    },
  );

  it("does not include sensitive form values in evidence", () => {
    const file = makeFile(
      "src/app/actions.ts",
      action(
        "const secret = 'pack018-secret-value'; await prisma.project.update({ where: { id: formData.get('id') }, data: { secret } });",
        "saveSecret",
      ),
    );

    const findings = serverActionAuthV2Detector.detect(file);

    expect(findings.length).toBeGreaterThan(0);
    expect(findings[0]?.evidence).not.toContain("pack018-secret-value");
  });

  it("registers P05 without asserting build order", () => {
    expect(getRegisteredAuditV2DetectorIds()).toContain("P05-V2");
    expect(getMissingAuditV2DetectorIds()).not.toContain("P05-V2");
  });
});
