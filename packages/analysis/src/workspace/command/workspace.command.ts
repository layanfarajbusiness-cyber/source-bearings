/**
 * `procli workspace` — the route-centric CLI over the Assurance Graph.
 *
 * Flow:
 *   1. Read the repo snapshot from disk (never executed, only parsed).
 *   2. Optionally run the Audit (security) and Quality (maintainability) engines
 *      and overlay their findings on the graph.
 *   3. Extract + run the deterministic manifest pipeline.
 *   4. Enumerate every route (API route, server action, webhook, job, page).
 *   5. If a route is selected, render its full connected chart — callers,
 *      controls, downstream data, tests, broken connections, and the overlaid
 *      security/quality findings on that exact path. Otherwise, list the routes.
 *
 * `--audit` narrows the chart to security mistakes; `--quality` to maintainability
 * mistakes; with neither (or both) the chart shows everything.
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { Command } from "commander";

import { extractWorkspaceInput } from "../extract";
import { runWorkspacePipeline } from "../pipeline";
import { hashObject } from "../persistence/input-hash";
import type { ScanMeta } from "../substrate/graph.types";
import { buildRouteCatalog, selectRoute } from "../engines/route-catalog";
import { buildRouteChart, type RouteChartOverlay } from "../engines/route-chart";
import { buildAppFlowChart } from "../engines/route-journey";
import { collectSourceFiles } from "./collect-files";
import { collectOverlayFindings } from "./overlay-adapters";
import {
  renderRouteCatalog,
  renderRouteChart,
  renderRouteCandidates,
  renderAppFlowChart,
} from "./render";

export interface WorkspaceCommandOptions {
  path?: string;
  route?: string;
  audit?: boolean;
  quality?: boolean;
  json?: boolean;
  overlay?: boolean;
  maxFiles?: number;
  /** Render the whole-repository cross-route flow chart instead of the catalog. */
  flow?: boolean;
}

