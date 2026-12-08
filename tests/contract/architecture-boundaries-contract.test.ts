import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";

/**
 * Architectural violations fail the build here.
 *
 * Two rules, both learned the hard way. Cycles: the repository carried three
 * of them, and each one existed because a type sat in the wrong module — the
 * kind of thing nobody notices in review. Direction: `packages/shared` once
 * grew an import of `packages/audit` (back when both lived under `src/`),
 * which is how the worst of those cycles formed.
 *
 * Since the move to the `packages/*`/`apps/*` monorepo layout, cross-package
 * imports go through `@procli/<package>` specifiers rather than relative
 * paths, so this test tracks both: relative imports for cycles within a
 * package, and `@procli/*` specifiers for layering between packages.
 */

/**
 * Lower number = lower layer. A module may import its own layer or below,
 * never above. Levels are `max(level of each declared dependency) + 1`,
 * i.e. exactly what each package's own `package.json#dependencies` implies —
 * see `docs/ARCHITECTURE.md`.
 *
 * quality and audit are peers and must stay independent of each other.
 */
const LAYERS: Record<string, number> = {
  shared: 0,
  contracts: 0,
  quality: 1,
  audit: 1,
  "api-client": 1,
  domain: 1,
  observability: 1,
  ui: 1,
  analysis: 2,
  events: 2,
  web: 2,
  persistence: 3,
  projections: 3,
  testing: 3,
  cli: 3,
  authorization: 4,
  application: 5,
  // Provider adapters sit above the application because they implement its
  // ports: the application declares what it needs from a source provider, and
  // github supplies it. Only the composition root may reach them.
  github: 6,
  api: 7,
  worker: 7,
  root: 99,
};

/** Peers that must not reach into each other. */
const INDEPENDENT_ENGINES = ["quality", "audit"];

/**
 * Known upward imports, frozen so no new one can appear.
 *
 * Empty: the one violation this list ever carried (`agent-json-report.ts`
 * living in `shared` while importing quality and audit types) was resolved by
 * moving that file into `packages/analysis/src/reporting/`, which already
 * depends on both. Delete each line as it stops being true — a stale entry
 * fails this test too, so the list cannot rot into a permanent exemption.
 */
const KNOWN_UPWARD_IMPORTS: readonly string[] = [];

function repoFiles(): Set<string> {
  return new Set(
    execSync("git ls-files", { encoding: "utf8" }).trim().split("\n"),
  );
}

/**
 * A `@procli/<package>` specifier doesn't resolve to one file the way a
 * relative import does — it names the whole package. This maps it to a
 * synthetic per-package node (`packages/<package>/src/__package__`) so
 * `moduleOf` still classifies it correctly and the graph gets one edge per
 * importing file rather than needing to know which file inside the target
 * package answers the import.
 */
function packageNode(specifier: string): string | null {
  const match = /^@procli\/([a-z-]+)/.exec(specifier);
  if (!match) return null;

  return `packages/${match[1]}/src/__package__`;
}

function resolveImport(
  specifier: string,
  fromDir: string,
  files: Set<string>,
): string | null {
  const packageSpecifier = packageNode(specifier);
  if (packageSpecifier) return packageSpecifier;

  const base = normalize(join(fromDir, specifier)).replace(/\\/g, "/");
  const candidates = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`];

  if (base.endsWith(".js")) candidates.unshift(base.replace(/\.js$/, ".ts"));

  for (const candidate of candidates) {
    if (files.has(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }

  return null;
}

function moduleOf(file: string): string {
  const packageMatch = /^packages\/([^/]+)\/src\//.exec(file);
  if (packageMatch) return packageMatch[1] in LAYERS ? packageMatch[1] : "root";

  const appMatch = /^apps\/([^/]+)\/src\//.exec(file);
  if (appMatch) return appMatch[1] in LAYERS ? appMatch[1] : "root";

  return "root";
}

const IMPORT_RE =
  /(?:from\s*|require\(\s*|import\(\s*)["'](\.[^"']+|@procli\/[^"']+)["']/g;

function buildGraph(files: Set<string>): Map<string, string[]> {
  const sources = [...files].filter((file) =>
    /^(packages|apps)\/[^/]+\/src\/.*\.tsx?$/.test(file) && existsSync(file),
  );

  const graph = new Map<string, string[]>();

  for (const file of sources) {
    const fromDir = dirname(file);
    const edges: string[] = [];

    for (const match of readFileSync(file, "utf8").matchAll(IMPORT_RE)) {
      const resolved = resolveImport(match[1], fromDir, files);
      if (resolved) edges.push(resolved);
    }

    graph.set(file, edges);
  }

  return graph;
}

/** Tarjan. Any component larger than one node is an import cycle. */
function findCycles(graph: Map<string, string[]>): string[][] {
  let counter = 0;
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[][] = [];

  function visit(node: string): void {
    index.set(node, counter);
    low.set(node, counter);
    counter += 1;
    stack.push(node);
    onStack.add(node);

    for (const next of graph.get(node) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(node, Math.min(low.get(node) ?? 0, low.get(next) ?? 0));
      } else if (onStack.has(next)) {
        low.set(node, Math.min(low.get(node) ?? 0, index.get(next) ?? 0));
      }
    }

    if (low.get(node) === index.get(node)) {
      const component: string[] = [];
      let popped: string | undefined;

      do {
        popped = stack.pop();
        if (popped === undefined) break;
        onStack.delete(popped);
        component.push(popped);
      } while (popped !== node);

      if (component.length > 1) cycles.push(component.sort());
    }
  }

  for (const node of graph.keys()) {
    if (!index.has(node)) visit(node);
  }

  return cycles;
}

describe("architecture boundaries", () => {
  const files = repoFiles();
  const graph = buildGraph(files);

  it("has no circular dependency between modules", () => {
    const cycles = findCycles(graph).map(
      (cycle) => `cycle of ${cycle.length}: ${cycle.join(" -> ")}`,
    );

    expect(cycles).toEqual([]);
  });

  const upwardImports = (): string[] => {
    const found: string[] = [];

    for (const [file, edges] of graph) {
      const from = moduleOf(file);

      for (const target of edges) {
        const to = moduleOf(target);
        if (from === to) continue;

        if (LAYERS[to] > LAYERS[from]) {
          found.push(`${from} -> ${to}:  ${file}  imports  ${target}`);
        }
      }
    }

    return found.sort();
  };

  it("adds no upward import beyond the known list", () => {
    const introduced = upwardImports().filter(
      (violation) => !KNOWN_UPWARD_IMPORTS.includes(violation),
    );

    expect(introduced).toEqual([]);
  });

  it("keeps the known upward-import list free of entries that are already fixed", () => {
    const current = new Set(upwardImports());
    const stale = KNOWN_UPWARD_IMPORTS.filter(
      (violation) => !current.has(violation),
    );

    // Ratchet, not exemption: once an entry stops being true it has to go, so
    // the list can only ever shrink.
    expect(stale).toEqual([]);
  });

  it("keeps the quality and audit engines independent of each other", () => {
    const violations: string[] = [];

    for (const [file, edges] of graph) {
      const from = moduleOf(file);
      if (!INDEPENDENT_ENGINES.includes(from)) continue;

      for (const target of edges) {
        const to = moduleOf(target);
        if (from === to || !INDEPENDENT_ENGINES.includes(to)) continue;

        violations.push(`${from} -> ${to}:  ${file}  imports  ${target}`);
      }
    }

    // One engine reaching into the other is how both become impossible to
    // change. Anything genuinely common belongs in shared/.
    expect(violations).toEqual([]);
  });
});
