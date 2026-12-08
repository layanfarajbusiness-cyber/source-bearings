import type { FileContext } from "../../../context/file-context";

export type RouteKind = "page" | "layout" | "loading" | "error" | "not-found" | "api";

export type RouteDefinition = {
  kind: RouteKind;
  routePath: string;
  filePath: string;
};

export type RouteMap = {
  routes: RouteDefinition[];
};

export function buildRouteMap(files: FileContext[]): RouteMap {
  const routes: RouteDefinition[] = [];

  for (const file of files) {
    const filePath = getPath(file);
    const route = toRouteDefinition(filePath);

    if (route) {
      routes.push(route);
    }
  }

  return {
    routes: routes.sort((left, right) => left.filePath.localeCompare(right.filePath)),
  };
}

export function toRouteDefinition(filePath: string): RouteDefinition | undefined {
  const normalized = normalizePath(filePath);

  const appApiMatch = /^src\/app\/api\/(.+)\/route\.(ts|tsx|js|jsx)$/.exec(normalized);
  if (appApiMatch?.[1]) {
    return {
      kind: "api",
      routePath: `/api/${appApiMatch[1]}`,
      filePath: normalized,
    };
  }

  const pagesApiMatch = /^src\/pages\/api\/(.+)\.(ts|tsx|js|jsx)$/.exec(normalized);
  if (pagesApiMatch?.[1]) {
    return {
      kind: "api",
      routePath: `/api/${pagesApiMatch[1]}`,
      filePath: normalized,
    };
  }

  const appRouteMatch = /^src\/app(?:\/(.+))?\/(page|layout|loading|error|not-found)\.(ts|tsx|js|jsx)$/.exec(normalized);
  if (appRouteMatch) {
    const rawSegment = appRouteMatch[1] ?? "";
    const kind = appRouteMatch[2] as RouteKind;

    return {
      kind,
      routePath: toDisplayRoutePath(rawSegment),
      filePath: normalized,
    };
  }

  const pagesRouteMatch = /^src\/pages\/(.+)\.(ts|tsx|js|jsx)$/.exec(normalized);
  if (pagesRouteMatch?.[1] && !pagesRouteMatch[1].startsWith("api/")) {
    const rawSegment = pagesRouteMatch[1] === "index"
      ? ""
      : pagesRouteMatch[1].replace(/\/index$/, "");

    return {
      kind: "page",
      routePath: toDisplayRoutePath(rawSegment),
      filePath: normalized,
    };
  }

  return undefined;
}

function toDisplayRoutePath(rawSegment: string): string {
  const trimmed = rawSegment.replace(/^\/+|\/+$/g, "");

  if (!trimmed) {
    return "/";
  }

  return `/${trimmed}`;
}

function getPath(file: FileContext): string {
  return normalizePath(file.relativePath ?? file.filePath);
}

function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
