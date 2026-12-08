/**
 * Oracle cross-checks (§Y). Independent ground-truth sources — the Prisma
 * schema, a framework route manifest, an OpenAPI spec — are compared against the
 * extracted graph to catch resolver drift. A discrepancy is a signal that the
 * extractor and reality disagree; it never silently changes a verdict, it is
 * surfaced for review.
 *
 * All deterministic: same graph + same oracles => same discrepancies.
 */
import type { AssuranceGraph } from "../substrate/graph.types";
import { normalizePath } from "../substrate/ids";

export interface OracleInputs {
  /** Raw `schema.prisma` text; `model X {` names are the ground truth. */
  prismaSchema?: string;
  /** Route patterns the framework manifest/router declares (ground truth). */
  routeManifest?: Array<{ method: string; pattern: string }>;
  /** OpenAPI paths (patterns) the API contract declares. */
  openapiPaths?: string[];
}

export type OracleKind = "prisma-table" | "route-manifest" | "openapi";

export interface OracleDiscrepancy {
  oracle: OracleKind;
  kind: "graph-not-in-oracle" | "oracle-not-in-graph";
  subject: string;
  message: string;
}

function prismaModels(schema: string): Set<string> {
  const models = new Set<string>();
  const re = /\bmodel\s+(\w+)\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(schema)) !== null) {
    models.add(match[1].toLowerCase());
  }
  return models;
}

function normalizePattern(pattern: string): string {
  const cleaned = normalizePath(pattern).replace(/\/$/, "");
  // Normalize param syntax: :id and [id] both become :param.
  return cleaned.replace(/\[[^\]]+\]/g, ":param").replace(/:[A-Za-z0-9_]+/g, ":param");
}

/** Cross-checks the graph against whichever oracles were supplied. */
export function crossCheckOracles(
  graph: AssuranceGraph,
  oracles: OracleInputs,
): OracleDiscrepancy[] {
  const discrepancies: OracleDiscrepancy[] = [];

  // 1. Tables/models in the graph vs the Prisma schema.
  if (oracles.prismaSchema !== undefined) {
    const declared = prismaModels(oracles.prismaSchema);
    const graphTables = new Set(
      graph.nodes
        .filter((n) => n.type === "table" || n.type === "orm-model")
        .map((n) => String(n.meta.table ?? n.label).toLowerCase()),
    );
    for (const table of graphTables) {
      if (!declared.has(table)) {
        discrepancies.push({
          oracle: "prisma-table",
          kind: "graph-not-in-oracle",
          subject: table,
          message: `Graph references table "${table}" which is not a model in the Prisma schema.`,
        });
      }
    }
    for (const model of declared) {
      if (!graphTables.has(model)) {
        discrepancies.push({
          oracle: "prisma-table",
          kind: "oracle-not-in-graph",
          subject: model,
          message: `Prisma model "${model}" is never read/written in the graph.`,
        });
      }
    }
  }

  // 2. Routes in the graph vs the framework route manifest.
  if (oracles.routeManifest !== undefined) {
    const declared = new Set(
      oracles.routeManifest.map((r) => `${r.method.toUpperCase()} ${normalizePattern(r.pattern)}`),
    );
    // A framework route manifest declares HTTP routes only. Server actions (and
    // any api-route without a resolved pattern) have no comparable pattern, so
    // including them would emit a spurious `graph-not-in-oracle` for every one.
    const graphRoutes = new Set(
      graph.nodes
        .filter(
          (n) =>
            n.type === "api-route" &&
            String(n.meta.routePattern ?? n.meta.route ?? "").trim().length > 0,
        )
        .map((n) => `${String(n.meta.method ?? "GET").toUpperCase()} ${normalizePattern(String(n.meta.routePattern ?? n.meta.route ?? ""))}`),
    );
    for (const route of graphRoutes) {
      if (!declared.has(route)) {
        discrepancies.push({
          oracle: "route-manifest",
          kind: "graph-not-in-oracle",
          subject: route,
          message: `Graph route "${route}" is not declared in the framework route manifest.`,
        });
      }
    }
    for (const route of declared) {
      if (!graphRoutes.has(route)) {
        discrepancies.push({
          oracle: "route-manifest",
          kind: "oracle-not-in-graph",
          subject: route,
          message: `Declared route "${route}" was not extracted into the graph.`,
        });
      }
    }
  }

  // 3. Endpoints in the graph vs an OpenAPI path set.
  if (oracles.openapiPaths !== undefined) {
    const declared = new Set(oracles.openapiPaths.map(normalizePattern));
    const graphPatterns = new Set(
      graph.nodes
        .filter((n) => n.type === "api-route")
        .map((n) => normalizePattern(String(n.meta.routePattern ?? n.meta.route ?? ""))),
    );
    for (const path of declared) {
      if (!graphPatterns.has(path)) {
        discrepancies.push({
          oracle: "openapi",
          kind: "oracle-not-in-graph",
          subject: path,
          message: `OpenAPI declares path "${path}" with no matching route in the graph.`,
        });
      }
    }
  }

  return discrepancies.sort((a, b) =>
    `${a.oracle}:${a.subject}` < `${b.oracle}:${b.subject}` ? -1 : 1,
  );
}
