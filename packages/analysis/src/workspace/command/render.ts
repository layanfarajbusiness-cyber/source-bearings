/**
 * Terminal renderers for the route-centric manifest CLI.
 *
 * Two views:
 *  - the route catalog (every entry point, grouped by kind, with health + issue
 *    counts), shown when no route is selected;
 *  - the route chart (the full connected picture of one route: callers →
 *    controls → route → downstream, plus findings, broken connections, flags),
 *    shown when a route is picked.
 *
 * Rendering is deterministic and colour is optional (auto-off when stdout is not
 * a TTY or NO_COLOR is set), so the output is stable in CI and snapshot tests.
 */
import chalk from "chalk";
import type { RouteCatalog, RouteSummary, RouteHealth } from "../engines/route-catalog";
import type {
  RouteChart,
  ChartNode,
  ChartFinding,
  ChartEdge,
  ChartNodeStyles,
} from "../engines/route-chart";
import type {
  AppFlowChart,
  JourneyStop,
  JourneyTransition,
  RouteJourney,
} from "../engines/route-journey";

const useColor = process.stdout.isTTY === true && !process.env.NO_COLOR;

function c(fn: (text: string) => string, text: string): string {
  return useColor ? fn(text) : text;
}

const HEALTH_GLYPH: Record<RouteHealth, string> = {
  healthy: "OK ",
  broken: "BRK",
  unverified: "?? ",
  orphan: "ORP",
  external: "EXT",
};

function healthColor(health: RouteHealth, text: string): string {
  switch (health) {
    case "healthy":
      return c(chalk.green, text);
    case "broken":
      return c(chalk.red, text);
    case "orphan":
      return c(chalk.yellow, text);
    case "external":
      return c(chalk.cyan, text);
    default:
      return c(chalk.gray, text);
  }
}

function severityColor(severity: ChartFinding["severity"], text: string): string {
  switch (severity) {
    case "critical":
      return c(chalk.red.bold, text);
    case "high":
      return c(chalk.red, text);
    case "medium":
      return c(chalk.yellow, text);
    case "low":
      return c(chalk.blue, text);
    default:
      return c(chalk.gray, text);
  }
}

function routeLabel(route: RouteSummary): string {
  return route.method ? `${route.method} ${route.pattern}` : route.pattern;
}

function pad(text: string, width: number): string {
  return text.length >= width ? text : text + " ".repeat(width - text.length);
}

/** Renders the catalog of all routes, grouped by kind. */
export function renderRouteCatalog(catalog: RouteCatalog): string {
  const lines: string[] = [];
  const { scan, routes, totals } = catalog;

  lines.push(c(chalk.bold, `Route manifest — ${scan.repo}@${scan.commit.slice(0, 8)}`));
  lines.push(
    c(
      chalk.gray,
      `stack=${scan.stack}  coverage=${Math.round(scan.coverage * 100)}%  routes=${totals.routes}`,
    ),
  );
  lines.push(
    c(
      chalk.gray,
      `broken=${totals.broken}  security-hits=${totals.withSecurityFindings}  quality-hits=${totals.withQualityFindings}  public-no-auth=${totals.publicWithoutAuth}`,
    ),
  );
  lines.push("");

  if (routes.length === 0) {
    lines.push(c(chalk.yellow, "No routes were found in this project."));
    lines.push(
      c(
        chalk.gray,
        "The extractor maps API routes, server actions, webhooks, jobs, and pages.",
      ),
    );
    return lines.join("\n");
  }

  const grouped = new Map<string, RouteSummary[]>();
  for (const route of routes) {
    const list = grouped.get(route.kind) ?? [];
    list.push(route);
    grouped.set(route.kind, list);
  }

  const kindOrder = ["api-route", "server-action", "webhook", "job", "page"];
  for (const kind of kindOrder) {
    const group = grouped.get(kind);
    if (!group || group.length === 0) continue;
    lines.push(c(chalk.bold, `${kind} (${group.length})`));
    for (const route of group) {
      const glyph = healthColor(route.health, HEALTH_GLYPH[route.health]);
      const issues: string[] = [];
      if (route.findings.security > 0) issues.push(c(chalk.red, `sec:${route.findings.security}`));
      if (route.findings.quality > 0) issues.push(c(chalk.yellow, `qual:${route.findings.quality}`));
      if (route.brokenEdgeCount > 0) issues.push(c(chalk.red, `broken:${route.brokenEdgeCount}`));
      if (route.isPublic && !route.hasAuth && (kind === "api-route" || kind === "webhook")) {
        issues.push(c(chalk.magenta, "no-auth"));
      }
      const issueText = issues.length > 0 ? `  ${issues.join(" ")}` : "";
      lines.push(`  ${glyph}  ${pad(routeLabel(route), 42)}${c(chalk.gray, route.file)}${issueText}`);
    }
    lines.push("");
  }

  lines.push(c(chalk.gray, "Inspect one route:"));
  lines.push(c(chalk.gray, `  procli workspace "${routeLabel(routes[0])}"`));
  lines.push(
    c(chalk.gray, "  add --audit for security overlay, --quality for maintainability overlay"),
  );
  return lines.join("\n");
}

