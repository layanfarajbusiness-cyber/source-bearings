import { describe, expect, it } from "vitest";

import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

import { privateRouteAuthV2Detector } from "@procli/audit/patterns/private-route-auth-detector-v2";
import { serverActionAuthV2Detector } from "@procli/audit/patterns/server-action-auth-detector-v2";
import { writeValidationV2Detector } from "@procli/audit/patterns/write-validation-detector-v2";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[],
): ClassifiedFile {
  const fileName = path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName.endsWith(".tsx") ? ".tsx" : ".ts",
    roles,
  };
}

describe("Recovered Phase 10 detector-specific production reachability", () => {
  describe("P04 private-route authentication", () => {
    it("still reports a private dashboard path when its data branch is statically false", () => {
      const file = makeFile(
        "src/app/dashboard/page.tsx",
        `
          export default async function DashboardPage() {
            if (false) {
              const records = await prisma.project.findMany();

              return (
                <main>
                  {records.map((record) => (
                    <div key={record.id}>{record.name}</div>
                  ))}
                </main>
              );
            }

            return <main>Public placeholder</main>;
          }
        `,
        [FileRole.PAGE],
      );

      expect(privateRouteAuthV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports a private dashboard path when its data branch is development-only", () => {
      const file = makeFile(
        "src/app/dashboard/page.tsx",
        `
          export default async function DashboardPage() {
            if (process.env.NODE_ENV !== "production") {
              const records = await prisma.project.findMany();

              return (
                <main>
                  {records.map((record) => (
                    <div key={record.id}>{record.name}</div>
                  ))}
                </main>
              );
            }

            return <main>Not available</main>;
          }
        `,
        [FileRole.PAGE],
      );

      expect(privateRouteAuthV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports a production-reachable private route with no authentication", () => {
      const file = makeFile(
        "src/app/dashboard/page.tsx",
        `
          export default async function DashboardPage() {
            const records = await prisma.project.findMany();

            return (
              <main>
                {records.map((record) => (
                  <div key={record.id}>{record.name}</div>
                ))}
              </main>
            );
          }
        `,
        [FileRole.PAGE],
      );

      expect(privateRouteAuthV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports a private route explicitly enabled in production", () => {
      const file = makeFile(
        "src/app/dashboard/page.tsx",
        `
          export default async function DashboardPage() {
            if (process.env.NODE_ENV === "production") {
              const records = await prisma.project.findMany();

              return (
                <main>
                  {records.map((record) => (
                    <div key={record.id}>{record.name}</div>
                  ))}
                </main>
              );
            }

            return <main>Development</main>;
          }
        `,
        [FileRole.PAGE],
      );

      expect(privateRouteAuthV2Detector.detect(file)).toHaveLength(1);
    });
  });

  describe("P05 Server Action authentication", () => {
    it("does not report an unauthenticated write inside a statically false branch", () => {
      const file = makeFile(
        "src/app/actions/projects.ts",
        `
          "use server";

          export async function createProject(input: { name: string }) {
            if (false) {
              return prisma.project.create({
                data: {
                  name: input.name,
                },
              });
            }

            return null;
          }
        `,
        [FileRole.SERVER_ACTION],
      );

      expect(serverActionAuthV2Detector.detect(file)).toEqual([]);
    });

    it("does not report a development-only unauthenticated Server Action write", () => {
      const file = makeFile(
        "src/app/actions/projects.ts",
        `
          "use server";

          export async function createProject(input: { name: string }) {
            if (process.env.NODE_ENV !== "production") {
              return prisma.project.create({
                data: {
                  name: input.name,
                },
              });
            }

            return null;
          }
        `,
        [FileRole.SERVER_ACTION],
      );

      expect(serverActionAuthV2Detector.detect(file)).toEqual([]);
    });

    it("still reports a production-reachable unauthenticated Server Action write", () => {
      const file = makeFile(
        "src/app/actions/projects.ts",
        `
          "use server";

          export async function createProject(input: { name: string }) {
            return prisma.project.create({
              data: {
                name: input.name,
              },
            });
          }
        `,
        [FileRole.SERVER_ACTION],
      );

      expect(serverActionAuthV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports an unauthenticated write explicitly enabled in production", () => {
      const file = makeFile(
        "src/app/actions/projects.ts",
        `
          "use server";

          export async function createProject(input: { name: string }) {
            if (process.env.NODE_ENV === "production") {
              return prisma.project.create({
                data: {
                  name: input.name,
                },
              });
            }

            return null;
          }
        `,
        [FileRole.SERVER_ACTION],
      );

      expect(serverActionAuthV2Detector.detect(file)).toHaveLength(1);
    });
  });

  describe("P07 write validation", () => {
    it("does not report an unvalidated write inside a statically false branch", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            if (false) {
              await prisma.project.create({
                data: {
                  name: body.name,
                },
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(writeValidationV2Detector.detect(file)).toEqual([]);
    });

    it("does not report a development-only unvalidated write", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            if (process.env.NODE_ENV !== "production") {
              await prisma.project.create({
                data: {
                  name: body.name,
                },
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(writeValidationV2Detector.detect(file)).toEqual([]);
    });

    it("still reports a production-reachable unvalidated write", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            await prisma.project.create({
              data: {
                name: body.name,
              },
            });

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(writeValidationV2Detector.detect(file)).toHaveLength(1);
    });

    it("still reports an unvalidated write explicitly enabled in production", () => {
      const file = makeFile(
        "src/app/api/projects/route.ts",
        `
          export async function POST(request: Request) {
            const body = await request.json();

            if (process.env.NODE_ENV === "production") {
              await prisma.project.create({
                data: {
                  name: body.name,
                },
              });
            }

            return Response.json({ ok: true });
          }
        `,
        [FileRole.API_ROUTE],
      );

      expect(writeValidationV2Detector.detect(file)).toHaveLength(1);
    });
  });
});
