/**
 * The labelled cases themselves.
 *
 * Grouped by the decision each set of cases is evidence for:
 *
 *   1. `chartCandidateCases`   — rules proposed for the route chart. These
 *      interrupt someone reading a flowchart, so they carry the highest
 *      precision bar in the system.
 *   2. `buyerConsequenceCases` — rules proposed as buyer-visible. A buyer
 *      cannot read the detector, so a false positive here is a false claim
 *      made to a non-engineer.
 *   3. `weakRuleCases`         — rules proposed to be off by default. The
 *      cases are deliberately *idiomatic* code: the claim under test is that
 *      these rules fire on code a competent engineer would not change.
 *   4. `duplicationCases`      — one file per rule family, written to contain
 *      exactly one underlying problem. Whatever fires on it beyond one rule is
 *      measured duplication.
 *
 * Negative cases are the expensive half and the honest half. A corpus of only
 * positives measures nothing.
 */
import type { LabelledCase } from "./display-policy-corpus";

const USE_CLIENT = `"use client";`;

/** Rules proposed for `displayTier: "chart"`. */
export const chartCandidateCases: readonly LabelledCase[] = [
  {
    id: "b012-positive",
    ruleId: "B-012",
    label: "positive",
    rationale:
      "A use client file importing node:fs cannot work in a browser bundle. The route that renders this component is broken at build or at runtime, which is exactly what a route chart exists to show.",
    subject: "components/ReportPanel.tsx",
    files: {
      "components/ReportPanel.tsx": `
${USE_CLIENT}
import fs from "node:fs";
import { cookies } from "next/headers";

export function ReportPanel() {
  const template = fs.readFileSync("./report.hbs", "utf8");
  const session = cookies().get("session");
  return <pre>{template}{session?.value}</pre>;
}
`,
    },
  },
  {
    id: "b012-negative",
    ruleId: "B-012",
    label: "negative",
    rationale:
      "A client component receiving already-fetched data as props is the correct pattern. Nothing server-only crosses the boundary.",
    subject: "components/ReportPanel.tsx",
    files: {
      "components/ReportPanel.tsx": `
${USE_CLIENT}
import { useState } from "react";

export function ReportPanel({ template, sessionLabel }: { template: string; sessionLabel: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <section>
      <button onClick={() => setExpanded(!expanded)}>{sessionLabel}</button>
      {expanded ? <pre>{template}</pre> : null}
    </section>
  );
}
`,
    },
  },
  {
    id: "b013-positive",
    ruleId: "B-013",
    label: "positive",
    rationale:
      "A server component touching window and localStorage at module or render scope throws on the server. The route does not render.",
    subject: "app/dashboard/page.tsx",
    files: {
      "app/dashboard/page.tsx": `
export default function DashboardPage() {
  const theme = window.localStorage.getItem("theme");
  const width = document.body.clientWidth;
  return <main data-theme={theme}>{width}</main>;
}
`,
    },
  },
  {
    id: "b013-negative",
    ruleId: "B-013",
    label: "negative",
    rationale:
      "A server component that delegates browser work to a child client component is the documented pattern and must not be flagged.",
    subject: "app/dashboard/page.tsx",
    files: {
      "app/dashboard/page.tsx": `
import { ThemeToggle } from "../../components/ThemeToggle";

export default function DashboardPage() {
  return (
    <main>
      <ThemeToggle />
    </main>
  );
}
`,
      "components/ThemeToggle.tsx": `
${USE_CLIENT}
import { useState } from "react";

export function ThemeToggle() {
  const [theme, setTheme] = useState("light");
  return <button onClick={() => setTheme(theme === "light" ? "dark" : "light")}>{theme}</button>;
}
`,
    },
  },
  {
    id: "c004-positive",
    ruleId: "C-004",
    label: "positive",
    rationale:
      "A debugger statement on a request path halts execution under a debugger and ships to production if unnoticed.",
    subject: "services/pricing.ts",
    files: {
      "services/pricing.ts": `
export function priceOrder(total: number, discount: number): number {
  debugger;
  return Math.max(0, total - discount);
}
`,
    },
  },
  {
    id: "c004-negative",
    ruleId: "C-004",
    label: "negative",
    rationale:
      "The word debugger appearing inside a string or an identifier is not a debugger statement.",
    subject: "services/pricing.ts",
    files: {
      "services/pricing.ts": `
const debuggerLabel = "debugger disabled in production";

export function priceOrder(total: number, discount: number): number {
  if (process.env.NODE_ENV === "development") {
    console.info(debuggerLabel);
  }
  return Math.max(0, total - discount);
}
`,
    },
  },
  {
    id: "d006-positive",
    ruleId: "D-006",
    label: "positive",
    rationale:
      "A route handler reading the request body and passing it straight to a write is an unvalidated trust boundary. Every request through this route carries the defect.",
    subject: "app/api/orders/route.ts",
    files: {
      "app/api/orders/route.ts": `
import { saveOrder } from "../../../services/orders";

export async function POST(request: Request) {
  const body = await request.json();
  const saved = await saveOrder(body);
  return Response.json(saved);
}
`,
      "services/orders.ts": `
export async function saveOrder(order: unknown) {
  return { id: "order_1", order };
}
`,
    },
  },
  {
    id: "d006-negative",
    ruleId: "D-006",
    label: "negative",
    rationale:
      "The same handler with a schema parse at the boundary is the correct shape and must not be flagged.",
    subject: "app/api/orders/route.ts",
    files: {
      "app/api/orders/route.ts": `
import { z } from "zod";
import { saveOrder } from "../../../services/orders";

const orderSchema = z.object({ sku: z.string(), quantity: z.number().int().positive() });

export async function POST(request: Request) {
  const parsed = orderSchema.safeParse(await request.json());
  if (!parsed.success) {
    return Response.json({ error: "Invalid order" }, { status: 400 });
  }
  const saved = await saveOrder(parsed.data);
  return Response.json(saved);
}
`,
      "services/orders.ts": `
export async function saveOrder(order: { sku: string; quantity: number }) {
  return { id: "order_1", ...order };
}
`,
    },
  },
  {
    id: "d008-positive",
    ruleId: "D-008",
    label: "positive",
    rationale:
      "A Prisma query inside a rendered component puts data access on the render path, where it cannot be cached, retried or tested independently.",
    subject: "components/OrderList.tsx",
    files: {
      "components/OrderList.tsx": `
import { prisma } from "../lib/prisma";

export async function OrderList() {
  const orders = await prisma.order.findMany({ where: { status: "open" } });
  return <ul>{orders.map((order) => <li key={order.id}>{order.sku}</li>)}</ul>;
}
`,
      "lib/prisma.ts": `
export const prisma = { order: { findMany: async (_args: unknown) => [] as Array<{ id: string; sku: string }> } };
`,
    },
  },
  {
    id: "d008-negative",
    ruleId: "D-008",
    label: "negative",
    rationale:
      "The same view reading through a repository function keeps data access out of the component and must not be flagged.",
    subject: "components/OrderList.tsx",
    files: {
      "components/OrderList.tsx": `
import { listOpenOrders } from "../repositories/orders";

export async function OrderList() {
  const orders = await listOpenOrders();
  return <ul>{orders.map((order) => <li key={order.id}>{order.sku}</li>)}</ul>;
}
`,
      "repositories/orders.ts": `
import { prisma } from "../lib/prisma";

export async function listOpenOrders() {
  return prisma.order.findMany({ where: { status: "open" } });
}
`,
      "lib/prisma.ts": `
export const prisma = { order: { findMany: async (_args: unknown) => [] as Array<{ id: string; sku: string }> } };
`,
    },
  },
  {
    id: "r016-positive",
    ruleId: "R-016",
    label: "positive",
    rationale:
      "Mutating state in place and setting the same reference back means React does not re-render. The screen silently shows stale data.",
    subject: "components/Cart.tsx",
    files: {
      "components/Cart.tsx": `
${USE_CLIENT}
import { useState } from "react";

export function Cart() {
  const [items, setItems] = useState<string[]>([]);
  function addItem(sku: string) {
    items.push(sku);
    setItems(items);
  }
  return <button onClick={() => addItem("sku-1")}>{items.length}</button>;
}
`,
    },
  },
  {
    id: "r016-negative",
    ruleId: "R-016",
    label: "negative",
    rationale: "Replacing the array with a new reference is the correct update and must stay quiet.",
    subject: "components/Cart.tsx",
    files: {
      "components/Cart.tsx": `
${USE_CLIENT}
import { useState } from "react";

export function Cart() {
  const [items, setItems] = useState<string[]>([]);
  function addItem(sku: string) {
    setItems((current) => [...current, sku]);
  }
  return <button onClick={() => addItem("sku-1")}>{items.length}</button>;
}
`,
    },
  },
  {
    id: "x006-positive",
    ruleId: "X-006",
    label: "positive",
    rationale:
      "A client component importing a barrel that re-exports server-only code drags that code into the browser bundle. The failure belongs to every route that imports the barrel.",
    subject: "components/Sidebar.tsx",
    files: {
      "components/Sidebar.tsx": `
${USE_CLIENT}
import { formatLabel } from "../lib/index";

export function Sidebar({ label }: { label: string }) {
  return <aside>{formatLabel(label)}</aside>;
}
`,
      "lib/index.ts": `
export { formatLabel } from "./format-label";
export { readSecretConfig } from "./server-config";
`,
      "lib/format-label.ts": `
export function formatLabel(value: string) {
  return value.trim();
}
`,
      "lib/server-config.ts": `
import fs from "node:fs";

export function readSecretConfig() {
  return fs.readFileSync(process.env.SECRET_CONFIG_PATH ?? "/etc/secret", "utf8");
}
`,
    },
  },
  {
    id: "x006-negative",
    ruleId: "X-006",
    label: "negative",
    rationale:
      "A barrel that only re-exports browser-safe helpers is the ordinary case and must not be flagged.",
    subject: "components/Sidebar.tsx",
    files: {
      "components/Sidebar.tsx": `
${USE_CLIENT}
import { formatLabel } from "../lib/index";

export function Sidebar({ label }: { label: string }) {
  return <aside>{formatLabel(label)}</aside>;
}
`,
      "lib/index.ts": `
export { formatLabel } from "./format-label";
export { truncate } from "./truncate";
`,
      "lib/format-label.ts": `
export function formatLabel(value: string) {
  return value.trim();
}
`,
      "lib/truncate.ts": `
export function truncate(value: string, max: number) {
  return value.length > max ? value.slice(0, max) : value;
}
`,
    },
  },
];

