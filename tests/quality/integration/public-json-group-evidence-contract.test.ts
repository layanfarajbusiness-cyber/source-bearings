import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";

describe("public JSON grouped finding evidence", () => {
  it("publishes affected files and examples for grouped findings", async () => {
    const root = mkdtempSync(join(tmpdir(), "procli-group-evidence-"));
    mkdirSync(join(root, "src"), { recursive: true });

    writeFileSync(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: "group-evidence-fixture",
          private: true,
          dependencies: {
            typescript: "latest",
          },
        },
        null,
        2,
      ),
    );

    for (let index = 0; index < 5; index++) {
      writeFileSync(
        join(root, "src", `file-${index}.ts`),
        `
export function unsafe${index}(input: any) {
  console.log(input)
  return input
}
`,
      );
    }

    const report = await runQualityScan({
      rootPath: root,
      options: {},
    } as never);

    const publicReport = JSON.parse(renderPublicJsonReport(report, {
      maxGroups: 10,
      maxExamplesPerGroup: 3,
    }));

    expect(publicReport.groups.length).toBeGreaterThan(0);

    const groupsWithFindings = publicReport.groups.filter((group) => group.count > 0);
    expect(groupsWithFindings.length).toBeGreaterThan(0);

    for (const group of groupsWithFindings) {
      expect(group.affectedFiles).toBeGreaterThan(0);
      expect(group.examples.length).toBeGreaterThan(0);

      for (const example of group.examples) {
        expect(example.filePath).toBeTruthy();
      }
    }
  });
});
