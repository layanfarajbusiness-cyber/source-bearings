import { describe, expect, test } from "vitest";

import { adaptSourceFilesToCrossFileContext } from "@procli/quality/rules/cross-file/project-model/adapt-source-files-to-cross-file-context";
import { runCrossFileRules } from "@procli/quality/rules/cross-file";

describe("adaptSourceFilesToCrossFileContext", () => {
  test("adapts scan files so alias barrel client/server leaks are detectable", () => {
    const files = adaptSourceFilesToCrossFileContext({
      rootPath: "/repo",
      files: [
        {
          ok: true,
          filePath: "/repo/src/features/users/components/UsersClient.tsx",
          source: `
            "use client";
            import { loadUsers } from "@features/users";

            export function UsersClient(): JSX.Element {
              void loadUsers();
              return <section>Users</section>;
            }
          `,
        },
        {
          ok: true,
          filePath: "/repo/src/features/users/index.ts",
          source: `export { loadUsers } from "./server";`,
        },
        {
          ok: true,
          filePath: "/repo/src/features/users/server/index.ts",
          source: `export { loadUsers } from "./load-users";`,
        },
        {
          ok: true,
          filePath: "/repo/src/features/users/server/load-users.ts",
          source: `
            import "server-only";

            export async function loadUsers(): Promise<Array<{ id: string }>> {
              return [{ id: "1" }];
            }
          `,
        },
      ],
    });

    expect(files.map((file) => file.filePath).sort()).toEqual([
      "src/features/users/components/UsersClient.tsx",
      "src/features/users/index.ts",
      "src/features/users/server/index.ts",
      "src/features/users/server/load-users.ts",
    ]);
    const findings = runCrossFileRules({
      rootPath: "/repo",
      files,
      includeGenerated: false,
    });
    expect(findings.map((finding) => finding.ruleId)).toEqual(
      expect.arrayContaining(["X-006"]),
    );
  });
});
