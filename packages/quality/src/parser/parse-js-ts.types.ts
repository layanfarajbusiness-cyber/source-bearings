export type JsTsParseKind = "typescript" | "javascript";

export type ParsedFileLanguage =
  | "typescript"
  | "typescript-react"
  | "javascript"
  | "javascript-react"
  | "unknown";

export type JsTsParseStatus = "parsed" | "parse-error" | "unsupported";

export type ParsedImport = {
  source: string;
  statement: string;
  kind: "static-import" | "dynamic-import" | "require-call" | "export-from";
  isTypeOnly: boolean;
  line: number;
  column: number;
};

export type ParsedExport = {
  name: string;
  kind: "named" | "default" | "re-export" | "type";
  source?: string;
  line: number;
  column: number;
};

export type ParsedSymbol = {
  name: string;
  kind: "function" | "component" | "hook" | "class" | "type" | "variable";
  line: number;
  column: number;
};

export type ParsedFunction = {
  name: string;
  async: boolean;
  exported: boolean;
  line: number;
  column: number;
};

export type ParsedComponent = {
  name: string;
  line: number;
  column: number;
};

export type ParsedHook = {
  name: string;
  line: number;
  column: number;
};

export type ParsedTypeShape = {
  name: string;
  kind: "type" | "interface" | "class";
  line: number;
  column: number;
};

export type JsTsParseInput = {
  filePath: string;
  source?: string;
  content?: string;
  rootPath?: string;
  language?: ParsedFileLanguage;
};

export type ParseJsTsOptions = {
  rootPath?: string;
  language?: ParsedFileLanguage;
};

export type JsTsParseResult = {
  ok: boolean;
  status: JsTsParseStatus;
  filePath: string;
  relativePath: string;
  rootPath?: string;
  source: string;
  language: ParsedFileLanguage;
  ast?: unknown;
  error?: string;
  imports: ParsedImport[];
  exports: ParsedExport[];
  symbols: ParsedSymbol[];
  functions: ParsedFunction[];
  components: ParsedComponent[];
  hooks: ParsedHook[];
  typeShapes: ParsedTypeShape[];
};

export type JsTsParseSummary = {
  totalFiles: number;
  parsedFiles: number;
  erroredFiles: number;
  unsupportedFiles: number;
  typescriptFiles: number;
  tsxFiles: number;
  javascriptFiles: number;
  jsxFiles: number;
  hasParseErrors: boolean;
};

export type JsTsParseManyResult = {
  results: JsTsParseResult[];
  parsedFiles: JsTsParseResult[];
  erroredFiles: JsTsParseResult[];
  unsupportedFiles: JsTsParseResult[];
  byPath: Map<string, JsTsParseResult>;
  summary: JsTsParseSummary;
};