/** Rules proposed as `buyerVisible`. */
export const buyerConsequenceCases: readonly LabelledCase[] = [
  {
    id: "b007-positive",
    ruleId: "B-007",
    label: "positive",
    rationale:
      "A component that fetches and renders with no pending branch shows an empty screen for the whole request. A buyer experiences this as the page being broken.",
    subject: "components/InvoiceList.tsx",
    files: {
      "components/InvoiceList.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function InvoiceList() {
  const [invoices, setInvoices] = useState<Array<{ id: string }>>([]);
  useEffect(() => {
    fetch("/api/invoices")
      .then((response) => response.json())
      .then(setInvoices)
      .catch(() => setInvoices([]));
  }, []);
  return <ul>{invoices.map((invoice) => <li key={invoice.id}>{invoice.id}</li>)}</ul>;
}
`,
    },
  },
  {
    id: "b007-negative",
    ruleId: "B-007",
    label: "negative",
    rationale: "The same list with an explicit pending branch is correct and must stay quiet.",
    subject: "components/InvoiceList.tsx",
    files: {
      "components/InvoiceList.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function InvoiceList() {
  const [invoices, setInvoices] = useState<Array<{ id: string }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    fetch("/api/invoices")
      .then((response) => response.json())
      .then(setInvoices)
      .catch(() => setFailed(true));
  }, []);
  if (failed) return <p role="alert">Could not load invoices.</p>;
  if (invoices === null) return <p>Loading invoices…</p>;
  if (invoices.length === 0) return <p>No invoices yet.</p>;
  return <ul>{invoices.map((invoice) => <li key={invoice.id}>{invoice.id}</li>)}</ul>;
}
`,
    },
  },
  {
    id: "b008-positive",
    ruleId: "B-008",
    label: "positive",
    rationale:
      "A component with a loading branch but no failure branch renders a permanent spinner when the request fails. The buyer sees a hang, not an error.",
    subject: "components/PaymentPanel.tsx",
    files: {
      "components/PaymentPanel.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function PaymentPanel() {
  const [payment, setPayment] = useState<{ id: string } | null>(null);
  useEffect(() => {
    fetch("/api/payment").then((response) => response.json()).then(setPayment);
  }, []);
  if (payment === null) return <p>Loading…</p>;
  return <p>{payment.id}</p>;
}
`,
    },
  },
  {
    id: "b008-negative",
    ruleId: "B-008",
    label: "negative",
    rationale: "The same panel with an error branch is correct.",
    subject: "components/PaymentPanel.tsx",
    files: {
      "components/PaymentPanel.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function PaymentPanel() {
  const [payment, setPayment] = useState<{ id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/payment")
      .then((response) => {
        if (!response.ok) throw new Error("Payment lookup failed");
        return response.json();
      })
      .then(setPayment)
      .catch((cause: Error) => setError(cause.message));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (payment === null) return <p>Loading…</p>;
  return <p>{payment.id}</p>;
}
`,
    },
  },
  {
    id: "d002-positive",
    ruleId: "D-002",
    label: "positive",
    rationale:
      "Parsing a response without checking status turns a 500 into whatever the error body happens to be. The buyer sees wrong data presented as real data.",
    subject: "services/billing.ts",
    files: {
      "services/billing.ts": `
export async function loadBalance() {
  const response = await fetch("https://billing.example.com/balance");
  const balance = await response.json();
  return balance.amount as number;
}
`,
    },
  },
  {
    id: "d002-negative",
    ruleId: "D-002",
    label: "negative",
    rationale: "A checked status is the correct shape.",
    subject: "services/billing.ts",
    files: {
      "services/billing.ts": `
export async function loadBalance() {
  const response = await fetch("https://billing.example.com/balance");
  if (!response.ok) {
    throw new Error(\`Balance lookup failed with \${response.status}\`);
  }
  const balance = await response.json();
  return balance.amount as number;
}
`,
    },
  },
  {
    id: "d010-positive",
    ruleId: "D-010",
    label: "positive",
    rationale:
      "An outbound call with no timeout means a slow third party becomes an indefinitely hung screen for the buyer.",
    subject: "services/shipping.ts",
    files: {
      "services/shipping.ts": `
export async function quoteShipping(postcode: string) {
  const response = await fetch(\`https://carrier.example.com/quote?postcode=\${postcode}\`);
  if (!response.ok) {
    throw new Error("Quote failed");
  }
  return response.json();
}
`,
    },
  },
  {
    id: "d010-negative",
    ruleId: "D-010",
    label: "negative",
    rationale: "The same call with an abort signal bounded by a timeout is correct.",
    subject: "services/shipping.ts",
    files: {
      "services/shipping.ts": `
export async function quoteShipping(postcode: string) {
  const response = await fetch(\`https://carrier.example.com/quote?postcode=\${postcode}\`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) {
    throw new Error("Quote failed");
  }
  return response.json();
}
`,
    },
  },
  {
    id: "r020-positive",
    ruleId: "R-020",
    label: "positive",
    rationale:
      "The same value held in local state, a context and localStorage drifts. The buyer sees two parts of one screen disagreeing.",
    subject: "components/ProfileName.tsx",
    files: {
      "components/ProfileName.tsx": `
${USE_CLIENT}
import { useContext, useEffect, useState } from "react";
import { ProfileContext } from "../context/profile-context";

export function ProfileName() {
  const context = useContext(ProfileContext);
  const [name, setName] = useState(context.name);
  useEffect(() => {
    const stored = window.localStorage.getItem("profile.name");
    if (stored) setName(stored);
  }, []);
  function rename(next: string) {
    setName(next);
    window.localStorage.setItem("profile.name", next);
    context.name = next;
  }
  return <input value={name} onChange={(event) => rename(event.target.value)} />;
}
`,
      "context/profile-context.ts": `
import { createContext } from "react";

export const ProfileContext = createContext({ name: "" });
`,
    },
  },
  {
    id: "r020-negative",
    ruleId: "R-020",
    label: "negative",
    rationale: "One owner for the value, read through context, is the correct shape.",
    subject: "components/ProfileName.tsx",
    files: {
      "components/ProfileName.tsx": `
${USE_CLIENT}
import { useContext } from "react";
import { ProfileContext } from "../context/profile-context";

export function ProfileName() {
  const { name, rename } = useContext(ProfileContext);
  return <input value={name} onChange={(event) => rename(event.target.value)} />;
}
`,
      "context/profile-context.ts": `
import { createContext } from "react";

export const ProfileContext = createContext({ name: "", rename: (_next: string) => {} });
`,
    },
  },
  {
    id: "u014-positive",
    ruleId: "U-014",
    label: "positive",
    rationale:
      "An async view with neither a loading nor an empty branch renders nothing on both the slow path and the no-data path.",
    subject: "components/SearchResults.tsx",
    files: {
      "components/SearchResults.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function SearchResults({ query }: { query: string }) {
  const [results, setResults] = useState<string[]>([]);
  useEffect(() => {
    fetch(\`/api/search?q=\${query}\`).then((response) => response.json()).then(setResults);
  }, [query]);
  return <ol>{results.map((result) => <li key={result}>{result}</li>)}</ol>;
}
`,
    },
  },
  {
    id: "u014-negative",
    ruleId: "U-014",
    label: "negative",
    rationale: "Loading, empty and error branches are all present.",
    subject: "components/SearchResults.tsx",
    files: {
      "components/SearchResults.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function SearchResults({ query }: { query: string }) {
  const [results, setResults] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch(\`/api/search?q=\${query}\`)
      .then((response) => {
        if (!response.ok) throw new Error("Search failed");
        return response.json();
      })
      .then(setResults)
      .catch((cause: Error) => setError(cause.message));
  }, [query]);
  if (error) return <p role="alert">{error}</p>;
  if (results === null) return <p>Searching…</p>;
  if (results.length === 0) return <p>No matches.</p>;
  return <ol>{results.map((result) => <li key={result}>{result}</li>)}</ol>;
}
`,
    },
  },
  {
    id: "u015-positive",
    ruleId: "U-015",
    label: "positive",
    rationale:
      "A data-loading view with no failure branch swallows the failure. The buyer cannot tell a broken page from an empty one.",
    subject: "components/TicketFeed.tsx",
    files: {
      "components/TicketFeed.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function TicketFeed() {
  const [tickets, setTickets] = useState<string[] | null>(null);
  useEffect(() => {
    fetch("/api/tickets").then((response) => response.json()).then(setTickets);
  }, []);
  if (tickets === null) return <p>Loading tickets…</p>;
  if (tickets.length === 0) return <p>No tickets.</p>;
  return <ul>{tickets.map((ticket) => <li key={ticket}>{ticket}</li>)}</ul>;
}
`,
    },
  },
  {
    id: "u015-negative",
    ruleId: "U-015",
    label: "negative",
    rationale: "The same feed with a failure branch is correct.",
    subject: "components/TicketFeed.tsx",
    files: {
      "components/TicketFeed.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function TicketFeed() {
  const [tickets, setTickets] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    fetch("/api/tickets")
      .then((response) => {
        if (!response.ok) throw new Error("Ticket feed unavailable");
        return response.json();
      })
      .then(setTickets)
      .catch((cause: Error) => setError(cause.message));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (tickets === null) return <p>Loading tickets…</p>;
  if (tickets.length === 0) return <p>No tickets.</p>;
  return <ul>{tickets.map((ticket) => <li key={ticket}>{ticket}</li>)}</ul>;
}
`,
    },
  },
];

/**
 * Rules proposed to be off by default.
 *
 * Every case here is a negative: idiomatic code that a competent engineer
 * would not change. A rule that fires on these is producing work that has no
 * defect behind it, which is the whole argument for turning it off.
 */
export const weakRuleCases: readonly LabelledCase[] = [
  {
    id: "e009-negative",
    ruleId: "E-009",
    label: "negative",
    rationale:
      "Optional chaining across a genuinely optional API response shape is the correct way to write this, not a defect.",
    subject: "services/profile.ts",
    files: {
      "services/profile.ts": `
type ApiProfile = {
  user?: { address?: { city?: string; postcode?: string }; contact?: { email?: string } };
};

export function describeProfile(profile: ApiProfile) {
  return {
    city: profile?.user?.address?.city ?? "unknown",
    postcode: profile?.user?.address?.postcode ?? "unknown",
    email: profile?.user?.contact?.email ?? "unknown",
  };
}
`,
    },
  },
  {
    id: "e018-negative",
    ruleId: "E-018",
    label: "negative",
    rationale:
      "A string union mirroring an external provider's documented status values is correct modelling; narrowing it further would be wrong.",
    subject: "services/payment-status.ts",
    files: {
      "services/payment-status.ts": `
export type ProviderStatus = string;

export type PaymentStatus = {
  status: ProviderStatus;
  updatedAt: string;
};

export function isSettled(payment: PaymentStatus): boolean {
  return payment.status === "settled" || payment.status === "captured";
}
`,
    },
  },
  {
    id: "m005-negative",
    ruleId: "M-005",
    label: "negative",
    rationale:
      "A dispatch over a closed set of known cases is the clearest possible form. Branch count is a poor proxy for difficulty here.",
    subject: "services/currency.ts",
    files: {
      "services/currency.ts": `
export function currencySymbol(code: string): string {
  switch (code) {
    case "GBP": return "£";
    case "USD": return "$";
    case "EUR": return "€";
    case "JPY": return "¥";
    case "CHF": return "CHF";
    case "SEK": return "kr";
    case "NOK": return "kr";
    case "DKK": return "kr";
    case "AUD": return "A$";
    case "CAD": return "C$";
    case "NZD": return "NZ$";
    case "PLN": return "zł";
    default: return code;
  }
}
`,
    },
  },
  {
    id: "m006-negative",
    ruleId: "M-006",
    label: "negative",
    rationale:
      "Nesting that mirrors a nested data structure is not accidental complexity; flattening it would obscure the shape.",
    subject: "services/tree.ts",
    files: {
      "services/tree.ts": `
type Node = { id: string; children?: Node[] };

export function collectIds(roots: Node[]): string[] {
  const ids: string[] = [];
  for (const root of roots) {
    ids.push(root.id);
    if (root.children) {
      for (const child of root.children) {
        ids.push(child.id);
        if (child.children) {
          for (const grandchild of child.children) {
            ids.push(grandchild.id);
          }
        }
      }
    }
  }
  return ids;
}
`,
    },
  },
  {
    id: "m008-negative",
    ruleId: "M-008",
    label: "negative",
    rationale:
      "Parallel structure across sibling cases is deliberate. Deduplicating it would couple cases that change independently.",
    subject: "services/notifications.ts",
    files: {
      "services/notifications.ts": `
type Message = { subject: string; body: string };

export function orderPlaced(orderId: string): Message {
  return { subject: \`Order \${orderId} placed\`, body: \`We have received order \${orderId}.\` };
}

export function orderShipped(orderId: string): Message {
  return { subject: \`Order \${orderId} shipped\`, body: \`We have shipped order \${orderId}.\` };
}

export function orderDelivered(orderId: string): Message {
  return { subject: \`Order \${orderId} delivered\`, body: \`We have delivered order \${orderId}.\` };
}

export function orderRefunded(orderId: string): Message {
  return { subject: \`Order \${orderId} refunded\`, body: \`We have refunded order \${orderId}.\` };
}
`,
    },
  },
  {
    id: "m009-negative",
    ruleId: "M-009",
    label: "negative",
    rationale:
      "A named boolean option in an options object is the recommended alternative to a positional boolean. Flagging it inverts the advice.",
    subject: "services/export.ts",
    files: {
      "services/export.ts": `
export type ExportOptions = {
  includeArchived: boolean;
  includeDrafts: boolean;
};

export function exportRecords(records: string[], options: ExportOptions): string[] {
  return records.filter((record) => {
    if (!options.includeArchived && record.startsWith("archived:")) return false;
    if (!options.includeDrafts && record.startsWith("draft:")) return false;
    return true;
  });
}
`,
    },
  },
];

/**
 * One file per rule family, each containing exactly one underlying problem.
 *
 * `ruleId` names the family's proposed primary. Everything else that fires on
 * the subject file is the duplication being measured.
 */
export const duplicationCases: readonly LabelledCase[] = [
  {
    id: "family-any-typing",
    ruleId: "E-001",
    label: "positive",
    rationale: "One problem: the module gives up on typing. C-010 and E-001 both say so.",
    subject: "lib/parse.ts",
    files: {
      "lib/parse.ts": `
export function parse(input: any): any {
  const parsed: any = JSON.parse(String(input));
  return parsed;
}
`,
    },
  },
  {
    id: "family-ts-suppression",
    ruleId: "E-015",
    label: "positive",
    rationale:
      "One problem: the type checker was silenced without a reason. C-011, E-014 and E-015 all say so.",
    subject: "lib/legacy-bridge.ts",
    files: {
      "lib/legacy-bridge.ts": `
// @ts-${"ignore"}
import { legacy } from "./legacy";

export const bridged = legacy;
`,
      "lib/legacy.ts": `
export const legacy = { version: 1 };
`,
    },
  },
  {
    id: "family-oversized-unit",
    ruleId: "M-001",
    label: "positive",
    rationale:
      "One problem: this unit is too big. C-005, B-001 and M-001 count it by component, by function and by file.",
    subject: "components/Console.tsx",
    files: {
      "components/Console.tsx": buildOversizedComponent(),
    },
  },
  {
    id: "family-excessive-nesting",
    ruleId: "M-006",
    label: "positive",
    rationale:
      "One problem: this is nested too deeply. C-007, M-006 and U-012 count control flow, logic and JSX.",
    subject: "components/Matrix.tsx",
    files: {
      "components/Matrix.tsx": buildDeeplyNestedComponent(),
    },
  },
  {
    id: "family-inline-styles",
    ruleId: "U-010",
    label: "positive",
    rationale: "One problem: styles are written inline. B-006 and U-010 both say so.",
    subject: "components/Banner.tsx",
    files: {
      "components/Banner.tsx": `
export function Banner({ title }: { title: string }) {
  return (
    <div style={{ padding: 16, margin: 8, border: "1px solid #cccccc", background: "#ffffff" }}>
      <h2 style={{ fontSize: 20, fontWeight: 700, color: "#111111", marginBottom: 4 }}>{title}</h2>
      <p style={{ fontSize: 14, color: "#666666", lineHeight: 1.4 }}>Announcement</p>
    </div>
  );
}
`,
    },
  },
  {
    id: "family-hardcoded-colors",
    ruleId: "U-009",
    label: "positive",
    rationale: "One problem: colours bypass the design tokens. B-005 and U-009 both say so.",
    subject: "components/Badge.tsx",
    files: {
      "components/Badge.tsx": `
export function Badge({ tone }: { tone: "ok" | "warn" | "bad" }) {
  const background = tone === "ok" ? "#12b76a" : tone === "warn" ? "#f79009" : "#f04438";
  return <span className="badge" style={{ background, color: "#ffffff", borderColor: "#d0d5dd" }} />;
}
`,
    },
  },
  {
    id: "family-missing-loading-state",
    ruleId: "U-014",
    label: "positive",
    rationale: "One problem: the async view has no pending branch. B-007 and U-014 both say so.",
    subject: "components/Feed.tsx",
    files: {
      "components/Feed.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";

export function Feed() {
  const [posts, setPosts] = useState<string[]>([]);
  useEffect(() => {
    fetch("/api/posts").then((response) => response.json()).then(setPosts).catch(() => setPosts([]));
  }, []);
  return <ul>{posts.map((post) => <li key={post}>{post}</li>)}</ul>;
}
`,
    },
  },
  {
    id: "family-data-access-in-view",
    ruleId: "D-008",
    label: "positive",
    rationale:
      "One problem: data access sits in the view. B-002 and D-008 both say so, from the UI side and the API side.",
    subject: "components/Customers.tsx",
    files: {
      "components/Customers.tsx": `
${USE_CLIENT}
import { useEffect, useState } from "react";
import { prisma } from "../lib/prisma";

export function Customers() {
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    fetch("/api/customers").then((response) => response.json()).then(setNames);
    void prisma.customer.findMany();
  }, []);
  return <ul>{names.map((name) => <li key={name}>{name}</li>)}</ul>;
}
`,
      "lib/prisma.ts": `
export const prisma = { customer: { findMany: async () => [] as Array<{ id: string }> } };
`,
    },
  },
  {
    id: "family-validation-boundary",
    ruleId: "D-006",
    label: "positive",
    rationale: "One problem: untrusted input crosses a boundary unvalidated. D-006 and D-007 both say so.",
    subject: "app/api/signup/route.ts",
    files: {
      "app/api/signup/route.ts": `
import { createUser } from "../../../services/users";

export async function POST(request: Request) {
  const body = await request.json();
  const user = await createUser(body.email, body.password);
  return Response.json(user);
}
`,
      "services/users.ts": `
export async function createUser(email: unknown, password: unknown) {
  return { id: "user_1", email, password };
}
`,
    },
  },
  {
    id: "family-server-client-boundary",
    ruleId: "B-012",
    label: "positive",
    rationale:
      "One problem: server-only code reaches the browser bundle. B-012 and X-006/X-901 all say so, at the file and at the barrel.",
    subject: "components/AdminPanel.tsx",
    files: {
      "components/AdminPanel.tsx": `
${USE_CLIENT}
import fs from "node:fs";
import { readSecret } from "../lib/index";

export function AdminPanel() {
  const local = fs.readFileSync("./notes.txt", "utf8");
  return <pre>{local}{readSecret()}</pre>;
}
`,
      "lib/index.ts": `
export { readSecret } from "./server-secret";
`,
      "lib/server-secret.ts": `
import fs from "node:fs";

export function readSecret() {
  return fs.readFileSync(process.env.SECRET_PATH ?? "/etc/secret", "utf8");
}
`,
    },
  },
];

function buildOversizedComponent(): string {
  const rows = Array.from(
    { length: 60 },
    (_unused, index) => `      <li key="row-${index}">Row ${index} value {values[${index}] ?? 0}</li>`,
  ).join("\n");
  const handlers = Array.from(
    { length: 20 },
    (_unused, index) => `
  function handleAction${index}() {
    setValues((current) => current.map((value, position) => (position === ${index} ? value + 1 : value)));
    void fetch("/api/console/action-${index}", { method: "POST" }).catch(() => undefined);
  }
`,
  ).join("");

  return `"use client";
import { useState } from "react";

export function Console() {
  const [values, setValues] = useState<number[]>(() => Array.from({ length: 60 }, () => 0));
${handlers}
  return (
    <ul>
${rows}
    </ul>
  );
}
`;
}

function buildDeeplyNestedComponent(): string {
  return `"use client";
type Cell = { id: string; children?: Cell[] };

export function Matrix({ cells }: { cells: Cell[] }) {
  return (
    <div>
      {cells.map((cell) => (
        <section key={cell.id}>
          <div>
            <ul>
              {(cell.children ?? []).map((child) => (
                <li key={child.id}>
                  <div>
                    <span>
                      <strong>
                        <em>{child.id}</em>
                      </strong>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ))}
    </div>
  );
}

export function summarize(cells: Cell[]): number {
  let total = 0;
  for (const cell of cells) {
    if (cell.children) {
      for (const child of cell.children) {
        if (child.children) {
          for (const grandchild of child.children) {
            if (grandchild.children) {
              for (const leaf of grandchild.children) {
                if (leaf.id.length > 0) {
                  total += 1;
                }
              }
            }
          }
        }
      }
    }
  }
  return total;
}
`;
}

export const allDisplayPolicyCases: readonly LabelledCase[] = [
  ...chartCandidateCases,
  ...buyerConsequenceCases,
  ...weakRuleCases,
  ...duplicationCases,
];
