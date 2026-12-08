import { describe, expect, test } from "vitest";
import {
  classifyFile,
  classifyFiles,
  classifyFilesFromSources,
  createClassificationMap,
  filterClassifiedFiles,
  getApiClassifiedFiles,
  getClassificationByPath,
  getClassifiedFilesByLanguage,
  getClassifiedFilesByLayer,
  getClassifiedFilesByRole,
  getClassifiedFilesByRuntime,
  getConfigClassifiedFiles,
  getTestClassifiedFiles,
  getUiClassifiedFiles,
  getUnknownClassifiedFiles,
  groupClassificationsByLanguage,
  groupClassificationsByLayer,
  groupClassificationsByRole,
  groupClassificationsByRuntime,
  mergeClassifications,
  requireClassificationByPath,
} from "@procli/quality/classifier/classify-files";

const RENDER_TEST_SOURCE = [
  'import { test, expect } from "vitest";',
  'test("renders", () => expect(true).to' + "Be(true));",
].join("\n");
const SAMPLE_TEST_SOURCE = "test('sample', () => " + "{});";

describe("classify-files", () => {
  test("classifies a Next.js app page", () => {
    const classification = classifyFile({
      filePath: "src/app/dashboard/page.tsx",
      source: `
        export default function DashboardPage() {
          return <main>Dashboard</main>;
        }
      `,
    });

    expect(classification.filePath).toBe("src/app/dashboard/page.tsx");
    expect(classification.primaryRole).toBe("page");
    expect(classification.roles).toContain("page");
    expect(classification.layer).toBe("app");
    expect(classification.runtime).toBe("server");
    expect(classification.language).toBe("typescript-react");
    expect(classification.confidence).toBe("confirmed");
    expect(classification.signals.length).toBeGreaterThan(0);
    expect(classification.reasons.length).toBeGreaterThan(0);
  });

  test("classifies a Next.js app layout", () => {
    const classification = classifyFile({
      filePath: "src/app/layout.tsx",
      source: `
        export default function RootLayout({ children }: { children: React.ReactNode }) {
          return <html><body>{children}</body></html>;
        }
      `,
    });

    expect(classification.primaryRole).toBe("layout");
    expect(classification.roles).toContain("layout");
    expect(classification.layer).toBe("app");
    expect(classification.runtime).toBe("server");
  });

  test("classifies a route handler", () => {
    const classification = classifyFile({
      filePath: "src/app/api/users/route.ts",
      source: `
        export async function GET() {
          return Response.json([]);
        }
      `,
    });

    expect(classification.primaryRole).toBe("route_handler");
    expect(classification.roles).toContain("route_handler");
    expect(classification.roles).toContain("api_route");
    expect(classification.layer).toBe("app");
    expect(classification.runtime).toBe("server");
    expect(classification.language).toBe("typescript");
  });

  test("classifies a pages API route", () => {
    const classification = classifyFile({
      filePath: "src/pages/api/users.ts",
      source: `
        export default function handler(req, res) {
          res.status(200).json([]);
        }
      `,
    });

    expect(classification.primaryRole).toBe("api_route");
    expect(classification.roles).toContain("api_route");
    expect(classification.layer).toBe("pages");
    expect(classification.runtime).toBe("server");
  });

  test("classifies a React component from path and JSX source", () => {
    const classification = classifyFile({
      filePath: "src/components/Hero.tsx",
      source: `
        export function Hero() {
          return <section>Hero</section>;
        }
      `,
    });

    expect(classification.primaryRole).toBe("component");
    expect(classification.roles).toContain("component");
    expect(classification.layer).toBe("components");
    expect(classification.language).toBe("typescript-react");
  });

  test("classifies a client component from use client directive", () => {
    const classification = classifyFile({
      filePath: "src/components/SearchBox.tsx",
      source: `
        "use client";

        export function SearchBox() {
          return <input />;
        }
      `,
    });

    expect(classification.primaryRole).toBe("component");
    expect(classification.runtime).toBe("client");
    expect(classification.roles).toContain("component");
  });

  test("classifies a custom hook", () => {
    const classification = classifyFile({
      filePath: "src/hooks/useUser.ts",
      source: `
        export function useUser() {
          return { id: "1" };
        }
      `,
    });

    expect(classification.primaryRole).toBe("hook");
    expect(classification.roles).toContain("hook");
    expect(classification.layer).toBe("hooks");
    expect(classification.runtime).toBe("shared");
  });

  test("classifies a service file", () => {
    const classification = classifyFile({
      filePath: "src/services/user-service.ts",
      source: `
        export async function getUsers() {
          return fetch("/api/users");
        }
      `,
    });

    expect(classification.primaryRole).toBe("service");
    expect(classification.roles).toContain("service");
    expect(classification.layer).toBe("services");
  });

  test("classifies a state file", () => {
    const classification = classifyFile({
      filePath: "src/state/user-store.ts",
      source: `
        import { create } from "zustand";

        export const useUserStore = create(() => ({
          user: null,
        }));
      `,
    });

    expect(classification.primaryRole).toBe("state");
    expect(classification.roles).toContain("state");
    expect(classification.layer).toBe("state");
  });

  test("classifies a type file", () => {
    const classification = classifyFile({
      filePath: "src/types/user.ts",
      source: `
        export type User = {
          id: string;
        };
      `,
    });

    expect(classification.primaryRole).toBe("type");
    expect(classification.roles).toContain("type");
    expect(classification.layer).toBe("types");
    expect(classification.language).toBe("typescript");
  });

  test("classifies a config file", () => {
    const classification = classifyFile({
      filePath: "next.config.ts",
      source: `
        const nextConfig = {};
        export default nextConfig;
      `,
    });

    expect(classification.primaryRole).toBe("config");
    expect(classification.roles).toContain("config");
    expect(classification.layer).toBe("config");
  });

  test("classifies a test file", () => {
    const classification = classifyFile({
      filePath: "tests/components/Hero.test.tsx",
      source: RENDER_TEST_SOURCE,
    });

    expect(classification.primaryRole).toBe("test");
    expect(classification.roles).toContain("test");
    expect(classification.layer).toBe("tests");
  });

  test("classifies a fixture file", () => {
    const classification = classifyFile({
      filePath: "tests/fixtures/sample-user.ts",
      source: `
        export const user = { id: "1" };
      `,
    });

    expect(classification.roles).toContain("fixture");
    expect(classification.layer).toBe("tests");
  });

  test("classifies a style file", () => {
    const classification = classifyFile({
      filePath: "src/app/globals.css",
      source: `
        body {
          margin: 0;
        }
      `,
    });

    expect(classification.primaryRole).toBe("style");
    expect(classification.roles).toContain("style");
    expect(classification.language).toBe("css");
    expect(classification.runtime).toBe("client");
  });

  test("classifies an asset path", () => {
    const classification = classifyFile({
      filePath: "public/logo.svg",
      source: "",
    });

    expect(classification.primaryRole).toBe("asset");
    expect(classification.roles).toContain("asset");
    expect(classification.layer).toBe("public");
  });

  test("classifies a script file", () => {
    const classification = classifyFile({
      filePath: "scripts/build-release.ts",
      source: `
        console.log("release");
      `,
    });

    expect(classification.primaryRole).toBe("script");
    expect(classification.roles).toContain("script");
    expect(classification.layer).toBe("scripts");
  });

  test("returns unknown classification for empty unknown file path", () => {
    const classification = classifyFile({
      filePath: "notes/random.custom",
      source: "hello",
    });

    expect(classification.primaryRole).toBe("unknown");
    expect(classification.roles).toContain("unknown");
    expect(classification.layer).toBe("unknown");
    expect(classification.language).toBe("unknown");
  });

  test("returns unknown classification for blank file path", () => {
    const classification = classifyFile({
      filePath: "",
      source: "",
    });

    expect(classification.filePath).toBe("unknown");
    expect(classification.primaryRole).toBe("unknown");
  });

  test("applies manual overrides by default", () => {
    const classification = classifyFile({
      filePath: "src/lib/user.ts",
      source: "export const user = {};",
      manual: {
        primaryRole: "service",
        roles: ["service"],
        layer: "services",
        runtime: "server",
        confidence: "confirmed",
        reasons: [
          {
            kind: "override",
            message: "Manual service override.",
            confidence: "confirmed",
            evidence: "test",
          },
        ],
      },
    });

    expect(classification.primaryRole).toBe("service");
    expect(classification.roles).toEqual(["service"]);
    expect(classification.layer).toBe("services");
    expect(classification.runtime).toBe("server");
    expect(classification.confidence).toBe("confirmed");
    expect(
      classification.reasons.some((reason) =>
        reason.message.includes("Manual service override"),
      ),
    ).toBe(true);
  });

  test("can disable manual overrides", () => {
    const classification = classifyFile(
      {
        filePath: "src/components/Hero.tsx",
        source: `
          export function Hero() {
            return <div />;
          }
        `,
        manual: {
          primaryRole: "service",
          roles: ["service"],
          layer: "services",
        },
      },
      {
        applyManualOverrides: false,
      },
    );

    expect(classification.primaryRole).toBe("component");
    expect(classification.roles).toContain("component");
    expect(classification.layer).toBe("components");
  });

  test("classifies multiple files and builds maps and summary", () => {
    const result = classifyFiles([
      {
        filePath: "src/app/page.tsx",
        source: "export default function Page() { return <main />; }",
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <section />; }",
      },
      {
        filePath: "src/hooks/useUser.ts",
        source: "export function useUser() { return null; }",
      },
      {
        filePath: "src/app/api/users/route.ts",
        source: "export async function GET() { return Response.json([]); }",
      },
    ]);

    expect(result.classifications).toHaveLength(4);
    expect(result.byPath.size).toBe(4);
    expect(result.detectorResults.size).toBe(4);
    expect(result.summary.totalFiles).toBe(4);
    expect(result.summary.byRole.page).toBe(1);
    expect(result.summary.byRole.component).toBe(1);
    expect(result.summary.byRole.hook).toBe(1);
    expect(result.summary.byRole.route_handler).toBe(1);
    expect(result.summary.serverFiles).toBeGreaterThanOrEqual(2);
  });

  test("excludes unknown classifications when includeUnknown is false", () => {
    const result = classifyFiles(
      [
        {
          filePath: "src/components/Hero.tsx",
          source: "export function Hero() { return <div />; }",
        },
        {
          filePath: "unknown.file",
          source: "unknown",
        },
      ],
      {
        includeUnknown: false,
      },
    );

    expect(result.classifications).toHaveLength(1);
    expect(result.classifications[0]?.primaryRole).toBe("component");
    expect(result.summary.unknownFiles).toBe(0);
  });

  test("keeps insertion classification map by normalized path", () => {
    const result = classifyFiles([
      {
        filePath: "./src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
    ]);

    expect(getClassificationByPath(result, "src/components/Hero.tsx")?.primaryRole).toBe(
      "component",
    );
  });

  test("requireClassificationByPath returns classification when present", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
    ]);

    const classification = requireClassificationByPath(
      result,
      "src/components/Hero.tsx",
    );

    expect(classification.primaryRole).toBe("component");
  });

  test("requireClassificationByPath throws when missing", () => {
    const result = classifyFiles([]);

    expect(() =>
      requireClassificationByPath(result, "src/missing.ts"),
    ).toThrow("No classification found for file: src/missing.ts");
  });

  test("classifies files from source record", () => {
    const result = classifyFilesFromSources({
      "src/components/Hero.tsx": "export function Hero() { return <div />; }",
      "src/hooks/useUser.ts": "export function useUser() { return null; }",
    });

    expect(result.classifications).toHaveLength(2);
    expect(getClassificationByPath(result, "src/components/Hero.tsx")?.primaryRole).toBe(
      "component",
    );
    expect(getClassificationByPath(result, "src/hooks/useUser.ts")?.primaryRole).toBe(
      "hook",
    );
  });

  test("filters classified files by role", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/hooks/useUser.ts",
        source: "export function useUser() { return null; }",
      },
    ]);

    const components = filterClassifiedFiles(result, {
      roles: ["component"],
    });

    expect(components).toHaveLength(1);
    expect(components[0]?.primaryRole).toBe("component");
  });

  test("gets classified files by role", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/components/Footer.tsx",
        source: "export function Footer() { return <footer />; }",
      },
      {
        filePath: "src/hooks/useUser.ts",
        source: "export function useUser() { return null; }",
      },
    ]);

    expect(getClassifiedFilesByRole(result, "component")).toHaveLength(2);
    expect(getClassifiedFilesByRole(result, "hook")).toHaveLength(1);
  });

  test("gets classified files by layer", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/services/users.ts",
        source: "export async function getUsers() { return []; }",
      },
    ]);

    expect(getClassifiedFilesByLayer(result, "components")).toHaveLength(1);
    expect(getClassifiedFilesByLayer(result, "services")).toHaveLength(1);
  });

  test("gets classified files by runtime", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/SearchBox.tsx",
        source: `"use client"; export function SearchBox() { return <input />; }`,
      },
      {
        filePath: "src/app/api/users/route.ts",
        source: "export async function GET() { return Response.json([]); }",
      },
    ]);

    expect(getClassifiedFilesByRuntime(result, "client")).toHaveLength(1);
    expect(getClassifiedFilesByRuntime(result, "server")).toHaveLength(1);
  });

  test("gets classified files by language", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "package.json",
        source: "{}",
      },
      {
        filePath: "README.md",
        source: "# Procli",
      },
    ]);

    expect(getClassifiedFilesByLanguage(result, "typescript-react")).toHaveLength(1);
    expect(getClassifiedFilesByLanguage(result, "json")).toHaveLength(1);
    expect(getClassifiedFilesByLanguage(result, "markdown")).toHaveLength(1);
  });

  test("gets UI classified files", () => {
    const result = classifyFiles([
      {
        filePath: "src/app/page.tsx",
        source: "export default function Page() { return <main />; }",
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/services/users.ts",
        source: "export async function getUsers() { return []; }",
      },
    ]);

    expect(getUiClassifiedFiles(result)).toHaveLength(2);
  });

  test("gets API classified files", () => {
    const result = classifyFiles([
      {
        filePath: "src/app/api/users/route.ts",
        source: "export async function GET() { return Response.json([]); }",
      },
      {
        filePath: "src/pages/api/health.ts",
        source: "export default function handler(req, res) { res.end('ok'); }",
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
    ]);

    expect(getApiClassifiedFiles(result)).toHaveLength(2);
  });

  test("gets test classified files", () => {
    const result = classifyFiles([
      {
        filePath: "tests/quality/sample.test.ts",
        source: SAMPLE_TEST_SOURCE,
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
    ]);

    expect(getTestClassifiedFiles(result)).toHaveLength(1);
  });

  test("gets config classified files", () => {
    const result = classifyFiles([
      {
        filePath: "tsconfig.json",
        source: "{}",
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
    ]);

    expect(getConfigClassifiedFiles(result)).toHaveLength(1);
  });

  test("gets unknown classified files", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "custom.unknown",
        source: "unknown",
      },
    ]);

    expect(getUnknownClassifiedFiles(result)).toHaveLength(1);
  });

  test("groups classifications by role", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/components/Footer.tsx",
        source: "export function Footer() { return <footer />; }",
      },
      {
        filePath: "src/hooks/useUser.ts",
        source: "export function useUser() { return null; }",
      },
    ]);

    const groups = groupClassificationsByRole(result.classifications);
    const componentGroup = groups.find((group) => group.key === "component");

    expect(componentGroup?.count).toBe(2);
    expect(groups[0]?.count).toBeGreaterThanOrEqual(groups[1]?.count ?? 0);
  });

  test("groups classifications by layer", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/components/Footer.tsx",
        source: "export function Footer() { return <footer />; }",
      },
      {
        filePath: "src/services/users.ts",
        source: "export async function getUsers() { return []; }",
      },
    ]);

    const groups = groupClassificationsByLayer(result.classifications);
    const componentGroup = groups.find((group) => group.key === "components");

    expect(componentGroup?.count).toBe(2);
  });

  test("groups classifications by runtime", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/SearchBox.tsx",
        source: `"use client"; export function SearchBox() { return <input />; }`,
      },
      {
        filePath: "src/app/api/users/route.ts",
        source: "export async function GET() { return Response.json([]); }",
      },
    ]);

    const groups = groupClassificationsByRuntime(result.classifications);

    expect(groups.some((group) => group.key === "client")).toBe(true);
    expect(groups.some((group) => group.key === "server")).toBe(true);
  });

  test("groups classifications by language", () => {
    const result = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/lib/users.ts",
        source: "export const users = [];",
      },
      {
        filePath: "README.md",
        source: "# Procli",
      },
    ]);

    const groups = groupClassificationsByLanguage(result.classifications);

    expect(groups.some((group) => group.key === "typescript-react")).toBe(true);
    expect(groups.some((group) => group.key === "typescript")).toBe(true);
    expect(groups.some((group) => group.key === "markdown")).toBe(true);
  });

  test("creates classification map", () => {
    const result = classifyFiles([
      {
        filePath: "./src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
    ]);

    const map = createClassificationMap(result.classifications);

    expect(map.get("src/components/Hero.tsx")?.primaryRole).toBe("component");
  });

  test("merges classifications and replaces duplicate paths", () => {
    const base = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/hooks/useUser.ts",
        source: "export function useUser() { return null; }",
      },
    ]).classifications;

    const incoming = classifyFiles([
      {
        filePath: "src/components/Hero.tsx",
        source: "export async function getHero() { return null; }",
        manual: {
          primaryRole: "service",
          roles: ["service"],
          layer: "services",
          runtime: "server",
        },
      },
    ]).classifications;

    const merged = mergeClassifications(base, incoming);
    const map = createClassificationMap(merged);

    expect(merged).toHaveLength(2);
    expect(map.get("src/components/Hero.tsx")?.primaryRole).toBe("service");
    expect(map.get("src/hooks/useUser.ts")?.primaryRole).toBe("hook");
  });

  test("does not sort when sort option is false", () => {
    const result = classifyFiles(
      [
        {
          filePath: "z-custom.file",
          source: "unknown",
        },
        {
          filePath: "src/app/page.tsx",
          source: "export default function Page() { return <main />; }",
        },
      ],
      {
        sort: false,
      },
    );

    expect(result.classifications[0]?.filePath).toBe("z-custom.file");
    expect(result.classifications[1]?.filePath).toBe("src/app/page.tsx");
  });

  test("normalizes duplicate file paths to latest classification", () => {
    const result = classifyFiles([
      {
        filePath: "./src/components/Hero.tsx",
        source: "export function Hero() { return <div />; }",
      },
      {
        filePath: "src/components/Hero.tsx",
        source: "export function Hero() { return <section />; }",
      },
    ]);

    expect(result.classifications).toHaveLength(1);
    expect(result.byPath.size).toBe(1);
    expect(getClassificationByPath(result, "src/components/Hero.tsx")).toBeDefined();
  });
});
