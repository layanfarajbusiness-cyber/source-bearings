import { describe, expect, it } from "vitest";

import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

import {
  analyzeClientBoundary,
  getClientEntryFiles,
  isClientReachable,
} from "@procli/audit/graph/client-boundary";

import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";

import { supabaseServiceRoleClientV2Detector } from "@procli/audit/patterns/supabase-service-role-client-detector-v2";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[] = [FileRole.UNKNOWN],
): ClassifiedFile {
  const fileName = path.split("/").at(-1) ?? "file.ts";
  const dotIndex = fileName.lastIndexOf(".");

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: dotIndex >= 0 ? fileName.slice(dotIndex) : "",
    roles,
  };
}

function createContext(files: ClassifiedFile[]) {
  return createAuditV2DeepAnalysisContext(files, {
    rootDir: "/repo",
  });
}

function detectP15(entryFile: ClassifiedFile, files: ClassifiedFile[]) {
  const context = createContext(files);

  return supabaseServiceRoleClientV2Detector.detect(entryFile, files, context);
}

function serviceRoleModule(path = "src/lib/supabase-admin.ts") {
  return makeFile(
    path,
    `
      import { createClient } from "@supabase/supabase-js";

      export const supabaseAdmin = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
      );
    `,
    [FileRole.SERVICE],
  );
}

