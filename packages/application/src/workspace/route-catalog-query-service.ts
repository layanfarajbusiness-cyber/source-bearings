import type {
  RouteCatalog,
  RouteCatalogTotals,
  RouteSummary,
} from "@procli/analysis/workspace";

export interface RouteCatalogQuery {
  search?: string;
  kinds?: RouteSummary["kind"][];
  health?: RouteSummary["health"][];
  family?: string;
  publicOnly?: boolean;
  hasAuth?: boolean;
  hasSecurityFindings?: boolean;
  hasQualityFindings?: boolean;
}

function includes(value: string | null | undefined, search: string): boolean {
  return value?.toLowerCase().includes(search) ?? false;
}

function matchesSearch(route: RouteSummary, value: string): boolean {
  const search = value.trim().toLowerCase();
  if (!search) return true;

  return [
    route.routeId,
    route.label,
    route.pattern,
    route.method,
    route.family,
    route.type,
    route.file,
    ...route.journeyNames,
  ].some((field) => includes(field, search));
}

function countRoutes(routes: RouteSummary[]): RouteCatalogTotals {
  return {
    routes: routes.length,
    broken: routes.filter((route) => route.health === "broken").length,
    unverified: routes.filter((route) => route.health === "unverified").length,
    withSecurityFindings: routes.filter(
      (route) => route.findings.security > 0,
    ).length,
    withQualityFindings: routes.filter(
      (route) => route.findings.quality > 0,
    ).length,
    publicWithoutAuth: routes.filter(
      (route) => route.isPublic && !route.hasAuth,
    ).length,
  };
}

function compareRoutes(left: RouteSummary, right: RouteSummary): number {
  return (
    left.family.localeCompare(right.family) ||
    left.pattern.localeCompare(right.pattern) ||
    (left.method ?? "").localeCompare(right.method ?? "") ||
    left.routeId.localeCompare(right.routeId)
  );
}

export function queryRouteCatalog(
  catalog: RouteCatalog,
  query: RouteCatalogQuery = {},
): RouteCatalog {
  const family = query.family?.trim().toLowerCase();

  const routes = catalog.routes
    .filter((route) => !query.search || matchesSearch(route, query.search))
    .filter(
      (route) => !query.kinds?.length || query.kinds.includes(route.kind),
    )
    .filter(
      (route) => !query.health?.length || query.health.includes(route.health),
    )
    .filter(
      (route) => !family || route.family.toLowerCase() === family,
    )
    .filter(
      (route) => !query.publicOnly || route.isPublic,
    )
    .filter(
      (route) =>
        query.hasAuth === undefined || route.hasAuth === query.hasAuth,
    )
    .filter(
      (route) =>
        query.hasSecurityFindings === undefined ||
        (route.findings.security > 0) === query.hasSecurityFindings,
    )
    .filter(
      (route) =>
        query.hasQualityFindings === undefined ||
        (route.findings.quality > 0) === query.hasQualityFindings,
    )
    .sort(compareRoutes);

  return {
    scan: catalog.scan,
    routes,
    totals: countRoutes(routes),
  };
}
