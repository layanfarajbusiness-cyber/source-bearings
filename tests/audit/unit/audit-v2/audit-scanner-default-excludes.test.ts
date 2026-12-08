import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanProject } from "@procli/audit/engine/scanner";
import { classifyFiles } from "@procli/audit/engine/classifier";
import { nextPublicLeakV2Detector } from "@procli/audit/patterns/next-public-leak-v2";
import { supabaseServiceRoleClientV2Detector } from "@procli/audit/patterns/supabase-service-role-client-detector-v2";

let tempDir = "";

function writeFile(relativePath: string, content: string): void {
  const absolutePath = path.join(tempDir, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, "utf8");
}

describe("audit scanner default excludes", () => {
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "procli-audit-scan-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("excludes fixtures, tests, calibration, and internal detector examples by default", async () => {
    writeFile(
      "src/app/api/real/route.ts",
      "export async function GET() { return Response.json({ ok: true }); }",
    );

    writeFile(
      "tests/fixtures/audit-v2/vulnerable/src/app/api/users/route.ts",
      "const x = 'fixture';",
    );
    writeFile(".audit-calibration/report.ts", "const x = 'calibration';");
    writeFile(
      "quality-evaluation/sample.ts",
      "const x = 'quality evaluation';",
    );
    writeFile(
      "src/audit/ast/ast-file.ts",
      "const x = 'internal audit utility';",
    );
    writeFile(
      "src/audit/ast/ast-node-utils.ts",
      "const x = 'internal audit utility';",
    );

    const files = await scanProject(tempDir);
    const paths = files.map((file) => file.path);

    expect(paths).toContain("src/app/api/real/route.ts");
    expect(paths).not.toContain(
      "tests/fixtures/audit-v2/vulnerable/src/app/api/users/route.ts",
    );
    expect(paths).not.toContain(".audit-calibration/report.ts");
    expect(paths).not.toContain("quality-evaluation/sample.ts");
    expect(paths).not.toContain("src/audit/ast/ast-file.ts");
    expect(paths).not.toContain("src/audit/ast/ast-node-utils.ts");
  });
  it("excludes Audit V2 detector definitions without suppressing real application signals", async () => {
    writeFile(
      "src/audit/patterns/pattern-registry.ts",
      `
        export const dangerousSignals = [
          "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
          "NEXT_PUBLIC_*SECRET*",
        ];

        export const description =
          "Never expose NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY";

        export const matcher =
          /NEXT_PUBLIC_[A-Z0-9_]*SECRET[A-Z0-9_]*/;
      `,
    );

    writeFile(
      "src/audit/patterns/next-public-leak-v2.ts",
      `
        const HIGH_RISK_PUBLIC_ENV_NAME =
          /NEXT_PUBLIC_[A-Z0-9_]*(SECRET|SERVICE)/;

        const signals = [
          "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
        ];
      `,
    );

    writeFile(
      "src/app/client.tsx",
      `
        "use client";

        import { createClient } from "@supabase/supabase-js";

        export const supabase = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL!,
          process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY!,
        );
      `,
    );

    const scannedFiles = await scanProject(tempDir);
    const scannedPaths = scannedFiles.map((file) => file.path);

    expect(scannedPaths).not.toContain(
      "src/audit/patterns/pattern-registry.ts",
    );

    expect(scannedPaths).not.toContain(
      "src/audit/patterns/next-public-leak-v2.ts",
    );

    expect(scannedPaths).toContain("src/app/client.tsx");

    const classifiedFiles = classifyFiles(scannedFiles);
    const applicationFile = classifiedFiles.find(
      (file) => file.path === "src/app/client.tsx",
    );

    expect(applicationFile).toBeDefined();

    if (!applicationFile) {
      throw new Error("Expected application fixture to be scanned");
    }

    const publicLeakFindings = nextPublicLeakV2Detector.detect(applicationFile);

    const serviceRoleFindings = supabaseServiceRoleClientV2Detector.detect(
      applicationFile,
      classifiedFiles,
    );

    expect(
      publicLeakFindings.some((finding) => finding.patternId === "P02-V2"),
    ).toBe(true);

    expect(
      serviceRoleFindings.some((finding) => finding.patternId === "P15-V2"),
    ).toBe(true);
  });
});
