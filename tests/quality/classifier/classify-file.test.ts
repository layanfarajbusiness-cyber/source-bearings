import { describe, expect, test } from "vitest";
import { classifyFile } from "@procli/quality/classifier/classify-files";

describe("classify-file", () => {
  test("classifies one file", () => {
    const result = classifyFile({
      filePath: "src/app/page.tsx",
      source: "export default function Page() { return <main />; }",
    });

    expect(result.primaryRole).toBe("page");
    expect(result.roles).toContain("page");
    expect(result.layer).toBe("app");
  });
});
