import { describe, expect, test } from "vitest";
import {
  detectFileRoles,
  detectRoleSignalsFromPath,
  detectRoleSignalsFromSource,
  inferFileLayer,
  inferFileLanguage,
  inferFileRole,
  inferFileRoles,
  inferFileRuntime,
  isComponentFile,
  isConfigFile,
  isHookFile,
  isRouteFile,
  isTestRoleFile,
} from "@procli/quality/classifier/role-detectors";

const WORKS_TEST_SOURCE = "test('works', () => expect(true).to" + "Be(true));";
const EMPTY_WORKS_TEST_SOURCE = "test('works', () => " + "{});";

describe("role-detectors", () => {
  test("detects Next.js app page from path", () => {
    const result = detectFileRoles({
      filePath: "src/app/dashboard/page.tsx",
      source: "export default function DashboardPage() { return <main />; }",
    });

    expect(result.primaryRole).toBe("page");
    expect(result.roles).toContain("page");
    expect(result.layer).toBe("app");
    expect(result.runtime).toBe("server");
    expect(result.language).toBe("typescript-react");
    expect(result.signals.some((signal) => signal.reason.includes("page convention"))).toBe(
      true,
    );
  });

  test("detects Next.js app layout from path", () => {
    const result = detectFileRoles({
      filePath: "src/app/layout.tsx",
      source: "export default function RootLayout() { return <html />; }",
    });

    expect(result.primaryRole).toBe("layout");
    expect(result.roles).toContain("layout");
    expect(result.layer).toBe("app");
    expect(result.runtime).toBe("server");
  });

  test("detects route handler from app route path and HTTP method export", () => {
    const result = detectFileRoles({
      filePath: "src/app/api/users/route.ts",
      source: `
        export async function GET() {
          return Response.json([]);
        }

        export async function POST(request: Request) {
          return Response.json({});
        }
      `,
    });

    expect(result.primaryRole).toBe("route_handler");
    expect(result.roles).toContain("route_handler");
    expect(result.layer).toBe("app");
    expect(result.runtime).toBe("server");
    expect(result.language).toBe("typescript");
    expect(
      result.signals.some((signal) =>
        signal.reason.includes("Exported HTTP method handler"),
      ),
    ).toBe(true);
  });

  test("detects pages API route", () => {
    const result = detectFileRoles({
      filePath: "src/pages/api/users.ts",
      source: `
        export default function handler(req, res) {
          res.status(200).json([]);
        }
      `,
    });

    expect(result.primaryRole).toBe("api_route");
    expect(result.roles).toContain("api_route");
    expect(result.layer).toBe("pages");
    expect(result.runtime).toBe("server");
  });

  test("detects pages router page", () => {
    const result = detectFileRoles({
      filePath: "src/pages/dashboard.tsx",
      source: "export default function Dashboard() { return <main />; }",
    });

    expect(result.primaryRole).toBe("page");
    expect(result.roles).toContain("page");
    expect(result.layer).toBe("pages");
  });

  test("detects component from components path", () => {
    const result = detectFileRoles({
      filePath: "src/components/Hero.tsx",
      source: "export function Hero() { return <section />; }",
    });

    expect(result.primaryRole).toBe("component");
    expect(result.roles).toContain("component");
    expect(result.layer).toBe("components");
    expect(result.runtime).toBe("shared");
    expect(result.language).toBe("typescript-react");
  });

  test("detects component from PascalCase JSX source", () => {
    const result = detectFileRoles({
      filePath: "src/features/home/HeroView.tsx",
      source: `
        export default function HeroView() {
          return <section>Hero</section>;
        }
      `,
    });

    expect(result.roles).toContain("component");
    expect(result.primaryRole).toBe("component");
    expect(result.signals.some((signal) => signal.source === "source")).toBe(true);
  });

  test("detects component from const arrow JSX source", () => {
    const result = detectFileRoles({
      filePath: "src/features/home/HeroCard.tsx",
      source: `
        export const HeroCard = () => <article>Hero</article>;
      `,
    });

    expect(result.roles).toContain("component");
  });

  test("detects hook from hooks path", () => {
    const result = detectFileRoles({
      filePath: "src/hooks/useUser.ts",
      source: "export function useUser() { return null; }",
    });

    expect(result.primaryRole).toBe("hook");
    expect(result.roles).toContain("hook");
    expect(result.layer).toBe("hooks");
    expect(result.runtime).toBe("shared");
  });

  test("detects hook from exported custom hook source", () => {
    const result = detectFileRoles({
      filePath: "src/lib/user.ts",
      source: `
        export function useUser() {
          return { id: "1" };
        }
      `,
    });

    expect(result.roles).toContain("hook");
    expect(result.primaryRole).toBe("hook");
  });

  test("detects service from service path", () => {
    const result = detectFileRoles({
      filePath: "src/services/user-service.ts",
      source: "export async function getUsers() { return []; }",
    });

    expect(result.primaryRole).toBe("service");
    expect(result.roles).toContain("service");
    expect(result.layer).toBe("services");
  });

  test("detects service from fetch source", () => {
    const result = detectFileRoles({
      filePath: "src/lib/api.ts",
      source: `
        export async function getUsers() {
          return fetch("/api/users");
        }
      `,
    });

    expect(result.roles).toContain("service");
  });

  test("detects state file from state path", () => {
    const result = detectFileRoles({
      filePath: "src/state/user-store.ts",
      source: "export const state = {};",
    });

    expect(result.primaryRole).toBe("state");
    expect(result.roles).toContain("state");
    expect(result.layer).toBe("state");
  });

  test("detects state file from Zustand source", () => {
    const result = detectFileRoles({
      filePath: "src/lib/store.ts",
      source: `
        import { create } from "zustand";
        export const useStore = create(() => ({ user: null }));
      `,
    });

    expect(result.roles).toContain("state");
  });

  test("detects type file from path", () => {
    const result = detectFileRoles({
      filePath: "src/types/user.ts",
      source: "export type User = { id: string };",
    });

    expect(result.primaryRole).toBe("type");
    expect(result.roles).toContain("type");
    expect(result.layer).toBe("types");
  });

  test("detects type declaration file", () => {
    const result = detectFileRoles({
      filePath: "src/env.d.ts",
      source: "declare namespace NodeJS {}",
    });

    expect(result.primaryRole).toBe("type");
    expect(result.roles).toContain("type");
    expect(result.language).toBe("typescript");
  });

  test("detects config file from known file name", () => {
    const result = detectFileRoles({
      filePath: "next.config.ts",
      source: "const nextConfig = {}; export default nextConfig;",
    });

    expect(result.primaryRole).toBe("config");
    expect(result.roles).toContain("config");
    expect(result.layer).toBe("config");
  });

  test("detects test file from path", () => {
    const result = detectFileRoles({
      filePath: "tests/quality/sample.test.ts",
      source: WORKS_TEST_SOURCE,
    });

    expect(result.primaryRole).toBe("test");
    expect(result.roles).toContain("test");
    expect(result.layer).toBe("tests");
  });

  test("detects fixture file from path", () => {
    const result = detectFileRoles({
      filePath: "tests/fixtures/user.ts",
      source: "export const user = { id: '1' };",
    });

    expect(result.roles).toContain("fixture");
    expect(result.layer).toBe("tests");
  });

  test("detects style file", () => {
    const result = detectFileRoles({
      filePath: "src/app/globals.css",
      source: "body { margin: 0; }",
    });

    expect(result.primaryRole).toBe("style");
    expect(result.roles).toContain("style");
    expect(result.runtime).toBe("client");
    expect(result.language).toBe("css");
  });

  test("detects asset file from public path", () => {
    const result = detectFileRoles({
      filePath: "public/logo.svg",
      source: "",
    });

    expect(result.primaryRole).toBe("asset");
    expect(result.roles).toContain("asset");
    expect(result.layer).toBe("public");
    expect(result.runtime).toBe("client");
  });

  test("detects script file from scripts path", () => {
    const result = detectFileRoles({
      filePath: "scripts/release.ts",
      source: "console.log('release');",
    });

    expect(result.primaryRole).toBe("script");
    expect(result.roles).toContain("script");
    expect(result.layer).toBe("scripts");
    expect(result.runtime).toBe("server");
  });

  test("returns unknown for unmatched file", () => {
    const result = detectFileRoles({
      filePath: "notes/random.custom",
      source: "hello",
    });

    expect(result.primaryRole).toBe("unknown");
    expect(result.roles).toContain("unknown");
    expect(result.layer).toBe("unknown");
    expect(result.runtime).toBe("shared");
    expect(result.language).toBe("unknown");
  });

  test("detects client runtime from use client directive", () => {
    const result = detectFileRoles({
      filePath: "src/components/SearchBox.tsx",
      source: `
        "use client";

        export function SearchBox() {
          return <input />;
        }
      `,
    });

    expect(result.runtime).toBe("client");
    expect(result.roles).toContain("component");
  });

  test("detects server runtime from use server directive", () => {
    const result = detectFileRoles({
      filePath: "src/lib/actions.ts",
      source: `
        "use server";

        export async function saveUser() {
          return null;
        }
      `,
    });

    expect(result.runtime).toBe("server");
  });

  test("detects edge runtime for middleware file", () => {
    const result = detectFileRoles({
      filePath: "src/middleware.ts",
      source: "export function middleware() {}",
    });

    expect(result.runtime).toBe("edge");
  });

  test("detects language from extension", () => {
    expect(inferFileLanguage("src/app/page.tsx")).toBe("typescript-react");
    expect(inferFileLanguage("src/lib/api.ts")).toBe("typescript");
    expect(inferFileLanguage("src/app/page.jsx")).toBe("javascript-react");
    expect(inferFileLanguage("src/lib/api.js")).toBe("javascript");
    expect(inferFileLanguage("package.json")).toBe("json");
    expect(inferFileLanguage("README.md")).toBe("markdown");
    expect(inferFileLanguage("src/app/globals.css")).toBe("css");
    expect(inferFileLanguage("index.html")).toBe("html");
    expect(inferFileLanguage("config.yml")).toBe("yaml");
    expect(inferFileLanguage("notes.txt")).toBe("text");
    expect(inferFileLanguage("unknown.file")).toBe("unknown");
  });

  test("infers layer from path", () => {
    expect(inferFileLayer("src/app/page.tsx")).toBe("app");
    expect(inferFileLayer("src/pages/index.tsx")).toBe("pages");
    expect(inferFileLayer("src/components/Hero.tsx")).toBe("components");
    expect(inferFileLayer("src/features/auth/Login.tsx")).toBe("features");
    expect(inferFileLayer("src/hooks/useUser.ts")).toBe("hooks");
    expect(inferFileLayer("src/services/users.ts")).toBe("services");
    expect(inferFileLayer("src/lib/api.ts")).toBe("lib");
    expect(inferFileLayer("src/server/db.ts")).toBe("server");
    expect(inferFileLayer("src/client/api.ts")).toBe("client");
    expect(inferFileLayer("src/shared/ui/Button.tsx")).toBe("shared");
    expect(inferFileLayer("src/state/store.ts")).toBe("state");
    expect(inferFileLayer("src/types/user.ts")).toBe("types");
    expect(inferFileLayer("tests/sample.test.ts")).toBe("tests");
    expect(inferFileLayer("public/logo.svg")).toBe("public");
    expect(inferFileLayer("scripts/release.ts")).toBe("scripts");
    expect(inferFileLayer("unknown.file")).toBe("unknown");
  });

  test("infer helpers return expected role, roles, and runtime", () => {
    expect(
      inferFileRole(
        "src/components/Hero.tsx",
        "export function Hero() { return <div />; }",
      ),
    ).toBe("component");

    expect(
      inferFileRoles(
        "src/hooks/useUser.ts",
        "export function useUser() { return null; }",
      ),
    ).toContain("hook");

    expect(
      inferFileRuntime(
        "src/components/SearchBox.tsx",
        `"use client"; export function SearchBox() { return <input />; }`,
      ),
    ).toBe("client");
  });

  test("boolean helpers detect role families", () => {
    expect(
      isComponentFile(
        "src/components/Hero.tsx",
        "export function Hero() { return <div />; }",
      ),
    ).toBe(true);

    expect(
      isHookFile("src/hooks/useUser.ts", "export function useUser() { return null; }"),
    ).toBe(true);

    expect(
      isRouteFile(
        "src/app/api/users/route.ts",
        "export async function GET() { return Response.json([]); }",
      ),
    ).toBe(true);

    expect(isConfigFile("tsconfig.json", "{}")).toBe(true);

    expect(
      isTestRoleFile("tests/sample.test.ts", EMPTY_WORKS_TEST_SOURCE),
    ).toBe(true);
  });

  test("detects role signals from path only", () => {
    const signals = detectRoleSignalsFromPath("src/app/api/users/route.ts");

    expect(signals.length).toBeGreaterThan(0);
    expect(signals.some((signal) => signal.role === "route_handler")).toBe(true);
    expect(signals.every((signal) => signal.source === "path")).toBe(true);
  });

  test("detects role signals from source only", () => {
    const signals = detectRoleSignalsFromSource(
      "src/lib/actions.ts",
      `
        export async function POST() {
          return Response.json({});
        }

        export function useUser() {
          return null;
        }
      `,
    );

    expect(signals.length).toBeGreaterThan(0);
    expect(signals.some((signal) => signal.role === "route_handler")).toBe(true);
    expect(signals.some((signal) => signal.role === "hook")).toBe(true);
    expect(signals.every((signal) => signal.source === "source")).toBe(true);
  });

  test("filters possible signals by default", () => {
    const result = detectFileRoles({
      filePath: "src/lib/config-like.ts",
      source: `
        export default = {};
      `,
    });

    expect(result.signals.every((signal) => signal.confidence !== "possible")).toBe(
      true,
    );
  });

  test("can include possible signals", () => {
    const result = detectFileRoles(
      {
        filePath: "src/lib/config-like.ts",
        source: `
          export default {};
        `,
      },
      {
        includePossibleSignals: true,
      },
    );

    expect(result.signals.some((signal) => signal.confidence === "possible")).toBe(
      true,
    );
  });

  test("limits source length when requested", () => {
    const result = detectFileRoles(
      {
        filePath: "src/lib/very-long.ts",
        source: `${" ".repeat(500)}export function useUser() { return null; }`,
      },
      {
        maxSourceLength: 100,
      },
    );

    expect(result.roles).not.toContain("hook");
  });

  test("builds classification reasons", () => {
    const result = detectFileRoles({
      filePath: "src/components/Hero.tsx",
      source: "export function Hero() { return <div />; }",
    });

    expect(result.reasons.length).toBeGreaterThan(0);
    expect(result.reasons.some((reason) => reason.kind === "signal")).toBe(true);
    expect(result.reasons.some((reason) => reason.kind === "inference")).toBe(true);
  });

  test("normalizes Windows paths", () => {
    const result = detectFileRoles({
      filePath: "src\\components\\Hero.tsx",
      source: "export function Hero() { return <div />; }",
    });

    expect(result.filePath).toBe("src/components/Hero.tsx");
    expect(result.primaryRole).toBe("component");
  });
});