function renderChartNodeLine(prefix: string, node: ChartNode): string {
  const findingMarks = node.findings
    .map((f) => severityColor(f.severity, f.severity[0].toUpperCase()))
    .join("");
  const marks = findingMarks ? `  [${findingMarks}]` : "";
  const flagMark = node.flags.length > 0 ? c(chalk.yellow, `  ⚑${node.flags.length}`) : "";
  return `${prefix}${c(chalk.bold, node.label)} ${c(chalk.gray, `(${node.type})`)}${marks}${flagMark}\n${prefix}   ${c(chalk.gray, `${node.file}:${node.startLine}`)}`;
}

/** Renders the detailed chart for one selected route. */
export function renderRouteChart(chart: RouteChart): string {
  const lines: string[] = [];
  const route = chart.route;

  lines.push(c(chalk.bold, `Route chart — ${routeLabel(route)}`));
  const overlayLabel =
    chart.overlay === "all"
      ? "audit + quality"
      : chart.overlay === "security"
        ? "security (audit)"
        : "quality";
  lines.push(
    c(
      chalk.gray,
      `${route.file}:${route.startLine}  ·  health=${route.health}  ·  overlay=${overlayLabel}`,
    ),
  );
  if (route.journeyNames.length > 0) {
    lines.push(c(chalk.gray, `journeys: ${[...new Set(route.journeyNames)].join(", ")}`));
  }
  lines.push("");

  // Where the route sits in the user's journey, before the technical wiring.
  lines.push(renderRouteJourney(chart.journey));
  lines.push("");

  // Callers lane.
  if (chart.callers.length > 0) {
    lines.push(c(chalk.bold, "Callers"));
    for (const caller of chart.callers) {
      lines.push(renderChartNodeLine("  ↳ ", caller));
    }
    lines.push(c(chalk.gray, "        │"));
    lines.push(c(chalk.gray, "        ▼"));
  } else {
    lines.push(c(chalk.yellow, "Callers: none found (no caller reaches this route)"));
  }

  // The route itself.
  lines.push(c(chalk.cyan.bold, `▣ ${routeLabel(route)}`) + `  ${c(chalk.gray, `(${route.type})`)}`);
  lines.push(`   ${c(chalk.gray, `${route.file}:${route.startLine}`)}`);
  // A missing auth control is only an alarm where one is expected. A page or job
  // without one is ordinary, and colouring it magenta would cry wolf on every
  // marketing page in the repo.
  const authExpected = route.kind === "api-route" || route.kind === "webhook";
  const guard = route.hasAuth
    ? c(chalk.green, "auth-guarded")
    : route.isPublic
      ? c(chalk.gray, "public entry")
      : authExpected
        ? c(chalk.magenta, "no auth control detected")
        : c(chalk.gray, "no auth control detected");
  lines.push(`   guard: ${guard}`);
  lines.push("");

  // Controls lane.
  if (chart.controls.length > 0) {
    lines.push(c(chalk.bold, "Controls"));
    for (const control of chart.controls) {
      lines.push(renderChartNodeLine("  ✓ ", control));
    }
    lines.push("");
  }

  // Downstream lane.
  if (chart.downstream.length > 0) {
    lines.push(c(chalk.bold, "Downstream (services · data · external)"));
    for (const node of chart.downstream) {
      const arrow = "  " + "  ".repeat(Math.max(0, node.depth - 1)) + "→ ";
      lines.push(renderChartNodeLine(arrow, node));
    }
    lines.push("");
  }

  // Tests lane.
  if (chart.tests.length > 0) {
    lines.push(c(chalk.bold, "Tests"));
    for (const test of chart.tests) {
      lines.push(renderChartNodeLine("  ⧉ ", test));
    }
    lines.push("");
  }

  // Broken connections.
  if (chart.brokenConnections.length > 0) {
    lines.push(c(chalk.red.bold, `Broken connections (${chart.brokenConnections.length})`));
    for (const edge of chart.brokenConnections) {
      lines.push(renderBrokenEdge(edge));
    }
    lines.push("");
  }

  // Findings.
  if (chart.findings.length > 0) {
    lines.push(c(chalk.bold, `Findings on this route (${chart.findings.length})`));
    for (const finding of chart.findings) {
      const tag = finding.bucket === "security" ? "SEC" : finding.bucket === "quality" ? "QUAL" : "OTHER";
      lines.push(
        `  ${severityColor(finding.severity, pad(finding.severity.toUpperCase(), 9))}${c(chalk.gray, pad(tag, 6))}${finding.title}`,
      );
      lines.push(
        `           ${c(chalk.gray, `${finding.ruleId}  ${finding.file}:${finding.startLine}`)}`,
      );
    }
    lines.push("");
  } else {
    lines.push(c(chalk.green, "No overlay findings on this route path."));
    lines.push("");
  }

  // Styles: the route's own element first, then anything on the path that
  // carries styles of its own.
  const styledNodes = [chart.routeNode, ...chart.callers, ...chart.downstream].filter(
    (node) => node.styles.summary.bindings > 0,
  );
  if (styledNodes.length > 0) {
    for (const node of styledNodes.slice(0, 3)) {
      lines.push(renderNodeStyles(node.label, node.styles));
      lines.push("");
    }
    if (styledNodes.length > 3) {
      lines.push(
        c(
          chalk.gray,
          `…and ${styledNodes.length - 3} more styled element${styledNodes.length - 3 === 1 ? "" : "s"} on this route (--json for all).`,
        ),
      );
      lines.push("");
    }
  }

  // Flags.
  if (chart.flags.length > 0) {
    lines.push(c(chalk.bold, `Diagnostic flags (${chart.flags.length})`));
    for (const flag of chart.flags) {
      lines.push(`  ${c(chalk.yellow, pad(flag.code, 30))}${flag.message}`);
    }
    lines.push("");
  }

  // Summary line.
  const s = chart.summary;
  lines.push(
    c(
      chalk.gray,
      `summary: security=${s.security} quality=${s.quality} critical=${s.critical} high=${s.high} broken=${s.brokenConnections}${s.missingAuth ? " · MISSING-AUTH" : ""}`,
    ),
  );

  return lines.join("\n");
}

