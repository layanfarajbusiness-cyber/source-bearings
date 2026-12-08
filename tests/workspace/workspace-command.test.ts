import { describe, expect, it, vi, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { handleManifestCommand } from "@procli/analysis/workspace/command/workspace.command";

const FIXTURE = path.resolve(
  __dirname,
  "../fixtures/ai-generated-repos/messy-ai-saas-mixed",
);

function captureStdout(): { output: () => string; restore: () => void } {
  const chunks: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    chunks.push(args.map((a) => (typeof a === "string" ? a : String(a))).join(" "));
  });
  return { output: () => chunks.join("\n"), restore: () => spy.mockRestore() };
}

/**
 * A two-page app with one link and one stylesheet — the smallest project that
 * exercises the journey graph and the CSS panel end to end, from files on disk
 * through the collector, extractor, and renderer.
 */
function writeLinkedApp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "procli-journey-"));
  const write = (relative: string, content: string): void => {
    const target = path.join(dir, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, "utf8");
  };
  write(
    "app/page.tsx",
    `import Link from "next/link";
import "./globals.css";
export default function Home() {
  return <Link className="cta" href="/orders">Orders</Link>;
}
`,
  );
  write("app/orders/page.tsx", `export default function Orders() { return <div>orders</div>; }\n`);
  write("app/globals.css", `.cta {\n  color: rebeccapurple;\n}\n`);
  return dir;
}

describe("manifest command", () => {
  afterEach(() => vi.restoreAllMocks());

  it("lists routes as JSON without running overlay engines", async () => {
    const cap = captureStdout();
    const code = await handleManifestCommand(FIXTURE, { json: true, overlay: false });
    cap.restore();

    expect(code).toBe(0);
    const parsed = JSON.parse(cap.output());
    expect(parsed.routes.length).toBeGreaterThan(0);
    expect(parsed.overlay.applied).toBe("all");
    expect(parsed.overlay.auditRan).toBe(false);
    const patterns = parsed.routes.map((r: { pattern: string }) => r.pattern);
    expect(patterns).toContain("/api/chat");
  });

  it("renders a single route chart as JSON", async () => {
    const cap = captureStdout();
    const code = await handleManifestCommand(FIXTURE, {
      route: "/api/upload",
      json: true,
      overlay: false,
    });
    cap.restore();

    expect(code).toBe(0);
    const chart = JSON.parse(cap.output());
    expect(chart.route.pattern).toBe("/api/upload");
    expect(chart.overlay).toBe("all");
  });

  it("returns exit code 1 for an unknown route", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const cap = captureStdout();
    const code = await handleManifestCommand(FIXTURE, {
      route: "/nope/not/here/at/all",
      overlay: false,
    });
    cap.restore();
    errSpy.mockRestore();
    expect(code).toBe(1);
  });

  it("renders the journey and the CSS panel for a route", async () => {
    const dir = writeLinkedApp();
    const cap = captureStdout();
    const code = await handleManifestCommand(dir, { route: "/", overlay: false });
    cap.restore();
    const output = cap.output();

    expect(code).toBe(0);
    expect(output).toContain("User journey");
    // The destination page, reached by the link on the home page.
    expect(output).toContain("/orders");
    expect(output).toContain("[link]");
    // The CSS panel names the class, the rule, and where the rule lives.
    expect(output).toContain("Styles —");
    expect(output).toContain("cta");
    expect(output).toContain("app/globals.css");
    expect(output).toContain("color: rebeccapurple;");
  });

  it("draws the whole-project flow chart with --flow", async () => {
    const dir = writeLinkedApp();
    const cap = captureStdout();
    const code = await handleManifestCommand(dir, { flow: true, json: true, overlay: false });
    cap.restore();

    expect(code).toBe(0);
    const flow = JSON.parse(cap.output());
    expect(flow.summary.routes).toBeGreaterThan(1);
    expect(flow.summary.transitions).toBeGreaterThan(0);
    expect(flow.transitions[0].kind).toBe("link");
    expect(flow.clusters.length).toBeGreaterThan(0);
  });

  it("says so plainly when a project declares no cross-route transitions", async () => {
    const cap = captureStdout();
    const code = await handleManifestCommand(FIXTURE, { flow: true, overlay: false });
    cap.restore();

    expect(code).toBe(0);
    expect(cap.output()).toContain("No cross-route transitions were found");
  });

  it("returns exit code 2 for a non-existent path", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const code = await handleManifestCommand(
      path.resolve(FIXTURE, "does-not-exist-dir"),
      { overlay: false },
    );
    errSpy.mockRestore();
    expect(code).toBe(2);
  });
});
