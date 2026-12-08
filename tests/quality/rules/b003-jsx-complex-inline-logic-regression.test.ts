import { describe, expect, it } from "vitest";

import { runUiRules } from "@procli/quality/rules/ui";

describe("B-003 JSX complex inline logic regression", () => {
  it("does not treat TypeScript optional properties as JSX ternary logic", () => {
    const findings = runUiRules({
      parsedFiles: [
        {
          ok: true,
          filePath: "src/components/UserMenu.tsx",
          language: "tsx",
          source: `
type UserMenuProps = {
  user?: {
    name?: string;
    role?: string;
  };
};

export function UserMenu({ user }: UserMenuProps) {
  return (
    <nav>
      <span>{user?.name || "Guest"}</span>
      <span>{user?.role || "viewer"}</span>
    </nav>
  );
}
`,
        },
      ],
    } as never);

    const b003 = findings.filter((finding) => finding.ruleId === "B-003");

    expect(
      b003.some((finding) => finding.filePath === "src/components/UserMenu.tsx" && finding.startLine <= 3),
    ).toBe(false);
  });
});
