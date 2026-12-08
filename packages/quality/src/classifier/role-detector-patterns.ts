import type {
  FileClassificationSignal,
  FileLayer,
  FileRole,
  FileRuntime,
} from "./file-classification.types";
const CONFIRMED_TEXT = "confirmed";
const COMPONENT_TEXT = "component";

export type RolePattern = {
  role: FileRole;
  layer?: FileLayer;
  runtime?: FileRuntime;
  pattern: RegExp;
  source?: "path" | "source";
  confidence: FileClassificationSignal["confidence"];
  reason: string;
};

export const DEFAULT_MAX_SOURCE_LENGTH = 250_000;

export const PATH_ROLE_PATTERNS: RolePattern[] = [
  {
    role: "page",
    layer: "app",
    runtime: "server",
    source: "path",
    pattern: /(^|\/)(src\/)?app\/.*\/page\.(ts|tsx|js|jsx|mdx)$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Next.js app router page convention.",
  },
  {
    role: "layout",
    layer: "app",
    runtime: "server",
    source: "path",
    pattern: /(^|\/)(src\/)?app\/.*\/layout\.(ts|tsx|js|jsx)$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Next.js app router layout convention.",
  },
  {
    role: "route_handler",
    layer: "app",
    runtime: "server",
    source: "path",
    pattern: /(^|\/)(src\/)?app\/.*\/route\.(ts|js)$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Next.js app router route handler convention.",
  },
  {
    role: "api_route",
    layer: "pages",
    runtime: "server",
    source: "path",
    pattern: /(^|\/)(src\/)?pages\/api\/.*\.(ts|tsx|js|jsx)$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Next.js pages API route convention.",
  },
  {
    role: "page",
    layer: "pages",
    runtime: "server",
    source: "path",
    pattern: /(^|\/)(src\/)?pages\/(?!api\/).*\.(ts|tsx|js|jsx|mdx)$/i,
    confidence: "likely",
    reason: "Next.js pages router page convention.",
  },
  {
    role: COMPONENT_TEXT,
    layer: "components",
    runtime: "shared",
    source: "path",
    pattern: /(^|\/)(components?|ui|shared\/ui)\//i,
    confidence: "likely",
    reason: "Path is inside a component or UI directory.",
  },
  {
    role: "hook",
    layer: "hooks",
    runtime: "shared",
    source: "path",
    pattern: /(^|\/)hooks?\//i,
    confidence: "likely",
    reason: "Path is inside a hooks directory.",
  },
  {
    role: "hook",
    layer: "hooks",
    runtime: "shared",
    source: "path",
    pattern: /(^|\/)use[A-Z][A-Za-z0-9_]*\.(ts|tsx|js|jsx)$/i,
    confidence: CONFIRMED_TEXT,
    reason: "File name follows React hook naming convention.",
  },
  {
    role: "service",
    layer: "services",
    runtime: "shared",
    source: "path",
    pattern: /(^|\/)(services?|api-client|clients?|repositories?)\//i,
    confidence: "likely",
    reason: "Path is inside a service/client/repository directory.",
  },
  {
    role: "state",
    layer: "state",
    runtime: "shared",
    source: "path",
    pattern: /(^|\/)(state|stores?|redux|zustand|jotai|recoil)\//i,
    confidence: "likely",
    reason: "Path is inside a state/store directory.",
  },
  {
    role: "type",
    layer: "types",
    runtime: "shared",
    source: "path",
    pattern: /(^|\/)(types?|interfaces?|models?)\//i,
    confidence: "likely",
    reason: "Path is inside a types/interfaces/models directory.",
  },
  {
    role: "type",
    layer: "types",
    runtime: "shared",
    source: "path",
    pattern: /\.d\.ts$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Type declaration file.",
  },
  {
    role: "config",
    layer: "config",
    runtime: "shared",
    source: "path",
    pattern:
      /(^|\/)(package\.json|tsconfig.*\.json|next\.config\.(js|ts|mjs)|vite\.config\.(js|ts|mjs)|tailwind\.config\.(js|ts)|eslint\.config\.(js|mjs)|\.eslintrc|\.prettierrc|prettier\.config\.(js|cjs|mjs)|vitest\.config\.(js|ts|mjs)|jest\.config\.(js|ts|mjs))$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Known project configuration file.",
  },
  {
    role: "test",
    layer: "tests",
    runtime: "shared",
    source: "path",
    pattern:
      /(^|\/)(__tests__|tests|test|spec|e2e|cypress|playwright)(\/|$)|\.(test|spec|e2e)\.(ts|tsx|js|jsx|mjs|cjs)$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Test file or test directory convention.",
  },
  {
    role: "fixture",
    layer: "tests",
    runtime: "shared",
    source: "path",
    pattern: /(^|\/)(fixtures?|__fixtures__|test-fixtures?)(\/|$)/i,
    confidence: "likely",
    reason: "Fixture directory convention.",
  },
  {
    role: "style",
    layer: "shared",
    runtime: "client",
    source: "path",
    pattern: /\.(css|scss|sass|less)$/i,
    confidence: CONFIRMED_TEXT,
    reason: "Stylesheet file.",
  },
  {
    role: "asset",
    layer: "public",
    runtime: "client",
    source: "path",
    pattern: /(^|\/)(public|assets?|static)\//i,
    confidence: "likely",
    reason: "Static asset/public directory.",
  },
  {
    role: "script",
    layer: "scripts",
    runtime: "server",
    source: "path",
    pattern: /(^|\/)(scripts?|bin|tools?)\//i,
    confidence: "likely",
    reason: "Script/tooling directory.",
  },
];