const TRANSITION_GLYPH: Record<JourneyTransition["kind"], string> = {
  link: "→",
  redirect: "⇒",
  "form-submit": "⇥",
  "server-action": "⇢",
  "api-call": "⋯",
  framework: "·",
};

function transitionLine(transition: JourneyTransition): string {
  const destination =
    transition.toRouteId !== null
      ? c(chalk.bold, transition.toLabel ?? transition.toRouteId)
      : transition.external
        ? c(chalk.cyan, `${transition.rawTarget ?? "external"} (external)`)
        : c(chalk.yellow, `${transition.rawTarget ?? "?"} (unresolved)`);
  const glyph = TRANSITION_GLYPH[transition.kind];
  const origin = c(chalk.gray, transition.fromLabel);
  const site = c(
    chalk.gray,
    `${transition.declaredBy.file}:${transition.declaredBy.startLine}`,
  );
  return `  ${origin} ${glyph} ${destination}  ${c(chalk.gray, `[${transition.kind}]`)} ${site}`;
}

function journeyStopLine(stop: JourneyStop, selectedRouteId: string): string {
  const marker =
    stop.routeId === selectedRouteId ? c(chalk.cyan.bold, "▣") : healthColor(stop.health, "•");
  const hops =
    stop.distance === 0 ? "here" : stop.distance > 0 ? `+${stop.distance}` : `${stop.distance}`;
  const role = stop.role === "selected" ? "" : c(chalk.gray, ` ${stop.role}`);
  return `  ${marker} ${c(chalk.gray, pad(hops, 5))}${pad(stop.label, 34)}${role}`;
}

