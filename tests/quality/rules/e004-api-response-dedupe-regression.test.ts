import { describe, expect, it } from "vitest";

import e004ApiResponseWithoutType from "@procli/quality/rules/typescript/e004-api-response-without-type";

describe("E-004 API response type boundary dedupe", () => {
  it("reports response-json-untyped once per file instead of once per matching line", () => {
    const source = `
export async function loadUsers() {
  const response = await fetch("/api/users");
  const body = await response.json();
  const again = await response.json();

  return { body, again };
}
`;

    const findings = e004ApiResponseWithoutType.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/lib/load-users.ts",
          source,
          language: "typescript",
          roles: ["service"],
        },
      ],
    } as never);

    const responseJsonFindings = findings.filter((finding) =>
      JSON.stringify(finding.evidence).includes("response-json-untyped"),
    );

    expect(responseJsonFindings).toHaveLength(1);
  });
});