describe("Recovered Phase 8 client-boundary truth table", () => {
  describe("credible client entrypoints", () => {
    it("treats an explicit use-client file as a client entrypoint", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          export function AdminPanel() {
            return <button>Load users</button>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const context = createContext([clientFile]);

      expect(getClientEntryFiles(context.astProject)).toEqual([
        "src/components/AdminPanel.tsx",
      ]);
    });

    it("does not treat a generic component as client-executed without browser evidence", () => {
      const sharedComponent = makeFile(
        "src/components/Logo.tsx",
        `
          export function Logo() {
            return <span>Procli</span>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const context = createContext([sharedComponent]);

      expect(getClientEntryFiles(context.astProject)).toEqual([]);
    });

    it("does not treat a server-rendered page as a client entrypoint", () => {
      const pageFile = makeFile(
        "src/app/admin/page.tsx",
        `
          export default async function AdminPage() {
            return <main>Admin</main>;
          }
        `,
        [FileRole.PAGE],
      );

      const context = createContext([pageFile]);

      expect(getClientEntryFiles(context.astProject)).toEqual([]);
    });
  });

  describe("runtime import reachability", () => {
    it("follows a direct runtime import from a use-client entrypoint", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import { loadUsers } from "../lib/admin-users";

          export function AdminPanel() {
            return <button onClick={loadUsers}>Load</button>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const helperFile = makeFile(
        "src/lib/admin-users.ts",
        `
          export async function loadUsers() {
            return [];
          }
        `,
        [FileRole.SERVICE],
      );

      const context = createContext([clientFile, helperFile]);

      expect(
        isClientReachable(
          context.astProject,
          helperFile.path,
          context.importGraph,
        ),
      ).toBe(true);
    });

    it("follows transitive runtime imports", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import { loadUsers } from "../lib/admin-users";

          export function AdminPanel() {
            return <button onClick={loadUsers}>Load</button>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const helperFile = makeFile(
        "src/lib/admin-users.ts",
        `
          import { supabaseAdmin } from "./supabase-admin";

          export async function loadUsers() {
            return supabaseAdmin.from("users").select("*");
          }
        `,
        [FileRole.SERVICE],
      );

      const adminFile = serviceRoleModule();

      const context = createContext([clientFile, helperFile, adminFile]);

      expect(
        isClientReachable(
          context.astProject,
          adminFile.path,
          context.importGraph,
        ),
      ).toBe(true);

      expect(
        detectP15(clientFile, [clientFile, helperFile, adminFile]),
      ).toHaveLength(1);
    });

    it("keeps mixed type-and-runtime imports as runtime-capable edges", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import {
            type User,
            loadUsers,
          } from "../lib/admin-users";

          export function AdminPanel() {
            void (null as User | null);

            return <button onClick={loadUsers}>Load</button>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const helperFile = makeFile(
        "src/lib/admin-users.ts",
        `
          export type User = {
            id: string;
          };

          export async function loadUsers(): Promise<User[]> {
            return [];
          }
        `,
        [FileRole.SERVICE],
      );

      const context = createContext([clientFile, helperFile]);

      expect(
        isClientReachable(
          context.astProject,
          helperFile.path,
          context.importGraph,
        ),
      ).toBe(true);
    });

    it("follows runtime barrel re-exports", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import { loadUsers } from "../lib";

          export function AdminPanel() {
            return <button onClick={loadUsers}>Load</button>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const barrelFile = makeFile(
        "src/lib/index.ts",
        `
          export { loadUsers } from "./admin-users";
        `,
        [FileRole.SERVICE],
      );

      const helperFile = makeFile(
        "src/lib/admin-users.ts",
        `
          import { supabaseAdmin } from "./supabase-admin";

          export async function loadUsers() {
            return supabaseAdmin.from("users").select("*");
          }
        `,
        [FileRole.SERVICE],
      );

      const adminFile = serviceRoleModule();

      const files = [clientFile, barrelFile, helperFile, adminFile];

      const context = createContext(files);

      expect(
        isClientReachable(
          context.astProject,
          adminFile.path,
          context.importGraph,
        ),
      ).toBe(true);

      expect(detectP15(clientFile, files)).toHaveLength(1);
    });

    it("follows runtime dynamic imports", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          export async function loadAdminModule() {
            return import("../lib/admin-users");
          }
        `,
        [FileRole.COMPONENT],
      );

      const helperFile = makeFile(
        "src/lib/admin-users.ts",
        `
          import { supabaseAdmin } from "./supabase-admin";

          export async function loadUsers() {
            return supabaseAdmin.from("users").select("*");
          }
        `,
        [FileRole.SERVICE],
      );

      const adminFile = serviceRoleModule();

      const files = [clientFile, helperFile, adminFile];
      const context = createContext(files);

      expect(
        isClientReachable(
          context.astProject,
          adminFile.path,
          context.importGraph,
        ),
      ).toBe(true);

      expect(detectP15(clientFile, files)).toHaveLength(1);
    });
  });

  describe("non-runtime declarations", () => {
    it("does not follow a pure import-type declaration", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import type { AdminClient } from "../lib/supabase-admin";

          export function AdminPanel(
            props: { client?: AdminClient },
          ) {
            return <span>{Boolean(props.client)}</span>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const adminFile = makeFile(
        "src/lib/supabase-admin.ts",
        `
          import { createClient } from "@supabase/supabase-js";

          export type AdminClient =
            ReturnType<typeof createClient>;

          export const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `,
        [FileRole.SERVICE],
      );

      const files = [clientFile, adminFile];
      const context = createContext(files);

      expect(
        isClientReachable(
          context.astProject,
          adminFile.path,
          context.importGraph,
        ),
      ).toBe(false);

      expect(detectP15(clientFile, files)).toEqual([]);
    });

    it("does not follow a pure export-type barrel", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import type { AdminClient } from "../types";

          export function AdminPanel(
            props: { client?: AdminClient },
          ) {
            return <span>{Boolean(props.client)}</span>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const barrelFile = makeFile(
        "src/types/index.ts",
        `
          export type {
            AdminClient,
          } from "../lib/supabase-admin";
        `,
        [FileRole.SERVICE],
      );

      const adminFile = makeFile(
        "src/lib/supabase-admin.ts",
        `
          import { createClient } from "@supabase/supabase-js";

          export type AdminClient =
            ReturnType<typeof createClient>;

          export const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `,
        [FileRole.SERVICE],
      );

      const files = [clientFile, barrelFile, adminFile];
      const context = createContext(files);

      expect(
        isClientReachable(
          context.astProject,
          adminFile.path,
          context.importGraph,
        ),
      ).toBe(false);

      expect(detectP15(clientFile, files)).toEqual([]);
    });
  });

  describe("framework boundary exceptions", () => {
    it("does not traverse through a legitimate Server Action boundary", () => {
      const clientFile = makeFile(
        "src/components/DeleteUserButton.tsx",
        `
          "use client";

          import { deleteUser } from "../app/actions/delete-user";

          export function DeleteUserButton() {
            return (
              <button onClick={() => deleteUser("123")}>
                Delete
              </button>
            );
          }
        `,
        [FileRole.COMPONENT],
      );

      const actionFile = makeFile(
        "src/app/actions/delete-user.ts",
        `
          "use server";

          import { supabaseAdmin } from "../../lib/supabase-admin";

          export async function deleteUser(id: string) {
            return supabaseAdmin
              .from("users")
              .delete()
              .eq("id", id);
          }
        `,
        [FileRole.SERVER_ACTION],
      );

      const adminFile = serviceRoleModule();

      const files = [clientFile, actionFile, adminFile];
      const context = createContext(files);

      expect(
        isClientReachable(
          context.astProject,
          adminFile.path,
          context.importGraph,
        ),
      ).toBe(false);

      expect(detectP15(clientFile, files)).toEqual([]);
    });

    it("does not report a legitimate Server Action import as a client-boundary risk", () => {
      const clientFile = makeFile(
        "src/components/DeleteUserButton.tsx",
        `
          "use client";

          import { deleteUser } from "../app/actions/delete-user";

          export function DeleteUserButton() {
            return (
              <button onClick={() => deleteUser("123")}>
                Delete
              </button>
            );
          }
        `,
        [FileRole.COMPONENT],
      );

      const actionFile = makeFile(
        "src/app/actions/delete-user.ts",
        `
          "use server";

          import { supabaseAdmin } from "../../lib/supabase-admin";

          export async function deleteUser(id: string) {
            return supabaseAdmin
              .from("users")
              .delete()
              .eq("id", id);
          }
        `,
        [FileRole.SERVER_ACTION],
      );

      const adminFile = serviceRoleModule();

      const context = createContext([clientFile, actionFile, adminFile]);

      const boundaryRisks = context.clientBoundary.risks.filter(
        (risk) =>
          risk.riskyFilePath === actionFile.path ||
          risk.riskyFilePath === adminFile.path,
      );

      expect(boundaryRisks).toEqual([]);
    });

    it("does not treat a server-rendered page using service role as client exposure", () => {
      const pageFile = makeFile(
        "src/app/admin/page.tsx",
        `
          import { createClient } from "@supabase/supabase-js";

          const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );

          export default async function AdminPage() {
            const result = await supabaseAdmin
              .from("users")
              .select("*");

            return <pre>{JSON.stringify(result.data)}</pre>;
          }
        `,
        [FileRole.PAGE],
      );

      const files = [pageFile];

      expect(detectP15(pageFile, files)).toEqual([]);
    });

    it("does not treat a server-only module reached only from a server page as client exposure", () => {
      const pageFile = makeFile(
        "src/app/admin/page.tsx",
        `
          import { supabaseAdmin } from "../../lib/supabase-admin";

          export default async function AdminPage() {
            const result = await supabaseAdmin
              .from("users")
              .select("*");

            return <pre>{JSON.stringify(result.data)}</pre>;
          }
        `,
        [FileRole.PAGE],
      );

      const adminFile = makeFile(
        "src/lib/supabase-admin.ts",
        `
          import "server-only";
          import { createClient } from "@supabase/supabase-js";

          export const supabaseAdmin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `,
        [FileRole.SERVICE],
      );

      const files = [pageFile, adminFile];
      const context = createContext(files);

      expect(
        isClientReachable(
          context.astProject,
          adminFile.path,
          context.importGraph,
        ),
      ).toBe(false);

      expect(detectP15(pageFile, files)).toEqual([]);
    });
  });

  describe("runtime evidence versus vocabulary", () => {
    it("does not treat detector vocabulary as a runtime service-role credential", () => {
      const clientFile = makeFile(
        "src/components/RiskBadge.tsx",
        `
          "use client";

          import {
            serviceRoleRiskMetadata,
          } from "../lib/risk-metadata";

          export function RiskBadge() {
            return (
              <span>
                {serviceRoleRiskMetadata.kind}
              </span>
            );
          }
        `,
        [FileRole.COMPONENT],
      );

      const metadataFile = makeFile(
        "src/lib/risk-metadata.ts",
        `
          export const serviceRoleRiskMetadata = {
            kind: "service_role_reachable_from_client",
            provider: "supabase",
            detector: "P15-V2",
          };
        `,
        [FileRole.SERVICE],
      );

      const files = [clientFile, metadataFile];
      const context = createContext(files);
      const analysis = analyzeClientBoundary(
        context.astProject,
        context.importGraph,
      );

      expect(
        analysis.risks.filter(
          (risk) => risk.kind === "service_role_reachable_from_client",
        ),
      ).toEqual([]);

      expect(detectP15(clientFile, files)).toEqual([]);
    });

    it("does not treat comments and documentation strings as runtime credentials", () => {
      const clientFile = makeFile(
        "src/components/SecurityHelp.tsx",
        `
          "use client";

          import { helpText } from "../lib/security-help";

          export function SecurityHelp() {
            return <p>{helpText}</p>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const helpFile = makeFile(
        "src/lib/security-help.ts",
        `
          // Never expose SUPABASE_SERVICE_ROLE_KEY.
          // The service_role bypasses RLS.

          export const helpText =
            "Keep the Supabase service role on the server.";
        `,
        [FileRole.SERVICE],
      );

      const files = [clientFile, helpFile];

      expect(detectP15(clientFile, files)).toEqual([]);
    });

    it("does not treat object keys and type names as runtime credentials", () => {
      const clientFile = makeFile(
        "src/components/RiskSummary.tsx",
        `
          "use client";

          import {
            emptyRisk,
          } from "../lib/risk-types";

          export function RiskSummary() {
            return <span>{emptyRisk.status}</span>;
          }
        `,
        [FileRole.COMPONENT],
      );

      const typeFile = makeFile(
        "src/lib/risk-types.ts",
        `
          export interface SupabaseServiceRoleRisk {
            service_role_reachable_from_client: boolean;
          }

          export const emptyRisk = {
            service_role_reachable_from_client: false,
            status: "safe",
          };
        `,
        [FileRole.SERVICE],
      );

      const files = [clientFile, typeFile];

      expect(detectP15(clientFile, files)).toEqual([]);
    });
  });

  describe("unknown and unresolved context", () => {
    it("does not claim service-role exposure from an unresolved import name alone", () => {
      const clientFile = makeFile(
        "src/components/AdminPanel.tsx",
        `
          "use client";

          import {
            supabaseServiceRoleClient,
          } from "../missing/supabase-service-role-client";

          export function AdminPanel() {
            return (
              <span>
                {String(supabaseServiceRoleClient)}
              </span>
            );
          }
        `,
        [FileRole.COMPONENT],
      );

      const files = [clientFile];

      expect(detectP15(clientFile, files)).toEqual([]);
    });
  });
});
