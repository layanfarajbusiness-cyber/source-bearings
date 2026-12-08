import { describe, expect, it } from "vitest";
import {
  extractWorkspaceInput,
  runWorkspacePipeline,
  buildRouteCatalog,
  buildRouteChart,
  buildRouteJourney,
  buildAppFlowChart,
  liftCrossRouteTransitions,
  type WorkspaceResult,
  type RouteCatalog,
} from "@procli/analysis/workspace";
import type { SourceFile } from "@procli/analysis/workspace";

/**
 * A small shop, wired the way a real one is: the home page links to a list, a
 * component the home page renders pushes into a detail route, the detail route
 * posts a form to an API route, and that route redirects to checkout. One link
 * goes to a page that does not exist, and one leaves the site.
 *
 *   /  ──link──▶  /products  ──link──▶  /products/:id  ──form──▶  POST /api/cart
 *   │                   └────link────▶ /checkout                        │
 *   ├─link(ProductCard)─────────────▶ /products/:id                     │
 *   ├─link──▶ /missing-page (unresolved)          /checkout ◀──redirect─┘
 *   └─link──▶ https://status.example.com (external)
 */
const FILES: SourceFile[] = [
  {
    path: "app/page.tsx",
    content: `
import Link from "next/link";
import styles from "./home.module.css";
import "./globals.css";
import { ProductCard } from "../components/product-card";

export default function Home() {
  return (
    <main className={styles.shell}>
      <h1 className="page-title">Shop</h1>
      <Link href="/products">Browse</Link>
      <a href="https://status.example.com">Status</a>
      <a href="#top">Back to top</a>
      <Link href="/missing-page">Ghost</Link>
      <ProductCard />
    </main>
  );
}
`,
  },
  {
    path: "components/product-card.tsx",
    content: `
import { useRouter } from "next/navigation";
import card from "./card.module.css";

export function ProductCard() {
  const router = useRouter();
  return (
    <div className={card.frame} style={{ paddingTop: 8, color: "red" }}>
      <button className="btn btn-primary" onClick={() => router.push("/products/42")}>Open</button>
    </div>
  );
}
`,
  },
  {
    path: "app/products/page.tsx",
    content: `
import Link from "next/link";
export default function Products() {
  return (
    <ul>
      <li><Link href="/products/1">One</Link></li>
      <li><Link href="/checkout">Checkout</Link></li>
    </ul>
  );
}
`,
  },
  {
    path: "app/products/[id]/page.tsx",
    content: `
export default function Product() {
  return <form action="/api/cart"><button type="submit">Add</button></form>;
}
`,
  },
  {
    path: "app/checkout/page.tsx",
    content: `export default function Checkout() { return <div className="checkout">Pay</div>; }`,
  },
  {
    path: "app/api/cart/route.ts",
    content: `
import { NextResponse } from "next/server";
export async function POST(request: Request) {
  return NextResponse.redirect(new URL("/checkout", request.url));
}
`,
  },
  {
    path: "app/home.module.css",
    content: `
.shell {
  display: flex;
  gap: 12px;
}
.shell:hover { gap: 16px; }
@media (max-width: 600px) {
  .shell { display: block; }
}
`,
  },
  {
    path: "components/card.module.css",
    content: `.frame { border: 1px solid #ddd; border-radius: 8px; }`,
  },
  {
    path: "app/globals.css",
    content: `
/* base */
.page-title { font-size: 32px; font-weight: 700; }
.checkout { padding: 24px; }
`,
  },
];

function buildShop(
  options: { extraFiles?: { path: string; content: string }[] } = {},
): { result: WorkspaceResult; catalog: RouteCatalog } {
  const { input } = extractWorkspaceInput({
    scan: {
      id: "scan-shop",
      repo: "shop",
      branch: "main",
      commit: "c".repeat(40),
      repoHash: "shop-hash",
      stack: "unknown",
      coverage: 0,
    },
    files: [...FILES, ...(options.extraFiles ?? [])],
  });
  const result = runWorkspacePipeline({ ...input, enforceInvariants: false });
  return { result, catalog: buildRouteCatalog(result) };
}

function routeIdFor(catalog: RouteCatalog, pattern: string, kind = "page"): string {
  const route = catalog.routes.find((r) => r.pattern === pattern && r.kind === kind);
  if (!route) {
    throw new Error(`no ${kind} route ${pattern} in catalog`);
  }
  return route.routeId;
}

