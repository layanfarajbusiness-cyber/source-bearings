import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";

/**
 * This repository has twice grown a second implementation of something it
 * already had — a duplicate rule generation, a duplicate scan engine, a
 * duplicate import graph. Each one survived because it was still imported by
 * its own tests, so "is anything importing this?" answered yes and the
 * question stopped there.
 *
 * The honest question is whether a module is reachable from something that
 * actually runs. This test asks that one.
 */

const PRODUCTION_ENTRY_POINTS = [
  "apps/cli/src/cli.ts",
  "apps/cli/src/public-cli.ts",
  "packages/analysis/src/index.ts",
  "apps/api/src/main.ts",
  "apps/worker/src/main.ts",
  "packages/persistence/src/database/run-migrations.ts",
  "packages/persistence/src/database/provision-app-role.ts",
];

/**
 * Modules that legitimately ship nowhere yet. Each entry needs a reason and a
 * decision recorded in docs/quality/quality-architecture-map.md. Adding a
 * module here is a deliberate act; letting one drift in is the failure this
 * test exists to catch.
 */
const TARGET_ARCHITECTURE_SCAFFOLD =
  "New-architecture scaffold from docs/ARCHITECTURE-monorepo-proposal.md, added in a " +
  "structure-only pass and not yet wired into an apps/api, apps/worker or apps/cli entry " +
  "point. Wiring it in — or deleting it if the direction changes — is tracked follow-up " +
  "work, not a thing this test should silently tolerate forever.";

const ALLOWED_UNSHIPPED_PREFIXES: ReadonlyArray<{ prefix: string; why: string }> = [
  {
    prefix: "packages/quality/src/baseline/",
    why: "Implemented, integration-tested baseline workflow with no CLI flag exposing it yet.",
  },
  {
    prefix: "packages/audit/src/benchmark/",
    why: "Benchmark harness driven by scripts/audit, not by the shipped CLI.",
  },
  {
    prefix: "packages/analysis/src/evaluation/",
    why: "Real-repo evaluation harness driven by scripts/audit.",
  },
  // Builder Only's extractors and knowledge facade used to be exempted here,
  // on the grounds that they were read only by Next.js routes and so invisible
  // to this graph walk. That exemption is gone, and its absence is the useful
  // part: page extraction now runs inside the workspace run and the knowledge
  // facade is read by the query service, so both trees are reached from a real
  // entry point and this test can see them like anything else. If a future
  // change makes them unreachable again, that is the product's spine coming
  // apart, and it should fail here rather than be allowlisted back.
  // Barrel files added for packages that predate the monorepo split. Nothing
  // imports a package by its bare name — every existing caller uses a
  // subpath import — so these are unreachable until something needs the
  // bare specifier. See each package's docs/ARCHITECTURE.md entry.
  { prefix: "packages/shared/src/index.ts", why: "Unused barrel; callers use subpath imports." },
  { prefix: "packages/quality/src/index.ts", why: "Unused barrel; callers use subpath imports." },
  { prefix: "packages/audit/src/index.ts", why: "Unused barrel; callers use subpath imports." },
  { prefix: "packages/api-client/src/index.ts", why: "Unused barrel; callers use subpath imports." },
  { prefix: "packages/persistence/src/index.ts", why: "Unused barrel; callers use subpath imports." },
  { prefix: "packages/projections/src/index.ts", why: "Unused barrel; callers use subpath imports." },
  // Brand-new packages from the target architecture (docs/ARCHITECTURE-monorepo-proposal.md
  // §1) with no production wiring yet.
  { prefix: "packages/observability/src/", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "packages/testing/src/", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "packages/ui/src/", why: TARGET_ARCHITECTURE_SCAFFOLD },
  // packages/domain/src/collaboration/ is the wired tenancy and repository
  // substrate; every other folder here is a module skeleton from
  // docs/ARCHITECTURE-monorepo-proposal.md §2.2.
  { prefix: "packages/domain/src/index.ts", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "packages/domain/src/system-model/", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "packages/application/src/index.ts", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "packages/authorization/src/index.ts", why: TARGET_ARCHITECTURE_SCAFFOLD },
  // apps/api's HTTP-layer scaffold: controllers, auth and bootstrap/env are
  // already wired from main.ts; these five are new per
  // docs/ARCHITECTURE-monorepo-proposal.md §2.1.
  { prefix: "apps/api/src/bootstrap/index.ts", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "apps/api/src/http/errors/", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "apps/api/src/http/middleware/", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "apps/api/src/http/routes/", why: TARGET_ARCHITECTURE_SCAFFOLD },
  { prefix: "apps/api/src/realtime/", why: TARGET_ARCHITECTURE_SCAFFOLD },
];

