import { describe, expect, it } from "vitest";

import { e004ApiResponseWithoutTypes } from "@procli/quality/rules/typescript/e004-api-response-without-type";

describe("E-004 API response type boundary", () => {
  it("does not flag produced route JSON output as consumed API response data", () => {
    const findings = e004ApiResponseWithoutTypes.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/app/api/users/route.ts",
          language: "typescript",
          source: `
export async function GET() {
  const users = [{ id: "1" }];
  return Response.json({ users });
}
`,
        },
      ],
    });

    expect(findings.filter((finding) => finding.ruleId === "E-004")).toHaveLength(0);
  });

  it("still flags real consumed response.json data", () => {
    const findings = e004ApiResponseWithoutTypes.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/lib/client.ts",
          language: "typescript",
          source: `
export async function loadUsers() {
  const response = await fetch("/api/users");
  const body = await response.json();
  return body.users;
}
`,
        },
      ],
    });

    expect(findings.filter((finding) => finding.ruleId === "E-004").length).toBeGreaterThan(0);
  });
});
