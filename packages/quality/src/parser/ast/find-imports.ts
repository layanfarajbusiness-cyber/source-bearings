import {
  traverseAst,
  type AstNode,
  type AstTraversalContext,
  type TraverseAstOptions,
} from "./traverse-ast";
const SIDE_EFFECT_IMPORT_TEXT = "side-effect-import";
const DYNAMIC_IMPORT_TEXT = "dynamic-import";
const STATIC_IMPORT_TEXT = "static-import";
const REQUIRE_CALL_TEXT = "require-call";
const EXPORT_FROM_TEXT_2 = "export-from";
const TYPE_IMPORT_TEXT = "type-import";

const EXPORT_FROM_TEXT = EXPORT_FROM_TEXT_2;
const DYNAMIC_IMPORT = DYNAMIC_IMPORT_TEXT;
const REQUIRE_CALL = REQUIRE_CALL_TEXT;

export type ImportKind =
  | "static-import"
  | "dynamic-import"
  | "require-call"
  | "export-from"
  | "type-import"
  | "side-effect-import"
  | "unknown";

export type ImportSpecifierKind =
  | "default"
  | "named"
  | "namespace"
  | "type"
  | "side-effect"
  | "unknown";

export type ImportSpecifierInfo = {
  kind: ImportSpecifierKind;
  importedName: string;
  localName: string;
  isTypeOnly: boolean;
  line: number;
  column: number;
};

export type ImportInfo = {
  kind: ImportKind;
  source: string;
  filePath?: string;
  line: number;
  column: number;
  startOffset: number;
  endOffset: number;
  isTypeOnly: boolean;
  isRelative: boolean;
  isPackageImport: boolean;
  specifiers: ImportSpecifierInfo[];
  specifierCount: number;
  evidence: string;
};

export type FindImportsResult = {
  imports: ImportInfo[];
  totalImports: number;
  staticImports: number;
  dynamicImports: number;
  requireCalls: number;
  exportFroms: number;
  typeImports: number;
  sideEffectImports: number;
  relativeImports: number;
  packageImports: number;
  uniqueSources: string[];
  hasImports: boolean;
};

export type FindImportsOptions = TraverseAstOptions & {
  filePath?: string;
  includeDynamicImports?: boolean;
  includeRequireCalls?: boolean;
  includeExportFroms?: boolean;
  includeTypeImports?: boolean;
};

export function findImports(
  ast: unknown,
  options: FindImportsOptions = {},
): FindImportsResult {
  const imports: ImportInfo[] = [];

  traverseAst(
    ast,
    (node, context) => {
      if (node.type === "ImportDeclaration") {
        const importInfo = createImportDeclarationInfo(node, {
          filePath: options.filePath,
        });

        if (!importInfo.isTypeOnly || options.includeTypeImports !== false) {
          imports.push(importInfo);
        }

        return undefined;
      }

      if (node.type === "ExportNamedDeclaration" || node.type === "ExportAllDeclaration") {
        if (options.includeExportFroms !== false) {
          const exportInfo = createExportFromInfo(node, {
            filePath: options.filePath,
          });

          if (exportInfo) {
            imports.push(exportInfo);
          }
        }

        return undefined;
      }

      if (node.type === "CallExpression" || node.type === "OptionalCallExpression") {
        if (options.includeDynamicImports !== false) {
          const dynamicImport = createDynamicImportInfo(node, {
            filePath: options.filePath,
          });

          if (dynamicImport) {
            imports.push(dynamicImport);
          }
        }

        if (options.includeRequireCalls !== false) {
          const requireImport = createRequireImportInfo(node, context, {
            filePath: options.filePath,
          });

          if (requireImport) {
            imports.push(requireImport);
          }
        }
      }

      return undefined;
    },
    options,
  );

  const sortedImports = dedupeImports(imports).sort(compareImports);

  return {
    imports: sortedImports,
    totalImports: sortedImports.length,
    staticImports: countImportKind(sortedImports, STATIC_IMPORT_TEXT),
    dynamicImports: countImportKind(sortedImports, DYNAMIC_IMPORT),
    requireCalls: countImportKind(sortedImports, REQUIRE_CALL),
    exportFroms: countImportKind(sortedImports, EXPORT_FROM_TEXT),
    typeImports: sortedImports.filter((item) => item.isTypeOnly).length,
    sideEffectImports: countImportKind(sortedImports, SIDE_EFFECT_IMPORT_TEXT),
    relativeImports: sortedImports.filter((item) => item.isRelative).length,
    packageImports: sortedImports.filter((item) => item.isPackageImport).length,
    uniqueSources: uniqueSorted(sortedImports.map((item) => item.source)),
    hasImports: sortedImports.length > 0,
  };
}