describe("route journey — cross-route transitions", () => {
  it("puts navigable pages in the route index", () => {
    const { catalog } = buildShop();
    const pages = catalog.routes.filter((route) => route.kind === "page").map((r) => r.pattern);
    expect(pages.sort()).toEqual(["/", "/checkout", "/products", "/products/:id"]);
  });

  it("builds a non-empty journey around the selected route", () => {
    const { result, catalog } = buildShop();
    const journey = buildRouteJourney(result, routeIdFor(catalog, "/"));

    expect(journey.summary.transitions).toBeGreaterThan(0);
    expect(journey.stops.length).toBeGreaterThan(1);
    expect(journey.stops.find((stop) => stop.role === "selected")?.pattern).toBe("/");

    const reached = journey.stops.map((stop) => stop.pattern).sort();
    expect(reached).toContain("/products");
    expect(reached).toContain("/checkout");
  });

  it("resolves a link to the page that serves it", () => {
    const { result, catalog } = buildShop();
    const journey = buildRouteJourney(result, routeIdFor(catalog, "/"));
    const link = journey.transitions.find(
      (transition) =>
        transition.fromRouteId === routeIdFor(catalog, "/") &&
        transition.toRouteId === routeIdFor(catalog, "/products"),
    );
    expect(link).toBeDefined();
    expect(link?.kind).toBe("link");
    expect(link?.status).toBe("structurally-verified");
    expect(link?.declaredBy.file).toBe("app/page.tsx");
  });

  it("lifts a transition declared in a nested component to the route that renders it", () => {
    const { result, catalog } = buildShop();
    const journey = buildRouteJourney(result, routeIdFor(catalog, "/"));
    // `router.push("/products/42")` lives in a button inside ProductCard, which
    // the home page renders. The journey step is home -> /products/:id.
    const pushed = journey.transitions.find(
      (transition) =>
        transition.fromRouteId === routeIdFor(catalog, "/") &&
        transition.toRouteId === routeIdFor(catalog, "/products/:id"),
    );
    expect(pushed).toBeDefined();
    expect(pushed?.declaredBy.file).toBe("components/product-card.tsx");
  });

  it("reads a form target and a server-side redirect as journey steps", () => {
    const { result, catalog } = buildShop();
    const flow = buildAppFlowChart(result);

    const submit = flow.transitions.find((transition) => transition.kind === "form-submit");
    expect(submit?.fromRouteId).toBe(routeIdFor(catalog, "/products/:id"));
    expect(submit?.toRouteId).toBe(routeIdFor(catalog, "/api/cart", "api-route"));

    const redirect = flow.transitions.find((transition) => transition.kind === "redirect");
    expect(redirect?.fromRouteId).toBe(routeIdFor(catalog, "/api/cart", "api-route"));
    expect(redirect?.toRouteId).toBe(routeIdFor(catalog, "/checkout"));
  });

  /**
   * This assertion used to say the opposite, and its reasoning was sound as far
   * as it went: a path this repository does not serve may still be served by a
   * rewrite or by middleware, neither of which the extractor can follow, so
   * calling it broken risked false red.
   *
   * What it missed is that the hedge is only true when such machinery exists. In
   * a repository with no middleware and no configured rewrites, nothing can serve
   * `/missing-page`, and reporting it as merely unresolved hides a genuine broken
   * link behind Procli's own caution — telling a builder to go and look for a
   * limitation when what they have is a bug. The classification is now conditional
   * on the repository, and this fixture has no such machinery.
   */
  it("reports a link to a path nothing can serve as broken", () => {
    const { result, catalog } = buildShop();
    const homeId = routeIdFor(catalog, "/");
    const journey = buildRouteJourney(result, homeId);

    // It has moved out of `unresolvedTransitions` and into `brokenTransitions`,
    // which is the point: the two lists mean different things to a reader, and
    // this link belongs in the one that says "go and fix this".
    const ghost = journey.brokenTransitions.find(
      (transition) => transition.rawTarget === "/missing-page",
    );

    expect(ghost).toBeDefined();
    expect(ghost?.broken).toBe(true);
    expect(
      journey.unresolvedTransitions.some((t) => t.rawTarget === "/missing-page"),
    ).toBe(false);

    // A page with a broken link is not itself a broken page, and the route's own
    // health must not be dragged down by one of its destinations. The count is
    // reported, because that is the actionable part.
    const home = catalog.routes.find((route) => route.routeId === homeId);
    expect(home?.brokenEdgeCount).toBe(1);
  });

  it("keeps the same link unresolved rather than broken when middleware could serve it", () => {
    // The other half of the rule. With middleware present, nothing about
    // `/missing-page` can be established either way, and the honest answer is
    // that Procli could not follow it.
    const { result } = buildShop({
      extraFiles: [
        {
          path: "middleware.ts",
          content: "export function middleware(request) { return request; }",
        },
      ],
    });

    const flow = buildAppFlowChart(result);
    const ghost = flow.transitions.find(
      (transition) => transition.rawTarget === "/missing-page",
    );

    expect(ghost).toBeDefined();
    expect(ghost?.broken).toBe(false);
  });

  it("classifies an absolute URL as external and ignores a fragment link", () => {
    const { result } = buildShop();
    const flow = buildAppFlowChart(result);
    const external = flow.transitions.filter((transition) => transition.external);
    expect(external).toHaveLength(1);
    expect(external[0].rawTarget).toBe("https://status.example.com");
    // `href="#top"` is not a route transition and must not appear at all.
    expect(flow.transitions.some((transition) => transition.rawTarget === "#top")).toBe(false);
  });

  it("enumerates end-to-end paths through the selected route", () => {
    const { result, catalog } = buildShop();
    const journey = buildRouteJourney(result, routeIdFor(catalog, "/products"));
    expect(journey.paths.length).toBeGreaterThan(0);
    for (const path of journey.paths) {
      expect(path.routeIds).toContain(routeIdFor(catalog, "/products"));
      expect(path.transitionIds.length).toBeGreaterThan(0);
    }
  });

  it("excludes API data calls from the journey unless asked for them", () => {
    const { result, catalog } = buildShop();
    const withoutCalls = liftCrossRouteTransitions({
      graph: result.graph,
      catalog,
      includeApiCalls: false,
    });
    const withCalls = liftCrossRouteTransitions({
      graph: result.graph,
      catalog,
      includeApiCalls: true,
    });
    expect(withoutCalls.every((transition) => transition.kind !== "api-call")).toBe(true);
    expect(withCalls.length).toBeGreaterThanOrEqual(withoutCalls.length);
  });

  it("is deterministic across identical runs", () => {
    const first = buildShop();
    const second = buildShop();
    expect(JSON.stringify(buildRouteJourney(first.result, routeIdFor(first.catalog, "/")))).toEqual(
      JSON.stringify(buildRouteJourney(second.result, routeIdFor(second.catalog, "/"))),
    );
  });

  it("attaches the journey to the route chart", () => {
    const { result, catalog } = buildShop();
    const chart = buildRouteChart(result, routeIdFor(catalog, "/"));
    expect(chart.journey.routeId).toBe(routeIdFor(catalog, "/"));
    expect(chart.journey.summary.transitions).toBeGreaterThan(0);
  });

  it("clusters the whole-repo flow chart by capability and finds its entry point", () => {
    const { result, catalog } = buildShop();
    const flow = buildAppFlowChart(result);

    expect(flow.summary.routes).toBe(catalog.routes.length);
    expect(flow.summary.transitions).toBeGreaterThan(0);
    expect(flow.clusters.length).toBeGreaterThan(0);
    // Nothing links to the home page, so it is where a session starts.
    expect(flow.entryPoints).toContain(routeIdFor(catalog, "/"));
    expect(flow.summary.isolated).toBe(0);
  });

  it("puts each route in exactly one cluster so a chart never draws it twice", () => {
    const { result, catalog } = buildShop();
    const flow = buildAppFlowChart(result);

    const placements = flow.clusters.flatMap((cluster) => cluster.routeIds);
    expect(new Set(placements).size).toBe(placements.length);
    // Every route is placed somewhere: in a cluster, or in the ungrouped list.
    expect(new Set([...placements, ...flow.unclustered]).size).toBe(catalog.routes.length);
  });

  it("throws on an unknown route id", () => {
    const { result } = buildShop();
    expect(() => buildRouteJourney(result, "n:page:nope")).toThrow(/Unknown route/);
  });
});