/**
 * Renders where a route sits in the user's journey. Printed before the technical
 * chart because it is the question a reader asks first: how does anyone get here?
 */
export function renderRouteJourney(journey: RouteJourney): string {
  const lines: string[] = [];
  const s = journey.summary;

  lines.push(c(chalk.bold, "User journey"));
  if (s.transitions === 0) {
    lines.push(
      c(chalk.gray, "  No cross-route transition reaches or leaves this route."),
    );
    lines.push(
      c(
        chalk.gray,
        "  Links, redirects, and form targets are what connect routes; none were found on this path.",
      ),
    );
    return lines.join("\n");
  }

  for (const stop of journey.stops) {
    lines.push(journeyStopLine(stop, journey.routeId));
  }
  lines.push("");
  lines.push(c(chalk.gray, `  transitions (${s.transitions})`));
  for (const transition of journey.transitions) {
    lines.push(transitionLine(transition));
  }

  if (journey.paths.length > 0) {
    lines.push("");
    lines.push(c(chalk.gray, `  paths through this route (${journey.paths.length})`));
    for (const path of journey.paths) {
      const labels = path.routeIds.map((routeId) => {
        const stop = journey.stops.find((candidate) => candidate.routeId === routeId);
        return stop ? stop.label : routeId;
      });
      const marker = path.interrupted ? c(chalk.red, "!") : " ";
      lines.push(`  ${marker} ${labels.join(c(chalk.gray, " → "))}`);
    }
  }

  if (journey.unresolvedTransitions.length > 0) {
    lines.push("");
    lines.push(
      c(
        chalk.yellow,
        journey.unresolvedTransitions.length === 1
          ? "  1 transition leads somewhere no route in this repo serves:"
          : `  ${journey.unresolvedTransitions.length} transitions lead somewhere no route in this repo serves:`,
      ),
    );
    for (const transition of journey.unresolvedTransitions) {
      lines.push(
        `    ${c(chalk.yellow, transition.rawTarget ?? "?")} ${c(chalk.gray, `${transition.declaredBy.file}:${transition.declaredBy.startLine}`)}`,
      );
    }
  }

  lines.push("");
  lines.push(
    c(
      chalk.gray,
      `  journey: stops=${s.stops} in=${s.inbound} out=${s.outbound} unresolved=${s.unresolvedTransitions} external=${s.externalTransitions}${s.truncated ? " (truncated)" : ""}`,
    ),
  );
  return lines.join("\n");
}

/** Renders the CSS panel for one element: what it applies, and what that means. */
export function renderNodeStyles(label: string, styles: ChartNodeStyles): string {
  const lines: string[] = [];
  lines.push(c(chalk.bold, `Styles — ${label}`));
  if (styles.summary.bindings === 0) {
    lines.push(c(chalk.gray, "  This element applies no class or inline style."));
    return lines.join("\n");
  }

  for (const binding of styles.bindings) {
    const resolved =
      binding.ruleIds.length > 0
        ? c(chalk.green, `${binding.ruleIds.length} rule${binding.ruleIds.length === 1 ? "" : "s"}`)
        : binding.declarations.length > 0
          ? c(chalk.green, `${binding.declarations.length} declaration${binding.declarations.length === 1 ? "" : "s"}`)
          : c(chalk.yellow, "no rule found");
    lines.push(
      `  ${c(chalk.gray, pad(binding.kind, 16))}${pad(binding.token, 24)}${resolved}${binding.stylesheet ? c(chalk.gray, `  ${binding.stylesheet}`) : ""}`,
    );
  }

  if (styles.rules.length > 0) {
    lines.push("");
    lines.push(c(chalk.gray, "  CSS"));
    for (const rule of styles.rules) {
      const context = rule.atRules.length > 0 ? c(chalk.gray, ` ${rule.atRules.join(" ")}`) : "";
      lines.push(
        `  ${c(chalk.cyan, rule.selector)}${context}  ${c(chalk.gray, `${rule.provenance.file}:${rule.provenance.startLine}`)}`,
      );
      for (const declaration of rule.declarations) {
        lines.push(`      ${declaration.property}: ${c(chalk.gray, declaration.value)};`);
      }
    }
  }

  if (styles.ownDeclarations.length > 0) {
    lines.push("");
    lines.push(c(chalk.gray, "  declared on the element"));
    for (const declaration of styles.ownDeclarations) {
      lines.push(`      ${declaration.property}: ${c(chalk.gray, declaration.value)};`);
    }
  }

  if (styles.utilityClasses.length > 0) {
    lines.push("");
    lines.push(
      c(
        chalk.gray,
        `  utility classes (defined by no stylesheet in this repo): ${styles.utilityClasses.join(" ")}`,
      ),
    );
  }
  return lines.join("\n");
}