export function findImportsBySource(
  ast: unknown,
  source: string,
  options: FindImportsOptions = {},
): ImportInfo[] {
  const targetSource = source.trim();

  if (!targetSource) {
    return [];
  }

  return findImports(ast, options).imports.filter(
    (item) => item.source === targetSource,
  );
}

export function findRelativeImports(
  ast: unknown,
  options: FindImportsOptions = {},
): ImportInfo[] {
  return findImports(ast, options).imports.filter((item) => item.isRelative);
}

export function findPackageImports(
  ast: unknown,
  options: FindImportsOptions = {},
): ImportInfo[] {
  return findImports(ast, options).imports.filter((item) => item.isPackageImport);
}

export function findTypeImports(
  ast: unknown,
  options: FindImportsOptions = {},
): ImportInfo[] {
  return findImports(ast, {
    ...options,
    includeTypeImports: true,
  }).imports.filter((item) => item.isTypeOnly);
}

export function countImports(
  ast: unknown,
  options: FindImportsOptions = {},
): number {
  return findImports(ast, options).totalImports;
}

export function hasImports(
  ast: unknown,
  options: FindImportsOptions = {},
): boolean {
  return findImports(ast, options).hasImports;
}

export function getImportedSources(
  ast: unknown,
  options: FindImportsOptions = {},
): string[] {
  return findImports(ast, options).uniqueSources;
}

export function getImportSpecifiersBySource(
  ast: unknown,
  source: string,
  options: FindImportsOptions = {},
): ImportSpecifierInfo[] {
  return findImportsBySource(ast, source, options).flatMap(
    (item) => item.specifiers,
  );
}

export function isRelativeImportSource(source: string): boolean {
  return source.startsWith("./") || source.startsWith("../") || source === "." || source === "..";
}

export function isPackageImportSource(source: string): boolean {
  return Boolean(source.trim()) && !isRelativeImportSource(source) && !source.startsWith("/");
}

export function getPackageNameFromImportSource(source: string): string {
  const normalized = source.trim();

  if (!normalized || isRelativeImportSource(normalized)) {
    return "";
  }

  if (normalized.startsWith("@")) {
    const [scope, name] = normalized.split("/");

    return [scope, name].filter(Boolean).join("/");
  }

  return normalized.split("/")[0] ?? "";
}

function createImportDeclarationInfo(
  node: AstNode,
  options: {
    filePath?: string;
  },
): ImportInfo {
  const source = getImportSource(node.source);
  const specifiers = getImportDeclarationSpecifiers(node);
  const location = getNodeLocation(node);
  const range = getNodeRange(node);
  const isTypeOnly = getString(node.importKind) === "type";
  const kind = inferImportDeclarationKind(node, specifiers, isTypeOnly);

  return {
    kind,
    source,
    filePath: options.filePath ? normalizePath(options.filePath) : undefined,
    line: location.line,
    column: location.column,
    startOffset: range.start,
    endOffset: range.end,
    isTypeOnly,
    isRelative: isRelativeImportSource(source),
    isPackageImport: isPackageImportSource(source),
    specifiers,
    specifierCount: specifiers.length,
    evidence: buildImportEvidence(kind, source, location),
  };
}

