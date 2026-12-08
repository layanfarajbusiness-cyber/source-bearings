import type { FileContext } from "../../../context/file-context";
import {
  buildRouteMap,
  toRouteDefinition,
  type RouteDefinition,
} from "./route-map";

export type ApiRouteDefinition = {
  routePath: string;
  filePath: string;
};

export type ApiCaller = {
  callerFilePath: string;
  apiPath: string;
  routeFilePath: string;
  line: number;
  column: number;
};

export type ApiCallerMap = {
  routes: ApiRouteDefinition[];
  callers: ApiCaller[];
};

export function buildApiCallerMap(files: FileContext[]): ApiCallerMap {
  const routeMap = buildRouteMap(files);
  const apiRoutes = routeMap.routes
    .filter((route) => route.kind === "api")
    .map(toApiRouteDefinition);

  const callers: ApiCaller[] = [];

  for (const file of files) {
    const callerFilePath = getPath(file);
    const source = getSource(file);

    if (!source.trim()) continue;
    if (toApiRoutePath(callerFilePath)) continue;

    for (const call of findInternalApiFetchCalls(source)) {
      const matchedRoute = findMatchingApiRoute(call.apiPath, apiRoutes);

      if (!matchedRoute) continue;

      callers.push({
        callerFilePath,
        apiPath: call.apiPath,
        routeFilePath: matchedRoute.filePath,
        line: call.line,
        column: call.column,
      });
    }
  }

  return {
    routes: apiRoutes.sort((left, right) => left.filePath.localeCompare(right.filePath)),
    callers: callers.sort((left, right) =>
      `${left.callerFilePath}:${left.apiPath}`.localeCompare(
        `${right.callerFilePath}:${right.apiPath}`,
      ),
    ),
  };
}

export function toApiRoutePath(filePath: string): string | undefined {
  const route = toRouteDefinition(filePath);
  return route?.kind === "api" ? route.routePath : undefined;
}

export function findInternalApiFetchCalls(source: string): Array<{
  apiPath: string;
  index: number;
  line: number;
  column: number;
}> {
  const calls: Array<{
    apiPath: string;
    index: number;
    line: number;
    column: number;
  }> = [];

  const re = /\bfetch\s*\(\s*["'](\/api\/[^"']+)["']/g;

  for (const match of source.matchAll(re)) {
    const apiPath = match[1];
    const index = match.index ?? 0;

    if (!apiPath) continue;

    const location = getLocation(source, index);

    calls.push({
      apiPath,
      index,
      line: location.line,
      column: location.column,
    });
  }

  return calls;
}

function toApiRouteDefinition(route: RouteDefinition): ApiRouteDefinition {
  return {
    routePath: route.routePath,
    filePath: route.filePath,
  };
}

function findMatchingApiRoute(
  apiPath: string,
  routes: ApiRouteDefinition[],
): ApiRouteDefinition | undefined {
  const normalizedApiPath = apiPath.split("?")[0]?.replace(/\/+$/, "") ?? apiPath;

  return routes.find((route) => route.routePath === normalizedApiPath);
}

function getPath(file: FileContext): string {
  return normalizePath(file.relativePath ?? file.filePath);
}

function getSource(file: FileContext): string {
  return file.source ?? file.content ?? "";
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}

function getLocation(source: string, index: number): { line: number; column: number } {
  const before = source.slice(0, index);
  const lines = before.split(/\r?\n/);

  return {
    line: lines.length,
    column: lines[lines.length - 1]?.length ?? 0,
  };
}