export const SOURCE_ROLE_PATTERNS: RolePattern[] = [
  {
    role: COMPONENT_TEXT,
    runtime: "client",
    source: "source",
    pattern:
      /\bexport\s+default\s+function\s+[A-Z][A-Za-z0-9_]*\s*\([^)]*\)\s*\{[\s\S]{0,2000}?return\s*\(?\s*</g,
    confidence: CONFIRMED_TEXT,
    reason: "Default-exported PascalCase function returning JSX.",
  },
  {
    role: COMPONENT_TEXT,
    runtime: "client",
    source: "source",
    pattern:
      /\bfunction\s+[A-Z][A-Za-z0-9_]*\s*\([^)]*\)\s*\{[\s\S]{0,2000}?return\s*\(?\s*</g,
    confidence: "likely",
    reason: "PascalCase function appears to return JSX.",
  },
  {
    role: COMPONENT_TEXT,
    runtime: "client",
    source: "source",
    pattern:
      /\bconst\s+[A-Z][A-Za-z0-9_]*\s*=\s*(?:memo\s*\()?[\s\S]{0,250}?(?:\([^)]*\)\s*=>\s*\(?\s*<|function\s*\([^)]*\)\s*\{)/g,
    confidence: "likely",
    reason: "PascalCase constant appears to define a React component.",
  },
  {
    role: "hook",
    runtime: "shared",
    source: "source",
    pattern: /\bexport\s+(?:function|const)\s+use[A-Z][A-Za-z0-9_]*\b/g,
    confidence: CONFIRMED_TEXT,
    reason: "Exported custom hook definition.",
  },
  {
    role: "service",
    runtime: "shared",
    source: "source",
    pattern:
      /\b(fetch|axios\.(get|post|put|patch|delete)|apiClient\.|httpClient\.|client\.request)\s*\(/g,
    confidence: "likely",
    reason: "API client or external request logic detected.",
  },
  {
    role: "state",
    runtime: "shared",
    source: "source",
    pattern:
      /\b(createSlice|configureStore|create\s*\(\s*\([^)]*\)\s*=>|atom\s*\(|proxy\s*\(|makeAutoObservable)\b/g,
    confidence: "likely",
    reason: "State management pattern detected.",
  },
  {
    role: "type",
    runtime: "shared",
    source: "source",
    pattern: /\bexport\s+(type|interface)\s+[A-Z][A-Za-z0-9_]*\b/g,
    confidence: "likely",
    reason: "Exported TypeScript type/interface definitions.",
  },
  {
    role: "route_handler",
    runtime: "server",
    source: "source",
    pattern:
      /\bexport\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s*\(/g,
    confidence: CONFIRMED_TEXT,
    reason: "Exported HTTP method handler.",
  },
  {
    role: "api_route",
    runtime: "server",
    source: "source",
    pattern:
      /\b(?:NextApiRequest|NextApiResponse|Request|Response)\b[\s\S]{0,1200}\b(?:req|request)\b/g,
    confidence: "possible",
    reason: "API request/response handler shape detected.",
  },
  {
    role: "config",
    runtime: "shared",
    source: "source",
    pattern:
      /\b(module\.exports|export\s+default)\s*=\s*\{|defineConfig\s*\(|satisfies\s+Config\b/g,
    confidence: "possible",
    reason: "Configuration export pattern detected.",
  },
];