function createExportFromInfo(
  node: AstNode,
  options: {
    filePath?: string;
  },
): ImportInfo | undefined {
  const source = getImportSource(node.source);

  if (!source) {
    return undefined;
  }

  const location = getNodeLocation(node);
  const range = getNodeRange(node);
  const specifiers = getExportFromSpecifiers(node);
  const isTypeOnly = getString(node.exportKind) === "type";

  return {
    kind: EXPORT_FROM_TEXT,
    source,
    filePath: options.filePath ? normalizePath(options.filePath) : undefined,
    line: location.line,
    column: location.column,
    startOffset: range.start,
    endOffset: range.end,
    isTypeOnly,
    isRelative: isRelativeImportSource(source),
    isPackageImport: isPackageImportSource(source),
    specifiers,
    specifierCount: specifiers.length,
    evidence: buildImportEvidence(EXPORT_FROM_TEXT, source, location),
  };
}

function createDynamicImportInfo(
  node: AstNode,
  options: {
    filePath?: string;
  },
): ImportInfo | undefined {
  const callee = getRecord(node.callee);

  if (callee?.type !== "Import") {
    return undefined;
  }

  const args = getArray(node.arguments);
  const source = getImportSource(args[0]);

  if (!source) {
    return undefined;
  }

  const location = getNodeLocation(node);
  const range = getNodeRange(node);

  return {
    kind: DYNAMIC_IMPORT,
    source,
    filePath: options.filePath ? normalizePath(options.filePath) : undefined,
    line: location.line,
    column: location.column,
    startOffset: range.start,
    endOffset: range.end,
    isTypeOnly: false,
    isRelative: isRelativeImportSource(source),
    isPackageImport: isPackageImportSource(source),
    specifiers: [],
    specifierCount: 0,
    evidence: buildImportEvidence(DYNAMIC_IMPORT, source, location),
  };
}

function createRequireImportInfo(
  node: AstNode,
  context: AstTraversalContext,
  options: {
    filePath?: string;
  },
): ImportInfo | undefined {
  const callee = getRecord(node.callee);

  if (callee?.type !== "Identifier" || callee.name !== "require") {
    return undefined;
  }

  if (isRequireResolveCall(node, context)) {
    return undefined;
  }

  const args = getArray(node.arguments);
  const source = getImportSource(args[0]);

  if (!source) {
    return undefined;
  }

  const location = getNodeLocation(node);
  const range = getNodeRange(node);

  return {
    kind: REQUIRE_CALL,
    source,
    filePath: options.filePath ? normalizePath(options.filePath) : undefined,
    line: location.line,
    column: location.column,
    startOffset: range.start,
    endOffset: range.end,
    isTypeOnly: false,
    isRelative: isRelativeImportSource(source),
    isPackageImport: isPackageImportSource(source),
    specifiers: getRequireSpecifiers(context),
    specifierCount: getRequireSpecifiers(context).length,
    evidence: buildImportEvidence(REQUIRE_CALL, source, location),
  };
}

function inferImportDeclarationKind(
  node: AstNode,
  specifiers: ImportSpecifierInfo[],
  isTypeOnly: boolean,
): ImportKind {
  if (isTypeOnly || specifiers.some((specifier) => specifier.isTypeOnly)) {
    return TYPE_IMPORT_TEXT;
  }

  if (getArray(node.specifiers).length === 0) {
    return SIDE_EFFECT_IMPORT_TEXT;
  }

  return STATIC_IMPORT_TEXT;
}

function getImportDeclarationSpecifiers(node: AstNode): ImportSpecifierInfo[] {
  return getArray(node.specifiers)
    .map((specifier) => createImportSpecifierInfo(specifier))
    .filter((item): item is ImportSpecifierInfo => Boolean(item))
    .filter((specifier): specifier is ImportSpecifierInfo => Boolean(specifier))
    .sort(compareImportSpecifiers);
}

