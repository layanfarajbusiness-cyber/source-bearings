import { describe, expect, test } from "vitest";
import type { ClassifiedFile } from "@procli/quality/classifier/file-classification.types";
import type { Finding } from "@procli/quality/findings/finding.types";
import type { RuleContextLike } from "@procli/quality/rules/core/rule.types";
import { d005RouteHandlerTooManyJobs } from "@procli/quality/rules/api/d005-route-handler-too-many-jobs";
import { d006RawInputWithoutValidationBoundary } from "@procli/quality/rules/api/d006-raw-input-without-validation-boundary";
import { d009InconsistentApiResponseShape } from "@procli/quality/rules/api/d009-inconsistent-api-response-shape";
import { d012RepeatedApiClientLogic } from "@procli/quality/rules/api/d012-repeated-api-client-logic";
import { d014InconsistentApiErrorHandling } from "@procli/quality/rules/api/d014-inconsistent-api-error-handling";
import { d015UnclearApiResult } from "@procli/quality/rules/api/d015-unclear-api-result";
import { c008TooManyReactHooks } from "@procli/quality/rules/code-quality/c008-too-many-react-hooks";
import { b001OversizedComponents } from "@procli/quality/rules/ui/b001-oversized-component";
import { b002DirectApiCallInComponents } from "@procli/quality/rules/ui/b002-direct-api-call-in-component";
import { b003ComplexJsxLogic } from "@procli/quality/rules/ui/b003-complex-jsx-logic";
import { b007MissingLoadingState } from "@procli/quality/rules/ui/b007-missing-loading-state";
import { b008MissingErrorState } from "@procli/quality/rules/ui/b008-missing-error-state";
import { b009TooManyVisualSections } from "@procli/quality/rules/ui/b009-too-many-visual-sections";
import { u013ComponentContainsTooManyJSXElements } from "@procli/quality/rules/ui/u013-component-contains-too-many-jsx-elements";
import { u014AsyncUIIsMissingLoadingOrEmptyState } from "@procli/quality/rules/ui/u014-async-ui-is-missing-loading-or-empty-state";
import { u015DataLoadingUIIsMissingErrorHandling } from "@procli/quality/rules/ui/u015-data-loading-ui-is-missing-error-handling";

