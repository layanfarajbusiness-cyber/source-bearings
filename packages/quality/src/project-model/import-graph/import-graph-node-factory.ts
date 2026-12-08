import type { FileContext } from "../../context/file-context";
import type {
  ImportGraphNode,
  ProjectLayerKind,
  ProjectRuntimeKind,
} from "./import-graph.types";

export function createImportGraphNodeFromFile(
  filePath: string,
  file: FileContext,
): ImportGraphNode {
  return {
    filePath,
    sourcePath: normalizeImportGraphPath(file.filePath ?? filePath),
    file,
    layer: inferLayer(filePath, file.classification?.layer),
    runtime: inferRuntime(file),
    isEntryPoint: isEntryPoint(filePath, file),
    isRouteFile: file.isRouteFile === true || /(^|\/)route\.(ts|tsx|js|jsx)$/i.test(filePath),
    isApiFile: file.isApiFile === true || /(^|\/)api(\/|$)/i.test(filePath),
    isBarrelFile: /(^|\/)index\.(ts|tsx|js|jsx)$/i.test(filePath),
    isGenerated: file.isGenerated === true,
    isIgnored: file.isIgnored === true,
  };
}

export function getImportGraphFileSource(file: FileContext): string {
  if (typeof file.source === "string") return file.source;
  if (typeof file.content === "string") return file.content;
  return "";
}

function inferRuntime(file: FileContext): ProjectRuntimeKind {
  if (file.isClientFile) return "client";
  if (file.isServerFile) return "server";

  const runtime = file.classification?.runtime;
  if (runtime === "client" || runtime === "server" || runtime === "shared") {
    return runtime;
  }

  return "unknown";
}

function inferLayer(filePath: string, classifiedLayer: unknown): ProjectLayerKind {
  if (typeof classifiedLayer === "string") {
    const known = [
      "app",
      "pages",
      "features",
      "components",
      "hooks",
      "lib",
      "services",
      "server",
      "api",
      "config",
      "tests",
      "generated",
    ];

    if (known.includes(classifiedLayer)) {
      return classifiedLayer as ProjectLayerKind;
    }
  }

  if (/(^|\/)(test|tests|__tests__|e2e|spec)(\/|$)|\.(test|spec)\./i.test(filePath)) return "tests";
  if (/(^|\/)(generated|__generated__)(\/|$)/i.test(filePath)) return "generated";
  if (/(^|\/)app(\/|$)/i.test(filePath)) return "app";
  if (/(^|\/)pages(\/|$)/i.test(filePath)) return "pages";
  if (/(^|\/)features(\/|$)/i.test(filePath)) return "features";
  if (/(^|\/)components(\/|$)/i.test(filePath)) return "components";
  if (/(^|\/)hooks(\/|$)/i.test(filePath)) return "hooks";
  if (/(^|\/)(services|service)(\/|$)/i.test(filePath)) return "services";
  if (/(^|\/)(server|backend)(\/|$)/i.test(filePath)) return "server";
  if (/(^|\/)api(\/|$)/i.test(filePath)) return "api";
  if (/(^|\/)(config|configs)(\/|$)|config\.(ts|js|mjs|cjs)$/i.test(filePath)) return "config";
  if (/(^|\/)(lib|utils|shared)(\/|$)/i.test(filePath)) return "lib";

  return "unknown";
}

function isEntryPoint(filePath: string, file: FileContext): boolean {
  return (
    file.isRouteFile === true ||
    file.isApiFile === true ||
    /(^|\/)(page|layout|route|middleware)\.(ts|tsx|js|jsx)$/i.test(filePath) ||
    /(^|\/)(main|index|server|cli)\.(ts|tsx|js|jsx)$/i.test(filePath)
  );
}

function normalizeImportGraphPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/^\.\//, "");
}
