import { describe, expect, it } from "vitest";

import { createAstProjectFromFiles } from "@procli/audit/ast/ast-project";
import { analyzeCrossFileTaint } from "@procli/audit/flow/cross-file/cross-file-taint";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[] = [FileRole.SERVICE],
): ClassifiedFile {
  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName: path.split(/[\\/]/).at(-1) ?? "file.ts",
    extension: path.endsWith(".tsx") ? ".tsx" : ".ts",
    content,
    roles,
  };
}

function analyze(
  files: ClassifiedFile[],
  entryPath = "src/app/api/projects/route.ts",
) {
  const astProject = createAstProjectFromFiles(files);

  return analyzeCrossFileTaint(astProject, entryPath);
}

function hasFlowToSink(
  files: ClassifiedFile[],
  sinkKind: string,
  entryPath = "src/app/api/projects/route.ts",
): boolean {
  const result = analyze(files, entryPath);

  return result.crossFileFlows.some((flow) => flow.sink.kind === sinkKind);
}

describe("Phase 12 cross-file value-propagation contracts", () => {
  describe("imported helper return values", () => {
    it("tracks request data returned by an imported helper into a database write", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { buildProjectPayload } from "../../../services/project-payload";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = buildProjectPayload(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const helper = makeFile(
        "src/services/project-payload.ts",
        `
          export function buildProjectPayload(input: any) {
            return input;
          }
        `,
      );

      expect(hasFlowToSink([route, helper], "database_write")).toBe(true);
    });

    it("tracks a property returned by an imported helper", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { selectProject } from "../../../services/project-payload";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = selectProject(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const helper = makeFile(
        "src/services/project-payload.ts",
        `
          export function selectProject(input: any) {
            return input.project;
          }
        `,
      );

      const result = analyze([route, helper]);

      expect(
        result.crossFileFlows.some(
          (flow) =>
            flow.sink.kind === "database_write" &&
            flow.source.propertyPath.includes("project"),
        ),
      ).toBe(true);
    });

    it("does not taint an imported helper return that ignores its argument", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { buildTrustedPayload } from "../../../services/project-payload";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = buildTrustedPayload(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const helper = makeFile(
        "src/services/project-payload.ts",
        `
          export function buildTrustedPayload(_input: any) {
            return {
              source: "server",
              approved: true,
            };
          }
        `,
      );

      expect(hasFlowToSink([route, helper], "database_write")).toBe(false);
    });
  });

  describe("aliases and re-exports", () => {
    it("tracks return taint through an aliased named import", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import {
            buildProjectPayload as createPayload,
          } from "../../../services/project-payload";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = createPayload(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const helper = makeFile(
        "src/services/project-payload.ts",
        `
          export function buildProjectPayload(input: any) {
            return input.project;
          }
        `,
      );

      expect(hasFlowToSink([route, helper], "database_write")).toBe(true);
    });

    it("tracks return taint through a re-exported helper", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { buildProjectPayload } from "../../../services";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = buildProjectPayload(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const indexFile = makeFile(
        "src/services/index.ts",
        `
          export {
            buildProjectPayload,
          } from "./project-payload";
        `,
      );

      const helper = makeFile(
        "src/services/project-payload.ts",
        `
          export function buildProjectPayload(input: any) {
            return input.project;
          }
        `,
      );

      expect(hasFlowToSink([route, indexFile, helper], "database_write")).toBe(
        true,
      );
    });
  });

  describe("multiple wrapper hops", () => {
    it("tracks return values through two imported wrappers", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { prepareProject } from "../../../services/project-wrapper";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = prepareProject(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const firstWrapper = makeFile(
        "src/services/project-wrapper.ts",
        `
          import { selectProject } from "./project-selector";

          export function prepareProject(input: any) {
            return selectProject(input);
          }
        `,
      );

      const secondWrapper = makeFile(
        "src/services/project-selector.ts",
        `
          export function selectProject(input: any) {
            return input.project;
          }
        `,
      );

      expect(
        hasFlowToSink([route, firstWrapper, secondWrapper], "database_write"),
      ).toBe(true);
    });

    it("does not invent a flow when a later wrapper replaces the value", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { prepareProject } from "../../../services/project-wrapper";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = prepareProject(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const firstWrapper = makeFile(
        "src/services/project-wrapper.ts",
        `
          import { createTrustedProject } from "./project-selector";

          export function prepareProject(input: any) {
            return createTrustedProject(input);
          }
        `,
      );

      const secondWrapper = makeFile(
        "src/services/project-selector.ts",
        `
          export function createTrustedProject(_input: any) {
            return {
              source: "server",
              approved: true,
            };
          }
        `,
      );

      expect(
        hasFlowToSink([route, firstWrapper, secondWrapper], "database_write"),
      ).toBe(false);
    });
  });

  describe("cross-file role decisions", () => {
    it("tracks an imported returned role into an admin decision", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { requestedRole } from "../../../services/role-selector";

          export async function POST(request: Request) {
            const body = await request.json();
            const role = requestedRole(body);

            if (role === "admin") {
              await grantAccess();
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const helper = makeFile(
        "src/services/role-selector.ts",
        `
          export function requestedRole(input: any) {
            return input.account.role;
          }
        `,
      );

      const result = analyze([route, helper]);

      expect(
        result.crossFileFlows.some(
          (flow) =>
            flow.sink.kind === "admin_decision" ||
            flow.sink.kind === "role_or_plan_decision",
        ),
      ).toBe(true);
    });
  });

  describe("cycles and recursion protection", () => {
    it("terminates safely when imported wrappers form a cycle", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { wrapperA } from "../../../services/wrapper-a";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = wrapperA(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const wrapperA = makeFile(
        "src/services/wrapper-a.ts",
        `
          import { wrapperB } from "./wrapper-b";

          export function wrapperA(input: any) {
            return wrapperB(input);
          }
        `,
      );

      const wrapperB = makeFile(
        "src/services/wrapper-b.ts",
        `
          import { wrapperA } from "./wrapper-a";

          export function wrapperB(input: any) {
            return wrapperA(input);
          }
        `,
      );

      expect(() => analyze([route, wrapperA, wrapperB])).not.toThrow();
    });

    it("does not invent a completed flow from a return-only cycle", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { wrapperA } from "../../../services/wrapper-a";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = wrapperA(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const wrapperA = makeFile(
        "src/services/wrapper-a.ts",
        `
          import { wrapperB } from "./wrapper-b";

          export function wrapperA(input: any) {
            return wrapperB(input);
          }
        `,
      );

      const wrapperB = makeFile(
        "src/services/wrapper-b.ts",
        `
          import { wrapperA } from "./wrapper-a";

          export function wrapperB(input: any) {
            return wrapperA(input);
          }
        `,
      );

      expect(hasFlowToSink([route, wrapperA, wrapperB], "database_write")).toBe(
        false,
      );
    });
  });

  describe("structured cross-file evidence", () => {
    it("preserves source, boundary propagation, returned value, and sink", () => {
      const route = makeFile(
        "src/app/api/projects/route.ts",
        `
          import { selectProject } from "../../../services/project-payload";

          export async function POST(request: Request) {
            const body = await request.json();
            const payload = selectProject(body);

            await prisma.project.create({
              data: payload,
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      const helper = makeFile(
        "src/services/project-payload.ts",
        `
          export function selectProject(input: any) {
            const project = input.project;
            return project;
          }
        `,
      );

      const result = analyze([route, helper]);

      const matchingFlow = result.crossFileFlows.find(
        (flow) => flow.sink.kind === "database_write",
      );

      expect(matchingFlow).toBeDefined();
      expect(matchingFlow?.source.filePath).toContain(
        "src/app/api/projects/route.ts",
      );
      expect(matchingFlow?.sink.filePath).toContain(
        "src/app/api/projects/route.ts",
      );
      expect(matchingFlow?.propagations.length).toBeGreaterThan(0);
      expect(matchingFlow?.crossFileHops.length).toBeGreaterThan(0);

      const evidenceText = [
        matchingFlow?.source.text,
        ...(matchingFlow?.propagations.map((propagation) => propagation.text) ??
          []),
        ...(matchingFlow?.crossFileHops.map(
          (hop) =>
            `${hop.fromFile}:${hop.fromFunction}->${hop.toFile}:${hop.toFunction}`,
        ) ?? []),
        matchingFlow?.sink.text,
      ].join("\n");

      expect(evidenceText).toContain("request.json");
      expect(evidenceText).toContain("selectProject");
      expect(evidenceText).toContain("prisma.project.create");
    });
  });
});