describe("Wave 7 API/data boundary deep migration", () => {
  test("D-005 reports route handlers with multiple strong responsibility signals through the pipeline", () => {
    const findings = d005RouteHandlerTooManyJobs.detect(parsedContext(parsedFile(
      "src/app/api/orders/route.ts",
      `
        export async function POST(request: Request) {
          try {
            const body = await request.json();
            const parsed = OrderSchema.parse(body);
            const session = await requireAuth();
            const order = await db.order.create({ data: parsed });
            const payment = await fetch("https://payments.example/charge");
            const active = parsed.plan === "pro" && order.total > 0;
            const dto = [order].map((item) => ({ id: item.id, active }));
            console.log(session.user.id, payment.status);
            return Response.json({ ok: true, data: dto }, { status: 201 });
          } catch (error) {
            return Response.json({ ok: false, error: String(error) }, { status: 500 });
          }
        }
      `,
    )));

    const finding = first(findings, "D-005");
    expect(finding).toMatchObject({
      ruleId: "D-005",
      visibility: "visible",
      evidenceStrength: "strong",
    });
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(80);
  });

  test("D-005 downgrades route handlers that delegate to service and response helpers", () => {
    const findings = d005RouteHandlerTooManyJobs.detect(parsedContext(parsedFile(
      "src/app/api/orders/route.ts",
      `
        export async function POST(request: Request) {
          const body = await request.json();
          const parsed = OrderSchema.parse(body);
          const result = await orderService.createOrder(parsed);
          return successResponse(result);
        }
      `,
    )));

    expect(findings.filter((finding) => finding.visibility === "visible")).toHaveLength(0);
  });

  test("D-006 reports raw request input before validation and keeps quality-only wording", () => {
    const findings = d006RawInputWithoutValidationBoundary.detect(parsedContext(parsedFile(
      "src/app/api/users/route.ts",
      `
        export async function POST(request: Request) {
          const body = await request.json();
          return Response.json({ ok: true, data: await createUser(body.email) });
        }
      `,
    )));
    const finding = first(findings, "D-006");

    expect(finding).toMatchObject({
      ruleId: "D-006",
      visibility: "visible",
      evidenceStrength: "strong",
    });
    expect(JSON.stringify(finding).toLowerCase()).not.toMatch(/vulnerability|exploit|attack|security scanner/);
  });

  test("D-006 suppresses schema validation boundaries", () => {
    const findings = d006RawInputWithoutValidationBoundary.detect(parsedContext(parsedFile(
      "src/app/api/users/route.ts",
      `
        const UserSchema = z.object({ email: z.string().email() });
        export async function POST(request: Request) {
          const body = await request.json();
          const input = UserSchema.safeParse(body);
          if (!input.success) return Response.json({ ok: false, error: "Invalid input" });
          return Response.json({ ok: true, data: await createUser(input.data.email) });
        }
      `,
    )));

    expect(findings).toHaveLength(0);
  });

  test("Wave 7 grouped API/data rules still fire on bad cases and stay quiet on helpers", () => {
    const inconsistent = d009InconsistentApiResponseShape.detect(parsedContext(parsedFile(
      "src/app/api/users/route.ts",
      `
        export async function GET(request: Request) {
          if (request.headers.get("x-mode") === "raw") return Response.json(users);
          if (request.headers.get("x-mode") === "wrapped") return Response.json({ success: true, data: users });
          return Response.json({ data: users });
        }
      `,
    )));
    expect(first(inconsistent, "D-009")).toBeDefined();

    const repeatedClient = d012RepeatedApiClientLogic.detect(parsedContext(
      parsedFile("src/services/a.ts", "export async function a() { const r = await fetch('/api/a', { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error('bad'); return r.json(); }"),
      parsedFile("src/features/b.ts", "export async function b() { const r = await fetch('/api/b', { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error('bad'); return r.json(); }"),
      parsedFile("src/lib/c.ts", "export async function c() { const r = await fetch('/api/c', { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error('bad'); return r.json(); }"),
    ));
    expect(first(repeatedClient, "D-012")?.visibility).toBe("visible");

    const mixedErrors = d014InconsistentApiErrorHandling.detect(parsedContext(
      parsedFile("src/api/users/list.ts", "export async function listUsers() { try { return await loadUsers(); } catch (error) { return { error: String(error) }; } }"),
      parsedFile("src/api/users/detail.ts", "export async function getUser() { try { return await loadUser(); } catch (error) { throw error; } }"),
      parsedFile("src/api/users/search.ts", "export async function searchUsers() { try { return await search(); } catch (error) { return null; } }"),
    ));
    expect(first(mixedErrors, "D-014")).toBeDefined();

    const unclear = d015UnclearApiResult.detect(parsedContext(parsedFile(
      "src/services/users.ts",
      "export async function loadUser(id: string) { const response = await fetch('/api/users/' + id); if (!response.ok) return null; return response.json(); }",
    )));
    expect(first(unclear, "D-015")).toBeDefined();
  });
});

