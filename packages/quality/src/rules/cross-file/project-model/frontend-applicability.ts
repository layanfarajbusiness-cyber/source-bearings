type FrontendApplicabilityFile = {
  filePath?: string;
  relativePath?: string;
  path?: string;
  source?: string;
  content?: string;
  isClientFile?: boolean;
  isServerFile?: boolean;
};

type FrontendApplicabilityInput = {
  rootPath?: string;
  files?: FrontendApplicabilityFile[];
};

const FRONTEND_PATH_RE =
  /(^|\/)(app|pages|components|client|frontend|web|ui)(\/|$)|\.tsx$/i;

const NEXT_OR_REACT_CONFIG_RE =
  /(^|\/)(next\.config\.(js|mjs|ts)|vite\.config\.(js|mjs|ts)|astro\.config\.(js|mjs|ts)|remix\.config\.(js|mjs|ts))$/i;

const CLIENT_DIRECTIVE_RE = /^\s*["']use client["'];?/m;

const JSX_RE = /<([A-Z][A-Za-z0-9]*|[a-z][a-z0-9-]*)(\s|>|\/)/;

const REACT_IMPORT_RE =
  /\bfrom\s+["']react["']|\bimport\s+React\b|\buse(State|Effect|Memo|Callback|Ref|Reducer)\s*\(/;

export function shouldRunFrontendBoundaryRules(
  input: FrontendApplicabilityInput = {},
): boolean {
  const files = input.files ?? [];

  let frontendSignals = 0;

  for (const file of files) {
    const filePath = normalizePath(
      String(file.filePath ?? file.relativePath ?? file.path ?? ""),
    );
    const source = String(file.source ?? file.content ?? "");

    if (!filePath) continue;

    if (file.isClientFile === true) {
      frontendSignals += 3;
    }

    if (NEXT_OR_REACT_CONFIG_RE.test(filePath)) {
      frontendSignals += 2;
    }

    if (FRONTEND_PATH_RE.test(filePath)) {
      frontendSignals += 1;
    }

    if (CLIENT_DIRECTIVE_RE.test(source)) {
      frontendSignals += 3;
    }

    if (filePath.endsWith(".tsx") && (JSX_RE.test(source) || REACT_IMPORT_RE.test(source))) {
      frontendSignals += 2;
    }

    if (frontendSignals >= 3) {
      return true;
    }
  }

  return false;
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/");
}
