import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";

async function createTempProject(files: Record<string, string>): Promise<string> {
  const rootPath = await mkdtemp(join(tmpdir(), "procli-quality-beta-"));

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = join(rootPath, relativePath);
    await mkdir(dirname(absolutePath), { recursive: true });
    await writeFile(absolutePath, content, "utf8");
  }

  return rootPath;
}

function betaExcludedFixture(): Record<string, string> {
  return {
    "package.json": JSON.stringify(
      {
        name: "beta-exclusion-fixture",
        dependencies: {
          react: "19.0.0",
        },
      },
      null,
      2,
    ),
    "src/components/MutableList.tsx": `import { useState } from "react";

export function MutableList() {
  const [items, setItems] = useState<string[]>([]);
  items.push("new item");
  setItems(items);
  return null;
}
`,
  };
}

describe("beta rule selection scan integration", () => {
  it("default beta scan excludes high-risk beta-excluded rules even when their pattern exists", async () => {
    const rootPath = await createTempProject(betaExcludedFixture());

    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath,
      options: {},
    });

    const ruleIds = new Set(report.findings.map((finding) => finding.ruleId));

    expect(ruleIds.has("R-016")).toBe(false);
  });

  it("includeExperimental allows high-risk beta-excluded rules for full diagnostic mode", async () => {
    const rootPath = await createTempProject(betaExcludedFixture());

    const report = await runQualityScan({
      includeRaw: true,
      includeRawFindings: true,
      rootPath,
      options: {
        includeExperimental: true,
      },
    });

    const ruleIds = new Set(report.findings.map((finding) => finding.ruleId));

    expect(ruleIds.has("R-016")).toBe(true);
  });
});