describe("Wave 8 UI async and component behavior deep migration", () => {
  test("U-013 downgrades large clean layout and reports mixed large JSX through pipeline metadata", () => {
    const cleanLayout = u013ComponentContainsTooManyJSXElements.detect(uiContext(uiFile(
      "src/components/LargeLayout.tsx",
      `export function LargeLayout() { return <section>${Array.from({ length: 80 }, (_, index) => `<div>Item ${index}</div>`).join("")}</section>; }`,
      100,
    )));
    expect(cleanLayout.filter((finding) => finding.visibility === "visible")).toHaveLength(0);

    const mixed = u013ComponentContainsTooManyJSXElements.detect(uiContext(uiFile(
      "src/components/LargeInteractivePanel.tsx",
      `
        export function LargeInteractivePanel() {
          const [open, setOpen] = useState(false);
          useEffect(() => { fetch("/api/users").then(() => setOpen(true)); }, []);
          function handleSave() { setOpen(false); }
          return <section onClick={handleSave}>
            ${Array.from({ length: 90 }, (_, index) => `<div>{open ? "Open" : "Closed"} ${index}</div>`).join("\n")}
          </section>;
        }
      `,
      130,
    )));

    const finding = first(mixed, "U-013");
    expect(finding).toBeDefined();
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(60);
    expect(finding?.evidenceStrength).toMatch(/medium|strong/);
  });

  test("U-014 and U-015 detect missing async recovery states but suppress complete UI states", () => {
    const bad = uiContext(uiFile(
      "src/components/UsersPanel.tsx",
      `
        "use client";
        export function UsersPanel() {
          const [users, setUsers] = useState([]);
          useEffect(() => { fetch("/api/users").then((response) => response.json()).then(setUsers); }, []);
          return <section>{users.map((user) => <p>{user.name}</p>)}</section>;
        }
      `,
    ));

    expect(first(u014AsyncUIIsMissingLoadingOrEmptyState.detect(bad), "U-014")).toBeDefined();
    expect(first(u015DataLoadingUIIsMissingErrorHandling.detect(bad), "U-015")).toBeDefined();

    const good = uiContext(uiFile(
      "src/components/UsersPanel.tsx",
      `
        "use client";
        export function UsersPanel() {
          const { data: users, isLoading, error } = useUsersQuery();
          if (isLoading) return <Skeleton />;
          if (error) return <ErrorState error={error} />;
          if (users.length === 0) return <EmptyState />;
          return <section>{users.map((user) => <p>{user.name}</p>)}</section>;
        }
      `,
    ));

    expect(u014AsyncUIIsMissingLoadingOrEmptyState.detect(good)).toHaveLength(0);
    expect(u015DataLoadingUIIsMissingErrorHandling.detect(good)).toHaveLength(0);
  });

  test("B-rules keep direct API and missing async state behavior while custom hook patterns stay quiet", () => {
    const directApi = b002DirectApiCallInComponents.detect(parsedContext(parsedFile(
      "src/components/UserPanel.tsx",
      `
        export function UserPanel() {
          useEffect(() => { fetch("/api/users").then((response) => response.json()); }, []);
          return <section>Users</section>;
        }
      `,
      "tsx",
    )));
    expect(first(directApi, "B-002")).toBeDefined();

    const missingLoading = b007MissingLoadingState.detect(parsedContext(parsedFile(
      "src/components/UserPanel.tsx",
      "export function UserPanel() { const { data } = useQuery({ queryKey: ['users'], queryFn: loadUsers }); return <section>{data.map((user) => <p>{user.name}</p>)}</section>; }",
      "tsx",
    )));
    expect(first(missingLoading, "B-007")).toBeDefined();

    const missingError = b008MissingErrorState.detect(parsedContext(parsedFile(
      "src/components/UserPanel.tsx",
      "export function UserPanel() { const { data, isLoading } = useQuery({ queryKey: ['users'], queryFn: loadUsers }); if (isLoading) return <Skeleton />; return <section>{data.map((user) => <p>{user.name}</p>)}</section>; }",
      "tsx",
    )));
    expect(first(missingError, "B-008")).toBeDefined();

    const customHook = b002DirectApiCallInComponents.detect(parsedContext(parsedFile(
      "src/components/UserPanel.tsx",
      "export function UserPanel() { const { data, loading, error } = useUsersData(); if (loading) return <Skeleton />; if (error) return <ErrorState />; return <section>{data.length}</section>; }",
      "tsx",
    )));
    expect(customHook.filter((finding) => finding.visibility === "visible")).toHaveLength(0);
  });

  test("B-001 only makes large components loud when mixed responsibility evidence is present", () => {
    const layoutOnly = b001OversizedComponents.detect(parsedContext(parsedFile(
      "src/components/LargeLayout.tsx",
      `export function LargeLayout() { return <main>${Array.from({ length: 100 }, (_, index) => `<section><p>${index}</p></section>`).join("")}</main>; }`,
      "tsx",
    )));
    expect(layoutOnly.filter((finding) => finding.visibility === "visible")).toHaveLength(0);

    const mixed = b001OversizedComponents.detect(parsedContext(parsedFile(
      "src/components/MixedPanel.tsx",
      `
        export function MixedPanel() {
          ${Array.from({ length: 10 }, (_, index) => `const [state${index}, setState${index}] = useState(false);`).join("\n")}
          ${Array.from({ length: 12 }, (_, index) => `function handle${index}() { if (state${index % 10}) setState${index % 10}(false); }`).join("\n")}
          return <main>${Array.from({ length: 95 }, (_, index) => `<button onClick={handle${index % 12}}>Item ${index}</button>`).join("")}</main>;
        }
      `,
      "tsx",
    )));
    expect(first(mixed, "B-001")).toBeDefined();
  });

  test("B-003 detects repeated mixed JSX logic and downgrades simple conditional rendering", () => {
    const complex = b003ComplexJsxLogic.detect(parsedContext(parsedFile(
      "src/components/UserCards.tsx",
      `
        export function UserCards({ users, activeRole, loading, error }) {
          return <section>
            {loading ? <Spinner /> : error ? <ErrorState /> : users.filter((user) => user.role === activeRole).map((user) => (
              user.status === "active" && user.plan === "pro"
                ? <ProCard user={user} action={user.balance > 0 ? "charge" : "review"} />
                : <BasicCard user={user} action={user.blocked ? "unblock" : "upgrade"} />
            ))}
            {users.length > 0 && activeRole === "admin" && <AdminTools users={users.filter((user) => user.role === "admin")} />}
          </section>;
        }
      `,
      "tsx",
    )));
    const complexFinding = first(complex, "B-003");

    expect(complexFinding).toBeDefined();
    expect(complexFinding?.detectionScore).toBeGreaterThanOrEqual(60);
    expect(["visible", "shadow"]).toContain(complexFinding?.visibility);

    const simple = b003ComplexJsxLogic.detect(parsedContext(parsedFile(
      "src/components/SimpleState.tsx",
      "export function SimpleState({ loading }) { return <section>{loading ? <Spinner /> : <Content />}</section>; }",
      "tsx",
    )));

    expect(simple.filter((finding) => finding.visibility === "visible")).toHaveLength(0);
  });

  test("B-009 ignores clean composed landing shells and detects unrelated inline sections", () => {
    const composed = b009TooManyVisualSections.detect(parsedContext(parsedFile(
      "src/app/page.tsx",
      `
        import { HeroSection, FeaturesSection, PricingSection, FaqSection, FooterSection } from "@/sections";
        export function LandingPage() {
          return <main>
            <HeroSection />
            <FeaturesSection />
            <PricingSection />
            <FaqSection />
            <FooterSection />
          </main>;
        }
      `,
      "tsx",
    )));
    expect(composed.filter((finding) => finding.visibility === "visible")).toHaveLength(0);

    const inlineSections = Array.from({ length: 9 }, (_, index) => `
      <section className="grid gap-4">
        <h2>Section ${index}</h2>
        <Card><Panel><Widget value={items.length + ${index}} /></Panel></Card>
      </section>
    `).join("\n");
    const noisyPage = b009TooManyVisualSections.detect(parsedContext(parsedFile(
      "src/app/dashboard/page.tsx",
      `
        export function DashboardPage() {
          const [filter, setFilter] = useState("all");
          useEffect(() => { fetch("/api/dashboard"); }, [filter]);
          function handleRefresh() { setFilter("all"); }
          return <main onClick={handleRefresh}>
            ${inlineSections}
          </main>;
        }
      `,
      "tsx",
    )));
    const finding = first(noisyPage, "B-009");

    expect(finding).toBeDefined();
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(60);
  });

  test("C-008 downgrades focused hook groups and detects mixed hook responsibilities", () => {
    const focused = c008TooManyReactHooks.detect(codeQualityContext(uiFile(
      "src/components/FocusedForm.tsx",
      `
        export function FocusedForm() {
          const name = useField("name");
          const email = useField("email");
          const phone = useField("phone");
          const city = useField("city");
          const country = useField("country");
          const postal = useField("postal");
          const submit = useSubmitForm();
          return <form>{name.input}{email.input}{phone.input}{city.input}{country.input}{postal.input}<button onClick={submit}>Save</button></form>;
        }
      `,
    )));
    expect(focused.filter((finding: Finding) => finding.visibility === "visible")).toHaveLength(0);

    const mixed = c008TooManyReactHooks.detect(codeQualityContext(uiFile(
      "src/components/MixedHooks.tsx",
      `
        export function MixedHooks() {
          const [name, setName] = useState("");
          const [open, setOpen] = useState(false);
          const [selected, setSelected] = useState(null);
          const [dirty, setDirty] = useState(false);
          const ref = useRef(null);
          const users = useQuery({ queryKey: ["users"], queryFn: loadUsers });
          const form = useForm();
          useEffect(() => { fetch("/api/users"); }, []);
          useEffect(() => { if (dirty) setOpen(true); }, [dirty]);
          const filtered = useMemo(() => users.data?.filter((user) => user.name.includes(name)), [users.data, name]);
          const save = useCallback(() => setDirty(false), []);
          function handleSelect(user) { setSelected(user); setOpen(true); }
          function handleReset() { setName(""); setSelected(null); setDirty(false); }
          function handleClose() { setOpen(false); }
          return <section ref={ref}><button onClick={handleReset}>Reset</button>{filtered?.map((user) => <button onClick={() => handleSelect(user)}>{user.name}</button>)}</section>;
        }
      `,
    )));
    const finding = first(mixed, "C-008");

    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.evidenceStrength).toBe("strong");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(80);
  });
});