function repoFiles(): Set<string> {
  return new Set(
    execSync("git ls-files", { encoding: "utf8" }).trim().split("\n"),
  );
}

function resolveImport(
  specifier: string,
  fromDir: string,
  files: Set<string>,
): string | null {
  // `@procli/<package>[/<subpath>]` resolves into that package's `src/`,
  // exactly like the `tsconfig.base.json` path mapping does — this test
  // needs the real target file, not just "some file in that package", so it
  // can trace reachability across the whole graph.
  const packageMatch = /^@procli\/([a-z-]+)(\/(.*))?$/.exec(specifier);
  const base = packageMatch
    ? `packages/${packageMatch[1]}/src${packageMatch[3] ? `/${packageMatch[3]}` : "/index"}`
    : normalize(join(fromDir, specifier)).replace(/\\/g, "/");

  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}/index.ts`,
    `${base}/index.tsx`,
  ];

  // tsc-style ".js" specifiers that resolve to a ".ts" source
  if (base.endsWith(".js")) {
    candidates.unshift(base.replace(/\.js$/, ".ts"));
  }

  for (const candidate of candidates) {
    if (files.has(candidate) && /\.tsx?$/.test(candidate)) return candidate;
  }

  return null;
}

const IMPORT_RE =
  /(?:from\s*|require\(\s*|import\(\s*)["'](\.[^"']+|@procli\/[^"']+)["']/g;

function importsOf(file: string, files: Set<string>): string[] {
  if (!existsSync(file)) return [];

  const text = readFileSync(file, "utf8");
  const fromDir = dirname(file);
  const out: string[] = [];

  for (const match of text.matchAll(IMPORT_RE)) {
    const resolved = resolveImport(match[1], fromDir, files);
    if (resolved) out.push(resolved);
  }

  return out;
}

function reachableFrom(roots: string[], files: Set<string>): Set<string> {
  const seen = new Set<string>();
  const queue = [...roots];

  while (queue.length > 0) {
    const file = queue.pop();
    if (!file || seen.has(file)) continue;
    seen.add(file);
    queue.push(...importsOf(file, files));
  }

  return seen;
}

describe("module reachability", () => {
  const files = repoFiles();
  // apps/web is excluded: Next.js routes are reachable by file-based routing,
  // not by being imported from an entry point, so this graph walk would
  // misreport every page as dead.
  const sourceFiles = [...files].filter((file) =>
    /^(packages\/[^/]+\/src|apps\/(api|worker|cli)\/src)\/.*\.tsx?$/.test(file),
  );

  it("keeps every production entry point present", () => {
    const missing = PRODUCTION_ENTRY_POINTS.filter((entry) => !files.has(entry));

    expect(missing).toEqual([]);
  });

  it("has no module unreachable from both production and the tests", () => {
    const fromProduction = reachableFrom(PRODUCTION_ENTRY_POINTS, files);
    const fromTests = reachableFrom(
      [...files].filter((file) => /^tests\/.*\.(test|manual)\.ts$/.test(file)),
      files,
    );

    const dead = sourceFiles.filter(
      (file) =>
        !fromProduction.has(file) &&
        !fromTests.has(file) &&
        !ALLOWED_UNSHIPPED_PREFIXES.some((allowed) => file.startsWith(allowed.prefix)),
    );

    expect(dead).toEqual([]);
  });

  it("only allows a documented module to ship nowhere", () => {
    const fromProduction = reachableFrom(PRODUCTION_ENTRY_POINTS, files);

    const unshipped = sourceFiles.filter((file) => !fromProduction.has(file));

    // Anything unshipped is fine as long as it is a test helper, a type
    // module, or an area we have explicitly decided to keep. What we are
    // hunting is a *cluster* — a whole folder that runs nowhere, which is what
    // a second generation looks like before anyone names it.
    const byFolder = new Map<string, string[]>();

    for (const file of unshipped) {
      const folder = file.split("/").slice(0, -1).join("/");
      byFolder.set(folder, [...(byFolder.get(folder) ?? []), file]);
    }

    const CLUSTER_LIMIT = 12;

    const undocumentedClusters = [...byFolder.entries()]
      .filter(([folder, members]) => {
        if (members.length < CLUSTER_LIMIT) return false;
        return !ALLOWED_UNSHIPPED_PREFIXES.some((allowed) =>
          `${folder}/`.startsWith(allowed.prefix),
        );
      })
      .map(([folder, members]) => `${folder} (${members.length} modules)`);

    expect(undocumentedClusters).toEqual([]);
  });
});
