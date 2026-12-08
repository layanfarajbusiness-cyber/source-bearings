import { describe, expect, it } from "vitest";

import { e004ApiResponseWithoutTypes } from "@procli/quality/rules/typescript/e004-api-response-without-type";

describe("E-004 API response type boundary", () => {
  it("does not treat req.json request input as an API response", () => {
    const findings = e004ApiResponseWithoutTypes.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/app/api/users/route.ts",
          language: "typescript",
          source: `
export async function POST(req: Request) {
  const body = await req.json();
  const name = String(body.name ?? "");
  return new Response(name);
}
`,
        },
      ],
    });

    expect(findings.filter((finding) => finding.ruleId === "E-004")).toHaveLength(0);
  });

  it("still flags untyped response.json from a response variable", () => {
    const findings = e004ApiResponseWithoutTypes.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/lib/client.ts",
          language: "typescript",
          source: `
export async function loadUser() {
  const response = await fetch("/api/users/1");
  const data = await response.json();
  return data.name;
}
`,
        },
      ],
    });

    expect(findings.some((finding) => finding.ruleId === "E-004")).toBe(true);
  });
});
