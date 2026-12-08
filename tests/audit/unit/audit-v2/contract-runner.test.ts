import { describe, expect, it } from "vitest";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";
import { runAuditV2ContractDetectors } from "@procli/audit/contract-runner";
import type { AuditV2PatternDetector } from "@procli/audit/patterns/detector-contract";
import { expectedAuditV2PatternIds } from "@procli/audit/patterns/pattern-registry";

function makeFile(input: {
  path: string;
  fileName?: string;
  content: string;
  roles: FileRole[];
  extension?: string;
}): ClassifiedFile {
  const fileName = input.fileName ?? input.path.split("/").pop() ?? "file.ts";

  return {
    absolutePath: `/repo/${input.path}`,
    path: input.path,
    fileName,
    content: input.content,
    extension: input.extension ?? (fileName.endsWith(".tsx") ? ".tsx" : ".ts"),
    roles: input.roles,
  };
}

describe("Audit V2 contract runner", () => {
  it("runs all contracted detectors", () => {
    const result = runAuditV2ContractDetectors([]);

    expect(result.patternIdsRun).toEqual(expectedAuditV2PatternIds);
    expect(result.summary.patternsRun).toBe(expectedAuditV2PatternIds.length);
    expect(result.summary.fileCount).toBe(0);
    expect(result.summary.findingCount).toBe(0);
    expect(result.summary.detectorErrorCount).toBe(0);
    expect(result.diagnostics.detectorErrorCount).toBe(0);
  });

  it("attaches contract explanation content to findings", () => {
    const files = [
      makeFile({
        path: "src/app/api/projects/route.ts",
        content: `
          export async function POST(req: Request) {
            const body = await req.json();

            const project = await prisma.project.create({
              data: { name: body.name },
            });

            return Response.json(project);
          }
        `,
        roles: [FileRole.API_ROUTE],
      }),
    ];

    const result = runAuditV2ContractDetectors(files);
    const finding = result.findings.find((item) => item.patternId === "P07-V2");

    expect(finding).toBeDefined();
    expect(finding).toMatchObject({
      status: "found",
      patternId: "P07-V2",
      file: "src/app/api/projects/route.ts",
    });

    expect(finding?.patternName.trim().length).toBeGreaterThan(5);
    expect(finding?.whatIsWrong.trim().length).toBeGreaterThan(40);
    expect(finding?.whyThisHappened.trim().length).toBeGreaterThan(40);
    expect(finding?.whatToDo.trim().length).toBeGreaterThan(40);
    expect(finding?.limitations.trim().length).toBeGreaterThan(20);
    expect(finding?.line).toBeGreaterThan(0);
    expect(finding?.evidence.trim().length).toBeGreaterThan(10);
  });

  it("returns clean summary when no known contract patterns are found", () => {
    const files = [
      makeFile({
        path: "src/app/page.tsx",
        content:
          "export default function Home() { return <main>Hello</main>; }",
        roles: [FileRole.PAGE],
      }),
    ];

    const result = runAuditV2ContractDetectors(files);

    expect(result.findings).toEqual([]);
    expect(result.summary).toMatchObject({
      fileCount: 1,
      patternsRun: expectedAuditV2PatternIds.length,
      findingCount: 0,
      criticalCount: 0,
      highCount: 0,
      warningCount: 0,
      infoCount: 0,
      detectorErrorCount: 0,
    });
  });

  it("records detector exceptions without aborting the scan", () => {
    const throwingDetector: AuditV2PatternDetector = {
      patternId: "P01-V2",
      detect() {
        throw new Error("Synthetic detector failure at C:\\secret\\repo\\route.ts");
      },
    };
    const reportingDetector: AuditV2PatternDetector = {
      patternId: "P07-V2",
      detect() {
        return [
          {
            status: "found",
            patternId: "P07-V2",
            line: 3,
            confidence: "high",
            evidence: "Source: body; Sink: prisma.project.create; Missing: schema validation",
          },
        ];
      },
    };

    const result = runAuditV2ContractDetectors(
      [
        makeFile({
          path: "src/app/api/projects/route.ts",
          content: "export async function POST() { return Response.json({}); }",
          roles: [FileRole.API_ROUTE],
        }),
      ],
      {
        rootDir: "C:/safe/repo",
        detectors: [throwingDetector, reportingDetector],
      },
    );

    expect(result.findings).toHaveLength(1);
    expect(result.findings[0]).toMatchObject({
      patternId: "P07-V2",
      fingerprint: expect.stringMatching(/^audit-/),
    });
    expect(result.summary.detectorErrorCount).toBe(1);
    expect(result.diagnostics.detectorErrorCount).toBe(1);
    expect(result.diagnostics.failedDetectorIds).toEqual(["P01-V2"]);
    expect(result.diagnostics.scanLimitations[0]).toContain(
      "detector failure",
    );
    expect(result.diagnostics.detectorErrors[0]).toMatchObject({
      patternId: "P01-V2",
      file: "src/app/api/projects/route.ts",
    });
    expect(result.diagnostics.detectorErrors[0]?.message).toContain(
      "Synthetic detector failure",
    );
    expect(result.diagnostics.detectorErrors[0]?.message).not.toContain(
      "C:\\secret",
    );
  });
});
