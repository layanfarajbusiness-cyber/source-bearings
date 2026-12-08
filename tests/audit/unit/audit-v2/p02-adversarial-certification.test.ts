import { describe, expect, test } from "vitest";

import { nextPublicLeakV2Detector } from "@procli/audit/patterns/next-public-leak-v2";
import {
  FileRole,
  type ClassifiedFile,
} from "@procli/audit/types/file-role";

function makeFile(
  content: string,
  path = "src/app/api/config/route.ts",
  roles: FileRole[] = [FileRole.API_ROUTE],
): ClassifiedFile {
  const fileName = path.split("/").at(-1) ?? "route.ts";

  return {
    absolutePath: `/repo/${path}`,
    path,
    fileName,
    content,
    extension: fileName.startsWith(".env")
      ? fileName
      : `.${fileName.split(".").at(-1) ?? "ts"}`,
    roles,
  };
}

describe("P02-V2 adversarial certification contract", () => {
  test("detects clearly private NEXT_PUBLIC names in environment files", () => {
    const file = makeFile(
      [
        "NEXT_PUBLIC_OPENAI_API_KEY=sk-proj-123456789012345678901234567890",
        "NEXT_PUBLIC_DATABASE_PASSWORD=SuperPrivateDatabasePassword",
      ].join("\n"),
      ".env.local",
      [FileRole.CONFIG],
    );

    const findings = nextPublicLeakV2Detector.detect(file);

    expect(findings).toHaveLength(2);
    expect(findings.every((finding) => finding.confidence === "high")).toBe(
      true,
    );
  });

  test("detects a generic public name when its assigned value proves it is private", () => {
    const secret = "sk_live_123456789012345678901234567890";

    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`NEXT_PUBLIC_CUSTOM_KEY=${secret}`, ".env.local", [
        FileRole.CONFIG,
      ]),
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.confidence).toBe("high");
  });

  test("does not leak arbitrary assigned values in evidence", () => {
    const secret = "SuperPrivateDatabasePassword";

    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`NEXT_PUBLIC_DATABASE_PASSWORD=${secret}`, ".env.local", [
        FileRole.CONFIG,
      ]),
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).not.toContain(secret);
    expect(findings[0]?.evidence).toContain("…");
  });

  test("does not leak provider-form assigned values in evidence", () => {
    const secret = "sk-proj-123456789012345678901234567890";

    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`NEXT_PUBLIC_OPENAI_API_KEY=${secret}`, ".env.local", [
        FileRole.CONFIG,
      ]),
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.evidence).not.toContain(secret);
  });

  test("detects optional-chained process environment access", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`
export const password =
  process?.env?.NEXT_PUBLIC_DATABASE_PASSWORD;
`),
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      patternId: "P02-V2",
      confidence: "high",
      line: 3,
    });
  });

  test("detects optional-chained import.meta environment access", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`
export const token =
  import.meta?.env?.NEXT_PUBLIC_ADMIN_TOKEN;
`),
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]?.confidence).toBe("high");
  });

  test("continues detecting multiline environment property access", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`
export const key =
  process
    .env
    .NEXT_PUBLIC_STRIPE_SECRET_KEY;
`),
    );

    expect(findings).toHaveLength(1);
  });

  test("ignores project-root examples trees", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(
        `
export const example =
  process.env.NEXT_PUBLIC_OPENAI_API_KEY;
`,
        "examples/public-env-example.ts",
        [FileRole.UNKNOWN],
      ),
    );

    expect(findings).toEqual([]);
  });

  test("ignores project-root documentation trees", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(
        `
export const documentedExample =
  process.env.NEXT_PUBLIC_DATABASE_PASSWORD;
`,
        "docs/public-environment-example.ts",
        [FileRole.UNKNOWN],
      ),
    );

    expect(findings).toEqual([]);
  });

  test("still scans runtime folders named example", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(
        `
export const secret =
  process.env.NEXT_PUBLIC_OPENAI_API_KEY;
`,
        "src/app/api/example/route.ts",
      ),
    );

    expect(findings).toHaveLength(1);
  });

  test("still scans runtime folders named examples", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(
        `
export const secret =
  process.env.NEXT_PUBLIC_DATABASE_PASSWORD;
`,
        "src/features/examples/config.ts",
        [FileRole.CONFIG],
      ),
    );

    expect(findings).toHaveLength(1);
  });

  test("ignores test and fixture examples", () => {
    const cases = [
      "tests/public-env.test.ts",
      "src/__tests__/public-env.ts",
      "fixtures/public-env.ts",
      "src/mocks/public-env.ts",
    ];

    for (const path of cases) {
      const findings = nextPublicLeakV2Detector.detect(
        makeFile(
          `
export const example =
  process.env.NEXT_PUBLIC_OPENAI_API_KEY;
`,
          path,
          [FileRole.UNKNOWN],
        ),
      );

      expect(findings, path).toEqual([]);
    }
  });

  test("does not flag safe browser-visible environment access", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`
export const appUrl =
  process.env.NEXT_PUBLIC_APP_URL;

export const siteKey =
  import.meta.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
`),
    );

    expect(findings).toEqual([]);
  });

  test("does not flag a generic runtime access without private-name evidence", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`
export const customKey =
  process.env.NEXT_PUBLIC_CUSTOM_KEY;
`),
    );

    expect(findings).toEqual([]);
  });

  test("does not treat strings or metadata as real environment access", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`
export const guidance =
  "Use process.env.NEXT_PUBLIC_OPENAI_API_KEY carefully";

export const dangerousSignals = [
  "NEXT_PUBLIC_DATABASE_PASSWORD",
];
`),
    );

    expect(findings).toEqual([]);
  });

  test("documents arbitrary process.env aliases as a current boundary", () => {
    const findings = nextPublicLeakV2Detector.detect(
      makeFile(`
const runtimeEnvironment = process.env;

export const secret =
  runtimeEnvironment.NEXT_PUBLIC_OPENAI_API_KEY;
`),
    );

    /*
     * P02 intentionally does not perform general alias/data-flow analysis.
     * Adding broad receiver-name matching here would create false positives.
     */
    expect(findings).toEqual([]);
  });
});