describe("component styles — the CSS panel", () => {
  it("parses every stylesheet in the snapshot", () => {
    const { result } = buildShop();
    const files = result.styles.stylesheets.map((sheet) => sheet.file).sort();
    expect(files).toEqual(["app/globals.css", "app/home.module.css", "components/card.module.css"]);
    expect(result.styles.rules.length).toBeGreaterThan(0);
  });

  it("resolves a CSS-module member to its authored rules, with provenance", () => {
    const { result, catalog } = buildShop();
    const chart = buildRouteChart(result, routeIdFor(catalog, "/"));
    const module = chart.routeNode.styles.bindings.find(
      (binding) => binding.kind === "css-module",
    );
    expect(module?.token).toBe("styles.shell");
    expect(module?.stylesheet).toBe("app/home.module.css");
    // `.shell`, `.shell:hover`, and the `@media` variant all govern the element.
    expect(module?.ruleIds).toHaveLength(3);

    const rules = chart.routeNode.styles.rules.filter((rule) =>
      rule.selector.startsWith(".shell"),
    );
    expect(rules.map((rule) => rule.selector).sort()).toEqual([".shell", ".shell", ".shell:hover"]);
    for (const rule of rules) {
      expect(rule.provenance.file).toBe("app/home.module.css");
      expect(rule.provenance.startLine).toBeGreaterThan(0);
      expect(rule.declarations.length).toBeGreaterThan(0);
    }
    const responsive = rules.find((rule) => rule.atRules.length > 0);
    expect(responsive?.atRules).toEqual(["@media (max-width: 600px)"]);
    expect(responsive?.declarations).toEqual([{ property: "display", value: "block" }]);
  });

  it("resolves a literal class against an imported global stylesheet", () => {
    const { result, catalog } = buildShop();
    const chart = buildRouteChart(result, routeIdFor(catalog, "/"));
    const literal = chart.routeNode.styles.bindings.find(
      (binding) => binding.token === "page-title",
    );
    expect(literal?.kind).toBe("class-literal");
    expect(literal?.stylesheet).toBe("app/globals.css");
    expect(literal?.ruleIds).toHaveLength(1);
    expect(literal?.confidence).toBe("certain");
  });

  it("records a class no stylesheet defines as a utility class, not a match", () => {
    const { result } = buildShop();
    const utility = result.styles.bindings.filter((binding) => binding.kind === "utility-class");
    expect(utility.map((binding) => binding.token).sort()).toContain("btn");
    expect(utility.every((binding) => binding.ruleIds.length === 0)).toBe(true);
    expect(result.styles.unresolvedClassTokens).toContain("btn-primary");
  });

  it("captures inline style declarations on the element that carries them", () => {
    const { result } = buildShop();
    const inline = result.styles.bindings.find((binding) => binding.kind === "inline-style");
    expect(inline?.declarations).toEqual([
      { property: "padding-top", value: "8" },
      { property: "color", value: "red" },
    ]);
  });

  it("indexes styles by the component that applies them", () => {
    const { result } = buildShop();
    const card = result.graph.nodes.find(
      (node) => node.type === "component-definition" && node.label === "ProductCard",
    );
    expect(card).toBeDefined();
    const bindingIds = result.styles.byBlockId[card?.id ?? ""] ?? [];
    expect(bindingIds.length).toBeGreaterThan(0);
  });

  it("lists the stylesheets the elements on the chart use, and no others", () => {
    const { result, catalog } = buildShop();
    const chart = buildRouteChart(result, routeIdFor(catalog, "/checkout"));

    // The checkout page itself applies one global class.
    expect(chart.routeNode.styles.stylesheets).toEqual(["app/globals.css"]);
    // The chart-level list covers every element on the chart — which includes the
    // upstream pages that link here, so their stylesheets belong in it too.
    expect(chart.stylesheets.map((sheet) => sheet.file)).toContain("app/globals.css");
    // A stylesheet no element on this chart uses stays out.
    expect(chart.stylesheets.map((sheet) => sheet.file)).not.toContain(
      "components/card.module.css",
    );
  });

  it("returns an empty panel rather than nothing for an unstyled element", () => {
    const { result, catalog } = buildShop();
    const chart = buildRouteChart(result, routeIdFor(catalog, "/api/cart", "api-route"));
    expect(chart.routeNode.styles.bindings).toEqual([]);
    expect(chart.routeNode.styles.summary.bindings).toBe(0);
  });
});