function getExportFromSpecifiers(node: AstNode): ImportSpecifierInfo[] {
  return getArray(node.specifiers)
    .map((specifier) => createExportSpecifierInfo(specifier))
    .filter((item): item is ImportSpecifierInfo => Boolean(item))
    .sort(compareImportSpecifiers);
}

function createImportSpecifierInfo(value: unknown): ImportSpecifierInfo | undefined {
  const specifier = getRecord(value);

  if (!specifier) {
    return undefined;
  }

  const location = getNodeLocation(specifier);
  const local = getRecord(specifier.local);
  const imported = getRecord(specifier.imported);
  const isTypeOnly = getString(specifier.importKind) === "type";

  if (specifier.type === "ImportDefaultSpecifier") {
    const localName = getString(local?.name);

    return {
      kind: "default",
      importedName: "default",
      localName,
      isTypeOnly,
      line: location.line,
      column: location.column,
    };
  }

  if (specifier.type === "ImportNamespaceSpecifier") {
    const localName = getString(local?.name);

    return {
      kind: "namespace",
      importedName: "*",
      localName,
      isTypeOnly,
      line: location.line,
      column: location.column,
    };
  }

  if (specifier.type === "ImportSpecifier") {
    const importedName =
      getString(imported?.name) ||
      getString(imported?.value) ||
      getString(local?.name);

    const localName = getString(local?.name) || importedName;

    return {
      kind: isTypeOnly ? "type" : "named",
      importedName,
      localName,
      isTypeOnly,
      line: location.line,
      column: location.column,
    };
  }

  return undefined;
}

function createExportSpecifierInfo(value: unknown): ImportSpecifierInfo | undefined {
  const specifier = getRecord(value);

  if (!specifier) {
    return undefined;
  }

  const location = getNodeLocation(specifier);
  const local = getRecord(specifier.local);
  const exported = getRecord(specifier.exported);
  const isTypeOnly = getString(specifier.exportKind) === "type";

  if (specifier.type === "ExportSpecifier") {
    const importedName =
      getString(local?.name) ||
      getString(local?.value) ||
      getString(exported?.name);

    const localName =
      getString(exported?.name) ||
      getString(exported?.value) ||
      importedName;

    return {
      kind: isTypeOnly ? "type" : "named",
      importedName,
      localName,
      isTypeOnly,
      line: location.line,
      column: location.column,
    };
  }

  return undefined;
}

function getRequireSpecifiers(context: AstTraversalContext): ImportSpecifierInfo[] {
  const parent = context.parent;

  if (!parent) {
    return [];
  }

  const maybeDeclarator =
    parent.type === "VariableDeclarator"
      ? parent
      : context.ancestors[context.ancestors.length - 1]?.type === "VariableDeclarator"
        ? context.ancestors[context.ancestors.length - 1]
        : undefined;

  const id = getRecord(maybeDeclarator?.id);

  if (!id) {
    return [];
  }

  const location = getNodeLocation(id);

  if (id.type === "Identifier") {
    const localName = getString(id.name);

    return localName
      ? [
          {
            kind: "default",
            importedName: "module.exports",
            localName,
            isTypeOnly: false,
            line: location.line,
            column: location.column,
          },
        ]
      : [];
  }

  if (id.type === "ObjectPattern") {
    const specifiers: ImportSpecifierInfo[] = [];

    for (const property of getArray(id.properties)) {
      const prop = getRecord(property);

      if (!prop) {
        continue;
      }

      const key = getRecord(prop.key);
      const value = getRecord(prop.value);
      const importedName = getString(key?.name) || getString(key?.value);
      const localName = getString(value?.name) || importedName;
      const propLocation = getNodeLocation(prop);

      if (!importedName || !localName) {
        continue;
      }

      specifiers.push({
        kind: "named",
        importedName,
        localName,
        isTypeOnly: false,
        line: propLocation.line,
        column: propLocation.column,
      });
    }

    return specifiers.sort(compareImportSpecifiers);
  }

  return [];
}

