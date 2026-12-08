import { describe, expect, test } from "vitest";
import type { FileContext } from "@procli/quality/context/file-context";
import type { Finding } from "@procli/quality/findings/finding.types";
import { runPerformanceRules } from "@procli/quality/rules/performance";

describe("Wave 11 performance deep migration", () => {
  test("P-002 detects independent sequential awaits with pipeline metadata", () => {
    const findings = runPerformanceRules({
      files: [file("src/app/dashboard/page.tsx", `
        async function getUsers() {
          return fetch("https://api.example.com/users");
        }

        async function getOrders() {
          return fetch("https://api.example.com/orders");
        }

        export default async function DashboardPage() {
          const users = await getUsers();
          const orders = await getOrders();
          return <main>{String(users)}{String(orders)}</main>;
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });

    const finding = first(findings, "P-002");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.severity).toBe("warning");
    expect(finding?.confidence).toBe("confirmed");
    expect(finding?.evidenceStrength).toBe("strong");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(80);
    expect(evidenceText(finding)).toMatch(/Positive signal:.*Promise\.all/i);
  });

  test("P-002 suppresses dependent and order-sensitive sequential awaits", () => {
    const dependent = runPerformanceRules({
      files: [file("src/app/orders/page.tsx", `
        export default async function OrdersPage() {
          const user = await getCurrentUser();
          const orders = await getOrdersForUser(user.id);
          return <main>{orders.length}</main>;
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(dependent).toHaveLength(0);

    const mutation = runPerformanceRules({
      files: [file("src/server/orders.ts", `
        export async function submitOrder(input) {
          const order = await createOrder(input);
          const receipt = await sendReceipt(order.id);
          return receipt;
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(mutation).toHaveLength(0);

    const transaction = runPerformanceRules({
      files: [file("src/server/billing.ts", `
        export async function updateBilling(tx) {
          const customer = await tx.customer.update({});
          const invoice = await tx.invoice.create({ customerId: customer.id });
          return invoice;
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(transaction).toHaveLength(0);
  });

  test("P-002 suppresses auth, retry, loops, tests, and intentional ordering", () => {
    const authFirst = runPerformanceRules({
      files: [file("src/app/account/page.tsx", `
        export default async function AccountPage() {
          const session = await requireAuth();
          const account = await getAccount(session.userId);
          return <main>{account.name}</main>;
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(authFirst).toHaveLength(0);

    const retryFlow = runPerformanceRules({
      files: [file("src/server/sync.ts", `
        export async function syncWithBackoff() {
          const first = await retry(() => getPrimary());
          const second = await retry(() => getReplica());
          return [first, second];
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(retryFlow).toHaveLength(0);

    const loopFlow = runPerformanceRules({
      files: [file("src/server/import.ts", `
        export async function importRows(rows) {
          for (const row of rows) {
            const parsed = await readRow(row);
            const enriched = await loadMetadata(row.id);
            console.log(parsed, enriched);
          }
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(loopFlow).toHaveLength(0);

    const testFile = runPerformanceRules({
      files: [file("tests/account.test.ts", `
        test("loads account", async () => {
          const user = await getUser();
          const account = await getAccount();
          expect(user.id).toBe(account.userId);
        });
      `, { isTestFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(testFile).toHaveLength(0);

    const intentional = runPerformanceRules({
      files: [file("src/server/report.ts", `
        export async function buildReport() {
          // Intentionally sequential because the upstream API rate limits parallel calls.
          const users = await getUsers();
          const orders = await getOrders();
          return { users, orders };
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });
    expect(intentional).toHaveLength(0);
  });

  test("P-002 weak evidence becomes shadow and stays out of visible assertions", () => {
    const findings = runPerformanceRules({
      files: [file("src/server/bootstrap.ts", `
        export async function bootstrap() {
          const first = await initializeCache();
          const second = await initializeSearch();
          return { first, second };
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-002"],
    });

    const finding = first(findings, "P-002");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("shadow");
    expect(finding?.severity).toBe("info");
    expect(finding?.confidence).toBe("possible");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(40);
    expect(findings.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("P-001 detects primary client useEffect data loading and suppresses event/query patterns", () => {
    const bad = runPerformanceRules({
      files: [file("src/components/UsersPanel.tsx", `
        "use client";
        import { useEffect, useState } from "react";
        export function UsersPanel() {
          const [users, setUsers] = useState([]);
          const [loading, setLoading] = useState(true);
          useEffect(() => {
            fetch("/api/users").then((response) => response.json()).then((data) => {
              setUsers(data);
              setLoading(false);
            });
          }, []);
          return <ul>{loading ? "Loading" : users.map((user) => <li>{user.name}</li>)}</ul>;
        }
      `)],
      enabledRuleIds: ["P-001"],
    });
    const finding = first(bad, "P-001");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.severity).toBe("info");
    expect(finding?.detectionScore).toBeLessThanOrEqual(50);

    const eventFetch = runPerformanceRules({
      files: [file("src/components/SearchButton.tsx", `
        "use client";
        export function SearchButton() {
          const handleClick = async () => fetch("/api/search");
          return <button onClick={handleClick}>Search</button>;
        }
      `)],
      enabledRuleIds: ["P-001"],
    });
    expect(eventFetch.filter((item) => item.visibility === "visible")).toHaveLength(0);

    const queryHook = runPerformanceRules({
      files: [file("src/components/UsersPanel.tsx", `
        "use client";
        export function UsersPanel() {
          const { data } = useQuery({ queryKey: ["users"], queryFn: () => fetch("/api/users") });
          return <ul>{data?.map((user) => <li>{user.name}</li>)}</ul>;
        }
      `)],
      enabledRuleIds: ["P-001"],
    });
    expect(queryHook.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("P-006 detects inline props in large mapped lists and ignores one-off inline props", () => {
    const bad = runPerformanceRules({
      files: [file("src/components/UserList.tsx", `
        function UserRow(props) { return <li style={props.style}>{props.user.name}</li>; }
        export function UserList({ users }) {
          return <ul>{users.map((user) => <UserRow key={user.id} user={user} style={{ display: "flex" }} onSelect={() => user.id} />)}</ul>;
        }
      `)],
      enabledRuleIds: ["P-006"],
    });
    const finding = first(bad, "P-006");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.severity).toBe("info");

    const outsideList = runPerformanceRules({
      files: [file("src/components/Button.tsx", `
        export function Button() {
          return <ActionButton style={{ display: "flex" }} onClick={() => undefined} />;
        }
      `)],
      enabledRuleIds: ["P-006"],
    });
    expect(outsideList).toHaveLength(0);

    const memoized = runPerformanceRules({
      files: [file("src/components/UserList.tsx", `
        import { memo, useCallback } from "react";
        const UserRow = memo(function UserRow(props) { return <li>{props.user.name}</li>; });
        export function UserList({ users }) {
          const onSelect = useCallback((user) => user.id, []);
          return <ul>{users.map((user) => <UserRow key={user.id} user={user} onSelect={onSelect} />)}</ul>;
        }
      `)],
      enabledRuleIds: ["P-006"],
    });
    expect(memoized.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("P-009 detects server fetch without cache strategy and suppresses explicit strategies", () => {
    const bad = runPerformanceRules({
      files: [file("src/app/products/page.tsx", `
        export default async function ProductsPage() {
          const response = await fetch("https://api.example.com/products");
          const products = await response.json();
          return <main>{products.length}</main>;
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-009"],
    });
    const finding = first(bad, "P-009");
    expect(finding).toBeDefined();
    expect(finding?.visibility).toBe("visible");
    expect(finding?.detectionScore).toBeGreaterThanOrEqual(80);

    const revalidated = runPerformanceRules({
      files: [file("src/app/products/page.tsx", `
        export default async function ProductsPage() {
          const response = await fetch("https://api.example.com/products", { next: { revalidate: 60 } });
          const products = await response.json();
          return <main>{products.length}</main>;
        }
      `, { isClientFile: false, isServerFile: true })],
      enabledRuleIds: ["P-009"],
    });
    expect(revalidated.filter((item) => item.visibility === "visible")).toHaveLength(0);

    const dynamic = runPerformanceRules({
      files: [file("src/app/api/search/route.ts", `
        export async function GET(request) {
          const query = request.nextUrl.searchParams.get("q");
          const response = await fetch("https://api.example.com/search?q=" + query);
          return Response.json(await response.json());
        }
      `, { isClientFile: false, isServerFile: true, isRouteFile: true, isApiFile: true })],
      enabledRuleIds: ["P-009"],
    });
    expect(dynamic.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("P-010 detects repeated Date/Intl allocation in list render and suppresses helper extraction", () => {
    const bad = runPerformanceRules({
      files: [file("src/components/Orders.tsx", `
        export function Orders({ orders }) {
          return <ul>{orders.map((order) => <li>{new Intl.DateTimeFormat("en-US").format(new Date(order.createdAt))}</li>)}</ul>;
        }
      `)],
      enabledRuleIds: ["P-010"],
    });
    const finding = first(bad, "P-010");
    expect(finding).toBeDefined();
    expect(finding?.severity).toBe("info");

    const helper = runPerformanceRules({
      files: [file("src/components/Orders.tsx", `
        const dateFormatter = new Intl.DateTimeFormat("en-US");
        function formatDate(value) { return dateFormatter.format(new Date(value)); }
        export function Orders({ orders }) {
          return <ul>{orders.map((order) => <li>{formatDate(order.createdAt)}</li>)}</ul>;
        }
      `)],
      enabledRuleIds: ["P-010"],
    });
    expect(helper.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("P-011 detects JSON.parse in render/list path and suppresses loader/event/useMemo parsing", () => {
    const bad = runPerformanceRules({
      files: [file("src/components/ConfigPreview.tsx", `
        export function ConfigPreview({ configs }) {
          return <ul>{configs.map((config) => <li>{JSON.parse(config).name}</li>)}</ul>;
        }
      `)],
      enabledRuleIds: ["P-011"],
    });
    const finding = first(bad, "P-011");
    expect(finding).toBeDefined();
    expect(finding?.severity).toBe("info");

    const memoized = runPerformanceRules({
      files: [file("src/components/ConfigPreview.tsx", `
        import { useMemo } from "react";
        export function ConfigPreview({ config }) {
          const parsed = useMemo(() => JSON.parse(config), [config]);
          return <pre>{parsed.name}</pre>;
        }
      `)],
      enabledRuleIds: ["P-011"],
    });
    expect(memoized.filter((item) => item.visibility === "visible")).toHaveLength(0);

    const eventHandler = runPerformanceRules({
      files: [file("src/components/ConfigButton.tsx", `
        export function ConfigButton({ config }) {
          const handleClick = () => JSON.parse(config);
          return <button onClick={handleClick}>Parse</button>;
        }
      `)],
      enabledRuleIds: ["P-011"],
    });
    expect(eventHandler.filter((item) => item.visibility === "visible")).toHaveLength(0);
  });

  test("Wave 11 findings include pipeline metadata and remain conservative", () => {
    const findings = runPerformanceRules({
      files: [
        file("src/components/Orders.tsx", "export function Orders({ orders }) { return <ul>{orders.map((order) => <li>{new Date(order.createdAt).toLocaleDateString()}</li>)}</ul>; }"),
        file("src/app/products/page.tsx", "export default async function Page() { const r = await fetch('https://api.example.com/products'); return <main>{String(r)}</main>; }", { isClientFile: false, isServerFile: true }),
      ],
      enabledRuleIds: ["P-010", "P-009"],
    });

    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.detectionScore !== undefined)).toBe(true);
    expect(findings.every((finding) => finding.evidenceStrength !== undefined)).toBe(true);
    expect(findings.filter((finding) => finding.ruleId === "P-010").every((finding) => finding.severity === "info" || finding.visibility === "shadow")).toBe(true);
  });
});

function file(filePath: string, source: string, overrides: Partial<FileContext> = {}): FileContext {
  return {
    filePath,
    absolutePath: `/repo/${filePath}`,
    relativePath: filePath,
    extension: filePath.match(/\.[^.]+$/)?.[0] ?? "",
    status: "ready",
    source,
    content: source,
    classification: {
      role: filePath.endsWith(".tsx") ? "component" : "source",
      roles: filePath.endsWith(".tsx") ? ["component"] : ["source"],
      layer: filePath.split("/")[1] ?? "src",
      runtime: overrides.isServerFile ? "server" : "client",
      language: filePath.endsWith(".tsx") ? "typescript-react" : "typescript",
      reasons: [],
    },
    metrics: {
      sizeBytes: source.length,
      lineCount: source.split(/\r?\n/).length,
      nonEmptyLineCount: source.split(/\r?\n/).filter((line) => line.trim()).length,
      importCount: 0,
      exportCount: 1,
      functionCount: 1,
      componentCount: filePath.endsWith(".tsx") ? 1 : 0,
      hookCount: 0,
      typeShapeCount: 0,
    },
    isIgnored: false,
    isGenerated: false,
    isTestFile: false,
    isClientFile: overrides.isClientFile ?? !overrides.isServerFile,
    isServerFile: overrides.isServerFile ?? false,
    isRouteFile: overrides.isRouteFile ?? false,
    isApiFile: overrides.isApiFile ?? false,
    isConfigFile: false,
    isEmpty: source.trim().length === 0,
    errors: [],
    warnings: [],
    metadata: {},
    ...overrides,
  } as FileContext;
}

function first(findings: Finding[], ruleId: string): Finding | undefined {
  return findings.find((finding) => finding.ruleId === ruleId);
}

function evidenceText(finding: Finding | undefined): string {
  return (finding?.evidence ?? [])
    .map((entry) => {
      if (typeof entry === "string") return entry;
      return [
        entry.message,
        entry.description,
        entry.value,
        entry.pattern,
        entry.reason,
        entry.snippet,
        entry.text,
      ].filter(Boolean).join(" ");
    })
    .join("\n");
}