/**
 * Renders the whole-repository flow chart: every route, every cross-route
 * transition, grouped by capability.
 */
export function renderAppFlowChart(flow: AppFlowChart): string {
  const lines: string[] = [];
  const s = flow.summary;

  lines.push(
    c(chalk.bold, `App flow — ${flow.scan.repo}@${flow.scan.commit.slice(0, 8)}`),
  );
  lines.push(
    c(
      chalk.gray,
      `routes=${s.routes}  transitions=${s.transitions}  unresolved=${s.unresolvedTransitions}  external=${s.externalTransitions}  isolated=${s.isolated}`,
    ),
  );
  lines.push("");

  if (s.transitions === 0) {
    lines.push(c(chalk.yellow, "No cross-route transitions were found in this project."));
    lines.push(
      c(
        chalk.gray,
        "Links, redirects, and form targets connect routes; this project declares none the extractor could read.",
      ),
    );
    return lines.join("\n");
  }

  const stopById = new Map(flow.stops.map((stop) => [stop.routeId, stop]));
  const outbound = new Map<string, JourneyTransition[]>();
  for (const transition of flow.transitions) {
    const list = outbound.get(transition.fromRouteId) ?? [];
    list.push(transition);
    outbound.set(transition.fromRouteId, list);
  }

  const renderGroup = (title: string, routeIds: string[]): void => {
    lines.push(c(chalk.bold, title));
    for (const routeId of routeIds) {
      const stop = stopById.get(routeId);
      if (!stop) continue;
      const entry = flow.entryPoints.includes(routeId) ? c(chalk.green, " ⏻ entry") : "";
      const dead = flow.deadEnds.includes(routeId) ? c(chalk.gray, " ⊣ dead end") : "";
      const isolated = flow.isolated.includes(routeId) ? c(chalk.yellow, " ⊘ isolated") : "";
      lines.push(
        `  ${healthColor(stop.health, HEALTH_GLYPH[stop.health])}  ${pad(stop.label, 38)}${entry}${dead}${isolated}`,
      );
      for (const transition of outbound.get(routeId) ?? []) {
        lines.push(`      ${transitionLine(transition).trimStart()}`);
      }
    }
    lines.push("");
  };

  for (const cluster of flow.clusters) {
    renderGroup(
      `${cluster.capability}${cluster.status ? c(chalk.gray, ` (${cluster.status})`) : ""}`,
      cluster.routeIds,
    );
  }
  // Routes in no capability cluster are still part of the app, so they are drawn
  // rather than quietly left off the chart.
  if (flow.unclustered.length > 0) {
    renderGroup(c(chalk.gray, "Ungrouped"), flow.unclustered);
  }

  return lines.join("\n");
}

function renderBrokenEdge(edge: ChartEdge): string {
  const target = edge.toLabel ?? c(chalk.red, "unresolved");
  const reason = edge.reason ? c(chalk.gray, ` — ${edge.reason}`) : "";
  return `  ${c(chalk.red, "✗")} ${edge.fromLabel} ${c(chalk.gray, edge.type)} → ${target}  ${c(chalk.gray, `[${edge.status}]`)}${reason}`;
}

/** Renders a disambiguation list when a route selector matches many routes. */
export function renderRouteCandidates(candidates: RouteSummary[]): string {
  const lines: string[] = [c(chalk.yellow, `Matched ${candidates.length} routes — be more specific:`)];
  for (const route of candidates.slice(0, 25)) {
    lines.push(`  ${pad(routeLabel(route), 42)}${c(chalk.gray, route.file)}`);
  }
  if (candidates.length > 25) {
    lines.push(c(chalk.gray, `  …and ${candidates.length - 25} more`));
  }
  return lines.join("\n");
}
