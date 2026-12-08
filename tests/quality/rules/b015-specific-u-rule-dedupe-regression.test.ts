import { describe, expect, it } from "vitest";
import { runQualityScan } from "@procli/quality/run-quality-scan";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function createRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "procli-b015-dedupe-"));

  mkdirSync(join(root, "src/components"), { recursive: true });

  writeFileSync(
    join(root, "package.json"),
    JSON.stringify(
      {
        name: "b015-dedupe-regression",
        type: "module",
        scripts: {
          test: "vitest run",
          typecheck: "tsc --noEmit",
          build: "tsc -p tsconfig.json",
        },
        dependencies: {
          react: "^19.0.0",
        },
        devDependencies: {
          typescript: "^5.6.3",
          vitest: "^2.1.1",
        },
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, "tsconfig.json"),
    JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          jsx: "react-jsx",
          strict: true,
          moduleResolution: "Bundler",
        },
        include: ["src/**/*.tsx"],
      },
      null,
      2,
    ),
  );

  writeFileSync(
    join(root, "src/components/UserCard.tsx"),
    `
export function UserCard() {
  return (
    <form>
    <div onClick={() => alert("open")}>
      <img src="/avatar.png" />
      <input />
      <a>Details</a>
      <button onClick={() => console.log("save")}>Save</button>
      <Button onClick={() => console.log("search")}><SearchIcon /></Button>
      <Dialog>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
        </DialogContent>
      </Dialog>
    </div>
    </form>
  );
}
`,
  );

  return root;
}

describe("B-015 specific U-rule dedupe regression", () => {
  it("does not duplicate U-002 and U-004 with generic B-015 findings", async () => {
    const result = await runQualityScan({
      rootPath: createRepo(),
      includeRawFindings: true,
    });

    const findings = result.findings;
    const b015 = findings.filter((finding) => finding.ruleId === "B-015");
    const u001 = findings.filter((finding) => finding.ruleId === "U-001");
    const u002 = findings.filter((finding) => finding.ruleId === "U-002");
    const u003 = findings.filter((finding) => finding.ruleId === "U-003");
    const u004 = findings.filter((finding) => finding.ruleId === "U-004");
    const u005 = findings.filter((finding) => finding.ruleId === "U-005");
    const u006 = findings.filter((finding) => finding.ruleId === "U-006");

    expect(b015).toHaveLength(0);
    expect(u001.length).toBeGreaterThan(0);
    expect(u002.length).toBeGreaterThan(0);
    expect(u003.length).toBeGreaterThan(0);
    expect(u004.length).toBeGreaterThan(0);
    expect(u005.length).toBeGreaterThan(0);
    expect(u006.length).toBeGreaterThan(0);

    expect(
      b015.some((finding) =>
        `${finding.title} ${finding.problem} ${finding.evidence.join(" ")}`.toLowerCase().includes("image"),
      ),
    ).toBe(false);

    expect(
      b015.some((finding) =>
        `${finding.title} ${finding.problem} ${finding.evidence.join(" ")}`.toLowerCase().includes("clickable"),
      ),
    ).toBe(false);

    expect(
      b015.some((finding) =>
        `${finding.title} ${finding.problem} ${finding.evidence.join(" ")}`.toLowerCase().includes("button"),
      ),
    ).toBe(false);

    expect(
      b015.some((finding) =>
        `${finding.title} ${finding.problem} ${finding.evidence.join(" ")}`.toLowerCase().includes("input"),
      ),
    ).toBe(false);

    expect(
      b015.some((finding) =>
        `${finding.title} ${finding.problem} ${finding.evidence.join(" ")}`.toLowerCase().includes("anchor"),
      ),
    ).toBe(false);
  });
});