function resolveGitMeta(rootDir: string): { branch: string; commit: string } {
  const read = (args: string[]): string | null => {
    try {
      // stderr is discarded: scanning a directory that is not a checkout is
      // normal, and git's "fatal: not a git repository" is not the user's problem.
      return execFileSync("git", args, {
        cwd: rootDir,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
    } catch {
      return null;
    }
  };
  return {
    branch: read(["rev-parse", "--abbrev-ref", "HEAD"]) ?? "local",
    commit: read(["rev-parse", "HEAD"]) ?? "0000000000000000000000000000000000000000",
  };
}

function overlayModeFor(options: WorkspaceCommandOptions): RouteChartOverlay {
  if (options.audit && !options.quality) return "security";
  if (options.quality && !options.audit) return "quality";
  return "all";
}

/**
 * Runs the manifest command. Returns a process exit code (0 = ok, 1 = a route
 * selector matched nothing, 2 = an unusable project). Never calls process.exit.
 */
export async function handleManifestCommand(
  rootDir: string,
  options: WorkspaceCommandOptions = {},
): Promise<number> {
  if (!fs.existsSync(rootDir)) {
    console.error(`Project path does not exist: ${rootDir}`);
    return 2;
  }
  if (!fs.statSync(rootDir).isDirectory()) {
    console.error(`Project path is not a directory: ${rootDir}`);
    return 2;
  }

  const { files } = await collectSourceFiles(rootDir, { maxFiles: options.maxFiles });
  if (files.length === 0) {
    console.error("No supported source files were found to build a route manifest.");
    return 2;
  }

  // Decide which overlay engines to run. --no-overlay disables both (fast,
  // manifest-only). Otherwise a single flag runs that engine; no flag runs both.
  const overlayEnabled = options.overlay !== false;
  const runAudit = overlayEnabled && (options.audit === true || options.quality !== true);
  const runQuality = overlayEnabled && (options.quality === true || options.audit !== true);

  const overlay = overlayEnabled
    ? await collectOverlayFindings(rootDir, { audit: runAudit, quality: runQuality })
    : { findings: [], errors: [], auditRan: false, qualityRan: false, auditCount: 0, qualityCount: 0 };

  for (const message of overlay.errors) {
    console.error(message);
  }

  const git = resolveGitMeta(rootDir);
  const repoHash = hashObject(files);
  const scan: ScanMeta = {
    id: `local-${repoHash.slice(0, 12)}`,
    repo: path.basename(rootDir),
    branch: git.branch,
    commit: git.commit,
    repoHash,
    stack: "unknown",
    coverage: 0,
  };

  const { input } = extractWorkspaceInput({ scan, files });
  const result = runWorkspacePipeline({
    ...input,
    findings: [...(input.findings ?? []), ...overlay.findings],
    // Route inspection is a read tool; a shape quirk should never hard-fail it.
    enforceInvariants: false,
  });

  const catalog = buildRouteCatalog(result);
  const overlayMode = overlayModeFor(options);

  // --- A specific route was requested: render its chart. ---
  if (options.route) {
    const selection = selectRoute(catalog, options.route);
    if ("candidates" in selection) {
      if (selection.candidates.length === 0) {
        console.error(`No route matched "${options.route}".`);
        console.error("Run `procli workspace --path <dir>` to list all routes.");
        return 1;
      }
      if (options.json) {
        console.log(JSON.stringify({ ambiguous: selection.candidates }, null, 2));
      } else {
        console.log(renderRouteCandidates(selection.candidates));
      }
      return 1;
    }

    const chart = buildRouteChart(result, selection.route.routeId, { overlay: overlayMode });
    if (options.json) {
      console.log(JSON.stringify(chart, null, 2));
    } else {
      console.log(renderRouteChart(chart));
    }
    return 0;
  }

  // --- The whole-repository flow chart. ---
  if (options.flow) {
    const flow = buildAppFlowChart(result);
    if (options.json) {
      console.log(JSON.stringify(flow, null, 2));
    } else {
      console.log(renderAppFlowChart(flow));
    }
    return 0;
  }

  // --- No route selected: render the catalog. ---
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          scan: catalog.scan,
          totals: catalog.totals,
          overlay: {
            applied: overlayMode,
            auditRan: overlay.auditRan,
            qualityRan: overlay.qualityRan,
            auditCount: overlay.auditCount,
            qualityCount: overlay.qualityCount,
          },
          routes: catalog.routes,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(renderRouteCatalog(catalog));
  }
  return 0;
}

/** Commander command definition for `procli workspace`. */
export function workspaceCliCommand(): Command {
  const cmd = new Command("workspace");

  cmd
    .description(
      "Map a project's routes and inspect any route's full connected chart, " +
        "with optional security (audit) and quality overlays.",
    )
    .argument("[route]", "Route to inspect (e.g. \"POST /api/login\"); omit to list all routes")
    .option("--path <path>", "Project path to scan")
    .option("--audit", "Overlay security (audit) findings onto the route chart")
    .option("--quality", "Overlay quality/maintainability findings onto the route chart")
    .option("--no-overlay", "Skip the audit/quality engines (manifest-only, faster)")
    .option(
      "--flow",
      "Draw the whole-project flow chart: every route and every link, redirect, and form target between them",
    )
    .option("--json", "Print the route catalog or chart as JSON")
    .option("--max-files <n>", "Cap the number of files read", (value) => Number(value))
    .action(async (route: string | undefined, opts: Record<string, unknown>) => {
      const rootDir = path.resolve(
        typeof opts.path === "string" ? opts.path : process.cwd(),
      );
      const exitCode = await handleManifestCommand(rootDir, {
        path: rootDir,
        route,
        audit: opts.audit === true,
        quality: opts.quality === true,
        json: opts.json === true,
        flow: opts.flow === true,
        overlay: opts.overlay !== false,
        maxFiles: typeof opts.maxFiles === "number" ? opts.maxFiles : undefined,
      });
      process.exitCode = exitCode;
    });

  return cmd;
}
