import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { supabaseServiceRoleClientV2Detector } from "@procli/audit/patterns/supabase-service-role-client-detector-v2";
import { createAuditV2DeepAnalysisContext } from "@procli/audit/deep-analysis/deep-analysis-context";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[],
): ClassifiedFile {
  const fileName = path.split("/").at(-1) ?? "file.ts";
  const extension = fileName.includes(".")
    ? `.${fileName.split(".").at(-1)}`
    : "";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension,
    roles,
  };
}

function makeClientFile(content: string): ClassifiedFile {
  return makeFile("app/components/client-panel.tsx", content, [
    FileRole.COMPONENT,
  ]);
}

function makePageFile(content: string): ClassifiedFile {
  return makeFile("app/dashboard/page.tsx", content, [FileRole.PAGE]);
}

function makeServiceFile(content: string): ClassifiedFile {
  return makeFile("src/services/supabase-admin.ts", content, [
    FileRole.SERVICE,
  ]);
}

function makeApiFile(content: string): ClassifiedFile {
  return makeFile("app/api/admin/route.ts", content, [FileRole.API_ROUTE]);
}

function detectSingle(file: ClassifiedFile) {
  return supabaseServiceRoleClientV2Detector.detect(file);
}

function detectProject(files: ClassifiedFile[]) {
  const deepContext = createAuditV2DeepAnalysisContext(files);

  return files.flatMap((file) =>
    supabaseServiceRoleClientV2Detector.detect(file, files, deepContext),
  );
}