function getImportSource(value: unknown): string {
  const record = getRecord(value);

  if (!record) {
    return "";
  }

  if (typeof record.value === "string") {
    return record.value.trim();
  }

  if (typeof record.extra === "object" && record.extra !== null) {
    const raw = (record.extra as Record<string, unknown>).rawValue;

    if (typeof raw === "string") {
      return raw.trim();
    }
  }

  return "";
}

function isRequireResolveCall(
  node: AstNode,
  context: AstTraversalContext,
): boolean {
  const parent = context.parent;

  if (!parent || parent.type !== "MemberExpression") {
    return false;
  }

  const property = getRecord(parent.property);

  return property?.name === "resolve" && parent.object === node;
}

function buildImportEvidence(
  kind: ImportKind,
  source: string,
  location: {
    line: number;
    column: number;
  },
): string {
  return `${kind} from "${source}" at ${location.line}:${location.column}.`;
}

function dedupeImports(imports: ImportInfo[]): ImportInfo[] {
  const seen = new Set<string>();
  const output: ImportInfo[] = [];

  for (const item of imports) {
    const key = [
      item.kind,
      item.source,
      item.filePath ?? "",
      item.line,
      item.column,
      item.startOffset,
      item.endOffset,
    ].join(":");

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    output.push(item);
  }

  return output;
}

function compareImports(left: ImportInfo, right: ImportInfo): number {
  return (
    left.line - right.line ||
    left.column - right.column ||
    importKindRank(right.kind) - importKindRank(left.kind) ||
    left.source.localeCompare(right.source)
  );
}

function compareImportSpecifiers(
  left: ImportSpecifierInfo,
  right: ImportSpecifierInfo,
): number {
  return (
    importSpecifierKindRank(right.kind) - importSpecifierKindRank(left.kind) ||
    left.line - right.line ||
    left.column - right.column ||
    left.localName.localeCompare(right.localName)
  );
}

function countImportKind(imports: ImportInfo[], kind: ImportKind): number {
  return imports.filter((item) => item.kind === kind).length;
}

function importKindRank(kind: ImportKind): number {
  const rank: Record<ImportKind, number> = {
    [STATIC_IMPORT_TEXT]: 7,
    [TYPE_IMPORT_TEXT]: 6,
    [EXPORT_FROM_TEXT_2]: 5,
    [DYNAMIC_IMPORT_TEXT]: 4,
    [REQUIRE_CALL_TEXT]: 3,
    [SIDE_EFFECT_IMPORT_TEXT]: 2,
    unknown: 0,
  };

  return rank[kind];
}

function importSpecifierKindRank(kind: ImportSpecifierKind): number {
  const rank: Record<ImportSpecifierKind, number> = {
    default: 6,
    named: 5,
    namespace: 4,
    type: 3,
    "side-effect": 2,
    unknown: 0,
  };

  return rank[kind];
}

function getNodeLocation(node: AstNode | Record<string, unknown>): {
  line: number;
  column: number;
} {
  const loc = getRecord(node.loc);
  const start = getRecord(loc?.start);

  return {
    line: normalizePositiveInteger(start?.line, 1),
    column: normalizeNonNegativeInteger(start?.column, 0) + 1,
  };
}

function getNodeRange(node: AstNode | Record<string, unknown>): {
  start: number;
  end: number;
} {
  return {
    start: normalizeNonNegativeInteger(node.start, 0),
    end: normalizeNonNegativeInteger(node.end, 0),
  };
}

function getRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function getArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function getString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function uniqueSorted(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort((left, right) =>
    left.localeCompare(right),
  );
}

function normalizePositiveInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.floor(value));
}

function normalizeNonNegativeInteger(value: unknown, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.floor(value));
}

function normalizePath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/^\.\//, "")
    .trim();
}