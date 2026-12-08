import { describe, expect, it } from "vitest";
import { runDetectors } from "@procli/audit/engine/detector";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import type { AuditContext } from "@procli/audit/types/audit-context";

function makeFile(
  path: string,
  content: string,
  roles: FileRole[] = [FileRole.API_ROUTE],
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

function makeContext(files: ClassifiedFile[]): AuditContext {
  return {
    rootDir: "/repo",
    files,
    fileMap: new Map(files.map((file) => [file.path, file])),
  };
}

describe("runDetectors canonical Audit V2 contract engine", () => {
  it("returns Audit V2 contract findings by default", () => {
    const file = makeFile(
      "src/app/api/projects/route.ts",
      `
        export async function POST(req: Request) {
          const body = await req.json();

          const project = await prisma.project.create({
            data: {
              name: body.name,
            },
          });

          return Response.json(project);
        }
      `,
    );

    const findings = runDetectors([file], makeContext([file]));

    expect(findings.some((finding) => finding.patternId === "P07-V2")).toBe(
      true,
    );

    const p07 = findings.find((finding) => finding.patternId === "P07-V2");

    expect(p07).toMatchObject({
      status: "found",
      severity: "high",
      confidence: "high",
      file: "src/app/api/projects/route.ts",
      launchBlocking: true,
    });

    expect(p07?.whatIsWrong).toContain("without validating");
    expect(p07?.whyThisHappened).toContain("frontend");
    expect(p07?.whatToDo).toContain("Validate");
    expect(p07?.note).toContain("AST/taint evidence");
  });

  it("can disable Audit V2 findings", () => {
    const file = makeFile(
      "src/app/api/projects/route.ts",
      `
        export async function POST(req: Request) {
          const body = await req.json();

          await prisma.project.create({
            data: {
              name: body.name,
            },
          });

          return Response.json({ ok: true });
        }
      `,
    );

    const findings = runDetectors([file], makeContext([file]), {
      includeAuditV2: false,
    });

    expect(findings).toEqual([]);
  });

  it("sorts canonical findings by severity, confidence, file, then line", () => {
    const files = [
      makeFile(
        ".env.local",
        `NEXT_PUBLIC_STRIPE_SECRET_KEY=sk_live_1234567890abcdef`,
        [FileRole.CONFIG],
      ),
      makeFile(
        "next.config.ts",
        `const nextConfig = {};
export default nextConfig;`,
        [FileRole.CONFIG],
      ),
    ];

    const findings = runDetectors(files, makeContext(files));

    expect(findings.length).toBeGreaterThan(0);

    const severities = findings.map((finding) => finding.severity);

    expect(severities).toContain("critical");
    expect(severities).toContain("warning");

    expect(severities.indexOf("critical")).toBeLessThan(
      severities.indexOf("warning"),
    );
  });
});
