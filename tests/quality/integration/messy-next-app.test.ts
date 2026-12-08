import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, test } from "vitest";
import { runQuality } from "@procli/quality/quality";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "procli-messy-next-app-"));
  tempDirs.push(dir);
  return dir;
}

async function writeProjectFile(
  rootPath: string,
  relativePath: string,
  source: string,
): Promise<string> {
  const filePath = join(rootPath, relativePath);

  await mkdir(join(filePath, ".."), {
    recursive: true,
  });

  await writeFile(filePath, source.trimStart(), "utf8");

  return filePath;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) =>
      rm(dir, {
        recursive: true,
        force: true,
      }),
    ),
  );
});

describe("messy next app", () => {
  test("quality scan detects critical client-server boundary issues", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/FileReader.tsx",
      `
        "use client";

        import fs from "node:fs";
        import { cookies } from "next/headers";

        export function FileReader() {
          const cookieStore = cookies();

          return (
            <section>
              {String(fs.existsSync("."))}
              {String(cookieStore)}
            </section>
          );
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.findings.length).toBeGreaterThan(0);

    expect(
      output.result.findings.some(
        (finding) =>
          finding.severity === "critical" &&
          finding.filePath.endsWith("src/components/FileReader.tsx"),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        /client|server|boundary|node:fs|next\/headers|cookies/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("quality scan detects browser APIs and client hooks inside server component", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/dashboard/page.tsx",
      `
        import { useEffect, useState } from "react";

        export default function DashboardPage() {
          const [count, setCount] = useState(0);

          useEffect(() => {
            localStorage.setItem("count", String(count));
          }, [count]);

          const width = window.innerWidth;

          return (
            <main>
              <button onClick={() => setCount(count + 1)}>
                {width}:{count}
              </button>
            </main>
          );
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);

    expect(
      output.result.findings.some((finding) =>
        /window|localStorage|useState|useEffect|onClick|server component/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some(
        (finding) =>
          finding.severity === "critical" &&
          finding.filePath.endsWith("src/app/dashboard/page.tsx"),
      ),
    ).toBe(true);
  });

  test("quality scan detects missing validation on mutating route handler", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/app/api/users/route.ts",
      `
        export async function POST(request: Request) {
          const body = await request.json();

          await fetch("https://example.com/users", {
            method: "POST",
            body: JSON.stringify(body),
          });

          return Response.json({
            ok: true,
            body,
          });
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);

    expect(
      output.result.findings.some((finding) =>
        /validation|schema|parse|safeParse|request\.json|body/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/app/api/users/route.ts"),
      ),
    ).toBe(true);
  });

  test("quality scan detects TODOs, commented code, and debug comments", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/lib/user-service.ts",
      `
        // TODO: add retry policy
        // const oldClient = createLegacyClient();
        // DEBUG: remove this before release

        export async function getUsers() {
          return fetch("/api/users");
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.ts"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);

    expect(
      output.result.findings.some((finding) =>
        /todo|fixme|commented|debug|legacy/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/lib/user-service.ts"),
      ),
    ).toBe(true);
  });

  test("quality scan detects messy component with too many mixed responsibilities", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/MessyDashboard.tsx",
      `
        "use client";

        import { useEffect, useMemo, useState } from "react";

        export function MessyDashboard() {
          const [users, setUsers] = useState<any[]>([]);
          const [loading, setLoading] = useState(false);
          const [error, setError] = useState<string | null>(null);
          const [query, setQuery] = useState("");
          const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
          const [page, setPage] = useState(1);

          useEffect(() => {
            setLoading(true);

            fetch("/api/users")
              .then((response) => response.json())
              .then((data) => {
                setUsers(data);
                setLoading(false);
              })
              .catch((caughtError) => {
                setError(String(caughtError));
                setLoading(false);
              });
          }, []);

          const filteredUsers = useMemo(() => {
            return users
              .filter((user) => user.name.includes(query))
              .slice((page - 1) * 10, page * 10);
          }, [users, query, page]);

          async function deleteUser(id: string) {
            await fetch("/api/users/" + id, {
              method: "DELETE",
            });

            setUsers(users.filter((user) => user.id !== id));
          }

          async function saveUser(user: any) {
            await fetch("/api/users/" + user.id, {
              method: "PATCH",
              body: JSON.stringify(user),
            });

            setSelectedUserId(user.id);
          }

          function renderUser(user: any) {
            return (
              <li key={user.id}>
                <button onClick={() => setSelectedUserId(user.id)}>
                  {user.name}
                </button>
                <button onClick={() => saveUser(user)}>Save</button>
                <button onClick={() => deleteUser(user.id)}>Delete</button>
              </li>
            );
          }

          return (
            <section>
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />

              {loading ? <p>Loading...</p> : null}
              {error ? <p>{error}</p> : null}
              {selectedUserId ? <p>{selectedUserId}</p> : null}

              <ul>{filteredUsers.map(renderUser)}</ul>

              <button onClick={() => setPage(page + 1)}>Next</button>
            </section>
          );
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "warning",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.findings.length).toBeGreaterThan(0);

    expect(
      output.result.findings.some((finding) =>
        finding.filePath.endsWith("src/components/MessyDashboard.tsx"),
      ),
    ).toBe(true);

    expect(
      output.result.findings.some((finding) =>
        /component|hook|api|fetch|responsibil|complex|large|state/i.test(
          `${finding.ruleId} ${finding.ruleName} ${finding.title} ${finding.message}`,
        ),
      ),
    ).toBe(true);
  });

  test("quality scan reports messy repo but still returns complete scan result", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "package.json",
      JSON.stringify(
        {
          name: "messy-next-app-fixture",
          private: true,
          dependencies: {
            next: "latest",
            react: "latest",
            "react-dom": "latest",
          },
          devDependencies: {
            typescript: "latest",
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "tsconfig.json",
      JSON.stringify(
        {
          compilerOptions: {
            strict: false,
            jsx: "preserve",
            noEmit: true,
          },
        },
        null,
        2,
      ),
    );

    await writeProjectFile(
      rootPath,
      "src/app/page.tsx",
      `
        import { useState } from "react";

        export default function Page() {
          const [open] = useState(false);
          return <button onClick={() => console.log(open)}>Open</button>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/api/users/route.ts",
      `
        export async function POST(request: Request) {
          const body = await request.json();
          return Response.json(body);
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/components/FileReader.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function FileReader() {
          return <div>{String(fs.existsSync("."))}</div>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/lib/legacy.ts",
      `
        // TODO: remove legacy helper
        // function oldHelper() {}
        export const legacy = true;
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}", "package.json", "tsconfig.json"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "critical",
        outputFormats: ["terminal", "json"],
        writeToFile: false,
        prettyJson: true,
      },
    });

    expect(output.ok).toBe(false);
    expect(output.exitCode).toBe(1);
    expect(output.result.ok).toBe(false);
    expect(output.result.exitCode).toBe(1);
    expect(output.result.errors).toEqual([]);
    expect(output.result.manifest?.summary.includedFiles).toBeGreaterThanOrEqual(5);
    expect(output.result.parsedFiles.length).toBeGreaterThanOrEqual(5);
    expect(output.result.findings.length).toBeGreaterThan(0);
    expect(output.result.score.score).toBeLessThan(100);
    expect(output.result.stats.findings.totalFindings).toBe(
      output.result.findings.length,
    );
    expect(output.rendered.length).toBeGreaterThan(0);
    expect(output.result.summary).toContain("Quality gate failed");
  });

  test("messy repo can be scanned with failOnSeverity none without blocking exit code", async () => {
    const rootPath = await createTempDir();

    await writeProjectFile(
      rootPath,
      "src/components/FileReader.tsx",
      `
        "use client";

        import fs from "node:fs";

        export function FileReader() {
          return <div>{String(fs.existsSync("."))}</div>;
        }
      `,
    );

    await writeProjectFile(
      rootPath,
      "src/app/api/users/route.ts",
      `
        export async function POST(request: Request) {
          const body = await request.json();
          return Response.json(body);
        }
      `,
    );

    const output = await runQuality({
      rootPath,
      options: {
        rootPath,
        include: ["src/**/*.{ts,tsx}"],
        includeTests: true,
        includeGenerated: false,
        failOnSeverity: "none",
        outputFormats: ["terminal"],
        writeToFile: false,
      },
    });

    expect(output.ok).toBe(true);
    expect(output.exitCode).toBe(0);
    expect(output.result.ok).toBe(true);
    expect(output.result.exitCode).toBe(0);
    expect(output.result.findings.length).toBeGreaterThan(0);
    expect(output.result.summary).toContain("Quality gate passed");
  });
});