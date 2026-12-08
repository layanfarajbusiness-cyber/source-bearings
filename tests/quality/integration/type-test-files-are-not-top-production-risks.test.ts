import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { renderPublicJsonReport } from "@procli/quality/renderers/public-json-report";

describe("type-test files are not treated as top production risks", () => {
  it("does not prioritize test-d any and ts-expect-error findings as top production risks", async () => {
    const root = mkdtempSync(join(tmpdir(), "procli-type-test-"));
    mkdirSync(join(root, "source"), { recursive: true });
    mkdirSync(join(root, "test-d"), { recursive: true });

    writeFileSync(
      join(root, "package.json"),
      JSON.stringify(
        {
          name: "type-library",
          version: "1.0.0",
          scripts: {
            test: "tsd",
            build: "tsc --noEmit"
          },
          dependencies: {
            typescript: "^5.0.0"
          },
          devDependencies: {
            tsd: "^0.31.0"
          }
        },
        null,
        2
      )
    );

    writeFileSync(
      join(root, "source", "index.d.ts"),
      `
export type Identity<T> = T
export type AnyValue = any
`
    );

    for (let index = 0; index < 20; index++) {
      writeFileSync(
        join(root, "test-d", `case-${index}.ts`),
        `
import type {Identity} from '../source/index'

// @ts-expect-error intentional type-level negative test
type Broken${index} = Identity<any>
`
      );
    }

    const report = await runQualityScan({
      rootPath: root,
      options: {},
    } as never);

    const publicReport = JSON.parse(
      renderPublicJsonReport(report, {
        maxGroups: 10,
        maxExamplesPerGroup: 3,
      }),
    );

    const topThree = (publicReport.topRecommendations ?? [])
      .slice(0, 3)
      .map((item: { title?: string }) => item.title ?? "")
      .join("\n");

    expect(topThree).not.toMatch(/explicit any weakens typescript safety/i);
    expect(topThree).not.toMatch(/typescript error is suppressed/i);
    expect(topThree).not.toMatch(/ts-ignore/i);
  });
});
