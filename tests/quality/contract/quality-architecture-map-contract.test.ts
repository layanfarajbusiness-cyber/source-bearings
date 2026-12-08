import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const architectureMap = "docs/quality/quality-architecture-map.md";

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];

  const out: string[] = [];

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);

    if (stat.isDirectory()) {
      if (["node_modules", ".git", "dist", "coverage"].includes(entry)) continue;
      out.push(...walk(full));
      continue;
    }

    if (stat.isFile() && /\.(ts|tsx|js|mjs|cjs)$/.test(entry)) {
      out.push(relative(process.cwd(), full).replace(/\\/g, "/"));
    }
  }

  return out;
}

describe("quality architecture map", () => {
  it("documents the canonical quality engine architecture", () => {
    expect(existsSync(architectureMap)).toBe(true);

    const text = readFileSync(architectureMap, "utf8");

    expect(text).toContain("# Procli Quality Architecture Map");
    expect(text).toContain("Product Boundary");
    expect(text).toContain("Canonical Runtime Flow");
    expect(text).toContain("Canonical Module Areas");
    expect(text).toContain("Compatibility Layers");
    expect(text).toContain("Deprecated or Migration-Only Areas");
    expect(text).toContain("Rule ID Direction");
    expect(text).toContain("Category Direction");

    expect(text).toContain("packages/quality/src/run-quality-scan.ts");
    expect(text).toContain("packages/analysis/src/commands/quality.command.ts");
    expect(text).toContain("packages/quality/src/quality-result.ts");
    expect(text).toContain("packages/quality/src/renderers");
    expect(text).toContain("packages/quality/src/rules");
    expect(text).toContain("packages/quality/src/scoring");
  });

  it("does not allow a second canonical quality scan entrypoint to appear silently", () => {
    const files = walk("packages/quality/src");

    const scanEntrypoints = files.filter((file) => {
      if (file === "packages/quality/src/run-quality-scan.ts") return true;

      const lower = file.toLowerCase();

      return (
        lower.endsWith("/run-quality-scan.ts") ||
        lower.endsWith("/quality.ts") ||
        lower.includes("/runtime/engine/run-quality-scan")
      );
    });

    const allowedCanonical = new Set([
      "packages/quality/src/run-quality-scan.ts",
    ]);

    const allowedCompatibility = new Set([
      "packages/quality/src/quality.ts",
    ]);

    const unexpected = scanEntrypoints.filter(
      (file) => !allowedCanonical.has(file) && !allowedCompatibility.has(file),
    );

    expect(unexpected).toEqual([]);

    const text = readFileSync(architectureMap, "utf8");

    for (const file of allowedCompatibility) {
      if (scanEntrypoints.includes(file)) {
        expect(text).toContain(file);
      }
    }
  });

  it("names every surviving compatibility file in the map", () => {
    const text = readFileSync(architectureMap, "utf8");

    const compatibilityFiles = walk("packages/quality/src").filter((file) =>
      /legacy|compat/i.test(file),
    );

    // A compatibility file nobody wrote down is drift: the next contributor
    // reads it as canonical and builds on it.
    const undocumented = compatibilityFiles.filter(
      (file) => !text.includes(file),
    );

    expect(undocumented).toEqual([]);
  });
});
