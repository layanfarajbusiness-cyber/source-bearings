import { describe, expect, test } from "vitest";
import { e010NonNullAssertion } from "@procli/quality/rules/typescript/e010-non-null-assertion";

describe("E-010 non-null assertion string/comment regression", () => {
  test("does not report examples inside strings or comments", () => {
    const source = `
      const badPattern = "Use user!.profile, items[index]!, ref.current!, process.env.KEY!, or document.querySelector(...)! as examples.";
      // another!.example should not be reported from a comment
      /*
       * block!.example should not be reported either
       */
    `;

    const findings = e010NonNullAssertion.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/lib/example.ts",
          source,
          content: source,
          language: "typescript",
          roles: ["service"],
        },
      ],
    });

    expect(findings).toHaveLength(0);
  });

  test("still reports real executable non-null assertions", () => {
    const source = `
      export function getEmail(user?: { email?: string }) {
        return user!.email!.toLowerCase();
      }
    `;

    const findings = e010NonNullAssertion.detect({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/lib/example.ts",
          source,
          content: source,
          language: "typescript",
          roles: ["service"],
        },
      ],
    });

    expect(findings.length).toBeGreaterThanOrEqual(1);
    expect(findings.every((finding) => finding.ruleId === "E-010")).toBe(true);
  });
});