type TestParsedFile = {
  ok: true;
  filePath: string;
  path: string;
  source: string;
  content: string;
  language: string;
  roles: string[];
  lineCount: number;
};

type TestQualityFile = ClassifiedFile & {
  content: string;
  isIgnored: boolean;
  isGenerated: boolean;
  metrics: {
    lineCount: number;
    sizeBytes: number;
    nonEmptyLineCount: number;
    importCount: number;
    exportCount: number;
    functionCount: number;
    componentCount: number;
    hookCount: number;
    typeShapeCount: number;
  };
};

function parsedFile(
  filePath: string,
  source: string,
  language = "typescript",
): TestParsedFile {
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

function parsedContext(...parsedFiles: TestParsedFile[]): RuleContextLike {
  return {
    parsedFiles,
    options: {},
    rootPath: ".",
  };
}

function uiFile(
  filePath: string,
  source: string,
  lineCount?: number,
): TestQualityFile {
  return {
    filePath,
    relativePath: filePath,
    absolutePath: `/repo/${filePath}`,
    source,
    content: source,
    roles: ["component"],
    primaryRole: "component",
    layer: "components",
    runtime: "client",
    language: "typescript-react",
    confidence: "confirmed",
    signals: [],
    reasons: [],
    isIgnored: false,
    isGenerated: false,
    metrics: {
      lineCount: lineCount ?? source.split(/\r?\n/).length,
      sizeBytes: source.length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 0,
      exportCount: 1,
      functionCount: 1,
      componentCount: 1,
      hookCount: 0,
      typeShapeCount: 0,
    },
  };
}

function uiContext(...files: TestQualityFile[]): RuleContextLike {
  return {
    rootPath: ".",
    files,
  };
}

function codeQualityContext(...files: TestQualityFile[]): RuleContextLike {
  return {
    rootPath: ".",
    files,
    enabledRuleIds: [],
    disabledRuleIds: [],
    includeGenerated: false,
  };
}

function first(findings: Finding[], ruleId: string): Finding | undefined {
  return findings.find((finding) => finding.ruleId === ruleId);
}