describe("P15-V2 Phase 7 three-proof semantic truth table", () => {
  describe("all three required facts are present", () => {
    it("detects direct Supabase createClient with service-role key in a client component", () => {
      const findings = detectSingle(
        makeClientFile(`
          "use client";

          import { createClient } from "@supabase/supabase-js";

          const admin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );

          export function ClientPanel() {
            return <button onClick={() => admin.from("users").select()}>Load</button>;
          }
        `),
      );

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P15-V2",
        confidence: "high",
      });
    });

    it("detects aliased Supabase constructor with bracket-access service-role key", () => {
      const findings = detectSingle(
        makeClientFile(`
          "use client";

          import {
            createClient as buildSupabaseClient,
          } from "@supabase/supabase-js";

          const admin = buildSupabaseClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env["SUPABASE_SERVICE_ROLE_KEY"]!,
          );

          export function ClientPanel() {
            return <div>{String(admin)}</div>;
          }
        `),
      );

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P15-V2",
      });
    });

    it("detects a public service-role environment value passed to a real Supabase client", () => {
      const findings = detectSingle(
        makePageFile(`
          "use client";

          import { createClient } from "@supabase/supabase-js";

          const admin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY!,
          );

          export default function Page() {
            return null;
          }
        `),
      );

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P15-V2",
        confidence: "high",
      });
    });

    it("detects a client-reachable service module constructing the privileged client", () => {
      const files = [
        makeClientFile(`
          "use client";

          import { admin } from "../../src/services/supabase-admin";

          export function ClientPanel() {
            return <button onClick={() => admin.from("users").select()}>Load</button>;
          }
        `),
        makeServiceFile(`
          import { createClient } from "@supabase/supabase-js";

          export const admin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `),
      ];

      const findings = detectProject(files);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            patternId: "P15-V2",
          }),
        ]),
      );
    });

    it("detects transitive browser reachability to a privileged Supabase client", () => {
      const files = [
        makeClientFile(`
          "use client";

          import { admin } from "../../src/lib/admin-export";

          export function ClientPanel() {
            return <div>{String(admin)}</div>;
          }
        `),
        makeFile(
          "src/lib/admin-export.ts",
          `
            export { admin } from "../services/supabase-admin";
          `,
          [FileRole.SERVICE],
        ),
        makeServiceFile(`
          import { createClient } from "@supabase/supabase-js";

          export const admin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `),
      ];

      const findings = detectProject(files);

      expect(findings.length).toBeGreaterThan(0);
    });
  });

  describe("Supabase client proof is missing", () => {
    it("does not flag an unrelated function named createClient", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            function createClient(url: string, key: string) {
              return { url, key };
            }

            const client = createClient(
              "/internal",
              process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag unrelated client terminology beside a service-role name", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            const client = {
              mode: "supabase",
              credentialName: "SUPABASE_SERVICE_ROLE_KEY",
            };

            export function Example() {
              return <pre>{JSON.stringify(client)}</pre>;
            }
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag a database client from an unrelated SDK", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { createClient } from "unrelated-database-sdk";

            const database = createClient(
              process.env.DATABASE_URL!,
              process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag a locally declared wrapper merely named createSupabaseClient", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            function createSupabaseClient(value: string) {
              return { value };
            }

            const result = createSupabaseClient(
              process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );
          `),
        ),
      ).toEqual([]);
    });
  });

  describe("runtime service-role credential proof is missing", () => {
    it("does not flag a real Supabase client using the anon key", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { createClient } from "@supabase/supabase-js";

            const supabase = createClient(
              process.env.NEXT_PUBLIC_SUPABASE_URL!,
              process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            );
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag a service-role name that is never passed to createClient", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { createClient } from "@supabase/supabase-js";

            const serviceRoleName = "SUPABASE_SERVICE_ROLE_KEY";

            const supabase = createClient(
              process.env.NEXT_PUBLIC_SUPABASE_URL!,
              process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            );

            console.info(serviceRoleName);
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag a service-role environment read unrelated to the Supabase constructor", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { createClient } from "@supabase/supabase-js";

            const unusedAdminKey =
              process.env.SUPABASE_SERVICE_ROLE_KEY;

            const supabase = createClient(
              process.env.NEXT_PUBLIC_SUPABASE_URL!,
              process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
            );

            void unusedAdminKey;
            void supabase;
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag static service-role text passed as normal metadata", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { createClient } from "@supabase/supabase-js";

            const supabase = createClient(
              process.env.NEXT_PUBLIC_SUPABASE_URL!,
              process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
              {
                global: {
                  headers: {
                    "x-client-mode": "service_role_documentation",
                  },
                },
              },
            );
          `),
        ),
      ).toEqual([]);
    });

    it("does not treat a safe public Supabase browser key as service-role authority", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { createClient } from "@supabase/supabase-js";

            const supabase = createClient(
              process.env.NEXT_PUBLIC_SUPABASE_URL!,
              process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
            );
          `),
        ),
      ).toEqual([]);
    });
  });

  describe("client or public reachability proof is missing", () => {
    it("flags a request-reachable route using a service-role client without authz", () => {
      const findings = detectSingle(
          makeApiFile(`
            import "server-only";
            import { createClient } from "@supabase/supabase-js";

            const admin = createClient(
              process.env.SUPABASE_URL!,
              process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );

            export async function POST() {
              await admin.from("jobs").insert({});
              return new Response("ok");
            }
          `),
        );

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P15-V2",
        confidence: "high",
      });
    });

    it("does not flag an unreachable server-only service module", () => {
      const findings = detectProject([
        makeServiceFile(`
          import "server-only";
          import { createClient } from "@supabase/supabase-js";

          export const admin = createClient(
            process.env.SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `),
      ]);

      expect(findings).toEqual([]);
    });

    it("does not treat a server page as browser-reachable solely because its role is PAGE", () => {
      expect(
        detectSingle(
          makePageFile(`
            import "server-only";
            import { createClient } from "@supabase/supabase-js";

            const admin = createClient(
              process.env.SUPABASE_URL!,
              process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );

            export default async function Page() {
              const result = await admin.from("reports").select();
              return <pre>{JSON.stringify(result.data)}</pre>;
            }
          `),
        ),
      ).toEqual([]);
    });

    it("flags a server action boundary that uses service-role client without action auth", () => {
      const files = [
        makeClientFile(`
          "use client";

          import { runPrivilegedAction } from "../actions/admin-action";

          export function ClientPanel() {
            return (
              <button onClick={() => runPrivilegedAction()}>
                Run
              </button>
            );
          }
        `),
        makeFile(
          "app/actions/admin-action.ts",
          `
            "use server";

            import "server-only";
            import { createClient } from "@supabase/supabase-js";

            const admin = createClient(
              process.env.SUPABASE_URL!,
              process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );

            export async function runPrivilegedAction() {
              return admin.from("jobs").select();
            }
          `,
          [FileRole.SERVER_ACTION],
        ),
      ];

      const findings = detectProject(files);

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P15-V2",
        confidence: "high",
      });
    });

    it("does not flag type-only imports from a privileged server module", () => {
      const files = [
        makeClientFile(`
          "use client";

          import type { AdminResult } from "../../src/services/supabase-admin";

          export function ClientPanel(
            props: { result?: AdminResult },
          ) {
            return <div>{Boolean(props.result)}</div>;
          }
        `),
        makeServiceFile(`
          import "server-only";
          import { createClient } from "@supabase/supabase-js";

          export type AdminResult = {
            ok: boolean;
          };

          export const admin = createClient(
            process.env.SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
          );
        `),
      ];

      expect(detectProject(files)).toEqual([]);
    });
  });

  describe("credential aliases and wrappers", () => {
    it("detects a direct local alias of the service-role environment value", () => {
      const findings = detectSingle(
        makeClientFile(`
          "use client";

          import { createClient } from "@supabase/supabase-js";

          const serviceRoleKey =
            process.env.SUPABASE_SERVICE_ROLE_KEY!;

          const admin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            serviceRoleKey,
          );
        `),
      );

      expect(findings.length).toBeGreaterThan(0);
    });

    it("detects a multi-step alias of the service-role credential", () => {
      const findings = detectSingle(
        makeClientFile(`
          "use client";

          import { createClient } from "@supabase/supabase-js";

          const rawCredential =
            process.env.SUPABASE_SERVICE_ROLE_KEY!;
          const privilegedCredential = rawCredential;

          const admin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            privilegedCredential,
          );
        `),
      );

      expect(findings.length).toBeGreaterThan(0);
    });

    it("does not treat a renamed anon-key alias as a service-role credential", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { createClient } from "@supabase/supabase-js";

            const serviceRoleKey =
              process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

            const supabase = createClient(
              process.env.NEXT_PUBLIC_SUPABASE_URL!,
              serviceRoleKey,
            );
          `),
        ),
      ).toEqual([]);
    });

    it("does not confirm an unknown wrapper without proven Supabase origin", () => {
      expect(
        detectSingle(
          makeClientFile(`
            "use client";

            import { buildClient } from "./unknown-client-factory";

            const admin = buildClient(
              process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );
          `),
        ),
      ).toEqual([]);
    });
  });

  describe("non-executable and self-reference examples", () => {
    it("does not flag strings describing a vulnerable Supabase client", () => {
      expect(
        detectSingle(
          makeClientFile(String.raw`
            export const example =
              "createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY)";
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag regular expressions describing service-role patterns", () => {
      expect(
        detectSingle(
          makeClientFile(String.raw`
            export const pattern =
              /createClient\(.*SUPABASE_SERVICE_ROLE_KEY/;
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag comments containing a vulnerable example", () => {
      expect(
        detectSingle(
          makeClientFile(`
            // createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY)
            export function Example() {
              return null;
            }
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag detector metadata containing all three vocabulary terms", () => {
      expect(
        detectSingle(
          makeClientFile(`
            export const detectorMetadata = {
              provider: "supabase",
              credential: "service_role",
              boundary: "client",
            };
          `),
        ),
      ).toEqual([]);
    });

    it("does not flag an object containing createClient and service-role field names", () => {
      expect(
        detectSingle(
          makeClientFile(`
            export const documentation = {
              functionName: "createClient",
              envName: "SUPABASE_SERVICE_ROLE_KEY",
              target: "client",
            };
          `),
        ),
      ).toEqual([]);
    });
  });

  describe("public environment assignments", () => {
    it("flags a NEXT_PUBLIC service-role assignment as public service-role exposure", () => {
      const findings = detectSingle(
          makeFile(
            ".env.local",
            `
              NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY=example-only
            `,
            [FileRole.CONFIG],
          ),
        );

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P15-V2",
        confidence: "high",
      });
    });

    it("flags public service-role access even before a Supabase constructor", () => {
      const findings = detectSingle(
          makeClientFile(`
            "use client";

            const exposedName =
              process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;

            export function Example() {
              return <div>{Boolean(exposedName)}</div>;
            }
          `),
        );

      expect(findings.length).toBeGreaterThan(0);
      expect(findings[0]).toMatchObject({
        patternId: "P15-V2",
        confidence: "high",
      });
    });

    it("detects public service-role access when it reaches a proven Supabase constructor", () => {
      const findings = detectSingle(
        makeClientFile(`
          "use client";

          import { createClient } from "@supabase/supabase-js";

          const key =
            process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY!;

          const admin = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            key,
          );
        `),
      );

      expect(findings.length).toBeGreaterThan(0);
    });
  });
});
